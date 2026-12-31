/**
 * `port`: carries the map of a finished region (the base) over to another region of the same game, one direction only.
 * It reads both ROMs and both maps and writes nothing to a map: a `blocks` spec and a `names` spec for what matches
 * for certain, a report of the rest, and optionally a JSON file of how the two ROMs differ.
 *
 * 1. Anchors: each part and file of the base whose bytes occur in the other ROM, once, or at the place its neighbours
 *    moved to.
 * 2. Code by shape: a Code part with no such match is compared instruction by instruction at the places its neighbours
 *    moved to: the same opcodes, the same constants, only the address operands (absolute and long) may differ.
 * 3. By name: a part or file still not found whose name the other map already has (a part, or a label of names/) is
 *    found there when its bytes are the same; else it differs (placed by hand, the bytes of the regions differ).
 * 4. Each part, file, types.json and overrides.json entry and name of the base is then put into one class against the
 *    map the other region has now: same, exact (the spec takes it), conflict (one of the two maps is wrong), differs
 *    (the other map has its name, with other bytes), similar (read it yourself) or missing (a difference of the regions).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { opcodeTable } from '../lib/overruns.ts';
import { labelOpeners } from '../lib/notes-common.ts';
import { buildMap, isBareArray, isRawType, readMapInput } from '../metrics/map.ts';
import type { MapEntry, MapInput } from '../metrics/map.ts';
import type { Project } from '../project.ts';

export type Opcodes = (number | 'm' | 'x' | 'c')[];

/** One region as `port` sees it */
export interface PortSide {
    rom: Uint8Array;
    map: MapInput;
    overrides: Record<string, Record<string, unknown>>;
    /** File offset -> name, from names/ */
    names: Map<number, string>;
    /** File offset -> the label the extract prints there now; only needed for the target */
    labels?: Map<number, string>;
    /** 1 for each byte that the tagged extract prints as a label: an address operand, which may differ between regions */
    addresses?: Uint8Array;
}

export type MatchKind = 'bytes' | 'shape';

/** Where a unit of the base is in the other ROM */
export interface Match { entry: MapEntry; at: number; kind: MatchKind }

export type PortClass = 'same' | 'exact' | 'conflict' | 'differs' | 'similar' | 'missing';

export interface PortItem {
    class: PortClass;
    /** part, file, types, overrides, name */
    what: string;
    /** The name or offset in the base, and what it says */
    base: string;
    from: number;
    /** The offset in the other region, when there is one */
    to: number | null;
    /** What the other region has there, or why it is in this class */
    detail: string;
}

export interface PortResult {
    matches: Match[];
    items: PortItem[];
    /** A `blocks` spec of what the class `exact` adds */
    spec: Record<string, unknown>[];
    /** A `names` spec of the names of class `exact` */
    names: { address: number; old: string; new: string }[];
    diff: PortDiff;
}

/** How the two ROMs differ, as ranges: the site can show it, and it holds no byte of either ROM */
export interface PortDiff {
    format: 1;
    from: { region: string; size: number };
    to: { region: string; size: number };
    /** [start in the base, start in the other ROM, length]: the same bytes, or the same code with other addresses */
    moved: [number, number, number][];
    /** [start, end] of base entries that are in the other ROM only in part, or with other constants */
    changed: [number, number][];
    /** [start, end] of base entries not found in the other ROM */
    onlyFrom: [number, number][];
}

/** A name that only says the kind and the offset */
const GENERATED = /^[a-z]+\d*_[0-9A-F]{6}$/;

/** Units shorter than this are matched only where their neighbours moved to: a short run of bytes is found too often */
const SHORT = 16;

const equalAt = (a: Uint8Array, s: number, b: Uint8Array, t: number, n: number): boolean => {
    if (t < 0 || t + n > b.length) return false;
    for (let i = 0; i < n; i++) if (a[s + i] !== b[t + i]) return false;
    return true;
};

/** Offsets in `hay` where `needle` occurs, at most `max` */
function occurrences(hay: Uint8Array, needle: Uint8Array, max = 2): number[] {
    const h = Buffer.from(hay.buffer, hay.byteOffset, hay.byteLength), found: number[] = [];
    for (let i = h.indexOf(needle); i >= 0 && found.length < max; i = h.indexOf(needle, i + 1)) found.push(i);
    return found;
}

/**
 * Whether the code at `a` (base) and `b` (other ROM), `length` bytes, is the same code with only its address operands
 * changed. M and X start at `m`, `x` and follow REP and SEP. A COP, BRK or an unknown size ends the comparison of
 * instructions: the rest must be the same bytes.
 */
export function sameShape(A: Uint8Array, a: number, B: Uint8Array, b: number, length: number, opcodes: Opcodes, m = true, x = true): boolean {
    if (b < 0 || b + length > B.length) return false;
    let i = 0;
    while (i < length) {
        const op = A[a + i];
        if (B[b + i] !== op) return false;
        const kind = opcodes[op];
        if (kind === 'c' || op === 0x00) return equalAt(A, a + i, B, b + i, length - i);
        const operand = kind === 'm' ? (m ? 1 : 2) : kind === 'x' ? (x ? 1 : 2) : kind;
        if (i + 1 + operand > length) return false;
        // absolute and long operands are addresses: they may differ; the rest are constants and relative branches
        const address = typeof kind === 'number' && kind >= 2 && !IMMEDIATE_16.has(op) && !RELATIVE_16.has(op);
        for (let k = 1; k <= operand; k++) if (A[a + i + k] !== B[b + i + k] && !address) return false;
        if (op === 0xC2) { m = m && !(A[a + i + 1] & 0x20); x = x && !(A[a + i + 1] & 0x10); }
        if (op === 0xE2) { m = m || !!(A[a + i + 1] & 0x20); x = x || !!(A[a + i + 1] & 0x10); }
        i += 1 + operand;
    }
    return true;
}
/**
 * Whether the code at `a` and `b` is the same routine with its addresses set aside (D3 of metrics): the same opcodes, so the
 * same addressing modes, and the same immediate constants (`#` operands, REP, SEP, PEA); every other operand is an address,
 * of the ROM or of RAM (direct page, absolute, long, a branch target), and may differ. M and X as in `sameShape`. A COP, BRK
 * or an unknown size ends the comparison of instructions: the rest must be the same bytes.
 */
export function sameInstructions(A: Uint8Array, a: number, B: Uint8Array, b: number, length: number, opcodes: Opcodes, m = true, x = true): boolean {
    if (b < 0 || b + length > B.length) return false;
    let i = 0;
    while (i < length) {
        const op = A[a + i];
        if (B[b + i] !== op) return false;
        const kind = opcodes[op];
        if (kind === 'c' || op === 0x00 || kind === undefined) return equalAt(A, a + i, B, b + i, length - i);
        const operand = kind === 'm' ? (m ? 1 : 2) : kind === 'x' ? (x ? 1 : 2) : kind;
        if (i + 1 + operand > length) return false;
        const constant = kind === 'm' || kind === 'x' || op === 0xC2 || op === 0xE2 || IMMEDIATE_16.has(op);
        if (constant) for (let k = 1; k <= operand; k++) if (A[a + i + k] !== B[b + i + k]) return false;
        if (op === 0xC2) { m = m && !(A[a + i + 1] & 0x20); x = x && !(A[a + i + 1] & 0x10); }
        if (op === 0xE2) { m = m || !!(A[a + i + 1] & 0x20); x = x || !!(A[a + i + 1] & 0x10); }
        i += 1 + operand;
    }
    return true;
}

/** Whether the bytes at `a` and `b` are the same, but for the bytes `mask` marks at `a` */
export function sameMasked(A: Uint8Array, a: number, B: Uint8Array, b: number, length: number, mask: Uint8Array): boolean {
    if (b < 0 || b + length > B.length) return false;
    for (let i = 0; i < length; i++) if (A[a + i] !== B[b + i] && !mask[a + i]) return false;
    return true;
}

/**
 * The operand bytes of addresses: what a tagged extract prints as a label (`JML $@code_00801D`, `LDA #&table`,
 * `COP [Cop1B] ( &text )`), and every absolute or long operand (`LDA $0B72`), as RAM may lie elsewhere in another region. One byte per byte of the ROM, 1 for such a byte.
 * With `everyOperand` (D3 of metrics) also direct page and relative operands: every operand but an immediate constant.
 */
export function addressMask(dir: string, rom: Uint8Array, opcodes: Opcodes, { everyOperand = false } = {}): Uint8Array {
    const mask = new Uint8Array(rom.length), TAGGED = /^\s+([A-Z]{3})\b([^;]*);\s*\{(\d+)\}/, LABEL = /[@&^]?\$?[@&^]?[A-Za-z_]\w*/;
    if (!existsSync(dir)) return mask;
    const isLabel = (text: string) => { const t = text.trim().replace(/^#/, ''); return /[A-Za-z_]/.test(t.replace(/\$[0-9A-Fa-f]+\b/g, '').replace(/,\s*[XYS]\b/g, '').replace(/\b[XYS]\b/g, '')) && LABEL.test(t); };
    for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith('.asm')) continue;
        for (const line of readFileSync(join(f.parentPath, f.name), 'utf-8').split(/\r?\n/)) {
            const t = TAGGED.exec(line);
            if (!t) continue;
            const at = Number(t[3]), operand = t[2].trim(), kind = opcodes[rom[at]];
            if (kind === 'c') {
                // COP [id] ( a, b, ... ): the opcode, the id, then each operand by its form
                let o = at + 2;
                for (const raw of (/\((.*)\)/.exec(operand)?.[1] ?? '').split(',').map(x => x.trim()).filter(Boolean)) {
                    const n = raw.startsWith('@') ? 3 : raw.startsWith('&') ? 2 : raw.startsWith('^') ? 1 : Math.ceil((/^#\$?([0-9A-F]+)$/i.exec(raw)?.[1].length ?? 2) / 2);
                    if (/^[@&^]/.test(raw)) mask.fill(1, o, o + n);
                    o += n;
                }
                continue;
            }
            const n = typeof kind === 'number' ? kind : /#\$?[@&^]/.test(operand) ? (/#\$?\^/.test(operand) ? 1 : 2) : Math.ceil((/#\$([0-9A-F]+)/i.exec(operand)?.[1].length ?? 2) / 2);
            // absolute and long operands are addresses too, also of RAM, whose layout may differ between regions
            const absolute = typeof kind === 'number' && (everyOperand ? kind >= 1 && !IMMEDIATE_8.has(rom[at]) && !IMMEDIATE_16.has(rom[at]) : kind >= 2 && !IMMEDIATE_16.has(rom[at]) && !RELATIVE_16.has(rom[at]));
            if (n > 0 && (absolute || isLabel(operand))) mask.fill(1, at + 1, at + 1 + n);
        }
    }
    return mask;
}

/** PEA #const and BRL/PER: 2-byte operands that are a constant or relative, not an address */
const IMMEDIATE_16 = new Set([0xF4]), RELATIVE_16 = new Set([0x82, 0x62]);
/** REP, SEP and WDM: 1-byte operands that are constants */
const IMMEDIATE_8 = new Set([0xC2, 0xE2, 0x42]);

/** M and X at an offset from overrides.json, true (8 bits) where it says nothing */
const flagsAt = (overrides: PortSide['overrides'], at: number): [boolean, boolean] => {
    const o = overrides[String(at)] ?? {};
    return [o.M === undefined ? true : o.M === 1, o.X === undefined ? true : o.X === 1];
};

/** The parts and files of a map, by start */
const unitsOf = (map: MapInput, size: number): MapEntry[] => buildMap({ ...map, size }).entries.filter(e => e.source === 'part' || e.source === 'file').sort((p, q) => p.start - q.start);

/** How far code may have moved from where its neighbours went, in bytes either way */
const SCAN = 0x200;

/** The distances that the nearest found units before and after unit `i` moved by, nearest first */
function nearDeltas(units: MapEntry[], found: Map<MapEntry, Match>, i: number, each = 2): number[] {
    const near: number[] = [];
    for (let k = i - 1, n = 0; k >= 0 && n < each; k--) { const f = found.get(units[k]); if (f) { near.push(f.at - units[k].start); n++; } }
    for (let k = i + 1, n = 0; k < units.length && n < each; k++) { const f = found.get(units[k]); if (f) { near.push(f.at - units[k].start); n++; } }
    return [...new Set(near)];
}

/** Finds each part and file of the base in the other ROM: by its bytes, then code by its shape where its neighbours moved */
export function matchUnits(from: PortSide, to: PortSide, opcodes: Opcodes, units = unitsOf(from.map, from.rom.length)): Match[] {
    const found = new Map<MapEntry, Match>();
    // pass 1: long units by their bytes, unique in the other ROM or at the place the last one moved to
    let delta = 0;
    for (const u of units) {
        const n = u.end - u.start;
        if (n < SHORT || u.ranges.length > 1) continue;
        if (equalAt(from.rom, u.start, to.rom, u.start + delta, n)) { found.set(u, { entry: u, at: u.start + delta, kind: 'bytes' }); continue; }
        const at = occurrences(to.rom, from.rom.subarray(u.start, u.end));
        if (at.length === 1) { found.set(u, { entry: u, at: at[0], kind: 'bytes' }); delta = at[0] - u.start; }
    }
    // pass 2: the rest at the place the neighbour before or after moved to
    const deltas = (i: number): number[] => nearDeltas(units, found, i);
    units.forEach((u, i) => {
        if (found.has(u) || u.ranges.length > 1) return;
        const n = u.end - u.start, near = deltas(i);
        // a short unit goes where a unit right next to it went, or where both neighbours agree it went
        const next = (k: number) => { const f = units[k] && found.get(units[k]); return f ? f.at - units[k].start : undefined; };
        const sure = n >= SHORT ? near : [next(i - 1), next(i + 1), ...(near.length === 1 ? near : [])].filter((d): d is number => d !== undefined && (units[i - 1]?.end === u.start || units[i + 1]?.start === u.end || near.length === 1));
        const bytes = sure.find(d => equalAt(from.rom, u.start, to.rom, u.start + d, n));
        if (bytes !== undefined) { found.set(u, { entry: u, at: u.start + bytes, kind: 'bytes' }); return; }
        if (u.type !== 'Code') return;
        const [m, x] = flagsAt(from.overrides, u.start), op = from.rom[u.start];
        const same = (at: number) => from.addresses ? sameMasked(from.rom, u.start, to.rom, at, n, from.addresses) : sameShape(from.rom, u.start, to.rom, at, n, opcodes, m, x);
        // code between moved neighbours moves by about as much: look a little around each distance
        for (const d of [...near, 0]) for (let k = 0; k <= SCAN; k = k > 0 ? -k : 1 - k) {
            const at = u.start + d + k;
            if (to.rom[at] === op && same(at)) { found.set(u, { entry: u, at, kind: 'shape' }); return; }
        }
    });
    return units.flatMap(u => found.get(u) ?? []);
}

/** The share of the same bytes from which a unit of the base is `similar` where it is compared (iog-F11: also metrics, P1) */
export const SIMILAR = 0.5;

/** The bytes in `[s, e)` that are the same at `t` in the other ROM, as a share */
export const likeness = (a: Uint8Array, s: number, e: number, b: Uint8Array, t: number): number => {
    let same = 0;
    for (let i = s; i < e; i++) if (b[t + i - s] === a[i]) same++;
    return e > s ? same / (e - s) : 0;
};

/** The whole comparison of two regions: classes, the specs of the exact class, the diff */
export function port(from: PortSide & { region: string }, to: PortSide & { region: string }, opcodes: Opcodes): PortResult {
    const units = unitsOf(from.map, from.rom.length), matches = matchUnits(from, to, opcodes, units), items: PortItem[] = [], spec: Record<string, unknown>[] = [], names: PortResult['names'] = [];
    const target = buildMap({ ...to.map, size: to.rom.length }), parts = target.entries.filter(e => e.source === 'part' || e.source === 'file').sort((p, q) => p.start - q.start);
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
    // by name: a unit not found whose name the other map has, as a part or file, a label of names/ or a block (a block
    // of one part in the base is often a block of several there). The same bytes there: found; else it differs (iog-F1)
    const byName = new Map<string, { name: string; start: number; end: number; type: string } | number>(), blocksThere = new Map<string, MapEntry[]>();
    for (const p of parts) if (!byName.has(p.name)) byName.set(p.name, p);
    for (const [o, n] of to.names) if (!byName.has(n)) byName.set(n, o);
    for (const p of parts) if (p.source === 'part') blocksThere.set(p.owner, [...(blocksThere.get(p.owner) ?? []), p]);
    for (const [block, list] of blocksThere) if (!byName.has(block)) byName.set(block, { name: `block ${block}: ${list.map(p => p.name).slice(0, 3).join(', ')}${list.length > 3 ? ', ...' : ''}`, start: list[0].start, end: Math.max(...list.map(p => p.end)), type: list.length === 1 ? list[0].type : 'parts' });
    const found = new Set(matches.map(m => m.entry)), named = new Map<MapEntry, { at: number; there: string }>();
    for (const u of units) {
        const t = found.has(u) || GENERATED.test(u.name) ? undefined : byName.get(u.name);
        if (t === undefined) continue;
        const at = typeof t === 'number' ? t : t.start;
        if (u.ranges.length <= 1 && (typeof t === 'number' || t.end - t.start === u.end - u.start) && equalAt(from.rom, u.start, to.rom, at, u.end - u.start)) matches.push({ entry: u, at, kind: 'bytes' });
        else named.set(u, { at, there: typeof t === 'number' ? `the label ${u.name} at ${hex(at)}` : `${t.name} ${hex(t.start)}-${hex(t.end)} (${t.type})` });
    }
    const namedUnits = [...named.keys()].sort((p, q) => p.start - q.start);
    /** The unit of the class differs that holds a base offset */
    const namedOf = (o: number): MapEntry | null => {
        let lo = 0, hi = namedUnits.length - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, e = namedUnits[mid]; if (o < e.start) hi = mid - 1; else if (o >= e.end) lo = mid + 1; else return e; }
        return null;
    };
    const matchOf = new Map(matches.map(m => [m.entry, m]));
    const startsAt = new Map<number, MapEntry[]>();
    for (const p of parts) startsAt.set(p.start, [...(startsAt.get(p.start) ?? []), p]);
    /** The parts and files that overlap [s, e) */
    const overlapping = (s: number, e: number): MapEntry[] => { const out: MapEntry[] = []; let lo = 0, hi = parts.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (parts[mid].start < s) lo = mid + 1; else hi = mid; } for (let k = Math.max(0, lo - 64); k < parts.length && parts[k].start < e; k++) if (parts[k].end > s) out.push(parts[k]); return out; };
    const add = (item: PortItem) => items.push(item);

    // where each base offset went: the delta of the unit that holds it
    const byStart = [...matches].sort((p, q) => p.entry.start - q.entry.start);
    const moveOf = (at: number): Match | null => {
        let lo = 0, hi = byStart.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1, e = byStart[mid].entry;
            if (at < e.start) hi = mid - 1; else if (at >= e.end) lo = mid + 1; else return byStart[mid];
        }
        return null;
    };

    // parts and files. The parts of the other region as the spec cuts them, by start
    const retype: Record<string, string> = {}, labelsNow = new Map(to.labels ?? []), partNames = new Map<number, string>();
    const sim = parts.filter(p => p.source === 'part').map(p => ({ name: p.name, start: p.start, end: p.end, type: p.type }));
    const taken = new Set([...sim.map(p => p.name), ...parts.map(p => p.name)]);
    const holderOf = (s: number, e: number) => {
        let lo = 0, hi = sim.length - 1, at = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (sim[mid].start <= s) { at = mid; lo = mid + 1; } else hi = mid - 1; }
        return at >= 0 && sim[at].end >= e ? sim[at] : null;
    };
    const cuts: Record<string, unknown>[] = [];
    const cutAt = (p: (typeof sim)[number], at: number, name: string) => {
        cuts.push({ op: 'split-part', part: p.name, at, name });
        const q = { name, start: at, end: p.end, type: p.type };
        p.end = at;
        sim.splice(sim.indexOf(p) + 1, 0, q);
        labelsNow.set(at, name); taken.add(name);
        return q;
    };
    /** The name of a cut at `at`: the label the extract prints there */
    const newName = (at: number, _p: unknown) => labelsNow.get(at)!;
    /** A part of the base with a name of its own: its name goes to the part of the other region, through the names spec */
    const partName = (u: MapEntry, at: number, current: string) => {
        if (!GENERATED.test(u.name) && u.name !== current && !from.names.has(u.start)) partNames.set(at, current);
    };
    const unitItems = new Map<PortItem, MapEntry>();
    units.forEach((u, index) => {
        const what = u.source === 'file' ? 'file' : 'part', m = matchOf.get(u), before = items.length;
        if (!m && named.has(u)) {
            const { at, there } = named.get(u)!;
            add({ class: 'differs', what, base: `${u.name} (${u.type})`, from: u.start, to: at, detail: `the other map has it: ${there}, ${Math.round(likeness(from.rom, u.start, u.end, to.rom, at) * 100)} % of the bytes the same there` });
            unitItems.set(items.at(-1)!, u);
            return;
        }
        if (!m) {
            let like = 0, best: number | null = null;
            for (const d of nearDeltas(units, matchOf, index)) { const l = likeness(from.rom, u.start, u.end, to.rom, u.start + d); if (l > like) { like = l; best = u.start + d; } }
            add({ class: like >= SIMILAR ? 'similar' : 'missing', what, base: `${u.name} (${u.type})`, from: u.start, to: like >= SIMILAR ? best : null, detail: like >= SIMILAR ? `${Math.round(like * 100)} % of the bytes are the same where its neighbours moved: read it` : 'not found: neither its bytes nor the same code where its neighbours moved' });
            unitItems.set(items.at(-1)!, u);
            return;
        }
        const s = m.at, e = m.at + u.end - u.start, there = (startsAt.get(s) ?? []).find(p => p.end === e && p.source === u.source);
        const by = m.kind === 'shape' ? ', the same code with other addresses' : '';
        const inside = what === 'part' && !there ? holderOf(s, e) : null;
        // a cut only where the extract prints a label: an instruction or entry starts there, and its name stays
        const cuttable = (at: number) => at === inside!.start || at === inside!.end || (labelsNow.has(at) && !taken.has(labelsNow.get(at)!));
        /** Why the extract gives no cut at `at`: no label there, or its label is the name of another part already */
        const noCut = (at: number, end: string) => labelsNow.has(at) ? `the label ${labelsNow.get(at)} at its ${end} ${hex(at)} is the name of another part there` : `the extract prints no label at its ${end} ${hex(at)}`;
        // no Code part is cut: a cut of code may change how the rest of the routine reads (the state at a part start), which
        // the dry run of `blocks` refuses; that cut is for the agent, who reads it. Any other part is cut where the extract
        // prints a label at both ends, and the piece takes the type of the base (Code out of an actor-def, iog-F5). A table
        // of pointers or numbers is cut only for a unit of its own type: what stays of it would be read as entries
        const table = (t: string) => /^[&@*^~]/.test(t) || isBareArray(t);
        const typeFits = !!inside && (inside.type === u.type || isRawType(inside.type) || !table(inside.type));
        if (inside && inside.type !== 'Code' && typeFits && cuttable(s) && cuttable(e)) {
            // one part of the other region holds it: cut it out, then type it
            const was = `${inside.name} ${hex(inside.start)}-${hex(inside.end)}`;
            let piece = inside;
            if (s > piece.start) piece = cutAt(piece, s, newName(s, piece));
            if (e < piece.end) cutAt(piece, e, newName(e, piece));
            if (piece.type !== u.type) retype[piece.name] = u.type;
            partName(u, s, piece.name);
            add({ class: 'exact', what, base: `${u.name} (${u.type})`, from: u.start, to: s, detail: `cut out of ${was}${by}` });
        } else if (!there) {
            const covering = overlapping(s, e).map(p => `${p.name} ${hex(p.start)}-${hex(p.end)}`);
            const why = inside?.type === 'Code' ? `found at ${hex(s)}${by}, inside the code part ${inside.name} ${hex(inside.start)}-${hex(inside.end)}: cut it with split-part if it is a unit of its own there` : inside ? `found at ${hex(s)}${by}, inside ${inside.name} (${inside.type}), but ${!cuttable(s) ? noCut(s, 'start') : !cuttable(e) ? noCut(e, 'end') : `it is a table of other entries: what stays of it around a cut would be read as entries; end the table at its last entry first`}` : `found at ${hex(s)}${by}, but the ${what}s there are cut otherwise: ${covering.slice(0, 3).join(', ') || 'none'}`;
            add({ class: 'conflict', what, base: `${u.name} (${u.type})`, from: u.start, to: s, detail: why });
        } else if (there.type === u.type) { add({ class: 'same', what, base: u.name, from: u.start, to: s, detail: there.name }); if (what === 'part') partName(u, s, there.name); }
        else if (isRawType(there.type)) {
            add({ class: 'exact', what, base: `${u.name} (${u.type})`, from: u.start, to: s, detail: `${there.name} is ${there.type}${by}` });
            if (what === 'part') { retype[there.name] = u.type; partName(u, s, there.name); } else spec.push({ op: 'file', name: there.name, type: u.type });
        } else add({ class: 'conflict', what, base: `${u.name} (${u.type})`, from: u.start, to: s, detail: `${there.name} is ${there.type}${by}` });
        if (items.length > before) unitItems.set(items.at(-1)!, u);
    });
    spec.unshift(...cuts);
    for (const [part, type] of Object.entries(retype)) spec.push({ op: 'type', part, type });

    // entries at an offset: types.json, overrides.json, names
    const at = (o: number): number | null => { const m = moveOf(o); return m ? o + m.at - m.entry.start : null; };
    /** An entry whose unit was not found: inside a unit of the class differs, or missing */
    const notFound = (what: string, base: string, o: number): PortItem => {
        const u = namedOf(o);
        return u ? { class: 'differs', what, base, from: o, to: null, detail: `inside ${u.name}, which the other map has at ${hex(named.get(u)!.at)} with other bytes: read where it goes` }
            : { class: 'missing', what, base, from: o, to: null, detail: 'its part or file was not found' };
    };
    const settle = (what: 'types' | 'overrides', table: Record<string, unknown>, theirs: Record<string, unknown>) => {
        const set: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(table)) {
            const o = Number(key), t = at(o), text = JSON.stringify(value);
            if (!Number.isInteger(o)) continue;
            if (t === null) { add(notFound(what, `${hex(o)} ${text}`, o)); continue; }
            const mine = theirs[String(t)];
            if (mine === undefined) { set[t] = value; add({ class: 'exact', what, base: `${hex(o)} ${text}`, from: o, to: t, detail: 'not set there' }); }
            else if (JSON.stringify(mine) === text) add({ class: 'same', what, base: hex(o), from: o, to: t, detail: '' });
            else add({ class: 'conflict', what, base: `${hex(o)} ${text}`, from: o, to: t, detail: `there: ${JSON.stringify(mine)}` });
        }
        if (Object.keys(set).length) spec.push({ op: what, set });
    };
    settle('types', from.map.types, to.map.types);
    settle('overrides', from.overrides, to.overrides);

    const used = new Set(to.names.values());
    /** A name that ends in its own offset takes the offset of the other region */
    const renamed = (name: string, o: number, t: number): string => name.endsWith(`_${hex(o)}`) ? `${name.slice(0, -6)}${hex(t)}` : name;
    for (const [o, base] of from.names) {
        const t = at(o), name = t === null ? base : renamed(base, o, t);
        if (t === null) { add(notFound('name', name, o)); continue; }
        const mine = to.names.get(t);
        if (mine === name) add({ class: 'same', what: 'name', base: name, from: o, to: t, detail: '' });
        else if (mine !== undefined) add({ class: 'conflict', what: 'name', base: name, from: o, to: t, detail: `named ${mine} there` });
        else if (used.has(name)) add({ class: 'conflict', what: 'name', base: name, from: o, to: t, detail: 'the name is used at another place there' });
        else {
            const old = labelsNow.get(t);
            if (old === undefined) add({ class: 'similar', what: 'name', base: name, from: o, to: t, detail: 'the extract has no label there: read where it belongs' });
            else { names.push({ address: t, old, new: name }); used.add(name); add({ class: 'exact', what: 'name', base: name, from: o, to: t, detail: old }); }
        }
    }

    for (const u of units) {
        const m = matchOf.get(u), t = m?.at, current = t === undefined ? undefined : partNames.get(t);
        if (t === undefined || current === undefined) continue;
        const name = renamed(u.name, u.start, t);
        if (used.has(name) || taken.has(name)) { add({ class: 'conflict', what: 'name', base: u.name, from: u.start, to: t, detail: 'the name is used at another place there' }); continue; }
        names.push({ address: t, old: current, new: name }); used.add(name);
        add({ class: 'exact', what: 'name', base: u.name, from: u.start, to: t, detail: current });
    }

    // the diff: runs of units that moved by the same distance
    const moved: [number, number, number][] = [];
    for (const m of byStart) {
        const last = moved.at(-1), n = m.entry.end - m.entry.start;
        if (last && last[0] + last[2] === m.entry.start && last[1] + last[2] === m.at) last[2] += n;
        else moved.push([m.entry.start, m.at, n]);
    }
    const ranges = (c: PortClass) => [...unitItems].filter(([i]) => i.class === c).map(([, u]) => [u.start, u.end] as [number, number]);
    const diff: PortDiff = { format: 1, from: { region: from.region, size: from.rom.length }, to: { region: to.region, size: to.rom.length }, moved, changed: [...ranges('similar'), ...ranges('differs')].sort((p, q) => p[0] - q[0]), onlyFrom: ranges('missing') };
    return { matches, items, spec, names, diff };
}

/** Names of a region, file offset -> name */
export function readNames(gameDir: string, region: string): Map<number, string> {
    const dir = join(gameDir, 'regions', region, 'names'), names = new Map<number, string>();
    if (existsSync(dir)) for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
        for (const [at, name] of Object.entries<string>(JSON.parse(readFileSync(join(dir, file), 'utf-8')))) if (/^\d+$/.test(at)) names.set(Number(at), name);
    }
    return names;
}

/**
 * The labels a tagged extract prints, by file offset: a label with the offset in its name, a label whose next line is
 * tagged (blank lines and comments between), and a name of names/ (`names`, file offset -> name) that the extract
 * prints as a label. A label of a struct (`gw82_wall_spear [` then `actor-def < ... {`) has no tag of its own: its
 * offset comes from names/, never from a tagged line further down (iog-F5).
 */
export function extractLabels(dir: string, names: Map<number, string> = new Map()): Map<number, string> {
    const labels = new Map<number, string>(), printed = new Set<string>();
    if (!existsSync(dir)) return labels;
    const LABEL = new RegExp(`^(?:(\\w+) [${labelOpeners()}]|\\s{2}(\\w+):)`), TAG = /;\s*\{(\d+)\}/;
    for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith('.asm')) continue;
        let pending: string | null = null;
        for (const line of readFileSync(join(f.parentPath, f.name), 'utf-8').split(/\r?\n/)) {
            const l = LABEL.exec(line);
            if (l) {
                const name = l[1] ?? l[2], g = /_([0-9A-F]{6})$/.exec(name);
                printed.add(name);
                if (g) { labels.set(parseInt(g[1], 16), name); pending = null; } else pending = name;
                continue;
            }
            if (!pending) continue;
            const t = TAG.exec(line);
            if (t) { labels.set(Number(t[1]), pending); pending = null; }
            else if (line.trim() && !line.trim().startsWith(';')) pending = null;
        }
    }
    for (const [at, name] of names) if (printed.has(name) && !labels.has(at)) labels.set(at, name);
    return labels;
}

export interface PortOptions { from: Project; to: Project; out?: string; names?: string; diff?: string; top?: number }

const CLASSES: [PortClass, string][] = [
    ['exact', 'Exact: the spec takes these'],
    ['conflict', 'Conflict: found, but the other map says something else; one of the two maps is wrong'],
    ['differs', 'Differs: the other map has the name, with other bytes there (placed already; the regions differ there)'],
    ['similar', 'Similar: read these yourself'],
    ['missing', 'Missing: not in this ROM, a difference of the regions'],
    ['same', 'Same in both maps'],
];

/**
 * One region of a game folder as `port` reads it: its ROM, map, overrides and names. The base (`labels` false) also gets
 * the address operands of its extract; the other region (`labels` true) the labels its extract prints.
 */
export function portSide(p: Project, labels: boolean): PortSide & { region: string } {
    const rom = new Uint8Array(readFileSync(p.romPath())), read = (f: string) => existsSync(join(p.dbDir, f)) ? JSON.parse(readFileSync(join(p.dbDir, f), 'utf-8')) : {};
    const opcodes = opcodeTable(p.core.snes.addressingModes as any);
    return { region: p.region, rom, map: readMapInput(p.game!.folder, p.region, rom.length), overrides: read('overrides.json'), names: readNames(p.game!.folder, p.region), ...(labels ? { labels: extractLabels(p.extractedDir, readNames(p.game!.folder, p.region)) } : { addresses: addressMask(p.extractedDir, rom, opcodes) }) };
}

/** The command: compares, prints the classes, writes the specs and the diff it was asked for */
export function runPort({ from, to, out, names: namesOut, diff: diffOut, top = 10 }: PortOptions): boolean {
    if (!from.game || !to.game) { console.error('port works in a repository with game folders (games/<id>/game.json)'); return false; }
    if (from.region === to.region) { console.error(`--from names the region itself (${to.region}): give the base region`); return false; }
    const side = portSide;
    const target = side(to, true);
    if (!(target as { labels?: Map<number, string> }).labels?.size) console.error(`Warning: no extract of ${to.region} in ${to.extractedDir}: names are listed as similar. Run npm run extract (tagged) first`);
    const r = port(side(from, false), target, opcodeTable(to.core.snes.addressingModes as any));
    const count = (c: PortClass, what?: string) => r.items.filter(i => i.class === c && (what === undefined || i.what === what)).length;
    console.log(`port ${to.game.id} ${from.region} -> ${to.region}: ${r.matches.length} parts and files found (${r.matches.filter(m => m.kind === 'shape').length} of them code with other addresses)`);
    for (const [c, title] of CLASSES) {
        const list = r.items.filter(i => i.class === c);
        if (!list.length) continue;
        const kinds = ['part', 'file', 'types', 'overrides', 'name'].map(w => [w, count(c, w)] as const).filter(([, n]) => n).map(([w, n]) => `${n} ${w}`).join(', ');
        console.log(`\n${title}: ${kinds}`);
        if (c === 'same') continue;
        const hex = (n: number | null) => n === null ? '------' : n.toString(16).toUpperCase().padStart(6, '0');
        for (const i of list.filter(i => i.what === 'part' || i.what === 'file').concat(list.filter(i => i.what !== 'part' && i.what !== 'file')).slice(0, top)) console.log(`  ${i.what.padEnd(9)} ${hex(i.from)} -> ${hex(i.to)}  ${i.base}${i.detail ? `: ${i.detail}` : ''}`);
        if (list.length > top) console.log(`  and ${list.length - top} more (--top=N)`);
    }
    const write = (path: string | undefined, value: unknown, what: string) => { if (path) { writeFileSync(path, JSON.stringify(value, null, 2) + '\n'); console.log(`\n${what}: ${relative(process.cwd(), path) || path}`); } };
    write(out, r.spec, `blocks spec (${r.spec.length} operations; run it with --dry-run first, for the region ${to.region})`);
    write(namesOut, r.names, `names spec (${r.names.length} names; npm run names -- <spec> --region=${to.region} --dry-run)`);
    write(diffOut, r.diff, 'diff of the two ROMs');
    if (!out && !namesOut && (r.spec.length || r.names.length)) console.log(`\nWrite what the class "exact" adds with --out=<blocks spec> and --names=<names spec>`);
    return true;
}
