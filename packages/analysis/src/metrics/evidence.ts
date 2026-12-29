/**
 * What supports the types of a map: the `Verified` metric. The byte-exact test passes whatever a byte is called, so it
 * says nothing about that. Here a typed byte counts as verified when something independent leads to it:
 *
 *   trace      an emulator ran it (`traces`), and the map says Code. Or a trace read it as data, and the map says data:
 *              only the bytes that trace read count, only in a data unit or file whose range fits its type (as for a
 *              reference), and only from a trace that ran no code the map does not know: every byte it ran is an
 *              instruction of the extract. Such a read is not followed: what the data points at is not reached by it
 *   reference  code that is itself reached from the CPU vectors or from traced code leads to it: control flow for code,
 *              an operand or a pointer table for data, text and files; and the range fits its type. A bank byte alone
 *              leads nowhere, except to what starts its bank half when its routine has no constant for the low word (iog-F9)
 *   check      the bytes prove it themselves: the header, and filler that is one value throughout
 *   review     somebody read it and said why it is right although nothing leads to it (`review`)
 *   twin       the region it extends has the same bytes or the same code there, with the same type, and verified (`metrics`
 *              marks these after the others, with `port`'s matching)
 *
 * A routine of `notes/<region>/inlineTables.json` takes the table that follows its call: a typed data unit that starts at the
 * byte after a JSR or JSL to it counts as referred to by the call, and is read when the call is reached; the call does not
 * go on into it.
 *
 * Disputed is the opposite: the bytes speak against the type. It counts as not verified, and nothing is followed from it.
 */
import { refsOfLine } from '../lib/asm-index.ts';
import type { AsmTree, AsmUnit, LabelInfo, RefForm } from '../lib/asm-index.ts';
import type { MapEntry, RomMap } from './map.ts';
import { callTarget } from '../census/follow.ts';
import type { TraceReads } from './trace.ts';

export const NOTHING = 0, TRACE = 1, REFERENCE = 2, CHECK = 3, REVIEW = 4, DISPUTED = 5, TWIN = 6;

/** A place with a reason, for a reader. `at` is the file offset */
export interface Finding { name: string; at: number; bytes: number; why: string }

export interface EvidenceInput {
    tree: AsmTree;
    rom: Uint8Array;
    map: RomMap;
    loRom: boolean;
    /** Label -> file offset, for labels whose name does not tell it */
    offsets: ReadonlyMap<string, number>;
    /** Offsets of the 2-byte vectors that config.json lists beside those of the CPU */
    entryPoints: readonly number[];
    /** Size of the instruction at an offset without looking at M and X: null when they decide it, or for an unknown COP */
    size(at: number): number | null;
    /** Whether the COP command with this id ends the code */
    halts(id: number): boolean;
    /** Bytes of one value of a type, null when it varies */
    typeSize(type: string): number | null;
    /** Marks around a string in the asm, with the names of its commands that look like an unknown byte (`[0A]`) */
    strings: { delimiter: string; hexCommands: ReadonlySet<string> }[];
    /** Executed ranges of the traces */
    executed: readonly (readonly [number, number])[];
    /** Files that do not decode or do not come out the same again, and files whose data ends elsewhere than their range */
    files: { broken: ReadonlyMap<string, string>; loose: ReadonlyMap<string, string> };
    /** Files that are read one after the other from the first one: file -> the files after it */
    chains: ReadonlyMap<string, readonly string[]>;
    /** Labels of code with an instruction no game runs, with the reason (`dataAsCode`) */
    impossible: ReadonlyMap<string, string>;
    /** The game handles BRK, so code goes on after one */
    brk: boolean;
    /** Parts and files that a reviewer verified */
    reviewed: ReadonlySet<string>;
    /** Labels of routines that take the table after their call (notes/<region>/inlineTables.json) */
    inlineTables?: readonly string[];
    /** Traces with read ranges, each with its own executed ranges */
    reads?: readonly TraceReads[];
}

/** What the reads of one trace count: nothing when it ran code the map does not know */
export interface TraceReadResult { trace: string; counted: boolean; bytes: number; why: string }

export interface Evidence {
    /** For each byte what supports its type; only typed bytes have a value */
    state: Uint8Array;
    disputed: Finding[];
    /** Reached, but its range does not fit its type: not verified */
    unfit: Finding[];
    /** Typed data that nothing at all refers to */
    unreferenced: Finding[];
    /** The units of the asm, label to label, with their range; -1 where a label has no offset. Files of files.json are not among them */
    units: EvidenceUnit[];
    /** Calls to the routines of `inlineTables`, the tables right after them, and the listed labels that are no routine here */
    inline: { calls: number; tables: number; unknown: string[] };
    /** Unit or file -> the references to it from other units: instructions and table entries, each one counted */
    references: Map<string, number>;
    /** Unit or file -> the units and files whose instructions or entries refer to it (D2: a file that a documented unit reaches) */
    referredBy: Map<string, Set<string>>;
    /** For each trace with read ranges, whether its reads count and the bytes that only they support */
    reads: TraceReadResult[];
    /**
     * Units and files with typed bytes that nothing verifies, the largest first, each with why (rs1-R31). Reads `state` when
     * called: call it after the twins are marked
     */
    unverified(): Unverified[];
    /** Bytes that a trace ran and the map does not have as code (data, Binary, or no entry), by the part that holds them, the largest first: the exit check of M4 */
    outsideCode: { bytes: number; places: { name: string; at: number; bytes: number }[] };
}

/**
 * Why a unit or file counts as mapped but not verified:
 *   unreferenced   nothing refers to it
 *   unverified     only units that are not reached themselves refer to it; `by` is the first, `root` where that chain begins
 *   not-followed   a reached or verified unit refers to it, but that reference leads nowhere: `by` is that unit
 *   unfit          reached, but its range does not fit its type
 *   partly         reached, but some of its bytes are not: code that no branch reaches
 */
export type UnverifiedKind = 'unreferenced' | 'unverified' | 'not-followed' | 'unfit' | 'partly';
export interface Unverified extends Finding { kind: UnverifiedKind; by?: string; root?: string }

export interface EvidenceUnit { label: string; file: string; start: number; end: number; code: boolean }

interface Target { label: string; form: RefForm }
interface Instruction { at: number; op: number; text: string; refs: Target[]; end: number; unit: number }
interface Unit { label: string; file: string; start: number; end: number; code: boolean; refs: Target[]; first: number[]; strange: string | null; asset: string | null; text?: boolean; runsOn?: boolean }

const TAGGED = /^\s+([A-Z]{3})\b([^;]*);\s*\{(\d+)\}/, SUB = /^\s{2}(\w+):\s*(?:;.*)?$/;
/** BRA, BRL, JMP, JML, RTI, RTS, RTL, STP */
const ENDS = new Set([0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x40, 0x60, 0x6B, 0xDB]);
const FLOW = new Set([0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x20, 0x22, 0xFC, 0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0]);
/** LDA, LDX, LDY, ADC, SBC, ORA immediate: the instructions that put a constant into an address (iog-F9) */
const BUILDS = new Set([0xA9, 0xA2, 0xA0, 0x69, 0xE9, 0x09]);
const COP = 0x02, BRK = 0x00, PEA = 0xF4, PEI = 0xD4, PER = 0x62;
/** COP, BRK, ABORT, NMI, IRQ in native mode, and COP, ABORT, NMI, RESET, IRQ in emulation mode. The others are not wired */
const VECTORS = [0xE4, 0xE6, 0xE8, 0xEA, 0xEE, 0xF4, 0xF8, 0xFA, 0xFC, 0xFE];

/** Why `strangeText` objects to a string that ends in `[>]`: it fits when the next string follows at once (core guide 09) */
export const OPEN_END = 'the text has no end of its own';

/** The part of a unit's text that is not known text: a byte without a character (`[8F]`), or no end (`[>]`) */
export function strangeText(body: readonly string[], strings: EvidenceInput['strings']): string | null {
    let open: EvidenceInput['strings'][number] | null = null;
    for (const line of body) for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (!open) {
            if (c === ';') break;
            open = strings.find(s => s.delimiter === c) ?? null;
        } else if (c === open.delimiter) open = null;
        else if (c === '[') {
            if (line.startsWith('[>]', i)) return OPEN_END;
            const m = /^\[([0-9A-F]{2})\]/.exec(line.slice(i, i + 4));
            if (m && !open.hexCommands.has(m[1])) return `the text has a byte without a character, ${m[0]}`;
        }
    }
    return null;
}

/**
 * Whether a unit's bytes have no end of their own, so that a reader goes on into whatever follows: its last line closes a
 * list with `]!` on a line of its own (no delimiter written) after a record that is not a bare number, or its text ends in
 * `[>]`. A list closed with `]`, text with its end, and a list whose last line before `]!` is a number such as `#FF` (core
 * spells the delimiter as a value there) do not
 */
export function runsOn(body: readonly string[], strings: EvidenceInput['strings']): boolean {
    const lines = body.map((raw, i) => (i === 0 ? raw.slice(raw.search(/\s|$/)) : raw).trim()).map((line, i) => ({ line, i })).filter(({ line }) => line && !line.startsWith(';'));
    const last = lines.at(-1);
    if (!last) return false;
    if (/^\]!(\s*;.*)?$/.test(last.line)) {
        const before = lines.at(-2);
        return !!before && before.i > 0 && !/^[#$][\w$]*(\s*;.*)?$/.test(before.line);
    }
    const m = /\[>\](.)\s*(;.*)?$/.exec(last.line);
    return !!m && strings.some(s => s.delimiter === m[1]);
}

export function collectEvidence(input: EvidenceInput): Evidence {
    const { tree, rom, map, loRom, offsets } = input, size = rom.length;
    const state = new Uint8Array(size), disputed: Finding[] = [], unfit: Finding[] = [], unreferenced: Finding[] = [];
    const assets = new Map<string, MapEntry>(map.entries.filter(e => e.source === 'file').map(e => [e.name, e]));

    // labels of the asm, and the files of files.json, which references name too
    const labels = new Map<string, LabelInfo>(tree.labels);
    for (const e of map.entries) if (e.source === 'part' && !labels.has(e.name)) labels.set(e.name, { file: e.owner, top: e.name, sub: false, kind: 'data' });
    for (const name of assets.keys()) if (!labels.has(name)) labels.set(name, { file: name, top: name, sub: false, kind: 'data' });

    // ---- the asm as units (label to label) and instructions
    const units: Unit[] = [], code = new Map<number, Instruction>(), unitOf = new Map<string, number>(), subAt = new Map<string, number>();
    const assetRefs = new Map<string, Target[]>();
    const read = (unit: AsmUnit, file: string) => {
        const generated = /_([0-9A-F]{6})$/.exec(unit.label), asset = assets.has(file) ? file : null;
        const start = asset ? -1 : offsets.get(unit.label) ?? (generated ? parseInt(generated[1], 16) : -1);
        // a block that the game's postprocessor writes has labels without an offset: they are part of what stands before
        if (!asset && start < 0) {
            const host = units.at(-1)?.file === file && units.at(-1)!.start >= 0 ? units.length - 1 : -1, part = map.entries.find(e => e.source === 'part' && e.owner === file);
            if (host >= 0 || part) {
                const at = host >= 0 ? host : units.push({ label: part!.name, file, start: part!.start, end: part!.start, code: false, refs: [], first: [], strange: null, asset: null }) - 1;
                unit.body.forEach((line, i) => refsOfLine(i === 0 ? line.slice(unit.label.length) : line, labels, i > 0, false, (label, form) => units[at].refs.push({ label, form })));
                unitOf.set(unit.label, at);
                if (part && !unitOf.has(part.name)) unitOf.set(part.name, at);
                return;
            }
        }
        const u: Unit = { label: unit.label, file, start, end: start, code: unit.kind === 'code', refs: [], first: [], strange: strangeText([unit.body[0].slice(unit.label.length), ...unit.body.slice(1)], input.strings), asset,
            text: input.strings.some(t => unit.body[0].slice(unit.label.length).trimStart().startsWith(t.delimiter)), runsOn: runsOn(unit.body, input.strings) };
        const index = units.length, text = unit.body[0].slice(unit.label.length).trimStart().startsWith('`');
        const waiting: string[] = [];
        let after = false;   // the line before was an instruction
        unit.body.forEach((raw, i) => {
            const line = i === 0 ? raw.slice(unit.label.length) : raw, sub = i > 0 ? SUB.exec(line) : null;
            if (sub) { waiting.push(sub[1]); return; }
            const m = i > 0 ? TAGGED.exec(line) : null, refs: Target[] = [];
            refsOfLine(line, labels, i > 0, text, (label, form) => refs.push({ label, form }));
            if (!m) { u.refs.push(...refs); if (line.trim() && !line.trim().startsWith(';')) after = false; return; }
            const at = Number(m[3]);
            if (at >= size) return;
            code.set(at, { at, op: rom[at], text: m[2].trim(), refs, end: at + 1, unit: index });
            for (const label of waiting.splice(0)) subAt.set(label, at);
            if (!after) u.first.push(at);
            after = true;
        });
        units.push(u);
        if (!unitOf.has(unit.label)) unitOf.set(unit.label, index);
        if (asset) assetRefs.set(asset, [...(assetRefs.get(asset) ?? []), ...u.refs]);
    };
    for (const file of tree.files.values()) for (const unit of file.units) read(unit, file.name);

    // a unit ends at the next label, the end of its part or the start of a file
    const parts = map.entries.filter(e => e.source === 'part');
    const stops = [...new Set([...units.map(u => u.start), ...parts.flatMap(p => [p.start, p.end]), ...[...assets.values()].flatMap(f => f.ranges.map(r => r[0])), size])].filter(at => at >= 0).sort((a, b) => a - b);
    const nextStop = (at: number) => { let lo = 0, hi = stops.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (stops[mid] <= at) lo = mid + 1; else hi = mid; } return stops[lo] ?? size; };
    for (const u of units) if (u.start >= 0) u.end = nextStop(u.start);
    const dataAt = new Map<number, number>();
    units.forEach((u, index) => { if (u.start >= 0 && !u.code && !u.asset && !dataAt.has(u.start)) dataAt.set(u.start, index); });
    const starts = [...code.keys()].sort((a, b) => a - b);
    for (const [i, at] of starts.entries()) {
        const known = input.size(at), next = starts[i + 1] ?? size;
        // an immediate whose size M or X decides ends where the next line starts; the last one of a run is the shorter one
        code.get(at)!.end = known !== null ? Math.min(at + known, next) : next - at <= 3 ? next : at + (/#\$?[\w&^@]*[0-9A-F]{4}|#\$?&/.test(code.get(at)!.text) ? 3 : 2);
    }
    const isCode = new Uint8Array(size);
    for (const i of code.values()) isCode.fill(1, i.at, i.end);

    // ---- what the bytes speak against
    const mark = (from: number, to: number, value: number, only?: (at: number) => boolean) => {
        let marked = 0;
        for (let at = from; at < to; at++) if (map.typed[at] && state[at] !== DISPUTED && (value === DISPUTED || state[at] === NOTHING) && (!only || only(at))) { state[at] = value; marked++; }
        return marked;
    };
    const badUnits = new Set<number>(), badFiles = new Set<string>();
    for (const [label, why] of input.impossible) {
        const index = unitOf.get(label), u = index === undefined ? undefined : units[index];
        if (!u || u.start < 0) continue;
        badUnits.add(index!);
        const bytes = mark(u.start, u.end, DISPUTED);
        if (bytes) disputed.push({ name: label, at: u.start, bytes, why });
    }
    for (const [name, why] of input.files.broken) {
        const f = assets.get(name);
        if (!f) continue;
        badFiles.add(name);
        const bytes = f.ranges.reduce((n, [s, e]) => n + mark(s, e, DISPUTED), 0);
        if (bytes) disputed.push({ name, at: f.start, bytes, why });
    }
    const ran = new Uint8Array(size);
    for (const [from, to] of input.executed) ran.fill(1, from, Math.min(to, size));
    const outside = new Map<string, { name: string; at: number; bytes: number }>();
    let outsideBytes = 0;
    for (let at = 0; at < size; at++) {
        if (!ran[at] || isCode[at]) continue;
        const entry = map.owner[at] ? map.entries[map.owner[at] - 1] : null;
        if (entry?.source === 'header') continue;
        outsideBytes++;
        const name = entry?.name ?? '(no entry)', found = outside.get(name);
        if (found) found.bytes++; else outside.set(name, { name, at, bytes: 1 });
    }
    const ranAsData = new Map<number, { at: number; bytes: number }>();
    for (let at = 0; at < size; at++) if (ran[at] && map.typed[at] && !isCode[at] && map.entries[map.owner[at] - 1].source !== 'header') {
        const found = ranAsData.get(map.owner[at]);
        if (found) found.bytes++; else ranAsData.set(map.owner[at], { at, bytes: 1 });
        state[at] = DISPUTED;
    }
    for (const [owner, { at, bytes }] of ranAsData) disputed.push({ name: map.entries[owner - 1].name, at, bytes, why: `a trace ran it, the map says ${map.entries[owner - 1].type}` });

    // ---- follow what leads where
    const queue: Instruction[] = [], seenCode = new Set<number>(), seenData = new Set<number>(), seenFiles = new Set<string>();
    const runCode = (at: number | undefined) => {
        const i = at === undefined ? undefined : code.get(at);
        if (i && !seenCode.has(i.at) && !badUnits.has(i.unit) && state[i.at] !== DISPUTED) { seenCode.add(i.at); queue.push(i); }
    };
    const codeAt = (label: string): number | undefined => {
        if (subAt.has(label)) return subAt.get(label);
        const u = units[unitOf.get(label) ?? -1];
        return u && code.has(u.start) ? u.start : undefined;
    };
    const pendingData: number[] = [], pendingFiles: string[] = [];
    // the routines that take an inline table, and for each call to one the typed data unit right after it (or -1)
    const inlineAt = new Set<number>(), unknownInline: string[] = [];
    for (const label of input.inlineTables ?? []) { const at = labels.has(label) ? codeAt(label) : undefined; if (at === undefined) unknownInline.push(label); else inlineAt.add(at); }
    const inlineTable = new Map<number, number>();
    if (inlineAt.size) for (const i of code.values()) if (inlineAt.has(callTarget(rom, i.at, loRom))) {
        const index = dataAt.get(i.end);
        inlineTable.set(i.at, index !== undefined && map.typed[i.end] ? index : -1);
    }
    const reach = (label: string) => {
        const info = labels.get(label)!, asset = assets.has(info.file) ? info.file : null;
        if (asset) { if (!seenFiles.has(asset)) { seenFiles.add(asset); pendingFiles.push(asset); } return; }
        const at = codeAt(label);
        if (at !== undefined) return runCode(at);
        const index = unitOf.get(label) ?? unitOf.get(info.top);
        if (index !== undefined && !seenData.has(index)) { seenData.add(index); pendingData.push(index); }
    };
    /** Why a data unit's range does not fit its type, or null when it does */
    const unfitWhy = (u: Unit): string | null => {
        const entry = map.entries[(map.owner[u.start] || 1) - 1], own = map.owner[u.start] > 0 && entry.start === u.start && entry.source !== 'file';
        const each = own ? input.typeSize(entry.type) : null;
        // a string that runs on into the next string on purpose ends in [>]; into anything else it has lost its end
        const strange = u.strange === OPEN_END && units.some(v => v.text && v.start === u.end && v !== u) ? null : u.strange;
        return strange ?? (each !== null && (u.end - u.start) % each !== 0 ? `${u.end - u.start} bytes are no whole number of ${entry.type} (${each})` : null);
    };
    const readData = (index: number) => {
        const u = units[index];
        if (u.start < 0 || badUnits.has(index)) return;
        const why = unfitWhy(u);
        if (why) { if (map.typed[u.start]) unfit.push({ name: u.label, at: u.start, bytes: u.end - u.start, why }); return; }
        // a Binary range that a typed pointer leads to is printed as what the pointer says, so its own pointers count,
        // although the range is not mapped. Bytes printed as hex name nothing
        mark(u.start, u.end, REFERENCE, at => !isCode[at]);
        for (const r of u.refs) if (r.form !== 'bank') reach(r.label);
        for (const at of u.first) runCode(at);
    };
    const readFile = (name: string) => {
        const f = assets.get(name)!;
        for (const next of input.chains.get(name) ?? []) if (!seenFiles.has(next)) { seenFiles.add(next); pendingFiles.push(next); }
        if (badFiles.has(name)) return;
        const loose = input.files.loose.get(name);
        if (loose) { unfit.push({ name, at: f.start, bytes: f.ranges.reduce((n, [s, e]) => n + e - s, 0), why: loose }); return; }
        for (const [s, e] of f.ranges) mark(s, e, REFERENCE);
        for (const r of assetRefs.get(name) ?? []) if (r.form !== 'bank') reach(r.label);
    };
    // iog-F9: a bank byte says what when the target starts its bank half (offset 0 of $8000 bytes) and the routine
    // builds the low word without a constant that could be an address in the ROM (LoROM: $8001-$FFFF; HiROM: above
    // $FF, but not a start of a half) in an LDA, LDX, LDY, ADC, SBC or ORA: the address is then computed from 0, and the
    // start of the half is the target. A mask (AND #$01FF) or a compare builds no address
    const constantOf = new Map<number, boolean>();
    const hasAddressConstant = (unit: number) => {
        let found = constantOf.get(unit);
        if (found === undefined) {
            found = false;
            for (const c of code.values()) {
                if (c.unit !== unit || !BUILDS.has(c.op)) continue;
                const m = /^#\$([0-9A-F]{4})$/.exec(c.text);
                const n = m ? parseInt(m[1], 16) : -1;
                if (n >= 0 && (n & 0x7FFF) !== 0 && (loRom ? n >= 0x8000 : n > 0xFF)) { found = true; break; }
            }
            constantOf.set(unit, found);
        }
        return found;
    };
    const bankSaysWhat = (i: Instruction, label: string) => {
        const info = labels.get(label);
        if (!info || info.sub) return false;
        const start = assets.has(info.file) ? assets.get(info.file)!.start : units[unitOf.get(label) ?? -1]?.start ?? -1;
        if (assets.has(info.file) ? info.file !== label : units[unitOf.get(label) ?? -1]?.label !== label) return false;
        return start >= 0 && start % 0x8000 === 0 && !hasAddressConstant(i.unit);
    };
    const step = (i: Instruction) => {
        mark(i.at, i.end, ran[i.at] ? TRACE : REFERENCE);
        const ends = ENDS.has(i.op) || (i.op === COP && input.halts(rom[i.at + 1])) || (i.op === BRK && !input.brk);
        const table = inlineTable.get(i.at);
        if (table !== undefined) { if (table >= 0 && !seenData.has(table)) { seenData.add(table); pendingData.push(table); } }
        else if (!ends) runCode(i.end);
        const through = /^[(\[]/.test(i.text), pushes = i.op === COP || i.op === PEA || i.op === PEI || i.op === PER || i.text.startsWith('#');
        for (const { label, form } of i.refs) {
            if (form === 'bank') { if (bankSaysWhat(i, label)) reach(label); continue; }   // else a bank byte alone says where, not what
            const asCode = codeAt(label) !== undefined && !assets.has(labels.get(label)!.file);
            if (FLOW.has(i.op) && !through) { if (asCode) reach(label); }   // a jump into data verifies neither side
            else if (!asCode || pushes) reach(label);
        }
    };
    const settle = () => {
        for (;;) {
            const i = queue.pop();
            if (i) { step(i); continue; }
            const data = pendingData.pop();
            if (data !== undefined) { readData(data); continue; }
            const file = pendingFiles.pop();
            if (file === undefined) return;
            readFile(file);
        }
    };
    for (const at of starts) if (ran[at]) runCode(at);
    settle();
    const top = loRom ? 0x7F00 : 0xFF00;
    if (top + 0x100 <= size) for (const at of new Set([...VECTORS.map(v => top + v), ...input.entryPoints])) {
        const address = rom[at] | (rom[at + 1] << 8);
        if (address >= 0x8000) runCode(loRom ? address - 0x8000 : address);
    }
    settle();

    // ---- data that a trace read: its read bytes, in a unit or file that fits its type, from a trace that ran only known code
    const reads: TraceReadResult[] = [], wasRead = new Uint8Array(size);
    for (const t of input.reads ?? []) {
        // a byte it ran counts as known when the extract prints an instruction there and the map types it
        let notDecoded = 0, untyped = 0, first = -1;
        for (const [from, to] of t.executed) for (let at = from; at < Math.min(to, size); at++) {
            if (isCode[at] && map.typed[at]) continue;
            if (!isCode[at]) notDecoded++; else untyped++;
            if (first < 0) first = at;
        }
        if (notDecoded || untyped) {
            const owner = map.owner[first] ? map.entries[map.owner[first] - 1] : null, where = owner ? `, in ${owner.name} (${owner.type})` : ', outside every part and file';
            const what = [notDecoded ? `${notDecoded} that the extract does not print as instructions` : '', untyped ? `${untyped} in instructions of an entry that counts as raw (Binary, Unknown or a bare array)` : ''].filter(Boolean).join(' and ');
            reads.push({ trace: t.name, counted: false, bytes: 0, why: `it ran ${notDecoded + untyped} bytes the map does not have as code: ${what}; the first at offset ${first} (${first.toString(16).toUpperCase().padStart(6, '0')})${where}` });
            continue;
        }
        reads.push({ trace: t.name, counted: true, bytes: 0, why: 'every byte it ran is code of the map' });
        for (const [from, to] of t.read) wasRead.fill(1, from, Math.min(to, size));
    }
    const owners = new Map<number, number>();   // for each byte marked here, the trace that counted it first
    if (reads.some(r => r.counted)) {
        const unfitNames = new Set(unfit.map(f => f.name));
        const readAt = (at: number) => wasRead[at] === 1 && !isCode[at];
        const anyRead = (from: number, to: number) => { for (let at = from; at < to; at++) if (readAt(at)) return true; return false; };
        for (const [index, u] of units.entries()) {
            if (u.start < 0 || u.code || u.asset || badUnits.has(index) || !anyRead(u.start, u.end)) continue;
            const why = unfitWhy(u);
            if (why) { if (map.typed[u.start] && !unfitNames.has(u.label)) { unfitNames.add(u.label); unfit.push({ name: u.label, at: u.start, bytes: u.end - u.start, why: `${why} (read by a trace)` }); } continue; }
            for (let at = u.start; at < u.end; at++) if (readAt(at) && mark(at, at + 1, TRACE)) owners.set(at, 1);
        }
        for (const f of assets.values()) {
            if (badFiles.has(f.name) || !f.ranges.some(([s, e]) => anyRead(s, e))) continue;
            const loose = input.files.loose.get(f.name);
            if (loose) { if (!unfitNames.has(f.name)) { unfitNames.add(f.name); unfit.push({ name: f.name, at: f.start, bytes: f.ranges.reduce((n, [s, e]) => n + e - s, 0), why: loose }); } continue; }
            for (const [s, e] of f.ranges) for (let at = s; at < e; at++) if (readAt(at) && mark(at, at + 1, TRACE)) owners.set(at, 1);
        }
        // the bytes each counted trace read that only reads support
        const counted = (input.reads ?? []).filter((_, i) => reads[i].counted);
        for (const [i, t] of counted.entries()) {
            const result = reads.find(r => r.trace === t.name)!;
            for (const [from, to] of t.read) for (let at = from; at < Math.min(to, size); at++) if (owners.get(at) === 1) { owners.set(at, 2 + i); result.bytes++; }
        }
    }

    // ---- what proves itself, and what a reader settled
    for (const e of map.entries) {
        if (e.source === 'header' || /^Filler(?![\w-])/.test(e.type)) for (const [s, t] of e.ranges) mark(s, t, CHECK, at => map.entries[map.owner[at] - 1] === e);
        // a part is read with the entries of types.json inside it; a file in its range has a record of its own
        if ((e.source === 'part' || e.source === 'file') && input.reviewed.has(e.name)) for (const [s, t] of e.ranges) mark(s, t, REVIEW, at => { const o = map.entries[map.owner[at] - 1]; return o === e || (e.source === 'part' && o?.source === 'types'); });
    }

    // ---- typed data that nothing refers to, not even code that is not reached itself
    const named = new Set<string>(), references = new Map<string, number>(), referredBy = new Map<string, Set<string>>();
    const note = (from: string, refs: Target[]) => { for (const r of refs) { const info = labels.get(r.label)!, to = assets.has(info.file) ? info.file : units[unitOf.get(info.top) ?? -1]?.label ?? info.top; if (to !== from) { named.add(to); references.set(to, (references.get(to) ?? 0) + 1); (referredBy.get(to) ?? referredBy.set(to, new Set()).get(to)!).add(from); } } };
    for (const u of units) note(u.asset ?? u.label, u.refs);
    for (const i of code.values()) note(units[i.unit].asset ?? units[i.unit].label, i.refs);
    for (const [at, table] of inlineTable) if (table >= 0 && units[table].label !== units[code.get(at)!.unit].label) { const to = units[table].label; named.add(to); references.set(to, (references.get(to) ?? 0) + 1); }
    for (const [first, rest] of input.chains) if (named.has(first)) for (const name of rest) named.add(name);
    // a list without its delimiter runs on into the label right after it in the same part, and text without its end into
    // the next string: the reader of the one reads the other (rs1-R25). A reference from inside a label's own range still
    // names nothing
    const partStarts = new Set(parts.map(p => p.start));
    for (const [i, u] of units.entries()) {
        const before = units[i - 1];
        if (before?.runsOn && !before.code && !before.asset && !u.asset && (!before.text || u.text) && before.file === u.file && before.start >= 0 && before.end === u.start && !partStarts.has(u.start)) named.add(u.label);
    }
    // ---- who refers to what, and whether that reference was followed (rs1-R31)
    interface Referrer { from: string; at: number; reached: boolean; why: string | null }
    const referrers = new Map<string, Map<string, Referrer>>();
    const startOf = (name: string) => assets.has(name) ? assets.get(name)!.start : units[unitOf.get(name) ?? -1]?.start ?? -1;
    const refer = (to: string, from: string, reached: boolean, why: string | null) => {
        if (to === from) return;
        let list = referrers.get(to);
        if (!list) referrers.set(to, list = new Map());
        const known = list.get(from);
        // a followed reference from a reached place says the most, then one that is reached
        if (!known || (reached && !known.reached) || (reached && known.why !== null && why === null)) list.set(from, { from, at: startOf(from), reached, why });
    };
    const targetOf = (label: string) => { const info = labels.get(label)!; return assets.has(info.file) ? info.file : units[unitOf.get(info.top) ?? -1]?.label ?? info.top; };
    const BANK = 'a bank byte, which alone says where, not what';
    const reachedUnits = new Set<number>();
    for (const at of seenCode) reachedUnits.add(code.get(at)!.unit);
    for (const index of seenData) reachedUnits.add(index);
    for (const [index, u] of units.entries()) {
        if (u.asset) continue;
        const reached = reachedUnits.has(index) && !badUnits.has(index);
        for (const r of u.refs) refer(targetOf(r.label), u.label, reached, r.form === 'bank' ? BANK : u.code ? 'a line of data in a routine, whose references are not followed' : null);
    }
    for (const [name, refs] of assetRefs) {
        const reached = seenFiles.has(name) && !badFiles.has(name) && !input.files.loose.has(name);
        for (const r of refs) refer(targetOf(r.label), name, reached, r.form === 'bank' ? BANK : null);
    }
    for (const i of code.values()) {
        const from = units[i.unit].label, reached = seenCode.has(i.at);
        const through = /^[(\[]/.test(i.text), pushes = i.op === COP || i.op === PEA || i.op === PEI || i.op === PER || i.text.startsWith('#');
        for (const { label, form } of i.refs) {
            const asCode = codeAt(label) !== undefined && !assets.has(labels.get(label)!.file);
            refer(targetOf(label), from, reached, form === 'bank' ? (bankSaysWhat(i, label) ? null : BANK)
                : FLOW.has(i.op) && !through ? (asCode ? null : 'a jump or branch into data, which verifies neither side')
                : asCode && !pushes ? 'an operand that names code without a jump to it or a push of it' : null);
        }
    }
    // code that runs on into the next unit, without a jump, leads there as a reference does
    for (const i of code.values()) {
        const next = code.get(i.end), ends = ENDS.has(i.op) || (i.op === COP && input.halts(rom[i.at + 1])) || (i.op === BRK && !input.brk) || inlineTable.has(i.at);
        if (next && next.unit !== i.unit && !ends) refer(units[next.unit].label, units[i.unit].label, seenCode.has(i.at), null);
    }
    for (const [at, table] of inlineTable) if (table >= 0) refer(units[table].label, units[code.get(at)!.unit].label, seenCode.has(at), null);
    for (const [first, rest] of input.chains) for (const name of rest) refer(name, first, seenFiles.has(first), null);
    for (const [i, u] of units.entries()) {
        const before = units[i - 1];
        if (before?.runsOn && !before.code && !before.asset && !u.asset && (!before.text || u.text) && before.file === u.file && before.start >= 0 && before.end === u.start && !partStarts.has(u.start))
            refer(u.label, before.label, reachedUnits.has(i - 1), 'running on into it without an end of its own, which counts as a reference but is not followed');
    }
    const unfitWhyOf = new Map(unfit.map(f => [f.name, f.why]));
    const unverified = (): Unverified[] => {
        /** How a unit that is not reached counts as verified: the kinds of evidence in its range, or null */
        const countedBy = (ranges: [number, number][]) => {
            const kinds = new Set<number>();
            for (const [from, to] of ranges) for (let at = from; at < to; at++) if (map.typed[at] && state[at] !== NOTHING && state[at] !== DISPUTED) kinds.add(state[at]);
            const words = ([[TRACE, "a trace's reads"], [CHECK, 'its bytes'], [REVIEW, 'a review'], [TWIN, 'its twin'], [REFERENCE, 'a reference']] as const).filter(([k]) => kinds.has(k)).map(([, w]) => w);
            return words.length ? words.join(' and ') : null;
        };
        const openOf = (from: number, to: number) => { let n = 0, first = -1; for (let at = from; at < to; at++) if (map.typed[at] && state[at] === NOTHING) { n++; if (first < 0) first = at; } return { n, first }; };
        const places: { name: string; at: number; bytes: number; reached: boolean; first: number; code: boolean }[] = [], seenStart = new Set<number>();
        for (const [index, u] of units.entries()) {
            if (u.asset || u.start < 0 || seenStart.has(u.start)) continue;
            seenStart.add(u.start);
            const { n, first } = openOf(u.start, u.end);
            if (n) places.push({ name: u.label, at: u.start, bytes: n, reached: reachedUnits.has(index), first, code: u.code });
        }
        for (const f of assets.values()) {
            let n = 0, first = -1;
            for (const [s, e] of f.ranges) { const o = openOf(s, e); n += o.n; if (first < 0) first = o.first; }
            if (n) places.push({ name: f.name, at: f.start, bytes: n, reached: seenFiles.has(f.name), first, code: false });
        }
        const rangesOf = (name: string): [number, number][] => assets.has(name) ? assets.get(name)!.ranges.map(([s, e]) => [s, e]) : (u => u && u.start >= 0 ? [[u.start, u.end] as [number, number]] : [])(units[unitOf.get(name) ?? -1]);
        const hex = (at: number) => at.toString(16).toUpperCase().padStart(6, '0');
        const found = new Map<string, Unverified>();
        for (const p of places) {
            const base = { name: p.name, at: p.at, bytes: p.bytes };
            const fits = unfitWhyOf.get(p.name);
            if (fits !== undefined) { found.set(p.name, { ...base, kind: 'unfit', why: `the range does not fit its type: ${fits}` }); continue; }
            if (p.reached) { found.set(p.name, { ...base, kind: 'partly', why: `reached, but ${p.bytes} of its bytes are not, the first at ${hex(p.first)}: ${p.code ? 'code after a jump or a return that no branch reaches, or data among its instructions' : 'code among its data that nothing leads to'}` }); continue; }
            const list = [...(referrers.get(p.name)?.values() ?? [])].sort((a, b) => a.at - b.at || (a.from < b.from ? -1 : 1));
            if (!list.length) { found.set(p.name, { ...base, kind: 'unreferenced', why: 'nothing refers to it' }); continue; }
            const stopped = list.find(r => r.reached && r.why !== null);
            if (stopped) { found.set(p.name, { ...base, kind: 'not-followed', by: stopped.from, why: `${stopped.from} is reached and refers to it, but by ${stopped.why}` }); continue; }
            const counted = list.map(r => ({ r, by: r.reached ? null : countedBy(rangesOf(r.from)) })).find(c => c.by !== null);
            if (counted) { found.set(p.name, { ...base, kind: 'not-followed', by: counted.r.from, why: `${counted.r.from} refers to it, but is verified only by ${counted.by}, not reached: what it points at is not followed` }); continue; }
            const more = list.length - 1;
            found.set(p.name, { ...base, kind: 'unverified', by: list[0].from, why: `only unverified units refer to it: ${list[0].from}${more ? ` and ${more} more` : ''}` });
        }
        // the start of each chain of "only unverified units refer to it": the link that the rest waits for
        for (const f of found.values()) {
            if (f.kind !== 'unverified') continue;
            let at = f, seen = new Set<string>([f.name]);
            while (at.kind === 'unverified' && at.by && !seen.has(at.by)) { seen.add(at.by); const next = found.get(at.by); if (!next) break; at = next; }
            if (at !== f && at.name !== f.by) { f.root = at.name; f.why += `; the chain begins at ${at.name}: ${at.kind === 'unverified' ? 'a loop of units that only refer to each other' : at.why}`; }
            else if (at !== f && at.kind !== 'unverified') f.why += `; ${at.name}: ${at.why}`;
        }
        return [...found.values()].sort((a, b) => b.bytes - a.bytes || a.at - b.at);
    };

    const open = (from: number, to: number) => { let n = 0; for (let at = from; at < to; at++) if (map.typed[at] && !isCode[at] && state[at] === NOTHING) n++; return n; };
    for (const u of units) if (u.start >= 0 && !named.has(u.label)) { const bytes = open(u.start, u.end); if (bytes) unreferenced.push({ name: u.label, at: u.start, bytes, why: 'nothing refers to it' }); }
    for (const f of assets.values()) if (!named.has(f.name)) { const bytes = f.ranges.reduce((n, [s, e]) => n + open(s, e), 0); if (bytes) unreferenced.push({ name: f.name, at: f.start, bytes, why: 'nothing refers to it' }); }
    for (const list of [disputed, unfit]) list.sort((a, b) => a.at - b.at);
    unreferenced.sort((a, b) => b.bytes - a.bytes || a.at - b.at);
    const inline = { calls: inlineTable.size, tables: new Set([...inlineTable.values()].filter(t => t >= 0)).size, unknown: unknownInline };
    return { state, disputed, unfit, unreferenced, inline, reads, unverified, outsideCode: { bytes: outsideBytes, places: [...outside.values()].sort((a, b) => b.bytes - a.bytes) }, units: units.filter(u => !u.asset).map(({ label, file, start, end, code: isCodeUnit }) => ({ label, file, start, end, code: isCodeUnit })), references, referredBy };
}
