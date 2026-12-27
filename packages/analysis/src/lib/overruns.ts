/** Instructions of an extract that need more bytes than their part has (a block that grows), and instruction sizes. */
import { readFileSync } from 'node:fs';
import { labelOpeners } from './notes-common.ts';

/** Operand bytes after the opcode, by addressing mode; 'm' / 'x' = immediate sized by M / X, 'c' = COP. */
export function opcodeTable(addressingModes: Record<string, { size: number; instructions?: Record<string, number> }>): (number | 'm' | 'x' | 'c')[] {
    const BY_M = new Set(['ADC', 'AND', 'BIT', 'CMP', 'EOR', 'LDA', 'ORA', 'SBC']), BY_X = new Set(['CPX', 'CPY', 'LDX', 'LDY']);
    const table: (number | 'm' | 'x' | 'c')[] = new Array(256).fill(1);
    for (const [mode, m] of Object.entries(addressingModes)) {
        for (const [mnemonic, op] of Object.entries(m.instructions ?? {})) {
            table[op] = mode === 'Immediate' && BY_M.has(mnemonic) ? 'm' : mode === 'Immediate' && BY_X.has(mnemonic) ? 'x' : mnemonic === 'COP' ? 'c' : m.size - 1;
        }
    }
    return table;
}

/**
 * The chunk that grew, from an error of the gaia-core layout: "No bank has room for <chunk> (<n> bytes)", or, in LoROM
 * (where a bank is one page) and for a HiROM chunk larger than a bank, "larger than a page and cannot be placed:
 * <chunk> (<n> bytes)" (harvestmoon-R1). Null for any other error.
 */
export function grownChunk(error: string | null | undefined): { name: string; size: number } | null {
    const m = error ? /(?:No bank has room for|larger than a page and cannot be placed:) (\w+) \((\d+) bytes\)/.exec(error) : null;
    return m ? { name: m[1], size: +m[2] } : null;
}

/** An instruction of the extract that needs more bytes than there are before the next line: the block grows by `size - room`. */
export interface Overrun { file: string; label: string; first: number; at: number; op: string; size: number; room: number }

/**
 * Instructions in an extracted chunk that run past the start of the next tagged line, the usual reason why a block grows
 * ("No bank has room for <chunk>"): code decoded up to the end of a part whose last instruction needs bytes of the next
 * one. The size comes from the opcode in the ROM; an immediate and the operands of a COP from the operand text (`#$12`
 * one byte, `#$1234` two, `&label` two, `@label` three, `^label` one).
 */
export function findOverruns(files: string[], rom: Uint8Array, opcodes: (number | 'm' | 'x' | 'c')[]): Overrun[] {
    const found: Overrun[] = [];
    const TOP = new RegExp(`^(\\w+) [${labelOpeners()}]`), SUBL = /^\s{2}(\w+):/, TAGGED = /^\s+([A-Z]{3})\b([^;]*);\s*\{(\d+)\}/;
    for (const file of files) {
        let label = '', first = -1;
        let prev: { at: number; op: string; size: number; label: string; first: number } | null = null;
        for (const line of readFileSync(file, 'utf-8').split(/\r?\n/)) {
            const t = TOP.exec(line) ?? SUBL.exec(line);
            if (t) {
                label = t[1]; first = -1;
                // a generated label tells where it starts, also when its lines carry no offset (data)
                const g = /_([0-9A-F]{6})$/.exec(label);
                const start = g ? parseInt(g[1], 16) : -1;
                if (prev && start > prev.at && prev.at + prev.size > start) { found.push({ file, label: prev.label, first: prev.first, at: prev.at, op: prev.op, size: prev.size, room: start - prev.at }); prev = null; }
            }
            const m = TAGGED.exec(line);
            if (!m) continue;
            const at = +m[3];
            if (first < 0) first = at;
            if (prev && at > prev.at && prev.at + prev.size > at) found.push({ file, label: prev.label, first: prev.first, at: prev.at, op: prev.op, size: prev.size, room: at - prev.at });
            const kind = opcodes[rom[at]];
            let size: number | null = typeof kind === 'number' ? 1 + kind : null;
            if (kind === 'm' || kind === 'x') { const imm = /#\$([0-9A-F]+)/i.exec(m[2]); size = imm ? 1 + Math.ceil(imm[1].length / 2) : null; }
            if (kind === 'c') size = copSize(m[2]);
            prev = size === null ? null : { at, op: m[1], size, label, first };
        }
    }
    return found;
}


/** Bytes of a COP line from its operand text: 2 for the opcode and id, then each operand; null when one is unknown. */
function copSize(text: string): number | null {
    const list = /\((.*)\)/.exec(text)?.[1];
    if (!list) return 2;
    let size = 2;
    for (const raw of list.split(',')) {
        const o = raw.trim();
        const imm = /^#\$?([0-9A-F]+)$/i.exec(o);
        if (imm) size += Math.ceil(imm[1].length / 2);
        else if (o.startsWith('&')) size += 2;
        else if (o.startsWith('@')) size += 3;
        else if (o.startsWith('^')) size += 1;
        else return null;
    }
    return size;
}
