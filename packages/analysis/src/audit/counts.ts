/**
 * `audit --counts`: how memory operands, comments and notes of an extract stand, counted over the whole text before
 * anyone reads it (blazer-R13; the auditor's `audit-counts.ts`). Memory operands by kind: a real name, a placeholder
 * name (`temp`, `unk`, `_1A2B`), or a bare address on the direct page, absolute, `$00xx,X` or long. Note shapes: the
 * note with names, numbers and addresses taken out; a shape that five or more units share came from a template.
 */
import { readFileSync } from 'node:fs';
import { extractFiles, pct, readingKind, UNIT_HEAD } from './reading.ts';
import type { ReadingKind } from './reading.ts';

const INSTRUCTION = /^\s+([A-Z]{3})\b\s*([^;]*?)\s*(;.*)?$/;
const PLACEHOLDER = /(^|_)(temp|tmp|unk|unknown|var|scratch|misc|work)(_?[0-9A-Fa-f]*)?$|_[0-9A-F]{2,6}$/;
/** Operands of these name no memory: flow, block moves and flag masks */
const FLOW = new Set(['JSR', 'JSL', 'JMP', 'JML', 'BRA', 'BRL', 'BEQ', 'BNE', 'BCC', 'BCS', 'BMI', 'BPL', 'BVC', 'BVS', 'PER', 'PEA', 'COP', 'BRK', 'MVN', 'MVP', 'REP', 'SEP']);

export interface CountsNote { label: string; file: string; text: string; kind: ReadingKind }
export interface CountsFile { file: string; ins: number; com: number; rawOps: number; ops: number }
export interface CountsReport {
    units: number;
    byKind: Record<string, number>;
    noNote: number;
    noNoteKind: Record<string, number>;
    instructions: number;
    commented: number;
    memoryOperands: number;
    named: { operands: number; names: Record<string, number> };
    placeholder: { operands: number; names: Record<string, number> };
    raw: { dp: number; abs: number; absIndexed00: number; long: number; dpAddresses: Record<string, number>; absAddresses: Record<string, number>; longAddresses: Record<string, number> };
    notes: CountsNote[];
    /** Shapes shared by 5 or more notes, most first: `<kind>: <shape>` and the labels */
    shapes: Array<{ shape: string; labels: string[] }>;
    files: CountsFile[];
}

const bump = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

/** The note with names, numbers and hex taken out, cut at 160 characters */
export function noteShape(text: string): string {
    return text.replace(/\$?[0-9A-Fa-f]{2,6}\b/g, '#').replace(/[A-Za-z]+_[A-Za-z0-9_]+/g, '@').replace(/\b[A-Z][a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b/g, '@')
        .replace(/[+-]?\d+/g, '#').replace(/(@|#)(, (@|#))+/g, '$1…').slice(0, 160);
}

export function countExtract(root: string): CountsReport {
    let instructions = 0, commented = 0, memOps = 0, named = 0, namedPlaceholder = 0, units = 0, noNote = 0;
    const raw = { dp: 0, abs: 0, absIndexed00: 0, long: 0 };
    const rawDp = new Map<string, number>(), rawAbs = new Map<string, number>(), rawLong = new Map<string, number>(), placeNames = new Map<string, number>(), realNames = new Map<string, number>();
    const byKind = new Map<string, number>(), noNoteKind = new Map<string, number>();
    const notes: CountsNote[] = [], perFile: CountsFile[] = [];

    for (const { path, rel } of extractFiles(root)) {
        const lines = readFileSync(path, 'utf8').split(/\r?\n/);
        const defs = new Set<string>();
        for (const l of lines) { const m = /^!([A-Za-z_][A-Za-z0-9_]*)\s+[0-9A-Fa-f]+/.exec(l); if (m) defs.add(m[1]); }
        const f: CountsFile = { file: rel, ins: 0, com: 0, rawOps: 0, ops: 0 };
        lines.forEach((l, i) => {
            const h = UNIT_HEAD.exec(l);
            if (h) {
                units++;
                const kind = readingKind(h[2]);
                bump(byKind, kind);
                let s = i; const buf: string[] = [];
                while (s > 0 && lines[s - 1].startsWith(';')) { s--; buf.unshift(lines[s].replace(/^;\s?/, '')); }
                if (s > 0 && lines[s - 1].trim() === '' && buf.length === 0) { let t = s - 1; while (t > 0 && lines[t - 1].startsWith(';')) { t--; buf.unshift(lines[t].replace(/^;\s?/, '')); } }
                if (buf.length) notes.push({ label: h[1], file: rel, text: buf.join(' ').trim(), kind }); else { noNote++; bump(noNoteKind, kind); }
                return;
            }
            const m = INSTRUCTION.exec(l);
            if (!m || l.startsWith(';')) return;
            instructions++; f.ins++;
            if (m[3] && m[3].replace(/^;\s*(\{\d+\})?\s*/, '').length > 0) { commented++; f.com++; }
            const op = m[2];
            if (!op || op.startsWith('#') || FLOW.has(m[1])) return;
            const core = op.replace(/[()[\]]/g, '').split(',')[0].trim();
            if (!core || core === 'A') return;
            const indexed = /,\s*[XYS]/i.test(op);
            const hex = /^\$([0-9A-F]{2}|[0-9A-F]{4}|[0-9A-F]{6})$/.exec(core);
            if (hex) {
                memOps++; f.ops++; f.rawOps++;
                const n = hex[1].length;
                if (n <= 2) { raw.dp++; bump(rawDp, '$' + hex[1]); }
                else if (n <= 4) { if (indexed && /^00/.test(hex[1])) raw.absIndexed00++; else { raw.abs++; bump(rawAbs, '$' + hex[1]); } }
                else { raw.long++; bump(rawLong, '$' + hex[1]); }
                return;
            }
            const id = /^\$?([A-Za-z_][A-Za-z0-9_.]*)/.exec(core);
            if (!id) return;
            const name = id[1];
            if (!defs.has(name) && !defs.has(name.split('.')[0])) return;   // a label of the ROM, not a memory name
            memOps++; f.ops++;
            if (PLACEHOLDER.test(name)) { namedPlaceholder++; bump(placeNames, name); } else { named++; bump(realNames, name); }
        });
        perFile.push(f);
    }

    const shapes = new Map<string, string[]>();
    for (const n of notes) { const s = `${n.kind}: ${noteShape(n.text)}`; (shapes.get(s) ?? shapes.set(s, []).get(s)!).push(n.label); }
    const obj = (m: Map<string, number>) => Object.fromEntries(m);
    return {
        units, byKind: obj(byKind), noNote, noNoteKind: obj(noNoteKind), instructions, commented, memoryOperands: memOps,
        named: { operands: named, names: obj(realNames) }, placeholder: { operands: namedPlaceholder, names: obj(placeNames) },
        raw: { ...raw, dpAddresses: obj(rawDp), absAddresses: obj(rawAbs), longAddresses: obj(rawLong) },
        notes,
        shapes: [...shapes].filter(([, v]) => v.length >= 5).sort((a, b) => b[1].length - a[1].length).map(([shape, labels]) => ({ shape, labels })),
        files: perFile,
    };
}

export function printCounts(r: CountsReport, region: string, top = 40): string[] {
    const sorted = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]);
    const list = (m: Record<string, number>, n: number) => sorted(m).slice(0, n).map(([k, v]) => `${k} x${v}`).join(', ');
    const size = (m: Record<string, number>) => Object.keys(m).length;
    const kinds = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(', ');
    const out = [`# Counts of ${region}`, ''];
    out.push(`Units: ${r.units} (${kinds(r.byKind)}); without a note: ${r.noNote} (${kinds(r.noNoteKind)})`);
    out.push(`Instructions: ${r.instructions}; with a comment on the line: ${r.commented} (${pct(r.commented, r.instructions)})`);
    out.push(`Memory operands: ${r.memoryOperands}`);
    out.push(`  real name: ${r.named.operands} (${pct(r.named.operands, r.memoryOperands)}), ${size(r.named.names)} names`);
    out.push(`  placeholder name: ${r.placeholder.operands} (${pct(r.placeholder.operands, r.memoryOperands)}), ${size(r.placeholder.names)} names: ${list(r.placeholder.names, 15)}`);
    out.push(`  raw direct page: ${r.raw.dp} (${size(r.raw.dpAddresses)} addresses): ${list(r.raw.dpAddresses, 15)}`);
    out.push(`  raw absolute: ${r.raw.abs} (${size(r.raw.absAddresses)} addresses): ${list(r.raw.absAddresses, 15)}`);
    out.push(`  raw $00xx,X/Y: ${r.raw.absIndexed00}`);
    out.push(`  raw long: ${r.raw.long} (${size(r.raw.longAddresses)} addresses): ${list(r.raw.longAddresses, 10)}`);

    const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
    out.push('', `Notes: ${r.notes.length}; over 400 characters: ${r.notes.filter(n => n.text.length > 400).length}; with "Was X.": ${r.notes.filter(n => /\bWas [A-Za-z_0-9]+\./.test(n.text)).length}; under 15 words: ${r.notes.filter(n => words(n.text) < 15).length}`);
    const inShapes = (k: string) => r.shapes.filter(s => s.shape.startsWith(k)).reduce((a, s) => a + s.labels.length, 0);
    out.push(`Note shapes shared by 5 or more units: ${r.shapes.length} shapes, ${r.shapes.reduce((a, s) => a + s.labels.length, 0)} notes. By kind: ${(['code', 'data', 'text'] as const).map(k => `${k} ${inShapes(k)} of ${r.notes.filter(n => n.kind === k).length}`).join(', ')}`);
    for (const s of r.shapes.slice(0, top)) out.push(`  ${s.labels.length}  ${s.shape}   e.g. ${s.labels.slice(0, 3).join(', ')}`);

    const byRaw = [...r.files].sort((a, b) => b.rawOps - a.rawOps);
    out.push('', 'Files with the most raw operands:');
    for (const f of byRaw.slice(0, 15)) out.push(`  ${f.file}: ${f.rawOps} of ${f.ops} operands raw; comments ${f.com} of ${f.ins}`);
    out.push('', 'Code files with the fewest comments (over 300 instructions):');
    for (const f of byRaw.filter(f => f.ins > 300).sort((a, b) => a.com / a.ins - b.com / b.ins).slice(0, 15)) out.push(`  ${f.file}: ${f.com} of ${f.ins} (${pct(f.com, f.ins)})`);
    return out;
}
