/**
 * Two checks of `audit --sanity` for User's rules that assets are files with a built-in file type (core guide 10,
 * "Types"), and that tables code reads (pointers, offsets, struct records, numbers) stay asm in blocks so that
 * patches can override them (core guide 07):
 *
 * - `file-types`: file types whose `type` is not built in, or is `Binary` while their view codec or their name says
 *   what the data is, or contradicts what their view codec reads.
 * - `asset-parts`: data parts of blocks.json of a plain type (Byte, Word, Binary) whose name says graphics, tile map,
 *   palette or sound data. A part typed with a struct is left out: data a struct can express stays asm (User,
 *   2026-12-27, iog-F7).
 *
 * Both guess from names, so they are `read` checks, and they are kept narrow: a name counts only by whole words
 * (`PaletteAnimStep` is palette, `pad_profile` is not filler), and a word that marks an index into such data
 * (ref, pointer, id, index, table, list, load, slot, vram, offset, track, script, ...) takes the part out: this check
 * looks for asset data, and such a name says the part is a table about other data. User's rule: tables (pointers,
 * offsets, struct records, numbers that code reads) stay asm in blocks so that patches can override them; only asset
 * data becomes a file. A table whose name says asset (`icon_palettes` that holds palette numbers) is listed until it
 * is named for what it holds (`icon_palette_numbers`).
 * Parts under 16 bytes are left out.
 */
import type { SanityCheck, SanityHit, SanityPart } from './sanity.ts';

export interface FileTypeEntry { type?: string; view?: unknown; struct?: string }

/** Words of a name: `PaletteAnimStep`, `sprite-set`, `SpcDriverBlock`, `palettes_026BE8` */
export function words(name: string): string[] {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Core's BinType (core guide 10, "Types"); kept here so that this check runs with a core from before Filler, SoundProgram and Input */
const BUILT_IN_FILE_TYPES = ['Bitmap', 'Tilemap', 'Tileset', 'Palette', 'Sound', 'Music', 'SoundProgram', 'Meta17', 'Spritemap', 'Input', 'Filler', 'Assembly', 'Patch', 'Transform', 'Binary'];

const has = (w: string[], ...any: string[]) => any.some(a => w.includes(a));

/** Words that say a name is about an index into data, not the data itself */
const INDEX_WORDS = ['ref', 'refs', 'ptr', 'ptrs', 'pointer', 'pointers', 'id', 'ids', 'index', 'indices', 'table', 'tables', 'list', 'lists',
    'load', 'loads', 'upload', 'uploads', 'slot', 'slots', 'vram', 'dma', 'address', 'addresses', 'offset', 'offsets', 'count', 'size', 'sizes', 'bank', 'directory', 'dir', 'entry', 'entries',
    'track', 'tracks', 'script', 'scripts', 'number', 'numbers', 'num', 'nums'];
/** Of those, the words that take a part out by its own name also when its struct says asset: a table of pointers to such data */
const POINTER_WORDS = ['ref', 'refs', 'ptr', 'ptrs', 'pointer', 'pointers', 'id', 'ids', 'index', 'indices', 'vram', 'dma', 'address', 'addresses', 'offset', 'offsets', 'script', 'scripts'];
/** Smaller parts are left out: a palette line is 16 bytes, and a few bytes are mostly a value code sets */
const MIN_PART = 16;

/** The built-in type a name says, or undefined. `strict`: only words that name the data itself, for parts of blocks.json */
export function typeOfName(name: string, strict: boolean): string | undefined {
    const w = words(name);
    if (has(w, 'spc', 'apu') || has(w, 'driver') && (strict || has(w, 'sound', 'audio', 'music'))) return 'SoundProgram';
    if (has(w, 'filler', 'padding')) return 'Filler';
    if (!strict && (has(w, 'input', 'inputs', 'joypad', 'replay', 'replays') || has(w, 'demo') && has(w, 'pad', 'key', 'keys', 'button', 'buttons'))) return 'Input';
    if (has(w, 'palette', 'palettes', 'pal', 'cgram', 'color', 'colors', 'colour', 'colours')) return 'Palette';
    if (has(w, 'spritemap', 'spritemaps', 'oam') || has(w, 'sprite', 'sprites') && has(w, 'set', 'sets', 'frame', 'frames', 'layout', 'layouts', 'map', 'maps', 'piece', 'pieces')) return 'Spritemap';
    if (has(w, 'song', 'songs', 'music', 'bgm') || !strict && has(w, 'sequence', 'sequences')) return 'Music';
    if (has(w, 'sample', 'samples', 'brr', 'sfx') || !strict && has(w, 'sound', 'audio')) return 'Sound';
    if (has(w, 'metatile', 'metatiles', 'tileset', 'tilesets', 'chipset') || !strict && has(w, 'blocks')) return 'Tileset';
    if (has(w, 'tilemap', 'tilemaps') || !strict && has(w, 'map', 'maps', 'layer', 'room', 'world', 'stream')) return 'Tilemap';
    if (has(w, 'gfx', 'graphics', 'bitmap', 'font', 'chr') || !strict && has(w, 'tile', 'tiles', 'sprite', 'sprites')) return 'Bitmap';
    return undefined;
}

/** The built-in type a view says, or undefined when the codec is a game's own or reads more than one kind */
export function typeOfView(view: unknown): string | undefined {
    if (!view || typeof view !== 'object') return undefined;
    const { codec, block } = view as { codec?: string; block?: unknown };
    switch (codec) {
        case 'snes-planar': case 'mode7-tiles': return 'Bitmap';
        case 'bgr555': return 'Palette';
        case 'room-map': case 'mode7-map': return 'Tilemap';
        case 'metatiles': return 'Tileset';
        case 'snes-brr': return 'Sound';
        case 'sprite-frames': return 'Spritemap';
        case 'snes-tilemap': return block ? 'Tileset' : 'Tilemap';
        default: return undefined;
    }
}

/** Codecs whose type is certain: a file type of another type contradicts them */
const CERTAIN_CODECS = new Set(['snes-planar', 'mode7-tiles', 'bgr555', 'room-map', 'mode7-map', 'metatiles', 'snes-brr', 'sprite-frames']);

export function fileTypeHits(fileTypes: Readonly<Record<string, FileTypeEntry>>): SanityHit[] {
    const hits: SanityHit[] = [];
    for (const [name, t] of Object.entries(fileTypes)) {
        const type = String(t.type), byView = typeOfView(t.view), codec = (t.view as { codec?: string } | undefined)?.codec;
        if (['Assembly', 'Patch', 'Transform'].includes(type)) continue;
        if (!BUILT_IN_FILE_TYPES.includes(type) || type === 'Binary') {
            const want = byView ?? typeOfName(name, false);
            const why = byView ? `its view (${codec}) reads ${want} data` : want ? `its name says ${want}` : 'not a built-in type';
            if (want || type !== 'Binary') hits.push({ at: -1, label: name, text: `type ${type}: use ${want ?? 'Binary'} (${why})` });
        } else if (byView && codec && CERTAIN_CODECS.has(codec) && byView !== type) {
            hits.push({ at: -1, label: name, text: `type ${type}, but its view (${codec}) reads ${byView} data: use ${byView}` });
        }
    }
    return hits;
}

const VALUE_TYPE = /^(?:Byte|Word|Binary|Unknown)(?:\[[0-9A-Fa-f]+\]|\([0-9A-Fa-f]+\))?$/;

/** The struct a part type is made of: `&PaletteAnimStep` -> PaletteAnimStep, `sprite-set[4]` -> sprite-set */
const baseOf = (type: string) => type.replace(/^[~&@]+/, '').replace(/!$/, '').replace(/\$\*?[0-9A-Fa-f$]*$/, '').replace(/[[(].*$/, '');

export function assetPartHits(parts: readonly SanityPart[], structs: Readonly<Record<string, unknown>>): SanityHit[] {
    const hits: SanityHit[] = [];
    for (const p of parts) {
        if (p.end - p.start < MIN_PART || has(words(p.name), ...POINTER_WORDS)) continue;
        const base = baseOf(p.type);
        let want: string | undefined, by: string;
        // A part typed with a struct of structs.json stays asm (User, 2026-12-27, iog-F7): data that a struct can
        // express (uncompressed sprite sets, palette bundles, struct records) stays a typed part of its block, so that
        // patches can override it group by group
        if (Object.hasOwn(structs, base)) continue;
        if (VALUE_TYPE.test(p.type)) {
            const w = words(p.name);
            if (has(w, ...INDEX_WORDS)) continue;
            want = typeOfName(p.name, true); by = `name, ${p.type}`;
        } else continue;
        if (want) hits.push({ at: p.start, label: p.name, text: `${p.end - p.start} bytes, ${want} data by its ${by}` });
    }
    return hits;
}

/** The two checks, for mapSanity */
export function assetChecks(parts: readonly SanityPart[], structs: Readonly<Record<string, unknown>>, fileTypes: Readonly<Record<string, FileTypeEntry>> | undefined): SanityCheck[] {
    return [
        { id: 'file-types', level: 'read', what: 'file type(s) without the built-in type their view or name says', hits: fileTypeHits(fileTypes ?? {}),
            why: 'The ROM explorer and the metrics sort, show and count files by `type`: a Binary type shows tiles, maps or sound as hex. The type changes no byte.',
            fix: 'Set the built-in type (core guide 10, "Types") with `json`: { "file": "fileTypes", "path": ["<name>", "type"], "set": "<type>" }. A guess from the name that is wrong: leave it Binary and say in the note what it is.' },
        { id: 'asset-parts', level: 'read', what: 'plain data part(s) in blocks.json whose name says graphics, map, palette or sound data', hits: assetPartHits(parts, structs),
            why: 'User\'s rule: blocks describe code and text. Assets are files with a file type, so a program can show and edit them (core guide 07 and 10).',
            fix: 'Read the part. Asset data (the graphics, tile map, palette or sound itself): make it a file with `to-file` of `blocks`, of a file type with the built-in type of the data. A table that code reads (pointers, offsets, struct records, numbers such as palette numbers or ids), and data a struct can express (uncompressed sprite sets, palette bundles), stays in the block, typed with its struct, so that patches can override it: rename it for what it holds (`icon_palette_numbers`, `enemy_palette_ids`), and it leaves this list. A part note does not take a part off this list.' },
    ];
}

/** The parts of a blocks.json tree, as the sanity checks read them (a block without `parts` is its own only part) */
export function partsOfBlocks(blocks: Readonly<Record<string, Readonly<Record<string, any>>>>): SanityPart[] {
    const parts: SanityPart[] = [];
    for (const members of Object.values(blocks ?? {})) for (const [block, b] of Object.entries<any>(members ?? {})) {
        for (const [name, p] of Object.entries<any>(b?.parts ?? { [block]: b })) if (typeof p?.start === 'number' && typeof p?.end === 'number') parts.push({ name, block, start: p.start, end: p.end, type: p.type ?? 'Code' });
    }
    return parts;
}

/**
 * One warning per part that a change puts on the asset-parts list (rs1-F5): listed after and not before, by its start.
 * The same rule as `audit --sanity`, so that a dry run of `names` or `blocks` says it before the commit does.
 */
export function newAssetPartWarnings(before: readonly SanityPart[], after: readonly SanityPart[], structsBefore: Readonly<Record<string, unknown>>, structsAfter: Readonly<Record<string, unknown>>): string[] {
    const was = new Set(assetPartHits(before, structsBefore).map(h => h.at));
    return assetPartHits(after, structsAfter).filter(h => !was.has(h.at)).map(h =>
        `${h.label} goes on the asset-parts list of audit --sanity (${h.text}). A table that code reads: name it (or its struct) for what it holds, such as icon_palette_numbers, and it stays off the list; asset data: make it a file (blocks to-file)`);
}
