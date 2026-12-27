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
