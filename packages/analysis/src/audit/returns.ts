/**
 * Return states for `audit --returns=<spec>`: routines that come back with another accumulator size than they may be
 * entered with. Read from the extracted text, one routine at a time in reading order (branches are not followed): the
 * M a routine has at each RTS or RTL is the one its last `SEP`/`REP` with bit $20 set, unless a `PLP` restored the
 * state pushed by a `PHP` before. A routine whose every exit has the M its first `SEP`/`REP` set is proposed as `returnM`
 * (one that switches and switches back, `SEP` ... `REP` ... `RTS`, likely returns as entered and is left out); one whose
 * exits differ is listed as varying (its callers settle it with an override after each call). Only a proposal: read
 * each routine before you apply the spec with `blocks`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadAsmTree } from '../lib/asm-index.ts';
import type { AsmTree } from '../lib/asm-index.ts';
import type { Project } from '../project.ts';

export interface ReturnState { label: string; file: string; offset: number; M: 0 | 1; exits: number }
export interface VaryingReturn { label: string; file: string; offset: number; exits: string }

const INSTR = /^\s+([A-Z]{3})\b\s*([^;]*?)\s*;\s*\{(\d+)\}/;

export function findReturnStates(tree: AsmTree, known: Record<string, Record<string, unknown>>): { returns: ReturnState[]; varying: VaryingReturn[] } {
    const returns: ReturnState[] = [], varying: VaryingReturn[] = [];
    for (const file of tree.files.values()) {
        for (const unit of file.units) {
            if (unit.kind !== 'code') continue;
            let m: 0 | 1 | 'entry' = 'entry', entry: number | undefined, changed = false, first: 0 | 1 | undefined;
            const stack: (0 | 1 | 'entry')[] = [], exits: (0 | 1 | 'entry')[] = [];
            for (const line of unit.body) {
                const x = INSTR.exec(line);
                if (!x) continue;
                const [, mnem, operand, off] = x;
                entry ??= Number(off);
                const imm = /^#\$([0-9A-F]+)$/.exec(operand);
                if ((mnem === 'SEP' || mnem === 'REP') && imm && (parseInt(imm[1], 16) & 0x20)) { m = mnem === 'SEP' ? 1 : 0; changed = true; first ??= m; }
                else if (mnem === 'PHP') stack.push(m);
                else if (mnem === 'PLP') m = stack.pop() ?? 'entry';
                else if (mnem === 'RTS' || mnem === 'RTL') exits.push(m);
            }
            if (entry === undefined || !changed || exits.length === 0) continue;
            const set = exits.filter(e => e !== 'entry');
            if (set.length === 0) continue;
            if (known[String(entry)]?.returnM !== undefined) continue;
            // a routine whose first SEP/REP is undone before every exit (SEP ... REP ... RTS) most likely gives back the
            // state it was entered with: not proposed
            if (set.length === exits.length && set.every(e => e === first)) returns.push({ label: unit.label, file: file.name, offset: entry, M: set[0] as 0 | 1, exits: exits.length });
            else if (!(set.length === exits.length && set.every(e => e === set[0]))) varying.push({ label: unit.label, file: file.name, offset: entry, exits: exits.map(e => e === 'entry' ? 'as entered' : `M=${e}`).join(', ') });
        }
    }
    return { returns, varying };
}

/** `audit --returns=<spec>`: prints the proposals and writes them as a blocks spec of `returnM` overrides. */
export async function writeReturnStates(project: Project, specPath: string): Promise<boolean> {
    const tree = loadAsmTree(project.extractedDir);
    const known = ((await project.loadDb()).overrides ?? {}) as unknown as Record<string, Record<string, unknown>>;
    const { returns, varying } = findReturnStates(tree, known);
    console.log(`\nReturn states: ${returns.length} routines return with a set M, ${varying.length} vary (read each one before you apply the spec)`);
    for (const r of returns) console.log(`  returnM ${r.M}  ${r.label} (${r.file}, ${r.offset}, ${r.exits} exits)`);
    for (const v of varying) console.log(`  varies     ${v.label} (${v.file}, ${v.offset}): ${v.exits}`);
    const path = resolve(specPath);
    mkdirSync(dirname(path), { recursive: true });
    const set = Object.fromEntries(returns.map(r => [String(r.offset), { ...(known[String(r.offset)] ?? {}), returnM: r.M }]));
    writeFileSync(path, JSON.stringify(returns.length ? [{ op: 'overrides', set }] : [], null, 1) + '\n', 'utf-8');
    console.log(`Wrote ${path}`);
    return true;
}
