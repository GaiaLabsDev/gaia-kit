/**
 * `bundles`: what GaiaMesen playthrough mapping bundles (.gmap) of a region add up to, read-only. Per bundle its
 * session, segments and taints; together the code they ran, the moments (segment labels) they saw and the jump tables
 * they read through. `--help-wanted` lists the Code parts of the map that neither a trace nor a bundle ever ran, the
 * largest first: the list a page for players can show as "help wanted". Bundles also name work RAM bytes that behave
 * like a scene variable (`variableCandidates`): summed here over the bundles, with their names from mnemonics.json, they
 * are where a new mapping pack starts.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { normalizeBlocks } from '../blocks/blocks-verify.ts';
import { cleanFlags, jumpTables, readGmap, taintedSegments } from '../lib/gmap.ts';
import type { Gmap } from '../lib/gmap.ts';
import type { Project } from '../project.ts';
import { readTraces } from './trace.ts';

const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** The .gmap files of the given files and folders (a folder: its .gmap files, not those of its subfolders) */
export function bundlePaths(paths: string[]): string[] {
    const found: string[] = [];
    for (const p of paths.map(x => resolve(x))) {
        if (existsSync(p) && statSync(p).isDirectory()) found.push(...readdirSync(p).filter(n => n.endsWith('.gmap')).sort().map(n => join(p, n)));
        else found.push(p);
    }
    return found;
}

export interface HelpWanted { part: string; start: number; end: number; bytes: number }

export interface BundlesReport {
    rom: string;
    bundles: { file: string; session: string; recorder: string; frames: number; segments: number; tainted: number; taints: string[]; codeBytes: number }[];
    skipped: { file: string; why: string }[];
    codeBytes: number;
    moments: { label: string; segments: number; frames: number }[];
    jumpTables: string[];
    variables: { ram: number; hex: string; name: string | null; bundles: number; changes: number; nearLoads: number; share: number; values: number[] }[];
    helpWanted?: HelpWanted[];
}

/** Code parts of the map with no byte that a trace or one of the bundles ran */
export async function helpWanted(project: Project, ran: Uint8Array): Promise<HelpWanted[]> {
    const db = await project.loadDb(), found: HelpWanted[] = [];
    const blocks = normalizeBlocks(db.blocks as any).blocks as Record<string, Record<string, { parts?: Record<string, { start: number; end: number; type: string }> }>>;
    for (const group of Object.values(blocks)) {
        for (const block of Object.values(group)) for (const [name, part] of Object.entries(block.parts ?? {})) {
            if (part.type !== 'Code' || part.end <= part.start) continue;
            let any = false;
            for (let i = part.start; i < part.end && !any; i++) any = ran[i] !== 0;
            if (!any) found.push({ part: name, start: part.start, end: part.end, bytes: part.end - part.start });
        }
    }
    return found.sort((a, b) => b.bytes - a.bytes || a.start - b.start);
}

export async function buildBundlesReport(project: Project, paths: string[], options: { helpWanted?: boolean; includeTainted?: boolean } = {}): Promise<BundlesReport> {
    const rom = readFileSync(project.romPath()), sha1 = createHash('sha1').update(rom).digest('hex');
    const ran = new Uint8Array(rom.length), moments = new Map<string, { segments: number; frames: number }>(), tables = new Set<number>();
    const report: BundlesReport = { rom: sha1, bundles: [], skipped: [], codeBytes: 0, moments: [], jumpTables: [], variables: [] };
    const variables = new Map<number, { bundles: number; changes: number; nearLoads: number; values: Set<number> }>();
    for (const file of bundlePaths(paths)) {
        let gmap: Gmap;
        try { gmap = readGmap(file); } catch (e) { report.skipped.push({ file, why: (e as Error).message }); continue; }
        if (gmap.manifest.rom.sha1 !== sha1) { report.skipped.push({ file, why: `made with another ROM (SHA-1 ${gmap.manifest.rom.sha1})` }); continue; }
        const flags = options.includeTainted ? gmap.flags : cleanFlags(gmap).flags, tainted = taintedSegments(gmap);
        let codeBytes = 0;
        for (let i = 0; i < flags.length; i++) if (flags[i] & 0x01) { codeBytes++; ran[i] = 1; }
        for (const s of gmap.segments) {
            if (!options.includeTainted && tainted.includes(s)) continue;
            const m = moments.get(s.label) ?? { segments: 0, frames: 0 };
            m.segments++; m.frames += s.frames ?? 0;
            moments.set(s.label, m);
        }
        for (const t of jumpTables(gmap, flags)) tables.add(t);
        for (const c of gmap.manifest.variableCandidates ?? []) {
            const v = variables.get(c.ram) ?? { bundles: 0, changes: 0, nearLoads: 0, values: new Set<number>() };
            v.bundles++; v.changes += c.changes; v.nearLoads += c.nearLoads;
            for (const x of c.values ?? []) v.values.add(x);
            variables.set(c.ram, v);
        }
        report.bundles.push({
            file, session: gmap.manifest.session, recorder: gmap.manifest.recorder ?? '', frames: gmap.manifest.frames ?? 0, segments: gmap.segments.length,
            tainted: tainted.length, taints: [...new Set(tainted.flatMap(s => s.taint))].sort(), codeBytes,
        });
    }
    report.codeBytes = ran.reduce((n, b) => n + b, 0);
    report.moments = [...moments].map(([label, m]) => ({ label, ...m })).sort((a, b) => b.frames - a.frames);
    report.jumpTables = [...tables].sort((a, b) => a - b).map(hex);
    if (variables.size) {
        const mnemonics = ((await project.loadDb()) as { mnemonics?: Record<string, string> }).mnemonics ?? {};
        report.variables = [...variables].map(([ram, v]) => ({
            ram, hex: '$' + ram.toString(16).toUpperCase().padStart(4, '0'), name: mnemonics[String(ram)] ?? null, bundles: v.bundles,
            changes: v.changes, nearLoads: v.nearLoads, share: Math.round(v.nearLoads / v.changes * 1000) / 1000, values: [...v.values].sort((a, b) => a - b),
        })).sort((a, b) => b.bundles - a.bundles || b.nearLoads * b.share - a.nearLoads * a.share || a.ram - b.ram);
    }
    if (options.helpWanted) {
        for (const [a, b] of readTraces(project, sha1).executed) ran.fill(1, a, b);
        report.helpWanted = await helpWanted(project, ran);
    }
    return report;
}

export async function runBundles(project: Project, paths: string[], options: { helpWanted?: boolean; includeTainted?: boolean; top?: number; json?: string }): Promise<boolean> {
    const report = await buildBundlesReport(project, paths, options);
    if (options.json) writeFileSync(options.json, JSON.stringify(report, null, 2) + '\n', 'utf-8');
    for (const s of report.skipped) console.error(`Warning: ${s.file} is left out: ${s.why}`);
    for (const b of report.bundles) console.log(`${b.session.slice(0, 8)} ${b.recorder}: ${Math.round(b.frames / 3600)} min, ${b.segments} segment(s)${b.tainted ? `, ${b.tainted} with a taint (${b.taints.join(', ')}) left out` : ''}, ${b.codeBytes} bytes of code`);
    const top = options.top ?? 20;
    console.log(`${report.bundles.length} bundle(s): ${report.codeBytes} bytes of code ran; ${report.moments.length} moment(s); ${report.jumpTables.length} jump table(s)`);
    for (const m of report.moments.slice(0, top)) console.log(`  ${m.label || '(no label)'}: ${m.segments} segment(s), ${Math.round(m.frames / 60)} s`);
    if (report.variables.length) {
        console.log(`Scene variable candidates (work RAM that changed rarely, mostly around loads), in ${report.bundles.length} bundle(s):`);
        for (const v of report.variables.slice(0, top)) console.log(`  ${v.hex}${v.name ? ` ${v.name}` : ''}: in ${v.bundles} bundle(s), ${v.nearLoads} of ${v.changes} changes near a load, values ${v.values.slice(0, 12).join(' ')}${v.values.length > 12 ? ' ...' : ''}`);
    }
    if (report.helpWanted) {
        const bytes = report.helpWanted.reduce((n, h) => n + h.bytes, 0);
        console.log(`Help wanted: ${report.helpWanted.length} Code part(s), ${bytes} bytes, that no trace and no bundle ran${report.helpWanted.length > top ? ` (the ${top} largest)` : ''}`);
        for (const h of report.helpWanted.slice(0, top)) console.log(`  ${h.part} ${hex(h.start)}-${hex(h.end)}: ${h.bytes} bytes`);
    }
    if (options.json) console.log(`Wrote ${options.json}`);
    return report.skipped.length === 0 || report.bundles.length > 0;
}
