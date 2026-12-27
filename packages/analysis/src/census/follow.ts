/**
 * The code a log did not see run but executed code leads to: the other side of a branch, and the direct targets of jumps
 * and calls in it. M and X are known at each executed instruction, so the code from there on can be read as the CPU would.
 * On the finished maps of three games, 2 of about 16,300 instructions found this way start where the map has none.
 *
 * A path is taken over only as a whole, up to where it ends or meets known code. One that decodes something no game runs,
 * reaches bytes the log saw read as data, or meets known code in another state or inside an instruction, or jumps there, is left out.
 */
const CODE = 0x01, DATA = 0x02, JUMP = 0x04, X8 = 0x10, M8 = 0x20;
const BRANCHES = new Set([0x10, 0x30, 0x50, 0x70, 0x90, 0xB0, 0xD0, 0xF0]);
/** BRA, BRL, JMP, JML (direct and indirect), RTI, RTS, RTL */
const ENDS = new Set([0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x40, 0x60, 0x6B]);

/**
 * Whether the game uses BRK on purpose, as Soul Blazer does for its script commands: one ran, and the handler behind the
 * vector does something. Where it only returns (RTI, in Brain Lord), a BRK in the log is a crash or a stray jump.
 */
export const usesBrk = (rom: Uint8Array, starts: ReadonlySet<number>, loRom: boolean): boolean => [...starts].some(at => rom[at] === 0x00) && handlesBrk(rom, loRom);

/** Whether the BRK vector leads to code that does more than return: script commands, or a stop for the makers of the game */
export function handlesBrk(rom: Uint8Array, loRom: boolean): boolean {
    const vector = loRom ? 0x7FE6 : 0xFFE6, address = rom[vector] | (rom[vector + 1] << 8);
    if (address < 0x8000) return false;
    let at = loRom ? address & 0x7FFF : address;
    if (rom[at] === 0x5C) at = longLocation(rom[at + 1] | (rom[at + 2] << 8) | (rom[at + 3] << 16), loRom);
    return at >= 0 && at < rom.length && rom[at] !== 0x40;
}

/** Where a JSR (absolute) or JSL at an offset goes, as a file offset; -1 for any other instruction, RAM or registers */
export function callTarget(rom: Uint8Array, at: number, loRom: boolean): number {
    const op = rom[at], word = rom[at + 1] | (rom[at + 2] << 8);
    if (op === 0x22) return longLocation(word | (rom[at + 3] << 16), loRom);
    if (op !== 0x20) return -1;
    return loRom ? (word < 0x8000 ? -1 : (at & ~0x7FFF) | (word & 0x7FFF)) : (at & ~0xFFFF) | word;
}

/** The file offset of a 24-bit address, -1 for RAM and registers */
function longLocation(address: number, loRom: boolean): number {
    const bank = (address >> 16) & 0xFF, offset = address & 0xFFFF;
    if (bank === 0x7E || bank === 0x7F || (offset < 0x8000 && (loRom || (bank & 0x40) === 0))) return -1;
    return loRom ? ((bank & 0x7F) << 15) | (offset & 0x7FFF) : ((bank & 0x3F) << 16) | offset;
}

export interface FollowInput {
    rom: Uint8Array;
    /** The flag bytes of the log. Not changed */
    flags: Uint8Array;
    /** Executed instruction starts */
    starts: ReadonlySet<number>;
    loRom: boolean;
    /** Size of the instruction at an offset, with the operands of a COP; null for a COP that copdef does not know */
    size(at: number, m: boolean, x: boolean): number | null;
    /** Whether a COP command ends the code (`halt`) */
    halts(id: number): boolean;
    /** Offsets of routines that take an inline table (notes/<region>/inlineTables.json): a call to one does not go on */
    inlineTables?: ReadonlySet<number>;
}

export interface Followed {
    /** The flags of the log, with the followed code marked as if it had run */
    flags: Uint8Array;
    starts: Set<number>;
    /** Followed instructions */
    count: number;
    /** Paths left out: where each begins, and why */
    left: { at: number; why: string }[];
    /** The game uses BRK on purpose */
    brk: boolean;
}

export function followCode({ rom, flags: log, starts: ran, loRom, size, halts, inlineTables }: FollowInput): Followed {
    const flags = log.slice(), starts = new Set(ran), left: Followed['left'] = [];
    const brk = usesBrk(rom, ran, loRom);
    const state = (at: number) => flags[at] & (M8 | X8);
    const word = (at: number) => rom[at] | (rom[at + 1] << 8);
    const bank = (at: number, offset: number) => loRom ? (offset < 0x8000 ? -1 : (at & ~0x7FFF) | (offset & 0x7FFF)) : (at & ~0xFFFF) | offset;
    /** Where the instruction can go on besides the next one */
    const targets = (at: number): number[] => {
        const op = rom[at];
        if (BRANCHES.has(op) || op === 0x80) return [at + 2 + ((rom[at + 1] << 24) >> 24)];
        if (op === 0x82) return [at + 3 + ((word(at + 1) << 16) >> 16)];
        if (op === 0x4C || op === 0x20) return [bank(at, word(at + 1))];
        if (op === 0x5C || op === 0x22) return [longLocation(word(at + 1) | (rom[at + 3] << 16), loRom)];
        return [];
    };

    const queue: { at: number; mx: number }[] = [];
    const lead = (at: number, mx: number) => { if (at >= 0 && at < rom.length && !(flags[at] & CODE)) queue.push({ at, mx }); };
    for (const at of ran) {
        for (const target of targets(at)) lead(target, state(at));
        if (BRANCHES.has(rom[at])) lead(at + 2, state(at));
    }
    let count = 0;
    while (queue.length) {
        const { at: from, mx } = queue.pop()!;
        if (flags[from] & CODE) continue;
        const path: { at: number; mx: number; size: number }[] = [];
        let why = '';
        for (let at = from, now = mx; ;) {
            if (at >= rom.length) { why = 'runs off the end of the ROM'; break; }
            if (flags[at] & CODE) {
                if (!starts.has(at)) why = `meets known code inside an instruction (${hex(at)})`;
                else if (state(at) !== now) why = `meets known code in another M/X state (${hex(at)})`;
                break;
            }
            if (flags[at] & DATA) { why = `runs into data (${hex(at)})`; break; }
            const op = rom[at];
            if ((op === 0x00 && !brk) || op === 0x42 || op === 0xDB) { why = `decodes ${op === 0 ? 'BRK' : op === 0x42 ? 'WDM' : 'STP'} (${hex(at)})`; break; }
            const n = size(at, (now & M8) !== 0, (now & X8) !== 0);
            if (n === null) { why = `decodes an unknown COP (${hex(at)})`; break; }
            const inside = targets(at).find(t => t >= 0 && t < rom.length && (flags[t] & CODE) !== 0 && !starts.has(t));
            if (inside !== undefined) { why = `goes into an instruction of known code (${hex(at)} to ${hex(inside)})`; break; }
            path.push({ at, mx: now, size: op === 0x02 ? 2 : n });   // a log marks the operands of a COP as not run
            if (ENDS.has(op) || (op === 0x02 && halts(rom[at + 1]))) break;
            if (op === 0x28) break;   // PLP: the state is not known after it
            if (inlineTables?.has(callTarget(rom, at, loRom))) break;   // the routine returns past the table that follows the call
            if (op === 0xC2) now &= ~rom[at + 1];
            if (op === 0xE2) now |= rom[at + 1] & (M8 | X8);
            at += n;
        }
        if (why) { left.push({ at: from, why }); continue; }
        for (const step of path) {
            starts.add(step.at);
            count++;
            for (let i = step.at; i < step.at + step.size; i++) flags[i] |= CODE | step.mx;
        }
        flags[from] |= JUMP;
        for (const step of path) {
            for (const target of targets(step.at)) lead(target, step.mx);
        }
    }
    return { flags, starts, count, left, brk };
}

const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
