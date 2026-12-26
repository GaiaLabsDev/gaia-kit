/**
 * `trace`: what an emulator ran, from a Mesen2 code/data log, as ranges of the ROM. The log itself has a byte for every
 * byte of the ROM and stays local; the ranges can go into the repository and are evidence for the accuracy of a map.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { readCdl } from '../census/census.ts';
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
}

/** The ranges in which every flag byte has the code bit */
export function executedRanges(flags: Uint8Array): [number, number][] {
    const ranges: [number, number][] = [];
    for (let at = 0, from = -1; at <= flags.length; at++) {
        const ran = at < flags.length && (flags[at] & 1) !== 0;
        if (ran && from < 0) from = at;
        if (!ran && from >= 0) { ranges.push([from, at]); from = -1; }
    }
    return ranges;
}

/** metrics/<game>/traces of the repository; the files of a region begin with its name */
export const tracesDir = (project: Project): string | null => project.game === null ? null : join(project.root, 'metrics', project.game.id, 'traces');

/** The executed ranges of all traces of a region. A trace of another ROM is left out: its offsets mean something else. */
export function readTraces(project: Project, sha1: string, dir = tracesDir(project)): { files: string[]; executed: [number, number][] } {
    const files: string[] = [], executed: [number, number][] = [];
    if (dir !== null && existsSync(dir)) for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith('.json')) continue;
        const trace = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as TraceFile;
        if (trace.region !== project.region) continue;
        if (trace.format !== 1) throw new Error(`${join(dir, name)}: format ${trace.format} is not known`);
        if (trace.rom !== sha1) { console.error(`Warning: ${join(dir, name)} is left out: it was made with another ROM (SHA-1 ${trace.rom}). Remove it, or make it again with the ROM of ${project.region}`); continue; }
        files.push(name);
        executed.push(...trace.executed);
    }
    return { files, executed };
}

export function runTrace(project: Project, cdlPath: string, options: { what?: string; name?: string; out?: string; date?: string; unchecked?: boolean }): boolean {
    if (project.game === null) { console.error('Error: traces belong to a game folder (--game=<id>)'); return false; }
    if (!options.what?.trim()) { console.error('Error: say what was played: --what="title screen and the first town"'); return false; }
    const rom = readFileSync(project.romPath()), flags = readCdl(cdlPath);
    if (flags.length !== rom.length) { console.error(`Error: the log has ${flags.length} bytes, the ROM ${rom.length}: it is the log of another ROM`); return false; }
    const sum = readFileSync(cdlPath).readUInt32LE(5);
    if (sum !== 0 && sum !== crc32(rom) >>> 0) { console.error('Error: the log was made with another ROM (its CRC differs), for example a patched one or a normal rebuild, where code lies elsewhere'); return false; }
    if (sum === 0 && !options.unchecked) { console.error('Error: the log does not say which ROM it was made with (its CRC is 0). When you know that it was the original ROM, pass --unchecked'); return false; }
    const name = (options.name ?? basename(cdlPath).replace(/\.\w+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const trace: TraceFile = {
        format: 1, game: project.game.id, region: project.region, date: options.date ?? new Date().toISOString().slice(0, 10),
        rom: createHash('sha1').update(rom).digest('hex'), what: options.what.trim(), executed: executedRanges(flags),
    };
    const path = options.out ? resolve(options.out) : join(tracesDir(project)!, `${project.region}-${name}.json`);
    mkdirSync(dirname(path), { recursive: true });
    const { executed, ...head } = trace;
    writeFileSync(path, `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "executed": [\n${executed.map(r => `    [${r.join(', ')}]`).join(',\n')}\n  ]\n}\n`, 'utf-8');
    console.log(`${executed.reduce((n, [a, b]) => n + b - a, 0)} bytes ran, in ${executed.length} range(s)\nWrote ${path}`);
    return true;
}
