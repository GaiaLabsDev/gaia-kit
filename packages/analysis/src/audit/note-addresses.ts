/**
 * `audit --sanity`, check `note-address` (blazer-R12): a note that states a RAM address the code below it does not use.
 *
 * Notes are shared between the regions of a game. Where a region has its RAM elsewhere (blazer jp: the direct page from
 * $14, the variables from $03F9), a note that states the address of the other region is wrong there and reads as right.
 * A shared note names the variable, not its address; this check finds the notes that still state one.
 *
 * A note writes many numbers with `$` that are no addresses: ids, flags, animation numbers, counts, struct fields. So a
 * number counts as an address only when it is one:
 *   - `$XXXX` (below $2000, or $6000-$7FFF) and `$7EXXXX`/`$7FXXXX` that some region of the game names as a variable
 *     (a define of the extract, or `mnemonics.json` of any region: the shared note may come from the other one);
 *   - `$XX` only written as a direct page address: `dp$38`, and the `-$1C` or `/$18` that goes on from it.
 * Left out: `#$XX` (a value), a number after `bit`, `flag` or `mask` or before `bytes` (a value or a count) and `$XX:XXXX` (a bank and an address, mostly ROM). The notes of data units are left out,
 * since their code is elsewhere.
 * What the code "uses": every hex number of its instructions, immediates included, and the value of every define
 * (`!name  0312`) it names, also with an offset (`$name+1` uses both). A long address matches its low 16 bits.
 */
import type { AsmFile, AsmTree, AsmUnit } from '../lib/asm-index.ts';

export interface NoteAddressHit { at: number; label: string; text: string }

const INSTRUCTION = /^\s+[A-Z]{3}(?:\s|$)/;
/** A `$` number of a note, with what stands before it (`#`, `dp`, or `-`/`/` after a number) and after it */
const STATED = /(#|\b[dD][pP] ?|[-/])?\$([0-9A-Fa-f]+)(?![0-9A-Za-z_])(:?)/g;
/** A hex number of an instruction's operand, written with `$`, `#`, `[` or bare: `$36`, `#$0483`, `[14]`, `#1F` */
const NUMBER = /(?<![\w.])\$?([0-9A-F]{1,6})(?![\w])/g;
const NAME = /\$([A-Za-z_]\w*)(?:\+([0-9A-Fa-f]+))?/g;
/** Words before a number that make it a value: `bit $0004`, `bit 9 ($0200)`, `flag $0200`, `mask $0800` */
const VALUE_BEFORE = /\b(?:bits?|flags?|masks?)(?:\s+\d+)?\s*\(?\s*$/i;
/** Words after a number that make it a count: `$0800 bytes` */
const VALUE_AFTER = /^\s*(?:bytes?|words?|entries|records|times|frames)\b/i;

/** Whether `at` is RAM that a note may name: low RAM below $2000, $6000-$7FFF, or banks $7E/$7F */
export const isRam = (at: number) => at < 0x2000 || (at >= 0x6000 && at < 0x8000) || at >> 16 === 0x7E || at >> 16 === 0x7F;

/**
 * The addresses of a note's lines that `used` does not hold, each once, in the order the note states them. `known`:
 * the RAM addresses the game names, which a 4- or 6-digit number must be one of to count as an address.
 */
export function unusedAddresses(lines: readonly string[], used: ReadonlySet<number>, known: ReadonlySet<number>): string[] {
    const out: string[] = [];
    for (const line of lines) {
        let dpEnd = -1; // where the last direct page number ended: a `-$1C` or `/$18` right there goes on from it
        for (const m of line.matchAll(STATED)) {
            const [all, before = '', digits, colon] = m;
            if (before === '#' || colon) continue;
            if (VALUE_BEFORE.test(line.slice(0, m.index)) || VALUE_AFTER.test(line.slice(m.index + all.length))) continue;
            const v = parseInt(digits, 16), dp = /^[dD][pP]/.test(before) || ((before === '-' || before === '/') && m.index === dpEnd);
            let address: boolean;
            if (digits.length === 2) address = dp;
            else if (digits.length === 4 || digits.length === 6) address = isRam(v) && (known.has(v) || (v > 0xFFFF && known.has(v & 0xFFFF)));
            else address = false;
            if (dp && digits.length === 2) dpEnd = m.index + all.length;
            if (!address || used.has(v) || (v > 0xFFFF && used.has(v & 0xFFFF))) continue;
            const text = `${dp ? 'dp' : ''}$${digits.toUpperCase()}`;
            if (!out.includes(text)) out.push(text);
        }
    }
    return out;
}

/** Every number the instructions of these units write, and the values of the defines they name */
export function usedNumbers(units: readonly AsmUnit[], defines: ReadonlyMap<string, number>): Set<number> {
    const used = new Set<number>();
    const add = (v: number) => { used.add(v); if (v > 0xFFFF) used.add(v & 0xFFFF); };
    for (const unit of units) for (const line of unit.body) {
        if (!INSTRUCTION.test(line)) continue;
        const code = line.replace(/;.*$/, '').trim().replace(/^[A-Z]{3}/, '');
        for (const m of code.matchAll(NUMBER)) add(parseInt(m[1], 16));
        for (const m of code.matchAll(NAME)) {
            const v = defines.get(m[1]);
            if (v !== undefined) { add(v); if (m[2]) add(v + parseInt(m[2], 16)); }
        }
    }
    return used;
}

const hasCode = (unit: AsmUnit) => unit.kind === 'code' && unit.instructions > 0;
const blockLabel = (file: AsmFile) => file.rel.replace(/\.asm$/, '');

/**
 * The notes of a tree that state an address the code below them does not use: a part note and the notes of its
 * sub-labels against the instructions of its unit, a block note against those of the whole file. One hit per note.
 * `named`: RAM addresses the game names besides the defines of the tree (`mnemonics.json` of every region).
 */
export function noteAddresses(tree: AsmTree, offsetOf: (label: string) => number | undefined, named: Iterable<number> = []): NoteAddressHit[] {
    const known = new Set<number>(named);
    for (const file of tree.files.values()) for (const v of file.defines?.values() ?? []) known.add(v);
    const hits: NoteAddressHit[] = [];
    const say = (lines: readonly string[], used: ReadonlySet<number>, label: string, at: number, what: string) => {
        const unused = unusedAddresses(lines, used, known);
        if (unused.length) hits.push({ at, label, text: `${what} states ${unused.join(', ')}; the code below uses none of ${unused.length === 1 ? 'it' : 'them'}` });
    };
    for (const file of tree.files.values()) {
        const defines = file.defines ?? new Map<string, number>();
        const code = file.units.filter(hasCode);
        if (!code.length) continue;
        if (file.blockNote?.length) say(file.blockNote, usedNumbers(code, defines), blockLabel(file), -1, 'block note');
        for (const unit of code) {
            if (!unit.leading.length && !unit.inner?.length) continue;
            const used = usedNumbers([unit], defines), at = offsetOf(unit.label) ?? -1;
            if (unit.leading.length) say(unit.leading, used, unit.label, at, 'note');
            if (unit.inner?.length) say(unit.inner, used, unit.label, at, 'note of a sub-label');
        }
    }
    return hits;
}
