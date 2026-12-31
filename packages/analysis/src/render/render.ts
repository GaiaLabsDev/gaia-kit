/**
 * `render`: pictures of files and of ROM ranges, as PNG, so that an agent can look at graphics instead of reading hex.
 *
 *   render <file>...                       each file with its view (files.json, or its file type), unpacked as extract does
 *   render --range=<start>-<end>           ROM bytes that no file holds yet; --codec (snes-planar) and --bpp (4)
 *                                          a sample (snes-brr) becomes the outline of its sound
 *   --palette=<file> [--row=N]             colors from a file whose view is a palette (bgr555); else those the view of
 *                                          the file names ("palette" and "row" of snes-planar); else greys
 *   --codec, --bpp, --width                a view for a file that has none, or other parameters for one that has
 *   --scale=N                              each pixel as N x N (2)
 *   --out=<folder or .png>                 else local/<game>/reports/render/<region>/
 *
 * Read-only for the map: it writes PNG files and nothing else.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { DbFile, DbFileType, View, ViewSpec } from '@gaialabs/core';
import { encodePng, greys, paintNumbers, paintSample, paintTiles, scaled, blank, type Colors, type Picture } from '@gaialabs/view';
import type { Project } from '../project.ts';

export interface RenderOptions {
    range?: string;
    codec?: string;
    bpp?: number;
    width?: number;
    palette?: string;
    row?: number;
    scale?: number;
    out?: string;
}

/** Swatches of 8 x 8 pixels, 16 to a row: one row of the picture is one palette row of 4bpp graphics */
export function paintPalette(rgb: Uint8Array, size = 8): Picture {
    const count = rgb.length / 3, out = blank(16 * size, Math.max(1, Math.ceil(count / 16)) * size);
    for (let i = 0; i < count; i++) {
        const left = i % 16 * size, top = Math.floor(i / 16) * size, color = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255];
        for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) out.data.set(color, (y * out.width + x) * 4);
    }
    return out;
}

/** The picture of a view; null for a format of a game's own codec, which only a script with Board can draw */
export function pictureOf(view: View, colors: Colors | null, row: number): Picture | null {
    if (view.format === 'indexed-image') return paintTiles(view, colors ?? greys(view.bpp), () => row);
    if (view.format === 'palette') return paintPalette(view.rgb);
    if (view.format === 'tilemap') return paintNumbers(view);
    if (view.format === 'sample') return paintSample(view);
    return null;
}

const hex = (s: string) => /^(\$|0x)?[0-9A-Fa-f]+$/.test(s) ? parseInt(s.replace(/^(\$|0x)/, ''), 16) : NaN;

/** `{ codec, bpp, width }` of the options over a spec, leaving out what was not given */
function withOptions(spec: ViewSpec | undefined, o: RenderOptions): ViewSpec | undefined {
    const own: Record<string, unknown> = {};
    if (o.bpp !== undefined) own.bpp = o.bpp;
    if (o.width !== undefined) own.width = o.width;
    if (o.codec !== undefined) return { codec: o.codec, ...(o.codec === spec?.codec ? spec : {}), ...own } as ViewSpec;
    return spec ? { ...spec, ...own } as ViewSpec : undefined;
}

export async function runRender(project: Project, names: string[], o: RenderOptions): Promise<boolean> {
    const core = project.core, module = await project.loadDb(), root = core.DbRootUtils.fromGameModule(module);
    const rom = new Uint8Array(readFileSync(project.romPath()));
    const files = new Map(root.files.map(f => [f.name, f] as [string, DbFile]));
    const bytesOf = (file: DbFile, type: DbFileType) => core.readRomFile(rom, file, type, { compression: root.compression, codecs: module.compression });
    const fail = (why: string) => { console.error(why); return false; };

    /** The colors of a palette file, or why not */
    const colorsOf = (name: string, from: string): Colors | string => {
        const file = files.get(name), type = file && root.fileTypes[file.type], spec = file && type && core.viewOf(file, type);
        if (!file || !type) return `: no file ${name} in files.json`;
        if (!spec) return `: ${name} has no view; give it one with "view": {"codec": "bgr555"} in files.json`;
        const view = core.decodeView(bytesOf(file, type), spec, module.codecs);
        return view.format === 'palette' ? { rgb: view.rgb } : `: ${name} is a ${view.format}, not a palette`;
    };
    let colors: Colors | null = null;
    if (o.palette !== undefined) {
        const found = colorsOf(o.palette, '--palette');
        if (typeof found === 'string') return fail(found);
        colors = found;
    }

    const jobs: { name: string; bytes: Uint8Array; spec: ViewSpec | undefined; why: string }[] = [];
    if (o.range !== undefined) {
        const [start, end] = o.range.split('-').map(hex);
        if (!(start >= 0 && end > start && end <= rom.length)) return fail(`--range=${o.range}: give <start>-<end> as ROM file offsets in hex, such as 074000-074800, within ${rom.length.toString(16)}`);
        jobs.push({ name: `range_${o.range.split('-').map(s => s.replace(/^(\$|0x)/, '').toUpperCase().padStart(6, '0')).join('_')}`, bytes: rom.subarray(start, end), spec: withOptions({ codec: 'snes-planar', bpp: 4 } as ViewSpec, o), why: '' });
    }
    for (const name of names) {
        const file = files.get(name), type = file && root.fileTypes[file.type];
        if (!file || !type) return fail(`${name}: no file of that name in files.json. For bytes that no file holds, use --range=<start>-<end>`);
        jobs.push({ name, bytes: bytesOf(file, type), spec: withOptions(core.viewOf(file, type), o), why: `${name} has no view: give --codec and --bpp, or a "view" in files.json` });
    }
    if (!jobs.length) return fail('render: name a file, or give --range=<start>-<end>');

    const single = jobs.length === 1 && o.out?.toLowerCase().endsWith('.png');
    const folder = single ? dirname(o.out!) : o.out ?? join(dirname(dirname(project.extractedDir)), 'reports', 'render', project.region);
    mkdirSync(folder, { recursive: true });
    let ok = true;
    for (const job of jobs) {
        if (!job.spec) { console.error(job.why); ok = false; continue; }
        let view: View;
        try { view = core.decodeView(job.bytes, job.spec, module.codecs); } catch (error) { console.error(`${job.name}: ${(error as Error).message}`); ok = false; continue; }
        // the view's own hint, when the call names no palette: the file says where its colors are
        let own = colors, row = o.row ?? 0, hint = '';
        if (!colors && view.format === 'indexed-image' && view.colors) {
            const found = colorsOf(view.colors.palette, `, "palette" of its view`);
            if (typeof found === 'string') { console.error(found); ok = false; continue; }
            own = found; row = o.row ?? view.colors.row; hint = `, colors of ${view.colors.palette} row ${row}`;
        }
        const picture = pictureOf(view, own, row);
        if (!picture) { console.error(`${job.name}: ${job.spec.codec} gives a ${(view as { format: string }).format}, which render cannot draw. Draw it with Board of @gaialabs/view in a script`); ok = false; continue; }
        const path = single ? o.out! : join(folder, `${job.name}.png`);
        writeFileSync(path, await encodePng(scaled(picture, o.scale ?? 2)));
        const size = view.format === 'indexed-image' ? `${view.tile.count} tiles, ${view.bpp}bpp` : view.format === 'palette' ? `${view.rgb.length / 3} colors` : view.format === 'sample' ? `${view.pcm.length} values, ${(view.pcm.length / view.rate).toFixed(2)} s at ${view.rate} Hz, ${!view.repeats ? 'stops' : view.loopStart === undefined ? 'repeats, but from where is not known' : `repeats from ${view.loopStart}`}` : view.format === 'sprites' ? `${view.drawings.length} drawings` : `${view.width} x ${view.height} cells`;
        console.log(`${job.name}: ${job.spec.codec}, ${size}${view.rest?.length ? `, ${view.rest.length} bytes left over` : ''}${hint} -> ${relative(process.cwd(), path) || path}`);
    }
    return ok;
}
