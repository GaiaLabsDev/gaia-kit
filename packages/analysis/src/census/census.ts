/**
 * Code census (`census`): turns a Mesen2 code/data log (CDLv2) into a `blocks` spec that cuts the Binary parts at every
 * run of executed code and types the runs `Code`, with the processor state (M, X) the log saw, as an `overrides`
 * operation. With `--resolve` it then extracts the result in a scratch folder, again and again, and types as `Binary`
 * the never-executed labels that decode as code that cannot be (a COP id without a definition, WDM, STP, BRK), and those
 * that executed code does not reach, until the byte-exact test passes; these go into the spec as a `types` operation.
 * Nothing in the project is written except the spec (and the log of `--resolve`); `blocks` applies and verifies it.
 *
 * Runs: bytes the log marks as code (flag 0x01), outside the header. Two runs in one 32 KB page are joined across the
 * operands of an executed COP (sizes from copdef, list parts included) or across a gap of at most `--gap` bytes that the
 * log never touched (branches not taken). Each run is extended to end on an instruction border; a run that ends with a
 * COP owns its operands. The M/X state goes to the start of every run, every executed jump target and routine entry
 * (flags 0x04, 0x08) and the instruction after every executed JSR/JSL.
 *
 * Code that executed code leads to counts as executed too (follow.ts).
 *
 * A call to a routine of `notes/<region>/inlineTables.json` does not go on into the next byte: there stands the table
 * that the routine reads through its return address. Following code stops after such a call, the instruction after it
 * gets no M/X entry, and the "not reached" pass of `--resolve` counts the code that a typed table right after the call
 * points at as reached from the call.
 *
 * `--targets=<json>` adds what the log cannot show: `branchTargets` (hex offsets of code reached only by branches not
 * taken: a Code part up to the next part), `pointerTargets` (routines the code points at but never ran: a Code part up to
 * the first RTS, RTL, RTI, JMP, JML, BRA or BRL, with 16-bit M and X), `keepLabels` (hex offsets of data the code refers to
 * whose `binary_X` label must stay: a Binary part starts there) and `keepRanges` ({ "X": "Y" }: data at X..Y inside a
 * Code part), and `redecide` (hex offsets of labels whose type in types.json goes, so that `--resolve` decides them again,
 * after a census that typed them wrongly). Labels typed `Code` in types.json are taken as branch targets and leave types.json. The code from
 * a branch target ends with its part at most.
 */
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, appendFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { loadAsmTree, AUTO_LABEL } from '../lib/asm-index.ts';
import { listAsmFiles } from '../lib/notes-common.ts';
import { planBlocks } from '../blocks/blocks-edit.ts';
import { moduleOf, quiet } from '../blocks/blocks-verify.ts';
import type { Project } from '../project.ts';
import { callTarget, followCode } from './follow.ts';
import { inlineTableOffsets, readInlineTables } from '../metrics/inline-tables.ts';
import { opcodeTable, findOverruns, grownChunk } from '../lib/overruns.ts';
export { opcodeTable, findOverruns, grownChunk } from '../lib/overruns.ts';

export interface CensusOptions {
    out: string;
    gap?: number;
    targets?: string;
    resolve?: boolean;
    max?: number;
    unreached?: boolean;
    /** Percent of the decoded labels that the "not reached" pass may type Binary before it is skipped as a sign of a thin log (default 25) */
    unreachedMax?: number;
    log?: string;
}

const CODE = 0x01, DATA = 0x02, JUMP = 0x04, ENTRY = 0x08, X8 = 0x10, M8 = 0x20;
const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** Mesen2 CDLv2: "CDLv2", a CRC32, then one flag byte per ROM byte. */
export function readCdl(path: string): Uint8Array {
    const data = readFileSync(path);
    if (data.toString('latin1', 0, 5) !== 'CDLv2') throw new Error(`${path} is not a Mesen2 code/data log (CDLv2)`);
    return new Uint8Array(data.buffer, data.byteOffset + 9, data.length - 9);
}

/**
 * Names a cut so that a label the current extract already has at that offset survives it: a name from the names
 * files (keyed by file offset), else a generated label of any kind (`code_`, `loc_`, `text_`, `binary_`, ...) whose
 * six-digit offset is the cut, else `<kind>_<offset>`. Only labels that the extract has count.
 */
export function labelsAtOffsets(known: Set<string>, namesDir: string | null, hex: (n: number) => string): (kind: string, at: number) => string {
    const byOffset = new Map<number, string>();
    const generated = new Map<number, string[]>();
    for (const l of known) if (AUTO_LABEL.test(l)) { const o = parseInt(l.slice(-6), 16); generated.set(o, [...(generated.get(o) ?? []), l]); }
    if (namesDir && existsSync(namesDir)) for (const f of readdirSync(namesDir).filter(x => x.endsWith('.json'))) {
        for (const [k, v] of Object.entries<string>(JSON.parse(readFileSync(join(namesDir, f), 'utf-8')))) if (/^\d+$/.test(k) && known.has(v)) byOffset.set(+k, v);
    }
    return (kind, at) => {
        const named = byOffset.get(at);
        if (named) return named;
        const gen = generated.get(at);
        if (gen?.length) return gen.find(l => l.startsWith(`${kind}_`)) ?? gen.find(l => l.startsWith('binary_')) ?? gen.sort()[0];
        return `${kind}_${hex(at)}`;
    };
}


/** Bytes of one COP operand type (`Byte`, `Word`, `&Code`, `@Code`, `Address`, `^`, `*`, with or without a bank hint). */
/**
 * The `Code` entries of types.json at branch targets that the census may remove: those where a part it types Code now
 * starts. One inside a part the map already types Code (a skeleton) stays: it gives the label that code elsewhere
 * still calls (blazer-R2).
 */
export function codeTypesToRemove(typed: number[], codeStarts: Set<number>): { remove: number[]; keep: number[] } {
    return { remove: typed.filter(k => codeStarts.has(k)), keep: typed.filter(k => !codeStarts.has(k)) };
}

/**
 * Where the code from a branch target that the log did not reach ends: at the next code, the end of the page, or the end
 * of the part that holds it, whichever comes first. Past the part lie other parts, such as padding (blazer-R1).
 */
export function branchTargetEnd(x: number, pageEnd: number, parts: { start: number; end: number }[], pieces: [number, number][]): number {
    return Math.min(pageEnd, ...parts.filter(p => p.start <= x && x < p.end).map(p => p.end), ...pieces.filter(([a]) => a > x).map(([a]) => a));
}

export function copPartSize(type: string): number {
    const t = type.replace(/\$.*$/, '');
    const bySigil: Record<string, number> = { '^': 1, '&': 2, '*': 2, '@': 3, '%': 3 };
    if (t[0] in bySigil) return bySigil[t[0]];
    const named: Record<string, number> = { byte: 1, word: 2, offset: 2, address: 3, long: 3, bank: 1 };
    const n = named[t.toLowerCase()];
    if (n === undefined) throw new Error(`COP operand type '${type}': unknown size`);
    return n;
}

type CopEntry = { id: number; parts?: unknown[]; halt?: boolean; conditions?: { offset: number; value: number; logic?: string; parts: unknown[] }[] };

/**
 * The operand bytes of the COP whose id byte is at `at - 1` (operands start at `at`), as gaia-core reads them:
 * conditions, then the parts with list parts expanded. Null for an unknown id or a list that cannot be read.
 */
export interface CopLists {
    copListCount(list: any, values: (number | undefined)[]): number;
    copListEnds(list: any, value: number): boolean;
    COP_LIST_MAX: number;
}

export function copOperandSize(rom: Uint8Array, at: number, copdef: Record<string, CopEntry>, lists: CopLists): number | null {
    const listMax = lists.COP_LIST_MAX;
    const id = rom[at - 1];
    const def = Object.values(copdef).find(d => d.id === id);
    if (!def) return null;
    let parts = (def.parts ?? []) as any[];
    for (const c of def.conditions ?? []) {
        let v = rom[at + c.offset];
        if (c.value >= 256) v |= rom[at + c.offset + 1] << 8;
        if (c.logic === '&' ? (v & c.value) !== 0 : v === c.value) { parts = c.parts as any[]; break; }
    }
    // values of the plain parts before each list, then the lists
    const values: (number | undefined)[] = [];
    let pos = at, size = 0;
    for (const [i, part] of parts.entries()) {
        if (typeof part === 'string') {
            const n = copPartSize(part);
            if (/^(byte|word)$/i.test(part)) values[i] = n === 1 ? rom[pos] : rom[pos] | (rom[pos + 1] << 8);
            pos += n; size += n;
            continue;
        }
        let count: number | undefined;
        const itemSize = (part.repeat as string[]).reduce((s, p) => s + copPartSize(p), 0);
        if (part.until) {
            for (let k = 0, p = pos; k < listMax; k++, p += itemSize) {
                const v = copPartSize(part.repeat[0]) === 1 ? rom[p] : rom[p] | (rom[p + 1] << 8);
                if (lists.copListEnds(part, v)) { count = k + 1; break; }
            }
        } else {
            try { count = lists.copListCount(part, values); } catch { count = undefined; }
        }
        if (count === undefined) return null;
        pos += count * itemSize; size += count * itemSize;
    }
    return size;
}

interface Part { name: string; start: number; end: number; type: string }

/** Builds the spec. Returns it with a summary. */
export async function buildCensus(project: Project, cdlPath: string, options: { gap?: number; targets?: string } = {}) {
    const log = readCdl(cdlPath);
    let f = log;
    const rom = new Uint8Array(readFileSync(project.romPath()));
    if (f.length !== rom.length) throw new Error(`the log has ${f.length} bytes, the ROM ${rom.length}: it is the log of another ROM`);
    const db = await project.loadDb();
    const OPL = opcodeTable(project.core.snes.addressingModes as any);
    const copdef = db.copdef as Record<string, CopEntry>;
    const lists = project.core as unknown as CopLists;
    const gapMax = options.gap ?? 8;
    const page = 1 << 15;
    const pageEnd = (x: number) => (x & ~(page - 1)) + page;
    // the internal header ($FFB0-$FFFF of the bank that holds it)
    const headerAt = project.memoryMode === 'Lo' ? 0x7FB0 : 0xFFB0;
    const inHeader = (i: number) => i >= headerAt && i < headerAt + 0x50;

    const runsOf = (flags: Uint8Array): [number, number][] => {
        const found: [number, number][] = [];
        for (let i = 0, s = -1; i <= flags.length; i++) {
            const c = i < flags.length && (flags[i] & CODE) !== 0 && !inHeader(i);
            if (c && s < 0) s = i;
            if (!c && s >= 0) { found.push([s, i]); s = -1; }
        }
        return found;
    };
    let starts = new Set<number>();
    const copOperands = (end: number): number | null => {   // operands of a COP whose opcode and id are at end-2, end-1
        if (rom[end - 2] !== 0x02 || !starts.has(end - 2)) return null;
        return copOperandSize(rom, end, copdef, lists);
    };
    const instrLen = (at: number, m: boolean, x: boolean): number => {
        const k = OPL[rom[at]];
        if (k === 'm') return m ? 2 : 3;
        if (k === 'x') return x ? 2 : 3;
        if (k === 'c') return 2 + (copOperandSize(rom, at + 2, copdef, lists) ?? 0);
        return 1 + k;
    };
    for (const [a0, b0] of runsOf(log)) for (let a = a0; a < b0;) { starts.add(a); a += instrLen(a, (f[a] & M8) !== 0, (f[a] & X8) !== 0); }
    const loRom = project.memoryMode === 'Lo', inline = inlineTableOffsets(readInlineTables(project), (db.names ?? {}) as Record<string, string>);
    const callsInline = (at: number) => inline.offsets.size > 0 && inline.offsets.has(callTarget(rom, at, loRom));
    // from here on, the code that executed code leads to counts as if it had run
    const followed = followCode({
        rom, flags: log, starts, loRom, inlineTables: inline.offsets,
        size: (at, m, x) => OPL[rom[at]] === 'c' && copOperandSize(rom, at + 2, copdef, lists) === null ? null : instrLen(at, m, x),
        halts: id => Object.values(copdef).some(d => d.id === id && d.halt === true),
    });
    f = followed.flags;
    starts = followed.starts;
    const runs = runsOf(f);
    const merged: [number, number][] = [];
    for (const r of runs) {
        const last = merged.at(-1);
        if (last && r[0] < pageEnd(last[1] - 1)) {
            const gap = f.subarray(last[1], r[0]);
            if (copOperands(last[1]) === gap.length || (gap.every(b => b === 0) && gap.length <= gapMax)) { last[1] = r[1]; continue; }
        }
        merged.push([r[0], r[1]]);
    }
    const unoverlap = () => { for (let i = merged.length - 1; i > 0; i--) if (merged[i][0] < merged[i - 1][1]) { merged[i - 1][1] = Math.max(merged[i - 1][1], merged[i][1]); merged.splice(i, 1); } };
    for (const r of merged) { const n = copOperands(r[1]); if (n) r[1] = Math.min(r[1] + n, pageEnd(r[1] - 1)); }
    unoverlap();
    for (const r of merged) {
        let m = true, x = true, a = r[0];
        while (a < r[1]) {
            if (f[a] & CODE) { m = (f[a] & M8) !== 0; x = (f[a] & X8) !== 0; }
            if (!(f[a] & CODE) && (f[a] & DATA)) { a++; continue; }
            a += instrLen(a, m, x);
        }
        if (a > r[1]) r[1] = Math.min(a, pageEnd(r[1] - 1));
    }
    unoverlap();

    const overrides: Record<string, Record<string, number>> = {};
    const mx = (i: number) => ({ ...((db.overrides as any)?.[i] ?? {}), ...(overrides[i] ?? {}), M: (f[i] & M8) ? 1 : 0, X: (f[i] & X8) ? 1 : 0 });
    const types = { ...((db.types ?? {}) as Record<string, string>) };
    const typeSet: Record<string, string | null> = {};
    const targetSpec = options.targets ? JSON.parse(readFileSync(options.targets, 'utf-8')) as { branchTargets?: string[]; pointerTargets?: string[]; keepLabels?: string[]; keepRanges?: Record<string, string>; redecide?: string[] } : {};
    // labels whose type an earlier census got wrong: their type goes, and --resolve decides them again
    let redecided = 0;
    for (const h of targetSpec.redecide ?? []) { const k = parseInt(h, 16); if (types[k] !== undefined) { typeSet[k] = null; redecided++; } }
    const extra = [...Object.entries(types).filter(([, v]) => v === 'Code').map(([k]) => +k), ...(targetSpec.branchTargets ?? []).map(h => parseInt(h, 16))];
    // a types entry at a branch target goes only where the census cuts a Code part there (below): one inside a part the
    // map already types Code (a skeleton) is what gives that label, which code elsewhere may still call (blazer-R2)
    const extraTyped = extra.filter(k => types[k] !== undefined && typeSet[k] === undefined);

    const pieces: [number, number][] = [];
    for (const [a, b] of merged) for (let x = a; x < b;) { const y = Math.min(b, pageEnd(x)); pieces.push([x, y]); x = y; }
    for (const x of extra) { const q = pieces.find(([a, b]) => a < x && x < b); if (q) { pieces.push([x, q[1]]); q[1] = x; } }
    const allParts = Object.values(db.blocks).flatMap(g => Object.values(g as Record<string, any>)).flatMap(blk => Object.values<{ start: number; end: number }>(blk.parts ?? {}));
    for (const x of extra) if (!pieces.some(([a, b]) => a <= x && x < b)) pieces.push([x, branchTargetEnd(x, pageEnd(x), allParts, pieces)]);
    const skipped: string[] = [];
    const EXIT = new Set([0x60, 0x6B, 0x40, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x80, 0x82]);
    let swept = 0;
    for (const x of (targetSpec.pointerTargets ?? []).map(h => parseInt(h, 16))) {
        if (pieces.some(([a, b]) => a <= x && x < b)) continue;
        if (f[x] & (CODE | DATA)) { skipped.push(`${hex(x)} target: the log saw it`); continue; }
        const pend = pageEnd(x), nxt = Math.min(pend, ...pieces.filter(([a]) => a > x).map(([a]) => a));
        let a = x, ok = false;
        while (a < nxt) {
            if (a > x && (f[a] & (CODE | DATA))) { ok = true; break; }
            starts.add(a);
            const op = rom[a]; a += instrLen(a, false, false);
            if (EXIT.has(op)) { ok = true; break; }
        }
        if (a === nxt && nxt < pend) ok = true;
        if (!ok || a > nxt) { skipped.push(`${hex(x)} target: no exit before ${hex(nxt)}`); continue; }
        pieces.push([x, a]); overrides[x] = { ...((db.overrides as any)?.[x] ?? {}), M: 0, X: 0 }; swept++;
    }
    const rangeEnds: number[] = [];
    for (const [h, e] of Object.entries(targetSpec.keepRanges ?? {})) {
        const x = parseInt(h, 16), y = parseInt(e, 16), q = pieces.find(([a, b]) => a <= x && x < b);
        if (!q) continue;
        const end = q[1];
        q[1] = x;
        rangeEnds.push(y);
        if (y < end) { pieces.push([y, end]); overrides[y] = mx(y); }
        for (const k of Object.keys(types)) if (+k >= x && +k < y) typeSet[k] = null;
    }
    for (let i = pieces.length - 1; i >= 0; i--) if (pieces[i][0] >= pieces[i][1]) pieces.splice(i, 1);
    pieces.sort((p, q) => p[0] - q[0]);

    // name the cuts; a cut at a label the current extract already has keeps that label
    if (!existsSync(project.extractedDir)) throw new Error(`there is no extract at ${project.extracted}: run ${project.commands.extractTagged} first`);
    const known = new Set([...loadAsmTree(project.extractedDir).labels.keys()]);
    const cutName = labelsAtOffsets(known, project.namesDir, hex);
    const parts: Part[] = [];
    for (const g of Object.values(db.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [name, p] of Object.entries<any>(blk.parts ?? {})) parts.push({ name, start: p.start, end: p.end, type: p.type });
    const ops: Record<string, unknown>[] = [];
    /** Where a part typed Code by this census starts */
    const codeStarts = new Set<number>();
    let typed = 0, bytes = 0, inCode = 0;
    for (const [a0, b0] of pieces) {
        for (let a = a0; a < b0;) {
            const p = parts.find(q => q.start <= a && a < q.end);
            if (!p) { skipped.push(`${hex(a)} outside every part`); break; }
            const b = Math.min(b0, p.end);
            if (p.type !== 'Binary') { if (/^&?Code$/.test(p.type)) inCode += b - a; if (p.type !== 'Code') skipped.push(`${hex(a)}-${hex(b)} in ${p.type} part ${p.name}`); a = b; continue; }
            let cur = p;
            if (a > p.start) {
                const name = cutName('code', a);
                ops.push({ op: 'split-part', part: p.name, at: a, name });
                cur = { name, start: a, end: p.end, type: 'Binary' };
                p.end = a; parts.push(cur);
            }
            if (b < cur.end) {
                const name = cutName('binary', b);
                ops.push({ op: 'split-part', part: cur.name, at: b, name });
                parts.push({ name, start: b, end: cur.end, type: 'Binary' });
                cur.end = b;
            }
            ops.push({ op: 'type', part: cur.name, type: 'Code', labels: 'new' });
            cur.type = 'Code';
            codeStarts.add(cur.start);
            if (f[a] & CODE) overrides[a] = mx(a);
            typed++; bytes += b - a; a = b;
        }
    }
    let typesKept = 0;
    const { remove, keep } = codeTypesToRemove(extraTyped.filter(k => typeSet[k] === undefined), codeStarts);
    for (const k of remove) typeSet[k] = null;
    typesKept = keep.length;
    let kept = 0;
    for (const at of [...(targetSpec.keepLabels ?? []).map(h => parseInt(h, 16)), ...rangeEnds]) {
        const p = parts.find(q => q.start <= at && at < q.end);
        if (!p || p.type !== 'Binary' || p.start === at) continue;
        const name = cutName('binary', at);
        ops.push({ op: 'split-part', part: p.name, at, name });
        parts.push({ name, start: at, end: p.end, type: 'Binary' }); p.end = at; kept++;
    }
    let entries = 0;
    for (const [a, b] of merged) for (let i = a; i < b; i++) {
        if (!(f[i] & CODE) || !starts.has(i)) continue;
        if (f[i] & (JUMP | ENTRY)) { overrides[i] = mx(i); entries++; }
        if ([0x20, 0x22, 0xFC].includes(rom[i]) && !callsInline(i)) { const n = i + instrLen(i, true, true); if (n < b && (f[n] & CODE) && starts.has(n)) { overrides[n] = mx(n); entries++; } }
    }
    const current = (db.overrides ?? {}) as Record<string, unknown>;
    const overrideSet = Object.fromEntries(Object.entries(overrides).filter(([k, v]) => JSON.stringify(current[k]) !== JSON.stringify(v)).sort((x, y) => +x[0] - +y[0]));
    if (Object.keys(overrideSet).length) ops.push({ op: 'overrides', set: overrideSet });
    if (Object.keys(typeSet).length) ops.push({ op: 'types', set: typeSet });
    const summary = `${redecided ? `${redecided} label type(s) to decide again; ` : ''}${runs.length} runs, ${merged.length} after joining, ${typed} Code parts (${extra.length} branch targets, ${swept} pointer targets, ${kept} kept data labels), ${bytes} bytes; ${Object.keys(overrideSet).length} M/X entries (${entries} at jump targets, entries and returns)${typesKept ? `; ${typesKept} Code type(s) kept, where no part starts (their labels stay)` : ''}`;
    // coverage of the log against the map: how much of what the map types Code the log saw run
    let mapCode = 0, mapCodeRun = 0, logCode = 0;
    for (const p of parts) if (/^&?Code$/.test(p.type)) for (let i = p.start; i < p.end && i < f.length; i++) { mapCode++; if (log[i] & CODE) mapCodeRun++; }
    for (let i = 0; i < log.length; i++) if (log[i] & CODE) logCode++;
    const coverage = mapCode ? mapCodeRun / mapCode : 1;
    const hints: string[] = [`log: ${logCode} bytes ran; the map types ${mapCode} bytes Code, ${mapCodeRun} of them ran (${(100 * coverage).toFixed(1)} %)`];
    hints.push(`followed: ${followed.count} more instructions that the code which ran leads to (branches not taken, calls and jumps in them)${followed.left.length ? `; ${followed.left.length} path(s) left out: ${followed.left.slice(0, 5).map(p => `${hex(p.at)} ${p.why}`).join('; ')}${followed.left.length > 5 ? '; ...' : ''}` : ''}`);
    if (inline.unknown.length) hints.push(`inlineTables.json names routines that have no offset here: ${inline.unknown.join(', ')}; a call to them goes on into the next byte`);
    if (inCode > bytes) hints.push(`${inCode} bytes of the runs lie in parts the map already types Code, which census does not cut: if those parts are a skeleton (whole ranges typed Code), retype them Binary first with a blocks spec (\`type\` or \`part\`; also in a region that does not build yet)`);
    if (coverage < 0.5) hints.push('the log covers less than half of the code the map has: --resolve skips the "not reached" pass when it would type more than --unreached-max (25 %) of the labels; prefer --no-unreached until the log is broader');
    return { ops, summary, skipped, flags: log, typeSet, hints, brk: followed.brk, left: followed.left };
}

const LABEL = /^(\w+) \{/, OP = /^\s+([A-Z]{3})\b([^;]*);\s*\{(\d+)\}/;
const FLOWREF = /(?:loc|code)_([0-9A-F]{6})\b(?!\+)/g;
/** Code pointers among the operands of a COP command (a script that goes on elsewhere) */
const COPREF = /[&@](?:[a-z]+)_([0-9A-F]{6})\b(?!\+)/g;

/**
 * `--resolve`: applies the census in memory and types as Binary the starts of never-executed labels that decode as
 * impossible code, then (once) those executed code does not reach, then runs the byte-exact test and reads its error:
 * a branch into Binary types its target Code, an error inside never-executed code types that label Binary. Repeats until
 * the test passes or `max` passes. Returns the types to add and the decisions.
 */
export async function resolveCensus(project: Project, ops: Record<string, unknown>[], flags: Uint8Array, options: { max?: number; unreached?: boolean; unreachedMax?: number; brk?: boolean } = {}) {
    const errors: string[] = [], warnings: string[] = [];
    const plan = await quiet(() => planBlocks(project, ops, errors, warnings));
    if (!plan) throw new Error(`the census spec does not apply: ${errors.join('; ')}`);
    const { db, w } = plan;
    const added: Record<string, string> = {};
    const decisions: string[] = [];
    let unreachedPass = options.unreached !== false;
    const scratch = mkdtempSync(join(tmpdir(), 'gaia-census-'));
    const { DbRootUtils, extractWithSweep, testByteExact } = project.core;
    const romBytes = new Uint8Array(readFileSync(project.romPath())), opcodes = opcodeTable(project.core.snes.addressingModes as any);
    const loRom = project.memoryMode === 'Lo', inline = inlineTableOffsets(readInlineTables(project), (db.names ?? {}) as Record<string, string>).offsets;
    try {
        for (let pass = 1; pass <= (options.max ?? 30); pass++) {
            const types = { ...(w.database.after('types') ?? db.types ?? {}), ...added } as Record<string, string>;
            const module = moduleOf(db, { blocks: w.blocks, transforms: w.transforms, blockNotes: Object.fromEntries(w.notes), files: w.files, types, overrides: w.database.after('overrides'), copdef: w.database.after('copdef') });
            const extracted = join(scratch, `pass${pass}`);
            await quiet(async () => extractWithSweep(extracted, 'tagged', () => DbRootUtils.extractAllContent(DbRootUtils.fromGameModule(module), project.romPath(), extracted)));
            const codeTyped = new Set(Object.entries(types).filter(([, v]) => v === 'Code').map(([k]) => +k));
            const found = new Map<number, string>();
            const labels: { label: string; first: number; last: number; file: string }[] = [];
            const edges: { src: number; dst: number }[] = [];
            /** target offset -> never-executed labels whose COP operands point at it */
            const copRefs = new Map<number, { first: number; label: string }[]>();
            for (const file of listAsmFiles(extracted)) {
                let label: string | null = null, first: number | null = null, rec: typeof labels[number] | null = null;
                /** A call to a routine of inlineTables.json that ended its unit, and the call whose table is being read */
                let call: number | null = null, table: number | null = null;
                for (const line of readFileSync(file, 'utf-8').split(/\r?\n/)) {
                    const l = LABEL.exec(line);
                    if (l) { label = l[1]; first = null; rec = null; call = table = null; continue; }
                    // the data unit right after the call is its table: what it points at is reached from the call
                    if (/^\w/.test(line)) { table = call; call = null; }
                    if (table !== null) for (const m of line.matchAll(FLOWREF)) edges.push({ src: table, dst: parseInt(m[1], 16) });
                    const o = OP.exec(line);
                    if (!o) continue;
                    const at = +o[3];
                    call = inline.size && inline.has(callTarget(romBytes, at, loRom)) ? at : null;
                    if (first === null) { first = at; if (/^[a-z]+_[0-9A-F]{6}$/.test(label ?? "")) labels.push(rec = { label: label!, first, last: at, file }); }
                    if (rec) rec.last = at;
                    if (/^(JSR|JSL|JMP|JML|BRL|BRA|B[A-Z]{2}|PER)$/.test(o[1])) for (const m of line.matchAll(FLOWREF)) edges.push({ src: at, dst: parseInt(m[1], 16) });
                    if (o[1] === 'COP') for (const m of line.matchAll(COPREF)) {
                        const dst = parseInt(m[1], 16);
                        edges.push({ src: at, dst });
                        if (label && first !== null && !(flags[first] & CODE) && !(flags[at] & CODE)) copRefs.set(dst, [...(copRefs.get(dst) ?? []), { first, label }]);
                    }
                    const bad = (o[1] === 'COP' && /^\s*#/.test(o[2])) || ['WDM', 'STP'].includes(o[1]) || (o[1] === 'BRK' && !options.brk);
                    if (bad && !(flags[at] & CODE) && label && !(flags[first] & CODE) && !codeTyped.has(first) && !found.has(first)) found.set(first, `${o[1]}${o[2].trim() ? ' ' + o[2].trim() : ''} at ${hex(at)} in ${label}, never executed`);
                }
            }
            if (!found.size && unreachedPass) {
                const byStart = labels.filter(r => !(flags[r.first] & CODE)).sort((a, b) => a.first - b.first);
                const owner = (off: number) => { let lo = 0, hi = byStart.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (byStart[m].first > off) hi = m - 1; else if (byStart[m].last + 4 <= off) lo = m + 1; else return byStart[m]; } return null; };
                const reached = new Set<typeof labels[number]>(), queue: typeof labels = [], from = new Map<typeof labels[number], typeof labels>();
                for (const e of edges) {
                    const t = owner(e.dst);
                    if (!t) continue;
                    if (flags[e.src] & CODE) { if (!reached.has(t)) { reached.add(t); queue.push(t); } }
                    else { const so = owner(e.src); if (so) { if (!from.has(so)) from.set(so, []); from.get(so)!.push(t); } }
                }
                while (queue.length) for (const t of from.get(queue.shift()!) ?? []) if (!reached.has(t)) { reached.add(t); queue.push(t); }
                const unreached = byStart.filter(r => !reached.has(r) && !found.has(r.first) && types[r.first] !== 'Code');
                const limit = (options.unreachedMax ?? 25) / 100;
                if (labels.length && unreached.length > limit * labels.length) {
                    const msg = `"not reached" pass skipped: it would type ${unreached.length} of ${labels.length} labels Binary (over ${Math.round(limit * 100)} %), a sign that the log is too thin; give a broader log, or --unreached-max=<percent> to allow it`;
                    console.log(`pass ${pass}: ${msg}`);
                    decisions.push(`| | | ${msg} |`);
                } else for (const r of unreached) found.set(r.first, `${r.label} is not reached from executed code`);
                unreachedPass = false;
            }
            if (found.size) {
                for (const [at, why] of found) { added[at] = 'Binary'; decisions.push(`| ${hex(at)} | Binary | ${why} |`); }
                console.log(`pass ${pass}: ${found.size} label(s) typed Binary`);
                continue;
            }
            let message: string;
            try {
                const r = await quiet(() => testByteExact(module, { romPath: project.romPath(), extractedPath: extracted, outPath: join(scratch, 'pinned-test.sfc'), mapping: project.byteExact }));
                if (r.passed) { console.log(`pass ${pass}: the byte-exact test passes`); return { added, decisions, passed: true }; }
                message = `${r.differing} bytes differ`;
            } catch (e) { message = e instanceof Error ? e.message : String(e); }
            // a failed build lists every error; each one that can be settled is, and the next pass shows what is left
            const errors = /^\d+ errors:/.test(message) ? message.split(/\r?\n/).slice(1).map(l => l.trim()).filter(l => l && !l.startsWith('... and')) : [message];
            const settled = new Map<number, string>();
            const open: string[] = [];
            for (const error of errors) {
                const why = settle(error);
                if (typeof why === 'string') open.push(why);
                else for (const [at, type, reason] of why) if (!settled.has(at)) {
                    settled.set(at, type);
                    added[at] = type;
                    decisions.push(`| ${hex(at)} | ${type} | ${reason} |`);
                }
            }
            if (!settled.size) return { added, decisions, passed: false, message: open.join('\n  ') };
            console.log(`pass ${pass}: ${errors.length} error(s) of the test, ${settled.size} label(s) typed${open.length ? `, ${open.length} error(s) open` : ''}`);

            /** The label types that settle one error, or the error with what is known about it, for a person */
            function settle(error: string): [at: number, type: string, reason: string][] | string {
                const rel = /Invalid (?:relative )?operand '(?:\w+\.)?(?:loc|code|binary)_([0-9A-F]{6})'/.exec(error);
                if (rel) {
                    const at = parseInt(rel[1], 16);
                    // a COP operand of never-executed code that points at a label nobody defines: that code is data
                    const fromCop = /\(COP /.test(error) ? (copRefs.get(at) ?? []).filter(r => types[r.first] !== 'Code') : [];
                    if (fromCop.length) return fromCop.map(r => [r.first, 'Binary', `test: a COP operand in ${r.label} points at ${rel[1]}, which has no label; never executed`]);
                    if (codeTyped.has(at)) return `${error}: typed Code and still without a label, settle by hand`;
                    return [[at, 'Code', 'a branch lands here']];
                }
                // a block that grew: code decoded past the end of its part (a COP list read into the next one); the
                // never-executed label that holds the last instruction of the block is typed Binary
                const room = grownChunk(error);
                if (room) {
                    // first the instructions that need more bytes than their part has: their never-executed label is data
                    const chunk = listAsmFiles(extracted).filter(p => p.replace(/\\/g, '/').endsWith(`/${room.name}.asm`));
                    const over = findOverruns(chunk, romBytes, opcodes).filter(o => !(flags[o.first] & CODE) && types[o.first] !== 'Code');
                    if (over.length) return over.map(o => [o.first, 'Binary', `test: ${room.name} grew to ${room.size} bytes; ${o.op} at ${hex(o.at)} in ${o.label} needs ${o.size} bytes, the next line starts after ${o.room}; never executed`]);
                    const last = labels.filter(r => r.file.replace(/\\/g, '/').endsWith(`/${room.name}.asm`) && !(flags[r.first] & CODE) && types[r.first] !== 'Code').sort((x, y) => y.last - x.last)[0];
                    return last ? [[last.first, 'Binary', `test: ${room.name} grew to ${room.size} bytes; ${last.label} holds its last instruction, never executed`]] : `${error} (no never-executed label in it: settle by hand)`;
                }
                const dup = /Duplicate label in (\S+): (\S+)/.exec(error);
                if (dup) {
                    // two definitions of one label: name both places, the decision needs a person (which of the two is real code)
                    const file = listAsmFiles(extracted).find(p => p.replace(/\\/g, '/').endsWith(`/${dup[1]}.asm`));
                    const at = file ? readFileSync(file, 'utf-8').split(/\r?\n/).flatMap((l, i) => new RegExp(`^\\s*${dup[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(l) ? [`line ${i + 1}`] : []) : [];
                    return `${error}${at.length ? ` (${at.join(', ')} of ${dup[1]}.asm)` : ''}: settle by hand`;
                }
                const m = /Error processing (\S+) at line (\d+): (.*)/.exec(error);
                const file = m && listAsmFiles(extracted).find(p => p.replace(/\\/g, '/').endsWith(`/${m[1]}.asm`));
                if (!m || !file) return error;
                const lines = readFileSync(file, 'utf-8').split(/\r?\n/);
                let k = +m[2] - 1; while (k >= 0 && !LABEL.test(lines[k])) k--;
                const label = k >= 0 ? LABEL.exec(lines[k])![1] : null;
                const first = lines.slice(k + 1).map(l => OP.exec(l)).find(Boolean);
                if (!label || !first || (flags[+first[3]] & CODE)) return `${error} (inside executed code ${label}: settle by hand)`;
                return [[+first[3], 'Binary', `test: ${m[3]} in ${label}, never executed`]];
            }
        }
        return { added, decisions, passed: false, message: `stopped after ${options.max ?? 30} passes` };
    } finally {
        try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
    }
}

const LOG_HEAD = '# Code census: label types\n\nWritten by `gaia-analysis census --resolve`.\n\n| Offset | Type | Why |\n|---|---|---|\n';

/** The paths left out, as a Markdown section of the --log file */
export function leftOutTable(cdlPath: string, left: readonly { at: number; mx: number; why: string; by: readonly number[] }[]): string {
    const rows = [...left].sort((a, b) => a.at - b.at).map(l =>
        `| ${hex(l.at)} | M=${l.mx & M8 ? 1 : 0} X=${l.mx & X8 ? 1 : 0} | ${l.why} | ${[...l.by].sort((a, b) => a - b).map(hex).join(', ')} |`);
    return `\n## Paths left out (${basename(cdlPath)}, ${left.length})\n\nCode that executed (or followed) code leads to, not taken over. Reached from: the instructions that branch, jump or call there.\n\n| Start | Reached with | Why | Reached from |\n|---|---|---|---|\n${rows.join('\n')}\n\n`;
}

export async function runCensus(project: Project, cdlPath: string, options: CensusOptions): Promise<boolean> {
    const { ops, summary, skipped, flags, typeSet, hints, brk, left } = await buildCensus(project, cdlPath, options);
    console.log(`Census: ${summary}`);
    for (const h of hints) console.log(`  ${h}`);
    if (skipped.length) console.log(`  skipped: ${skipped.slice(0, 20).join('; ')}${skipped.length > 20 ? `; ... (+${skipped.length - 20})` : ''}`);
    let ok = true;
    if (options.resolve) {
        const r = await resolveCensus(project, ops, flags, { ...options, brk });
        if (Object.keys(r.added).length) {
            const set = { ...typeSet, ...r.added };
            const i = ops.findIndex(o => o.op === 'types');
            if (i >= 0) ops[i] = { op: 'types', set }; else ops.push({ op: 'types', set });
        }
        console.log(`Resolve: ${Object.keys(r.added).length} label type(s); byte-exact test ${r.passed ? 'passes' : `does not pass yet: ${r.message}`}`);
        const binary = Object.values(r.added).filter(t => t === 'Binary').length;
        if (binary) console.log(`  ${binary} of them Binary: "not executed" or "not reached" is no evidence that a place is data. Read them, and the gaps between the runs, before the census step counts as done (audit --sanity)`);
        if (options.log) {
            const path = resolve(options.log);
            mkdirSync(dirname(path), { recursive: true });
            if (!existsSync(path)) writeFileSync(path, LOG_HEAD);
            // after a table of paths left out, the decisions get a table of their own again
            else if (/\n## Paths left out[^\n]*\n(?![\s\S]*\n## )/.test(readFileSync(path, 'utf-8'))) appendFileSync(path, `## Label types (${basename(cdlPath)})\n\n| Offset | Type | Why |\n|---|---|---|\n`);
            appendFileSync(path, r.decisions.join('\n') + (r.decisions.length ? '\n' : ''));
            console.log(`  decisions: ${options.log}`);
        }
        ok = r.passed;
    }
    if (options.log && left.length) {
        // the paths the census did not take over, each with the instructions that lead there: places to read (harvestmoon-F5)
        const path = resolve(options.log);
        mkdirSync(dirname(path), { recursive: true });
        if (!existsSync(path)) writeFileSync(path, LOG_HEAD);
        appendFileSync(path, leftOutTable(cdlPath, left));
        console.log(`  paths left out: ${left.length}, with the instructions that lead there, in ${options.log}`);
    }
    const out = resolve(options.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(ops, null, 1) + '\n');
    console.log(`Spec: ${options.out} (${ops.length} operations). Next: blocks ${options.out} --dry-run${project.regionFlag}`);
    return ok;
}
