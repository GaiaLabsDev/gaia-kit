/**
 * Files that are probably several things in one range ("lumps"): their bytes count as not verified (metrics.ts).
 *
 * A packed file proves its own end: its codec stops there (files.ts). A file that is stored as it is proves nothing: one
 * pointer to its start verifies every byte up to wherever the map says it ends. Two signs say that such a range holds more
 * than its type says:
 * - **palette**: a file that reads as `Palette` and is longer than all the colours the console has (256 colours, 512 bytes).
 *   It is a table of palettes. Cut it, or say how many colours one palette has with `"colors"` in its `bgr555` view.
 * - **inner**: references land inside the file, after its start (`file+N`, or a label there). What they point at is a thing
 *   of its own (inner-refs.ts tells fields from labels the same way for raw blocks). A verified review of the file settles it
 *   (metrics.ts): code may take slices of one sheet.
 */
import type { AsmTree } from '../lib/asm-index.ts';
import { DISPUTED, NOTHING } from './evidence.ts';
import { innerReferences } from './inner-refs.ts';
import { isFiller, isRawType } from './map.ts';
import type { RawBlock, RomMap } from './map.ts';

/** Bytes of all colours of the console: a longer palette file is no single palette */
export const PALETTE_MAX = 512;
/** The longest list of lumps in a report */
export const LUMPS_MAX = 50;

export interface FileLump {
    name: string; at: number; bytes: number; type: string;
    why: 'palette' | 'inner';
    /** `inner`: references that land inside, the distinct offsets, and the distance most of them have */
    refs?: number; offsets?: number; stride?: number | null;
}

interface FileTypeInfo { type?: unknown; compressed?: unknown; view?: { codec?: unknown; colors?: unknown } | null }

/** @param files files.json of the module, @param fileTypes fileTypes.json with what a region takes over */
export function fileLumps(tree: AsmTree, map: RomMap, offsets: ReadonlyMap<string, number>, files: Record<string, Record<string, Record<string, any>>>, fileTypes: Record<string, FileTypeInfo>): FileLump[] {
    const stored: (RawBlock & { reads: string; table: boolean })[] = [];
    for (const scenes of Object.values(files ?? {})) for (const list of Object.values(scenes ?? {})) for (const [name, f] of Object.entries<any>(list ?? {})) {
        const t = fileTypes[String(f.type)] ?? {}, reads = String(t.type ?? f.type);
        if (f.compressed ?? t.compressed) continue;   // the codec proves the end
        if (isRawType(reads) || isFiller(reads) || isFiller(String(f.type))) continue;   // counted elsewhere: opaque files, filler
        const colors = (f.view ?? t.view)?.colors;
        stored.push({ name, at: f.start, bytes: f.end - f.start, type: String(f.type), kind: 'file', reads, table: Number.isInteger(colors) && colors > 0 });
    }
    const lumps: FileLump[] = stored.filter(f => /^Palette(?![\w-])/.test(f.reads) && f.bytes > PALETTE_MAX && !f.table).map(({ name, at, bytes, type }) => ({ name, at, bytes, type, why: 'palette' as const }));
    const named = new Set(lumps.map(l => l.name)), withFiles = new Map(offsets);
    for (const f of stored) if (!withFiles.has(f.name)) withFiles.set(f.name, f.at);
    // a table of palettes is read by entry: `+N` is expected there. Only names the map gives count: a file holds no labels of the asm
    for (const b of innerReferences(tree, map, withFiles, stored.filter(f => !named.has(f.name) && !f.table), false)) lumps.push({ name: b.name, at: b.at, bytes: b.bytes, type: b.type, why: 'inner', refs: b.refs, offsets: b.offsets, stride: b.stride });
    return lumps.sort((a, b) => b.bytes - a.bytes || a.at - b.at);
}

/** Takes back what verified the bytes of each lump, also a twin; a dispute stays. @param state the evidence of each byte, changed in place */
export function unverifyLumps(state: Uint8Array | number[], lumps: readonly Pick<FileLump, 'at' | 'bytes'>[]): void {
    for (const l of lumps) for (let at = l.at; at < l.at + l.bytes; at++) if (state[at] !== DISPUTED) state[at] = NOTHING;
}

export const lumpLine = (l: FileLump): string => l.why === 'palette'
    ? `longer than the ${PALETTE_MAX} bytes of all colours: a table of palettes. Cut it, or give its view "colors": <colours of one palette>`
    : `${l.refs} reference(s) land inside at ${l.offsets} place(s)${l.stride ? `, mostly ${l.stride} bytes apart` : ''}: what they point at is a file of its own. Cut it there, or review it when code takes slices of one file`;
