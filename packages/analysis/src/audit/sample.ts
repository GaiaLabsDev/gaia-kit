/**
 * `audit --sample=<seed>`: a seeded draw of units to read, by strata (blazer-R13; the auditor's `audit-sample.ts`).
 * Code and data apart, own names apart from generated ones, and text. Within a stratum the draw is weighted by lines,
 * so long units come up as often as their share of the text. The same seed on the same extract draws the same units;
 * write the seed into the report so that another reader can draw them again.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractFiles, readingKind, UNIT_HEAD } from './reading.ts';
import type { ReadingKind } from './reading.ts';

export interface SampleUnit { file: string; label: string; kind: ReadingKind; start: number; end: number; lines: number; generated: boolean; note: boolean }
export interface SampleStratum { name: string; pool: number; withNote: number; drawn: SampleUnit[] }
export interface SampleReport { seed: number; units: number; strata: SampleStratum[]; coldRead: string[] }

/** A generated name: a lower-case word and an address */
const GENERATED = /^[a-z][a-z0-9_]*_[0-9A-F]{6}$/;
/** How many units each stratum draws */
export const SAMPLE_STRATA: ReadonlyArray<[string, (u: SampleUnit) => boolean, number]> = [
    ['code, own name', u => u.kind === 'code' && !u.generated, 20],
    ['code, generated name', u => u.kind === 'code' && u.generated, 4],
    ['data, own name', u => u.kind === 'data' && !u.generated, 4],
    ['data, generated name', u => u.kind === 'data' && u.generated, 5],
    ['text', u => u.kind === 'text', 6],
];
/** Lines of a unit that the sheet shows */
const SHEET_LINES = 100;

/** mulberry32: the same numbers for the same seed, on every machine */
function rng(a: number) {
    return () => {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Every unit of an extract, with where its note starts and where its body ends */
export function sampleUnits(root: string): SampleUnit[] {
    const units: SampleUnit[] = [];
    for (const { path, rel } of extractFiles(root)) {
        const lines = readFileSync(path, 'utf8').split(/\r?\n/);
        const heads: number[] = [];
        lines.forEach((l, i) => { if (UNIT_HEAD.test(l)) heads.push(i); });
        heads.forEach((h, n) => {
            const m = UNIT_HEAD.exec(lines[h])!;
            // the note: comment lines right above the label, back to the separator
            let s = h;
            while (s > 0 && (lines[s - 1].startsWith(';') || lines[s - 1].trim() === '')) s--;
            const note = lines.slice(s, h).some(l => l.startsWith(';'));
            let e = n + 1 < heads.length ? heads[n + 1] : lines.length;
            while (e > h + 1 && (lines[e - 1].startsWith(';') || lines[e - 1].trim() === '' || lines[e - 1].startsWith('---'))) e--;
            units.push({ file: rel, label: m[1], kind: readingKind(m[2]), start: s + 1, end: e, lines: e - h, generated: GENERATED.test(m[1]), note });
        });
    }
    return units;
}

export function drawSample(root: string, seed: number): SampleReport {
    const units = sampleUnits(root), rand = rng(seed);
    const draw = <T extends { lines?: number }>(pool: T[], n: number): T[] => {
        const p = [...pool], got: T[] = [];
        while (got.length < n && p.length) {
            let t = rand() * p.reduce((a, u) => a + (u.lines || 1), 0), i = 0;
            while (i < p.length - 1 && (t -= (p[i].lines || 1)) > 0) i++;
            got.push(p.splice(i, 1)[0]);
        }
        return got;
    };
    const strata = SAMPLE_STRATA.map(([name, keep, n]) => {
        const pool = units.filter(keep);
        return { name, pool: pool.length, withNote: pool.filter(u => u.note).length, drawn: draw(pool, n) };
    });
    const coldRead = draw(extractFiles(root).map(f => ({ file: f.rel } as { file: string; lines?: number })), 3).map(f => f.file);
    return { seed, units: units.length, strata, coldRead };
}

export function printSample(r: SampleReport, region: string): string[] {
    const out = [`# Sample of ${region}, seed ${r.seed}`, '', `${r.units} units in the extract.`, ''];
    for (const s of r.strata) {
        out.push(`## ${s.name}: ${s.drawn.length} of ${s.pool} (${s.withNote} with a note)`, '');
        for (const u of s.drawn) out.push(`- ${u.label} (${u.file}:${u.start}, ${u.lines} lines${u.note ? '' : ', no note'})`);
        out.push('');
    }
    out.push('## Cold read: three files', '', ...r.coldRead.map(f => `- ${f}`));
    return out;
}

/** The text of every drawn unit with its note, for reading: what `--sheet=<path>` writes */
export function sampleSheet(r: SampleReport, root: string): string[] {
    const sheet: string[] = [];
    for (const s of r.strata) for (const u of s.drawn) {
        const lines = readFileSync(join(root, u.file), 'utf8').split(/\r?\n/), size = u.end - u.start + 1;
        sheet.push(`######## [${s.name}] ${u.label}  ${u.file}:${u.start}`, ...lines.slice(u.start - 1, Math.min(u.end, u.start - 1 + SHEET_LINES)), size > SHEET_LINES ? `... (${size - SHEET_LINES} more lines)` : '', '');
    }
    return sheet;
}
