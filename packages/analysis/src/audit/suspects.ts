/**
 * `audit --suspects`: places of the map that pass the byte-exact test and are still likely wrong. The bytes come out the
 * same whatever a place is called or typed, so only a reader can settle these. Two checks whose lists are
 * short enough to read whole. Tried and left out: text that nothing refers to (up to 956 entries in one map).
 */
import { AUTO_LABEL } from '../lib/asm-index.ts';
import type { AsmTree, AsmUnit } from '../lib/asm-index.ts';

export interface Suspect { label: string; file: string; reason: string }

const INSTRUCTION = /^\s+([A-Z]{3})(?:\s+(.*?))?\s*(?:;.*)?$/;

/** The instructions of a routine: the mnemonic, with the name for a COP command. Operands move from region to region. */
function instructions(unit: AsmUnit): string[] {
    const out: string[] = [];
    for (const line of unit.body) {
        const m = INSTRUCTION.exec(line);
        if (m) out.push(m[1] === 'COP' ? `COP ${/^\[\w*\]/.exec(m[2] ?? '')?.[0] ?? ''}` : m[1]);
    }
    return out;
}

/** Regions that use BRK in more routines than this use it on purpose (the script commands of Soul Blazer) */
const BRK_ON_PURPOSE = 20;

/**
 * Code with an instruction no game runs: usually data typed Code, or code read with the wrong M or X before it. With
 * `brkRuns` the caller knows that BRK is one the game can run; without it, the number of them decides.
 */
export function dataAsCode(tree: AsmTree, { brkRuns = false } = {}): Suspect[] {
    const found: Suspect[] = [], brk: Suspect[] = [];
    for (const file of tree.files.values()) for (const unit of file.units) {
        if (unit.kind !== 'code') continue;
        const odd = instructions(unit).find(i => (i === 'BRK' && !brkRuns) || i === 'WDM' || i === 'STP');
        if (odd) (odd === 'BRK' ? brk : found).push({ label: unit.label, file: file.name, reason: `has a ${odd}` });
    }
    return brk.length > BRK_ON_PURPOSE ? found : [...found, ...brk];
}

/**
 * Routines with the name of a routine of the main region, but other instructions. Where one ends earlier than the other
 * is no difference: the maps may cut the same code in other places. A part note in this region settles an entry.
 */
export function unlikeTwins(tree: AsmTree, main: AsmTree, ownNotes: Readonly<Record<string, string>>): Suspect[] {
    const twins = new Map<string, AsmUnit>();
    for (const file of main.files.values()) for (const unit of file.units) if (unit.kind === 'code' && !AUTO_LABEL.test(unit.label)) twins.set(unit.label, unit);
    const found: Array<Suspect & { at: number }> = [];
    for (const file of tree.files.values()) for (const unit of file.units) {
        const twin = twins.get(unit.label);
        if (!twin || unit.kind !== 'code' || ownNotes[unit.label] !== undefined) continue;
        const here = instructions(unit), there = instructions(twin);
        const at = here.findIndex((x, i) => i < there.length && x !== there[i]);
        if (at >= 0) found.push({ label: unit.label, file: file.name, at, reason: `instruction ${at + 1} is ${here[at]}, in the main region ${there[at]}` });
    }
    // the earlier they part, the less likely they are the same routine
    return found.sort((a, b) => a.at - b.at).map(({ at, ...suspect }) => suspect);
}
