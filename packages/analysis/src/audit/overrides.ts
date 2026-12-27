/**
 * `audit --overrides`: entries of overrides.json that cannot do anything, read from the extract alone.
 *
 * An entry sets the processor state (`M`, `X`, `B`, `D`) or the record a register points at (`recordX`, `recordY`) for
 * the instruction that starts at its file offset. The extractor reads it only there, so an entry at any other offset is
 * dead: in a data part (but `B`, which also sets the bank of the pointers a table holds), in a file, outside the map, or inside a Code part where no instruction starts (the middle of an
 * instruction, or bytes printed as hex). Such an entry comes back to life when that place is read as code again, with
 * a state nobody checked.
 *
 * A region that extends another may also hold entries copied from it: the same offset with the same value. Where the
 * two ROMs have the same code at the same place that is right; elsewhere it is a dump that was never checked. They are
 * listed for reading, not counted as wrong.
 */
import type { AsmTree } from '../lib/asm-index.ts';

/** The keys of an entry that act on the instruction at its offset */
export const STATE_KEYS = ['M', 'X', 'B', 'D', 'recordX', 'recordY'];

export interface OverridePart { name: string; start: number; end: number; type: string }
export interface OverrideFile { name: string; start: number; end: number }
export interface DeadOverride { at: number; entry: Record<string, unknown>; where: 'data' | 'file' | 'outside' | 'not-an-instruction'; text: string }
export interface OverrideAudit {
    /** Entries with a key of STATE_KEYS */
    total: number;
    /** Offsets where an instruction starts, as the extract has them (0: the extract has no address tags) */
    instructions: number;
    dead: DeadOverride[];
    /** Same offset and value in the region this one extends */
    sameAsBase: Array<{ at: number; entry: Record<string, unknown> }>;
    base?: string;
}

const OP = /^\s+[A-Z]{3}\b[^;]*;\s*\{(\d+)\}/;
const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** Offsets where the extract prints an instruction (lines with an address tag `; {offset}`) */
export function instructionStarts(tree: AsmTree): Set<number> {
    const out = new Set<number>();
    for (const file of tree.files.values()) for (const unit of file.units) for (const line of unit.body) {
        const m = OP.exec(line);
        if (m) out.add(Number(m[1]));
    }
    return out;
}

export function auditOverrides(input: {
    overrides: Readonly<Record<string, Record<string, unknown>>>;
    starts: ReadonlySet<number>;
    parts: readonly OverridePart[];
    files: readonly OverrideFile[];
    base?: { name: string; overrides: Readonly<Record<string, Record<string, unknown>>> };
}): OverrideAudit {
    const { overrides, starts, parts, files, base } = input;
    const sorted = [...parts].sort((a, b) => a.start - b.start);
    const within = <T extends { start: number; end: number }>(list: readonly T[], at: number) => {
        let lo = 0, hi = list.length - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, p = list[mid]; if (at < p.start) hi = mid - 1; else if (at >= p.end) lo = mid + 1; else return p; }
        return null;
    };
    const fileList = [...files].sort((a, b) => a.start - b.start);
    const startList = [...starts].sort((a, b) => a - b);
    const before = (at: number) => { let lo = 0, hi = startList.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (startList[mid] < at) { r = startList[mid]; lo = mid + 1; } else hi = mid - 1; } return r; };

    const dead: DeadOverride[] = [], sameAsBase: OverrideAudit['sameAsBase'] = [];
    let total = 0;
    for (const [key, entry] of Object.entries(overrides)) {
        if (!Object.keys(entry).some(k => STATE_KEYS.includes(k))) continue;
        total++;
        const at = Number(key);
        const b = base?.overrides[key];
        if (b && JSON.stringify(Object.entries(b).sort()) === JSON.stringify(Object.entries(entry).sort())) sameAsBase.push({ at, entry });
        if (starts.size === 0 || starts.has(at)) continue;
        const part = within(sorted, at);
        if (part?.type === 'Code') {
            const prev = before(at);
            const text = prev >= part.start && at - prev <= 3 ? `${hex(at - prev)} byte(s) into the instruction at ${hex(prev)}, in ${part.name}` : `in ${part.name}, where no instruction is read (hex)`;
            dead.push({ at, entry, where: 'not-an-instruction', text });
        } else if (part) {
            // B also sets the bank that 16-bit pointers of a table are read in: an entry of B alone in a data part works
            if (Object.keys(entry).every(k => k === 'B' || !STATE_KEYS.includes(k))) continue;
            dead.push({ at, entry, where: 'data', text: `in ${part.name} (${part.type})` });
        }
        else { const file = within(fileList, at); dead.push(file ? { at, entry, where: 'file', text: `in the file ${file.name}` } : { at, entry, where: 'outside', text: 'in no part and no file' }); }
    }
    dead.sort((a, b) => a.at - b.at);
    sameAsBase.sort((a, b) => a.at - b.at);
    return { total, instructions: starts.size, dead, sameAsBase, base: base?.name };
}

/** The report as text */
export function printOverrides(report: OverrideAudit, top = 20): string[] {
    const out = [`Overrides: ${report.total} entr(ies) of overrides.json that set a register`];
    if (report.total === 0) return out;
    if (report.instructions === 0) return [...out, '  The extract has no address tags: run the extract of npm run extract (gaia-games), then this again.'];
    const by = (w: DeadOverride['where']) => report.dead.filter(d => d.where === w);
    out.push(`  ${String(report.dead.length).padStart(6)}  dead: at no instruction the extractor reads, so they do nothing (remove them: a blocks spec of { "op": "overrides", "set": { "<offset>": null } })`);
    out.push('  --state adds what the extractor reads: needed, partly, redundant or dead per entry, and --spec=<path> writes the clean-up.');
    for (const [w, what] of [['not-an-instruction', 'in a Code part, but no instruction starts there'], ['data', 'in a data part'], ['file', 'in a file'], ['outside', 'outside the map']] as const) {
        const list = by(w);
        if (!list.length) continue;
        out.push(`          ${String(list.length).padStart(6)} ${what}`);
        for (const d of list.slice(0, top)) out.push(`            ${d.at} (${hex(d.at)}) ${JSON.stringify(d.entry)}: ${d.text}`);
        if (list.length > top) out.push(`            ... ${list.length - top} more (--top=N, --json=<path> for all)`);
    }
    if (report.base !== undefined) {
        out.push(`  ${String(report.sameAsBase.length).padStart(6)}  the same offset and value as in ${report.base}: copied? Right only where both ROMs have the same code at that place`);
        for (const d of report.sameAsBase.slice(0, Math.min(top, 5))) out.push(`            ${d.at} (${hex(d.at)}) ${JSON.stringify(d.entry)}`);
    }
    return out;
}
