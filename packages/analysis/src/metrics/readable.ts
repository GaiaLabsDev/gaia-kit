/**
 * blazer-R11: two numbers of their own that say how the code reads, next to Named and Documented. They are reported only:
 * no milestone and no gate asks for them.
 *
 *   - `comments`: of all instructions of the asm, those with a comment of their own on the line (the `; {address}` tag
 *     alone is none), and in a region that extends another, those without one whose instruction has a comment in the
 *     base, in a routine of the same name, length and code (`port`'s test of D3, metrics.ts `twinEvidence`): a reader
 *     finds that comment one link away. Documented counts such a routine through its twin (D3); this says how many lines
 *     of the region itself are explained.
 *   - `operands`: memory operands, and those of them with a name. A memory operand is the operand of an instruction that
 *     is no jump, call, branch or block move and no `REP`, `SEP`, `PEA`, `PER`, `COP`, `BRK` (`FLOW`), no immediate
 *     (`#`) and no accumulator (`A`): a number (`$16`, `$0374`, `$0016, X`, `$7E2000`) or a name the asm defines for memory
 *     (`!player_x 0374`, written `$player_x`). A ROM label (`$&table`, `&table`) is no memory operand. A name counts as a
 *     placeholder, and so as none, when it is a placeholder word and a number (`D_temp1280`, `temp_12`, `unk_3A`, rs1-F17)
 *     or ends in an address of four to six hex digits (`buffer_7E2000`): `PLACEHOLDER`.
 */
import type { AsmTree } from '../lib/asm-index.ts';
import { hasComment, isInstruction } from '../lib/asm-index.ts';

/** A name of memory that says nothing: a placeholder word with a number, or a name that ends in an address */
export const PLACEHOLDER = /(^|_)(temp|tmp|unk|unknown|var|scratch|misc|work)_?[0-9A-Fa-f]{2,}$|_[0-9A-F]{4,6}$/;
/** Instructions whose operand is a place in the code or a constant, never memory read or written */
const FLOW = new Set(['JSR', 'JSL', 'JMP', 'JML', 'BRA', 'BRL', 'BEQ', 'BNE', 'BCC', 'BCS', 'BMI', 'BPL', 'BVC', 'BVS', 'PER', 'PEA', 'COP', 'BRK', 'MVN', 'MVP', 'REP', 'SEP']);
const LINE = /^\s+([A-Z]{3})\b\s*([^;]*?)\s*(?:;.*)?$/;
const NUMBER = /^\$(?:[0-9A-F]{2}|[0-9A-F]{4}|[0-9A-F]{6})$/;
const NAME = /^\$?([A-Za-z_][A-Za-z0-9_]*)/;

export interface CommentCount {
    /** Instructions of the asm */
    instructions: number;
    /** Of them, with a comment of their own */
    own: number;
    /** Of them, without one, whose instruction has a comment in the same routine of the base (second regions only) */
    twin?: number;
}

export interface OperandCount {
    /** Memory operands: numbers and names of memory */
    of: number;
    /** Of them, names that are no placeholder */
    named: number;
    /** Of them, placeholder names (`D_temp1280`); the rest, `of - named - placeholders`, are numbers */
    placeholders: number;
}

/** What an instruction line's operand is: `number`, `name` (with the name), or null when it is no memory operand */
export function memoryOperand(line: string, defined: ReadonlySet<string>): { kind: 'number' } | { kind: 'name'; name: string } | null {
    const m = LINE.exec(line);
    if (!m || FLOW.has(m[1])) return null;
    const operand = m[2];
    if (!operand || operand.startsWith('#')) return null;
    const core = operand.replace(/[()[\]]/g, '').split(',')[0].trim();
    if (!core || core === 'A') return null;
    if (NUMBER.test(core)) return { kind: 'number' };
    const name = NAME.exec(core)?.[1];
    return name !== undefined && defined.has(name) ? { kind: 'name', name } : null;
}

/** `operands` over every unit of the tree; a name counts as memory when a file of the tree defines it (`!name value`) */
export function countOperands(tree: AsmTree): OperandCount {
    const defined = new Set<string>();
    for (const file of tree.files.values()) for (const name of file.defines?.keys() ?? []) defined.add(name);
    const count: OperandCount = { of: 0, named: 0, placeholders: 0 };
    for (const file of tree.files.values()) for (const u of file.units) for (const line of u.body) {
        const operand = memoryOperand(line, defined);
        if (!operand) continue;
        count.of++;
        if (operand.kind === 'name') { if (PLACEHOLDER.test(operand.name)) count.placeholders++; else count.named++; }
    }
    return count;
}

/** Whether each instruction of a unit's body carries a comment, in order */
export function commentFlags(body: readonly string[]): boolean[] {
    return body.filter(isInstruction).map(hasComment);
}

/**
 * `comments`. `same`: names of routines here with the same name, length and code as a routine of `base` (`twinEvidence`);
 * without `base`, `twin` stays out. An instruction counts through the twin when it has no comment here and the instruction
 * at the same place of the base routine has one.
 */
export function countComments(tree: AsmTree, base: AsmTree | null = null, same: ReadonlySet<string> = new Set()): CommentCount {
    const count: CommentCount = { instructions: 0, own: 0 };
    for (const file of tree.files.values()) for (const u of file.units) { count.instructions += u.instructions; count.own += u.commented; }
    if (!base) return count;
    const baseBody = new Map<string, readonly string[]>();
    for (const file of base.files.values()) for (const u of file.units) if (u.kind === 'code' && same.has(u.label)) baseBody.set(u.label, u.body);
    count.twin = 0;
    for (const file of tree.files.values()) for (const u of file.units) {
        const there = baseBody.get(u.label);
        if (u.kind !== 'code' || !there) continue;
        const here = commentFlags(u.body), flags = commentFlags(there);
        if (here.length !== flags.length) continue;
        for (const [i, commented] of here.entries()) if (!commented && flags[i]) count.twin++;
    }
    return count;
}
