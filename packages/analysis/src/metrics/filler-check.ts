/**
 * Filler with more than one byte value that a trace shows nobody uses (terranigma-F3). Such filler counts as Binary: its
 * bytes alone do not show that it is padding. It counts as mapped once its note says how it was checked, in a fixed form
 * that this file checks against the traces themselves, never against the words alone:
 *
 *     Checked filler: eu-warp-play.json, eu-boot-newgame.json. <what else was looked at, in words>
 *
 * - The note is the part note of the part or file, or, as for Documented, the block note of a file or of a block of one part.
 * - After `Checked filler:` it names one or more trace files of metrics/<game>/traces (or of `--traces=<dir>`) by file name.
 * - Each named trace is of this region and of this ROM (its SHA-1), and has `read` ranges: `npm run trace` writes them
 *   since 2026-12-27. A trace without them only knows what ran, not what was read.
 * - No trace of this region and ROM, named or not, ran code in it or read any of its bytes.
 *
 * Anything else, a search of the code included, may stand in the note too, but it counts nothing on its own.
 */
import type { MapEntry, RomMap } from './map.ts';
import type { TraceFile } from './trace.ts';

export const FILLER_MARK = 'Checked filler:';

export interface FillerCheck {
    name: string;
    /** Its own bytes: those no other entry inside it claims */
    bytes: number;
    /** It counts as mapped */
    counted: boolean;
    /** The traces its note names */
    traces: string[];
    /** Why it counts, or why not */
    why: string;
}

export interface FillerCheckInput {
    map: RomMap;
    /** Filler entries with more than one byte value (`mixedFillers`) */
    mixed: readonly string[];
    noteOf: (entry: MapEntry) => string | undefined;
    /** The trace files of the folder, by file name, of every region and ROM */
    traces: ReadonlyMap<string, TraceFile>;
    region: string;
    sha1: string;
}

const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** The ranges of an entry's own bytes */
function ownRanges(map: RomMap, index: number): [number, number][] {
    const out: [number, number][] = [];
    for (const [s, t] of map.entries[index].ranges) for (let at = s, from = -1; at <= t; at++) {
        const mine = at < t && map.owner[at] === index + 1;
        if (mine && from < 0) from = at;
        if (!mine && from >= 0) { out.push([from, at]); from = -1; }
    }
    return out;
}

/** The first byte of `ranges` that lies in `own`, or -1 */
function firstIn(ranges: readonly [number, number][] | undefined, own: readonly [number, number][]): number {
    let first = -1;
    for (const [a, b] of ranges ?? []) for (const [s, t] of own) {
        const from = Math.max(a, s);
        if (from < Math.min(b, t) && (first < 0 || from < first)) first = from;
    }
    return first;
}

/** The trace files a note names after the mark, or null when it has no mark */
export function namedTraces(note: string | undefined): string[] | null {
    const at = note?.indexOf(FILLER_MARK) ?? -1;
    if (at < 0) return null;
    return [...new Set(note!.slice(at + FILLER_MARK.length).match(/[A-Za-z0-9][\w.-]*\.json\b/g) ?? [])];
}

export function checkFillers({ map, mixed, noteOf, traces, region, sha1 }: FillerCheckInput): FillerCheck[] {
    const usable = [...traces].filter(([, t]) => t.region === region && t.rom === sha1);
    const result: FillerCheck[] = [];
    for (const name of mixed) {
        const index = map.entries.findIndex(e => e.name === name && e.source !== 'types' && /^[&@*^~]*Filler(?![\w-])/.test(e.type));
        if (index < 0) continue;
        const own = ownRanges(map, index), bytes = own.reduce((n, [s, t]) => n + t - s, 0);
        const named = namedTraces(noteOf(map.entries[index]));
        if (named === null) { result.push({ name, bytes, counted: false, traces: [], why: `no note with "${FILLER_MARK} <trace>.json ..."` }); continue; }
        const problems: string[] = [];
        if (!named.length) problems.push(`"${FILLER_MARK}" names no trace file (metrics/<game>/traces/${region}-<name>.json)`);
        for (const file of named) {
            const t = traces.get(file);
            if (!t) problems.push(`${file}: no such trace`);
            else if (t.region !== region) problems.push(`${file} is a trace of ${t.region}`);
            else if (t.rom !== sha1) problems.push(`${file} was made with another ROM`);
            else if (!Array.isArray(t.read)) problems.push(`${file} has no read ranges: make it again from its log with npm run trace`);
        }
        // nothing that ran may have used it, whether the note names that trace or not
        for (const [file, t] of usable) {
            const ran = firstIn(t.executed, own), read = firstIn(t.read, own);
            if (ran >= 0) problems.push(`${file} ran code in it at ${hex(ran)}`);
            if (read >= 0) problems.push(`${file} read it at ${hex(read)}`);
        }
        result.push(problems.length
            ? { name, bytes, counted: false, traces: named, why: problems.join('; ') }
            : { name, bytes, counted: true, traces: named, why: `no run and no read in ${named.join(', ')}` });
    }
    return result;
}
