/**
 * labels.json entries whose target gaia-core cannot name (rs1-R22, rs1-R23).
 *
 * gaia-core names a reference by the closest label at or before its target, and looks back at most
 * `BlockReaderConstants.REF_SEARCH_MAX_RANGE` bytes (references.ts findClosestReference). A target farther from every
 * label falls back to the bare number: in an instruction the silent `#$D420`, in a struct member a bare `AF00` that the
 * rebuild cannot read, and a `^`/`*` entry a fallback name that changes the bytes. The blocks dry run reports such an
 * entry and names the form that works: the written-out text (`&part+A00`), a rewrites entry from the exact target to
 * the label, or for the bank the label itself (`^0E4A20`).
 */
import { addressing } from './blocks-verify.ts';
import type { MemoryMode } from '../project.ts';
import type { AsmTree } from '../lib/asm-index.ts';

const hex = (n: number, digits = 0) => n.toString(16).toUpperCase().padStart(digits, '0');

/** The file offset a labels.json entry makes the operand at `key` point to, with how it is written; null when it is
 *  not a ROM target that the entry form computes (a name, a RAM bank, an address outside the ROM). */
export function labelEntryTarget(key: number, value: string, rom: Uint8Array, memoryMode: MemoryMode): { target: number; kind: 'address' | 'bank' | 'byte'; shown: string } | null {
    const m = /^([*^<>])([0-9A-Fa-f]{6})$/.exec(value);
    if (m) {
        const target = parseInt(m[2], 16);
        if (target >= rom.length) return null;
        return { target, kind: m[1] === '^' || m[1] === '*' ? 'bank' : 'byte', shown: value };
    }
    let bank: number;
    if (value === '') bank = memoryMode === 'Lo' ? (key >> 15) & 0xFF : 0xC0 | ((key >> 16) & 0x3F);
    else if (/^\$[0-9A-Fa-f]{1,2}$/.test(value)) bank = parseInt(value.slice(1), 16);
    else return null;
    if (bank === 0x7E || bank === 0x7F || key + 1 >= rom.length) return null;
    const operand = rom[key] | (rom[key + 1] << 8);
    const target = addressing(memoryMode).fileOffset((bank << 16) | operand);
    if (target < 0 || target >= rom.length) return null;
    return { target, kind: 'address', shown: `$${hex(bank, 2)}:${hex(operand, 4)}` };
}

/**
 * One error per changed labels.json entry whose target lies `maxRange` bytes or more past the nearest label at or
 * before it. `labels` maps the file offsets of the labels of the extract to their names. Entries with a rewrites entry
 * at their target are left alone: core names those by the rewrite.
 */
export function farLabelEntries(entries: Iterable<[string, string]>, rom: Uint8Array, memoryMode: MemoryMode, labels: ReadonlyMap<number, string>, rewrites: Readonly<Record<string, unknown>>, maxRange: number): string[] {
    const sorted = [...labels.keys()].sort((a, b) => a - b);
    const nearest = (at: number): number | undefined => {
        let lo = 0, hi = sorted.length - 1, found: number | undefined;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= at) { found = sorted[mid]; lo = mid + 1; } else hi = mid - 1; }
        return found;
    };
    const bankOf = (o: number) => addressing(memoryMode).longAddress(o).slice(0, 2);
    const errors: string[] = [];
    for (const [key, value] of entries) {
        if (!/^(0|[1-9][0-9]*)$/.test(key) || typeof value !== 'string') continue;
        let t: ReturnType<typeof labelEntryTarget>;
        try { t = labelEntryTarget(Number(key), value, rom, memoryMode); } catch { t = null; }
        if (!t || rewrites[String(t.target)] !== undefined) continue;
        const at = nearest(t.target);
        if (at === undefined) continue;
        const distance = t.target - at;
        if (distance < maxRange) continue;
        const name = labels.get(at)!;
        const as = `${name}+${hex(distance)}`;
        const where = `labels ${key}: ${t.shown} is ${as}, 0x${hex(distance)} bytes past the nearest label`;
        const rewrite = `a rewrites entry ${t.target} -> ${at}`;
        if (t.kind === 'address') errors.push(`${where}; core prints it as a number. Write "&${as}", or ${rewrite}`);
        else if (t.kind === 'bank' && bankOf(at) === bankOf(t.target)) errors.push(`${where}; core writes a fallback name and the bytes change. Write "${value[0]}${hex(at, 6)}" (the bank of ${name}, the same bank)`);
        else errors.push(`${where}; core writes a fallback name and the bytes change. Write ${rewrite}`);
    }
    return errors;
}

/** The labels of an extract by file offset: part and file starts, names.json, and the generated labels of the tree
 *  (they end in their file offset). */
export function labelLocations(partStart: ReadonlyMap<string, number>, names: Readonly<Record<string, string>> | undefined, treeLabels: Iterable<string>): Map<number, string> {
    const at = new Map<number, string>();
    for (const [name, start] of partStart) if (typeof start === 'number' && !at.has(start)) at.set(start, name);
    for (const [k, v] of Object.entries(names ?? {})) if (/^\d+$/.test(k) && typeof v === 'string' && !at.has(Number(k))) at.set(Number(k), v.replace(/^~/, ''));
    for (const l of treeLabels) { const m = /_([0-9A-F]{6})$/.exec(l); if (m && !at.has(parseInt(m[1], 16))) at.set(parseInt(m[1], 16), l); }
    return at;
}

/**
 * Why a labels.json value cannot work, or null (terranigma-F2). Core writes a value it does not know as it is, after
 * `#$`: `"&252DC4"` became `#$&252DC4`, which names no label. A sigil takes a label name (`&part+N`, `^part`), or, for
 * `^ * < >`, exactly six hex digits of a file offset; `$` takes a bank of one or two hex digits.
 */
export function labelValueProblem(value: string): string | null {
    const m = /^([&^*<>$])(.*)$/.exec(value);
    if (!m || /^[A-Za-z_]/.test(m[2])) return null;
    const [, sigil, rest] = m, digits = rest.replace(/^0x/i, '');
    const six = /^[0-9A-Fa-f]{1,6}$/.test(digits) ? digits.padStart(6, '0').toUpperCase() : null;
    if (sigil === '$') {
        if (/^[0-9A-Fa-f]{1,2}$/.test(rest) || !/^[0-9A-Fa-f]{3,}$/.test(digits)) return null;
        return `"${value}" is no bank: "$" takes the bank of the address, one or two hex digits ("$C3"). For the bank of a file offset write "^${six ?? 'XXXXXX'}" (1 byte) or "*${six ?? 'XXXXXX'}" (2 bytes) (core guide 08, labels.json)`;
    }
    if (sigil !== '&' && /^[0-9A-Fa-f]{6}$/.test(rest)) return null;
    if (sigil === '&') return `"${value}" names no label: "&" takes a label name ("&part", "&part+N"), and core would write the text as it is (#$${value}). For the address of a file offset write "" (in the bank of this code) or "$XX" (in bank XX), which core names by the nearest label; for its bank "^${six ?? 'XXXXXX'}" (1 byte) or "*${six ?? 'XXXXXX'}" (2 bytes) (core guide 08, labels.json; guide 07 for #$*label)`;
    return `"${value}": "${sigil}" takes exactly six hex digits of a file offset${six ? ` ("${sigil}${six}")` : ''}, or a label name ("${sigil}part") (core guide 08, labels.json)`;
}

/** Bytes of the operand a labels.json value writes, or null for text core writes as it is */
export function labelValueSize(value: string): number | null {
    if (/^[\^<>][0-9A-Fa-f]{6}$/.test(value)) return 1;
    if (/^\*[0-9A-Fa-f]{6}$/.test(value) || value === '' || /^\$[0-9A-Fa-f]{1,2}$/.test(value)) return 2;
    return null;
}

/** The forms of labels.json for an operand of 1 or 2 bytes (core guide 08) */
function formsOf(size: number, value: string): string {
    const off = /^[\^*<>]([0-9A-Fa-f]{6})$/.exec(value)?.[1]?.toUpperCase() ?? 'XXXXXX';
    if (size === 2) return `"*${off}" for the bank as a word, or "" / "$XX" for an address`;
    if (size === 1) return `"^${off}" for the bank, or "<${off}" / ">${off}" for the low / high byte of the address`;
    return 'no labels entry: core names an operand of 3 bytes itself';
}

/**
 * One error per changed labels.json entry whose form writes an operand of another size than the instruction has
 * (terranigma-F2): `^` (1 byte) on `LDA #$00E5` in 16-bit mode shifts every byte after it, and the byte-exact test fails
 * with thousands of bytes and no word why. The instruction is the tagged line at the key minus 1 in `tree` (an extract
 * of the state before, which decodes the operand by the M and X flags); its operand size comes from the opcode, or
 * for an immediate of A, X or Y from the next tagged line. Entries on data (no instruction there) are left alone.
 */
export function operandSizeEntries(entries: Iterable<[string, string]>, rom: Uint8Array, opcodes: readonly (number | 'm' | 'x' | 'c')[], tree: AsmTree): string[] {
    const wanted = new Map<number, [string, string, number]>();
    for (const [key, value] of entries) {
        if (!/^[1-9][0-9]*$/.test(key) || typeof value !== 'string') continue;
        const size = labelValueSize(value);
        if (size !== null) wanted.set(Number(key) - 1, [key, value, size]);
    }
    if (!wanted.size) return [];
    const TAG = /^\s+([A-Z]{3})\b[^;]*;\s*\{(\d+)\}/;
    const found = new Map<number, { op: string; label: string; next: number | null }>();
    for (const file of tree.files.values()) {
        let open: number | null = null;
        for (const unit of file.units) for (const line of unit.body) {
            const m = TAG.exec(line);
            if (!m) continue;
            const at = Number(m[2]);
            if (open !== null) { found.get(open)!.next = at; open = null; }
            if (wanted.has(at)) { found.set(at, { op: m[1], label: unit.label, next: null }); open = at; }
        }
    }
    const errors: string[] = [];
    for (const [at, i] of found) {
        const [key, value, size] = wanted.get(at)!, kind = opcodes[rom[at]];
        let has: number | null = typeof kind === 'number' ? kind : null;
        if ((kind === 'm' || kind === 'x') && i.next !== null && i.next - at - 1 >= 1 && i.next - at - 1 <= 2) has = i.next - at - 1;
        if (has === null || has === size) continue;
        const bytes = Array.from(rom.subarray(at + 1, at + 1 + has)).reverse().map(b => hex(b, 2)).join('');
        const imm = kind === 'm' || kind === 'x';
        const was = imm ? `#$${bytes}, an immediate of ${has * 8} bits: ${kind === 'm' ? 'M' : 'X'} is ${has === 2 ? 0 : 1} there` : `$${bytes}`;
        errors.push(`labels ${key}: "${value}" writes a ${size}-byte operand, but ${i.op} at ${hex(at, 6)} (in ${i.label}) has ${has} (${was}); every byte after it would shift. Write ${formsOf(has, value)} (core guide 08, labels.json)`);
    }
    return errors.sort();
}
