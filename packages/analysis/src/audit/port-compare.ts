/**
 * `audit --port=<base>`: how a second region holds up against the region it was ported from (blazer-R13; the auditor's
 * `audit-port-compare.ts`). Each named unit of this region is paired with the unit of the base that has the same name,
 * or the same name without its address suffix when exactly one unit on each side has that stem. The two are compared
 * line by line with what moves between regions taken out (addresses, labels, memory names); text is not compared. For
 * code twins of the same shape it lists, per memory operand, which address and name of the base is which here, so a
 * variable name that sits at another address in this region can be checked at a glance.
 *
 * `--suspects` lists twins with other instructions too, but pairs by the full name only and compares mnemonics; this
 * report also pairs by stem, keeps operands other than addresses, and says which differing twins have no part note of
 * their own region.
 */
import { readFileSync } from 'node:fs';
import { extractFiles, memoryNames, readingKind, UNIT_HEAD } from './reading.ts';
import type { ReadingKind } from './reading.ts';

interface Unit { name: string; kind: ReadingKind; file: string; body: string[]; raw: string[]; defs: Map<string, string>; note: boolean }

export interface PortDiffer { name: string; file: string; kind: ReadingKind; lines: number; twin: string; twinLines: number; first: string; printedNote: boolean; ownNote: boolean }
export interface PortMove { baseAddress: string; baseName: string; address: string; name: string; operands: number }
export interface PortCompareReport {
    region: string;
    base: string;
    units: number;
    generated: number;
    suffixed: number;
    plain: number;
    withPrintedNote: number;
    same: number;
    text: number;
    ambiguous: number;
    differs: PortDiffer[];
    missing: Array<{ name: string; file: string; kind: ReadingKind; lines: number }>;
    twinsOfSameShape: number;
    /** Memory operands of code twins of the same shape, by category (see `moveCategory`) */
    moves: Record<string, PortMove[]>;
}

/** Keep what a routine does; drop what moves between regions (addresses, labels, offsets) */
export function normaliseLine(l: string): string {
    return l.replace(/;.*$/, '').trim()
        .replace(/[$#]*[@&^]?\b[A-Za-z_][A-Za-z0-9_.]*_[0-9A-F]{6}\b/g, 'L')         // labels with an address
        .replace(/[$#]*[@&^]?\b(?!(?:[A-Z]{3})\b)[A-Za-z_][A-Za-z0-9_.]{3,}\b/g, 'L')   // other labels and memory names
        .replace(/#?\$[0-9A-F]{4,6}\b/g, 'L').replace(/\$[0-9A-F]{2}\b/g, 'D')            // raw addresses
        .replace(/\s+/g, ' ');
}
const stem = (n: string) => n.replace(/_[0-9A-F]{6}$/, '');
/** A name the tools made: a kind and an address */
const auto = (n: string) => /^[a-z]+(_list)?_[0-9A-F]{6}$/.test(n);

function readUnits(root: string): Unit[] {
    const out: Unit[] = [];
    for (const { path, rel } of extractFiles(root)) {
        const lines = readFileSync(path, 'utf8').split(/\r?\n/), defs = memoryNames(lines);
        let u: Unit | null = null;
        lines.forEach((l, i) => {
            const h = UNIT_HEAD.exec(l);
            if (h) {
                const kind = readingKind(h[2]);
                let s = i; while (s > 0 && lines[s - 1].trim() === '') s--;
                u = { name: h[1], kind, file: rel, body: [], raw: [], defs, note: s > 0 && lines[s - 1].startsWith(';') };
                out.push(u);
                if (kind !== 'code' && h[3].trim()) u.body.push(normaliseLine(h[3]));
                return;
            }
            if (!u || l.startsWith(';') || l.startsWith('---') || !l.trim() || l.trim() === '}') return;
            if (/^\s+[A-Za-z_][A-Za-z0-9_]*:\s*$/.test(l)) return;   // a branch target
            u.body.push(normaliseLine(l)); u.raw.push(l.replace(/;.*$/, '').trim());
        });
    }
    return out;
}

/** The address and name (or `raw`) of the memory operand of an instruction, null when it has none */
function memoryOf(u: Unit, l: string | undefined): string | null {
    const m = /^[A-Z]{3}\s+([^#].*)$/.exec(l ?? ''); if (!m) return null;
    const core = m[1].replace(/[()[\]]/g, '').split(',')[0].trim();
    const hex = /^\$([0-9A-F]{2}|[0-9A-F]{4}|[0-9A-F]{6})$/.exec(core); if (hex) return hex[1] + ' raw';
    const id = /^\$?([A-Za-z_][A-Za-z0-9_]*)/.exec(core); if (!id || !u.defs.has(id[1])) return null;
    return u.defs.get(id[1]) + ' ' + id[1];
}

/** Which kind of pair a memory operand of a twin is; the upper-case ones are worth a look */
export function moveCategory(r: PortMove, region: string, base: string): string {
    if (r.baseAddress === r.address) {
        return r.baseName === r.name ? 'same address, same name' : r.name === 'raw' ? `same address, name only in ${base}` : r.baseName === 'raw' ? `same address, name only in ${region}` : 'same address, other name';
    }
    return r.baseName === r.name && r.baseName !== 'raw' ? 'OTHER ADDRESS, SAME NAME (right)' : r.name === 'raw' ? `other address, raw in ${region}` : `OTHER ADDRESS, name in ${region}: check`;
}

/**
 * Compares the extract `root` of `region` with the extract `baseRoot` of `base`. `ownNotes` are the part notes of this
 * region alone (not those it shares with the base): a differing twin with one is explained.
 */
export function comparePort(root: string, baseRoot: string, region: string, base: string, ownNotes: Readonly<Record<string, string>> = {}): PortCompareReport {
    const a = readUnits(root), b = readUnits(baseRoot);
    const byName = new Map(b.map(u => [u.name, u]));
    const byStem = new Map<string, Unit[]>();
    for (const u of b) { const s = stem(u.name); byStem.set(s, [...(byStem.get(s) ?? []), u]); }
    const stemCount = new Map<string, number>();
    for (const u of a) if (!auto(u.name)) stemCount.set(stem(u.name), (stemCount.get(stem(u.name)) ?? 0) + 1);

    let same = 0, ambiguous = 0, text = 0;
    const differs: PortDiffer[] = [], missing: PortCompareReport['missing'] = [];
    const named = a.filter(u => !auto(u.name));
    for (const u of named) {
        let t = byName.get(u.name);
        if (!t) {
            const c = byStem.get(stem(u.name)) ?? [];
            if (c.length === 1 && stemCount.get(stem(u.name)) === 1) t = c[0];
            else if (c.length > 1 || (c.length === 1 && (stemCount.get(stem(u.name)) ?? 0) > 1)) { ambiguous++; continue; }
        }
        if (!t) { missing.push({ name: u.name, file: u.file, kind: u.kind, lines: u.body.length }); continue; }
        if (u.kind === 'text' || t.kind === 'text') { text++; continue; }
        if (u.body.join('\n') === t.body.join('\n')) { same++; continue; }
        let i = 0; while (i < u.body.length && i < t.body.length && u.body[i] === t.body[i]) i++;
        differs.push({ name: u.name, file: u.file, kind: u.kind, lines: u.body.length, twin: t.name, twinLines: t.body.length,
            first: `line ${i + 1}: ${u.body[i] ?? '(end)'}  |  ${base}: ${t.body[i] ?? '(end)'}`, printedNote: u.note, ownNote: ownNotes[u.name] !== undefined });
    }
    differs.sort((p, q) => p.file.localeCompare(q.file) || p.name.localeCompare(q.name));

    const pairs = new Map<string, number>();
    let twins = 0;
    for (const u of named) {
        const t = byName.get(u.name) ?? ((byStem.get(stem(u.name)) ?? []).length === 1 ? byStem.get(stem(u.name))![0] : undefined);
        if (!t || u.kind !== 'code' || u.body.join('\n') !== t.body.join('\n')) continue;
        twins++;
        u.raw.forEach((l, i) => { const x = memoryOf(u, l), y = memoryOf(t, t.raw[i]); if (x && y) pairs.set(`${y} -> ${x}`, (pairs.get(`${y} -> ${x}`) ?? 0) + 1); });
    }
    const moves: Record<string, PortMove[]> = {};
    for (const [k, n] of pairs) {
        const [y, x] = k.split(' -> '), [ya, yn] = y.split(' '), [xa, xn] = x.split(' ');
        const r = { baseAddress: ya, baseName: yn, address: xa, name: xn, operands: n };
        (moves[moveCategory(r, region, base)] ??= []).push(r);
    }
    return {
        region, base, units: a.length, generated: a.length - named.length,
        suffixed: named.filter(u => /_[0-9A-F]{6}$/.test(u.name)).length, plain: named.filter(u => !/_[0-9A-F]{6}$/.test(u.name)).length,
        withPrintedNote: named.filter(u => u.note).length, same, text, ambiguous, differs, missing, twinsOfSameShape: twins, moves,
    };
}

export function printPortCompare(r: PortCompareReport): string[] {
    const { region, base } = r, out = [`# Port compare ${region} against ${base}`, ''];
    const named = r.suffixed + r.plain;
    out.push(`Units of ${region}: ${r.units}; generated names ${r.generated}; names with an address suffix ${r.suffixed}; names without ${r.plain}`);
    out.push(`Named units with a note printed above them: ${r.withPrintedNote} of ${named}`);
    out.push(`Twin in ${base} by name or stem: same after normalising ${r.same}, differs ${r.differs.length}, text (not compared) ${r.text}, more than one candidate ${r.ambiguous}, no twin ${r.missing.length}`);
    const code = r.differs.filter(d => d.kind === 'code');
    out.push(`Differing code twins without a part note of ${region}: ${code.filter(d => !d.ownNote).length} of ${code.length}`, '');
    out.push(`## Differs (${r.differs.length}), by kind: code ${code.length}, data ${r.differs.length - code.length}`, '');
    for (const d of r.differs) out.push(`- ${d.printedNote ? '[note] ' : ''}${d.name} (${d.file}, ${d.kind}, ${d.lines} lines) vs ${d.twin} (${d.twinLines} lines): ${d.first}`);
    out.push('', `## No twin (${r.missing.length})`, '');
    for (const u of r.missing) out.push(`- ${u.name} (${u.file}, ${u.kind}, ${u.lines} lines)`);
    out.push('', `## Memory operands in ${r.twinsOfSameShape} code twins of the same shape (${base} -> ${region}, address and name or "raw")`, '');
    for (const [c, rs] of Object.entries(r.moves).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) {
        out.push(`${c}: ${rs.length} pairs, ${rs.reduce((s, x) => s + x.operands, 0)} operands`);
        for (const x of [...rs].sort((p, q) => q.operands - p.operands).slice(0, c.startsWith('same address, same') ? 400 : 60)) out.push(`  ${x.baseAddress} ${x.baseName} -> ${x.address} ${x.name} x${x.operands}`);
    }
    return out;
}
