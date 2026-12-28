/**
 * `trace`: what an emulator ran, from a Mesen2 code/data log, as ranges of the ROM. The log itself has a byte for every
 * byte of the ROM and stays local; the ranges can go into the repository and are evidence for the accuracy of a map.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { readLog } from '../census/census.ts';
import { describeGmap, taintedSegments } from '../lib/gmap.ts';
import type { Project } from '../project.ts';

export interface TraceFile {
    format: 1;
    game: string;
    region: string;
    /** YYYY-MM-DD */
    date: string;
    /** SHA-1 of the ROM that ran */
    rom: string;
    /** What was played, in a few words */
    what: string;
    /** [first byte, byte after the last one] of code that ran */
    executed: [number, number][];
    /** The same for bytes the log marks as read as data. Written since 2026-12-27; an older trace says nothing about reads */
    read?: [number, number][];
    /**
     * File offsets that the log marks as an entry point (flag 0x08): a call or an interrupt entered the code there.
     * Written since 2026-12-28; an older trace says nothing about entries
     */
    entered?: number[];
}

/** The ranges in which every flag byte has the code bit */
export const executedRanges = (flags: Uint8Array): [number, number][] => flagRanges(flags, 0x01);
/** The ranges in which every flag byte has the data bit: read by the CPU (or by DMA, where Mesen logs it) */
export const readRanges = (flags: Uint8Array): [number, number][] => flagRanges(flags, 0x02);
/** The offsets with the entry point bit (0x08): Mesen2 sets it where a JSR, a JSL or an interrupt entered code */
export const enteredOffsets = (flags: Uint8Array): number[] => { const out: number[] = []; for (let at = 0; at < flags.length; at++) if (flags[at] & 0x08) out.push(at); return out; };

function flagRanges(flags: Uint8Array, bit: number): [number, number][] {
    const ranges: [number, number][] = [];
    for (let at = 0, from = -1; at <= flags.length; at++) {
        const ran = at < flags.length && (flags[at] & bit) !== 0;
        if (ran && from < 0) from = at;
        if (!ran && from >= 0) { ranges.push([from, at]); from = -1; }
    }
    return ranges;
}

/** metrics/<game>/traces of the repository; the files of a region begin with its name */
export const tracesDir = (project: Project): string | null => project.game === null ? null : join(project.root, 'metrics', project.game.id, 'traces');

/** The trace files of a folder, by file name, of every region and ROM */
export function traceFiles(dir: string | null): Map<string, TraceFile> {
    const traces = new Map<string, TraceFile>();
    if (dir !== null && existsSync(dir)) for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith('.json')) continue;
        const trace = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as TraceFile;
        if (trace.format !== 1) throw new Error(`${join(dir, name)}: format ${trace.format} is not known`);
        traces.set(name, trace);
    }
    return traces;
}

/**
 * The executed ranges of all traces of a region, and each trace that has `read` ranges with its own executed and read
 * ranges. A trace of another ROM is left out: its offsets mean something else.
 */
export function readTraces(project: Project, sha1: string, dir = tracesDir(project)): { files: string[]; executed: [number, number][]; reads: TraceReads[]; runs: TraceRun[] } {
    const files: string[] = [], executed: [number, number][] = [], reads: TraceReads[] = [], runs: TraceRun[] = [];
    for (const [name, trace] of traceFiles(dir)) {
        if (trace.region !== project.region) continue;
        if (trace.rom !== sha1) { console.error(`Warning: ${join(dir!, name)} is left out: it was made with another ROM (SHA-1 ${trace.rom}). Remove it, or make it again with the ROM of ${project.region}`); continue; }
        files.push(name);
        executed.push(...trace.executed);
        runs.push({ name, executed: trace.executed, ...(Array.isArray(trace.entered) ? { entered: trace.entered } : {}) });
        if (Array.isArray(trace.read)) reads.push({ name, executed: trace.executed, read: trace.read });
    }
    return { files, executed, reads, runs };
}

/** What one trace ran, and where it entered code when it records that */
export interface TraceRun { name: string; executed: readonly (readonly [number, number])[]; entered?: readonly number[] }

/** A trace with its read ranges, for `metrics`: ranges are [first byte, byte after the last one] */
export interface TraceReads { name: string; executed: readonly (readonly [number, number])[]; read: readonly (readonly [number, number])[] }

export function runTrace(project: Project, cdlPath: string, options: { what?: string; name?: string; out?: string; date?: string; unchecked?: boolean }): boolean {
    if (project.game === null) { console.error('Error: traces belong to a game folder (--game=<id>)'); return false; }
    const { flags, crc: sum, gmap } = readLog(cdlPath);
    const what = options.what?.trim() || (gmap ? describeGmap(gmap) : '');
    if (!what) { console.error('Error: say what was played: --what="title screen and the first town"'); return false; }
    const rom = readFileSync(project.romPath());
    if (flags.length !== rom.length) { console.error(`Error: the log has ${flags.length} bytes, the ROM ${rom.length}: it is the log of another ROM`); return false; }
    if (gmap && gmap.manifest.rom.sha1 !== createHash('sha1').update(rom).digest('hex')) { console.error(`Error: the bundle was made with another ROM (SHA-1 ${gmap.manifest.rom.sha1})`); return false; }
    if (sum !== 0 && sum !== crc32(rom) >>> 0) { console.error('Error: the log was made with another ROM (its CRC differs), for example a patched one or a normal rebuild, where code lies elsewhere'); return false; }
    if (sum === 0 && !options.unchecked) { console.error('Error: the log does not say which ROM it was made with (its CRC is 0). When you know that it was the original ROM, pass --unchecked'); return false; }
    const name = (options.name ?? basename(cdlPath).replace(/\.\w+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const trace: TraceFile = {
        format: 1, game: project.game.id, region: project.region, date: options.date ?? new Date().toISOString().slice(0, 10),
        rom: createHash('sha1').update(rom).digest('hex'), what, executed: executedRanges(flags), read: readRanges(flags), entered: enteredOffsets(flags),
    };
    const path = options.out ? resolve(options.out) : join(tracesDir(project)!, `${project.region}-${name}.json`);
    mkdirSync(dirname(path), { recursive: true });
    const { executed, read = [], entered = [], ...head } = trace, list = (ranges: [number, number][]) => ranges.map(r => `    [${r.join(', ')}]`).join(',\n');
    const rows: string[] = [];
    for (let i = 0; i < entered.length; i += 16) rows.push(`    ${entered.slice(i, i + 16).join(', ')}`);
    writeFileSync(path, `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "executed": [\n${list(executed)}\n  ],\n  "read": [\n${list(read)}\n  ],\n  "entered": [\n${rows.join(',\n')}\n  ]\n}\n`, 'utf-8');
    const total = (ranges: [number, number][]) => ranges.reduce((n, [a, b]) => n + b - a, 0);
    if (gmap) { const t = taintedSegments(gmap); if (t.length) console.log(`Left out what ${t.length} of ${gmap.segments.length} segment(s) with a taint (${[...new Set(t.flatMap(x => x.taint))].join(', ')}) reached first`); }
    console.log(`${total(executed)} bytes ran, in ${executed.length} range(s); ${total(read)} bytes were read as data, in ${read.length} range(s); code was entered at ${entered.length} place(s)\nWrote ${path}`);
    return true;
}
