/**
 * The jump tables of the code a census types: the word lists that a `JMP (a,X)` or `JSR (a,X)` reads its target from.
 *
 * Core reads such a table, when nothing types it, as `&Code` from the operand up to the next label: past the last entry
 * into code or data that follows (whose words then become code labels), and not at all when the table lies in a `Binary`
 * part before the code that uses it (the reference then names a label that nobody places). So the census gives each
 * table a part of its own, and ends it where the log says the entries end (mariokart-F5):
 *
 * - an entry whose target the log saw run (or that executed code leads to) belongs to the table;
 * - an entry whose target nothing ran belongs to it when the log saw the entry itself read as data, or when every word from
 *   there on up to code, the next table or the end of the part is such an entry (a table right before the code that uses
 *   it); its target gets the M/X of the jump, since nothing else tells it;
 * - otherwise the table ends at the first word that is no ROM address of the bank, points into the middle of an
 *   instruction, at bytes read as data or into the table, and at the last entry the log speaks for.
 */
const CODE = 0x01, DATA = 0x02, X8 = 0x10, M8 = 0x20;
/** JMP (a,X), JSR (a,X) */
const INDEXED_INDIRECT = new Set([0x7C, 0xFC]);
const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

export interface JumpTable {
    start: number;
    /** End of the entries taken (exclusive) */
    end: number;
    /** The jumps that read it */
    by: number[];
    /** M/X flags of the first jump */
    mx: number;
    /** Targets that nothing ran: their entries the log saw read */
    unseen: number[];
    /** Why the table ends where it does, when that is not the end of its part */
    stop: string;
}

export interface TableInput {
    rom: Uint8Array;
    flags: Uint8Array;
    /** Executed and followed instruction starts */
    starts: ReadonlySet<number>;
    loRom: boolean;
    parts: readonly { start: number; end: number }[];
    /** Whether a jump at an offset counts (the code the census types now); every jump without it */
    from?: (at: number) => boolean;
}

/** The location of a word in the bank of the code at `at`; -1 for an address below $8000 (RAM, registers) */
export function inBank(at: number, word: number, loRom: boolean): number {
    if (word < 0x8000) return -1;
    return loRom ? (at & ~0x7FFF) | (word & 0x7FFF) : (at & ~0xFFFF) | word;
}

export function findJumpTables({ rom, flags, starts, loRom, parts, from }: TableInput): JumpTable[] {
    const word = (at: number) => rom[at] | (rom[at + 1] << 8);
    const byStart = new Map<number, { by: number[]; mx: number }>();
    for (const s of [...starts].sort((a, b) => a - b)) {
        if (!(flags[s] & CODE) || !INDEXED_INDIRECT.has(rom[s]) || (from && !from(s))) continue;
        const t = inBank(s, word(s + 1), loRom);
        if (t < 0 || t >= rom.length - 1 || (flags[t] & CODE)) continue;
        const known = byStart.get(t);
        if (known) known.by.push(s); else byStart.set(t, { by: [s], mx: flags[s] & (M8 | X8) });
    }
    const tableStarts = [...byStart.keys()].sort((a, b) => a - b);
    const tables: JumpTable[] = [];
    for (const [i, start] of tableStarts.entries()) {
        const { by, mx } = byStart.get(start)!;
        const part = parts.find(p => p.start <= start && start < p.end);
        if (!part) continue;
        let limit = Math.min(part.end, tableStarts[i + 1] ?? Infinity);
        const unseen: number[] = [];
        /** Entries whose target nothing ran and whose word the log did not see read: taken only if the table runs to its limit */
        let open: { at: number; targets: number[] } | null = null;
        let at = start, stop = '';
        for (; at + 2 <= limit; at += 2) {
            if ((flags[at] | flags[at + 1]) & CODE) { limit = at; break; }   // code right after the table ends it
            const t = inBank(by[0], word(at), loRom);
            if (t < 0 || t >= rom.length) { stop = `${hex(at)}: $${word(at).toString(16).toUpperCase().padStart(4, '0')} is no ROM address of the bank`; break; }
            if (flags[t] & CODE) {
                if (starts.has(t)) { if (open) open.targets.push(-1); continue; }
                stop = `${hex(at)}: points into an instruction (${hex(t)})`; break;
            }
            if (flags[t] & DATA) { stop = `${hex(at)}: points at data (${hex(t)})`; break; }
            if (t >= start && t < at + 2) { stop = `${hex(at)}: points into the table (${hex(t)})`; break; }
            if ((flags[at] & DATA) && (flags[at + 1] & DATA) && !open) { unseen.push(t); continue; }
            if (!open) open = { at, targets: [] };
            open.targets.push(t);
        }
        if (open) {
            if (stop) { stop = `${hex(open.at)}: points at ${hex(open.targets[0])}, which nothing ran, and the log did not see the entry read (then ${stop})`; at = open.at; }
            else for (const t of open.targets) if (t >= 0) unseen.push(t);
        }
        if (at === start) continue;
        if (!stop && at < limit) stop = `${hex(at)}: one byte left`;
        if (!stop && at === limit && limit < part.end && !((flags[limit] | flags[limit + 1]) & CODE)) stop = `the next table (${hex(limit)})`;
        tables.push({ start, end: at, by, mx, unseen, stop });
    }
    return tables;
}
