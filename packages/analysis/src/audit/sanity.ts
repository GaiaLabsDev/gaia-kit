/**
 * `audit --sanity`: does the map say what the ROM holds? The byte-exact test passes for a ROM that is one `Binary` part,
 * so it proves nothing about that. These checks find places where the map contradicts itself or leaves out what it knows.
 * Each has the reason why it is not acceptable and what to do, since a count alone invites hiding it.
 */
import type { AsmTree, AsmUnit } from '../lib/asm-index.ts';
import { assetChecks, type FileTypeEntry } from './assets.ts';
import { noteAddresses } from './note-addresses.ts';

export interface SanityPart { name: string; block: string; start: number; end: number; type: string }
export interface SanityInput {
    tree: AsmTree;
    /** All parts of blocks.json, in any order */
    parts: SanityPart[];
    /** types.json: file offset -> type */
    types: Readonly<Record<string, string>>;
    /** rewrites.json: file offset -> the offset whose label a reference to it is written with */
    rewrites?: Readonly<Record<string, number>>;
    /** All structs, also those the region takes over from another one */
    structs: Readonly<Record<string, { types?: unknown; parent?: string }>>;
    /** The structs of the region's own file: only these count as unnamed here */
    ownStructs: readonly string[];
    /** Label -> file offset, for labels whose name does not tell it (the names files) */
    offsets: ReadonlyMap<string, number>;
    /** Whether a part has a part note, or its block a block note */
    explained(part: SanityPart): boolean;
    /** overrides.json entries at no instruction (overrides.ts): undefined when the extract has no address tags */
    deadOverrides?: Array<{ at: number; entry: Record<string, unknown>; text: string }>;
    /** fileTypes.json, also the types the region takes over from another one: for `file-types` */
    fileTypes?: Readonly<Record<string, FileTypeEntry>>;
    /** RAM addresses that the game names (mnemonics.json of every region): for `note-address` */
    ramNames?: Iterable<number>;
}
export interface SanityHit { at: number; label: string; text: string }
export interface SanityCheck {
    id: string;
    /** `wrong`: the map contradicts itself, the goal is 0. `read`: each place needs a decision by a reader. */
    level: 'wrong' | 'read';
    what: string;
    why: string;
    fix: string;
    hits: SanityHit[];
}
export interface SanityReport { checks: SanityCheck[]; counts: Record<string, number>; bytes: number; binaryBytes: number }

const FLOW = /^\s+(?:JSR|JSL|JMP|JML|BRA|BRL|BCC|BCS|BEQ|BNE|BMI|BPL|BVC|BVS)\s+\$?[&@]?(?:\w+\.)?([A-Za-z_]\w*)\s*(?:;|$)/;
/** Instructions after which the next byte is not reached by falling through */
const ENDS_FLOW = /^(?:RTS|RTL|RTI|JMP|JML|BRA|BRL|STP|WAI)$/;
/** A part type that is a table of pointers or banks: its entries are addresses, whatever type they point to */
const POINTERS = /^[&@^*]/;
const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** Whether a record of this type can hold code of its own: then code inside its part is expected */
export function reachesCode(type: string, structs: SanityInput['structs'], seen = new Set<string>()): boolean {
    for (const [name] of type.matchAll(/[A-Za-z][\w-]*/g)) {
        if (name === 'Code') return true;
        if (seen.has(name)) continue;
        seen.add(name);
        const members = structs[name]?.types;
        if (members !== undefined && reachesCode(JSON.stringify(members), structs, seen)) return true;
        for (const [child, s] of Object.entries(structs)) if (s.parent === name && reachesCode(child, structs, seen)) return true;
    }
    return false;
}

/** A unit printed as hex. One $00 byte alone is a BRK trap that a failed check branches to: code, which the assembler
 *  cannot write as one byte, so it stays a 1-byte Binary part (evermore-R6) */
function isHexUnit(unit: AsmUnit): boolean {
    return /^\w+\s+#[0-9A-F]*/.test(unit.body[0]) && !(/^\w+\s+#00\s*(?:;.*)?$/.test(unit.body[0]) && unit.body.filter(l => l.trim() && !l.trim().startsWith(';')).length === 1);
}

/**
 * called-hex: labels printed as hex that code jumps to or calls (JSR, JSL, JMP, JML, a branch), each with its first
 * caller. Also for the dry run of a change (blocks, json), which lists those the change adds (demonscrest-F6).
 */
export function calledHex(tree: AsmTree, offsetOf: (label: string) => number | undefined = l => { const m = /_([0-9A-F]{6})$/.exec(l); return m ? parseInt(m[1], 16) : undefined; }, hexUnits?: ReadonlySet<string>): Map<string, SanityHit> {
    const hexes = hexUnits ?? new Set([...tree.files.values()].flatMap(f => f.units.filter(isHexUnit).map(u => u.label)));
    const called = new Map<string, SanityHit>();
    for (const file of tree.files.values()) for (const unit of file.units) if (unit.kind === 'code') for (const line of unit.body) {
        const label = FLOW.exec(line)?.[1];
        if (label && hexes.has(label) && !called.has(label)) called.set(label, { at: offsetOf(label) ?? -1, label, text: `${line.trim().split(/\s/)[0]} in ${unit.label}` });
    }
    return called;
}

export function mapSanity({ tree, parts, types, rewrites = {}, structs, ownStructs, offsets, explained, deadOverrides = [], fileTypes, ramNames = [] }: SanityInput): SanityReport {
    const sorted = [...parts].sort((a, b) => a.start - b.start);
    const byStart = new Map(sorted.map(p => [p.start, p]));
    const offsetOf = (label: string) => { const m = /_([0-9A-F]{6})$/.exec(label); return m ? parseInt(m[1], 16) : offsets.get(label); };
    const partAt = (at: number) => {
        let lo = 0, hi = sorted.length - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1, p = sorted[mid]; if (at < p.start) hi = mid - 1; else if (at >= p.end) lo = mid + 1; else return p; }
        return null;
    };

    // `afterHex`: labels whose neighbor before them is hex too. After code or a table, a Binary entry is what ends it
    const labelled = new Set<number>(), hexUnits = new Set<string>(), afterHex = new Set<number>();
    // `intoData`: hex units that the code before them runs into (evermore-R7)
    const intoData: Array<{ at: number; label: string; before: string; last: string }> = [];
    for (const file of tree.files.values()) for (const [i, unit] of file.units.entries()) {
        const own = offsetOf(unit.label);
        if (own !== undefined && i > 0 && hexUnits.has(file.units[i - 1].label)) afterHex.add(own);
        for (const label of [unit.label, ...unit.subLabels]) { const at = offsetOf(label); if (at !== undefined) labelled.add(at); }
        if (isHexUnit(unit)) hexUnits.add(unit.label);
        const prev = file.units[i - 1];
        if (own !== undefined && i > 0 && hexUnits.has(unit.label)) {
            if (hexUnits.has(prev.label)) {
                // a run of hex: the code before its first piece runs on through all of them
                const run = intoData.find(d => d.label === prev.label);
                if (run) intoData.push({ at: own, label: unit.label, before: run.before, last: run.last });
            } else if (prev.kind === 'code') {
                const last = [...prev.body].reverse().map(l => l.replace(/;.*$/, '').trim()).find(l => l && l !== '}' && !l.endsWith('{') && !l.endsWith(':'));
                const op = last?.split(/\s+/)[0].toUpperCase();
                if (last && op && !ENDS_FLOW.test(op)) intoData.push({ at: own, label: unit.label, before: prev.label, last });
            }
        }
    }

    const referenced = new Set<number>();
    for (const r of tree.refs) if (r.to !== r.fromLabel) { const at = offsetOf(r.to); if (at !== undefined) referenced.add(at); }
    const named = new Set(offsets.values());

    const hidden: SanityHit[] = [], hiddenType: SanityHit[] = [], stale: SanityHit[] = [], orphans: SanityHit[] = [];
    for (const [key, type] of Object.entries(types)) {
        const at = Number(key), part = byStart.get(at);
        if (type === 'Binary' && part?.type === 'Code') hidden.push({ at, label: part.name, text: `Code in blocks.json, Binary in types.json, which wins` });
        else if (type === 'Binary' && part && part.type !== 'Binary' && part.type !== 'Unknown') hiddenType.push({ at, label: part.name, text: `${part.type} in blocks.json, Binary in types.json, which wins` });
        else if (part) continue;
        else if (!labelled.has(at)) stale.push({ at, label: hex(at), text: `${type}, no label there` });
        else if (type === 'Binary' && partAt(at)?.type === 'Binary' && !referenced.has(at) && !named.has(at) && afterHex.has(at)) orphans.push({ at, label: hex(at), text: `nothing refers to it, in ${partAt(at)!.name}` });
    }

    const binaryInCode: SanityHit[] = [];
    for (const h of intoData) {
        const part = partAt(h.at);
        if (types[String(h.at)] === 'Binary' && part?.type === 'Code' && part.start !== h.at) binaryInCode.push({ at: h.at, label: h.label, text: `in ${part.name}, after '${h.last}' of ${h.before}` });
    }

    const called = calledHex(tree, offsetOf, hexUnits);

    const misnamed: SanityHit[] = [], islands: SanityHit[] = [], binary: SanityHit[] = [];
    let bytes = 0, binaryBytes = 0;
    for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i], before = sorted[i - 1], after = sorted[i + 1];
        bytes += p.end - p.start;
        if (/^binary_[0-9A-F]{6}$/.test(p.name) && p.type === 'Code' || /^(?:code|loc)_[0-9A-F]{6}$/.test(p.name) && p.type === 'Binary') misnamed.push({ at: p.start, label: p.name, text: `typed ${p.type}` });
        if (p.type !== 'Binary') continue;
        binaryBytes += p.end - p.start;
        if (!explained(p)) binary.push({ at: p.start, label: p.name, text: `${p.end - p.start} bytes` });
        if (before?.type === 'Code' && after?.type === 'Code' && before.end === p.start && after.start === p.end) islands.push({ at: p.start, label: p.name, text: `${p.end - p.start} bytes between ${before.name} and ${after.name}` });
    }

    const wide = new Map<SanityPart, { first: number; count: number }>(), withCode = new Map<string, boolean>();
    for (const file of tree.files.values()) for (const unit of file.units) {
        const at = unit.kind === 'code' ? offsetOf(unit.label) : undefined, part = at === undefined ? null : partAt(at);
        if (at === undefined || !part || part.start === at || part.type === 'Binary') continue;
        // a table of pointers (`&Code`, `@actor`) holds addresses, never the records or the code they point to (iog-F2)
        if (!withCode.has(part.type)) withCode.set(part.type, !POINTERS.test(part.type) && reachesCode(part.type, structs));
        if (withCode.get(part.type)) continue;
        const w = wide.get(part);
        if (w) { w.first = Math.min(w.first, at); w.count++; } else wide.set(part, { first: at, count: 1 });
    }

    // a rewrite from the first byte of a part: what it rewrites is that part's own label (rs1-R17)
    const rewritten: SanityHit[] = [];
    for (const p of sorted) {
        const to = rewrites[String(p.start)];
        if (to === undefined || to === p.start) continue;
        const target = partAt(to);
        rewritten.push({ at: p.start, label: p.name, text: `rewritten to ${target && target.start === to ? target.name : hex(to)}+${(p.start - to).toString(16).toUpperCase()}` });
    }

    const checks: SanityCheck[] = [
        { id: 'hidden-code', level: 'wrong', what: 'Code part(s) that types.json turns back into Binary', hits: hidden,
            why: 'One of the two is false. The extract prints the routine as hex, so nobody reads, names or checks it.',
            fix: 'Read the bytes. Code: a `types` operation of `blocks` that sets the offset to null. Data: retype the part.' },
        { id: 'hidden-type', level: 'wrong', what: 'typed data part(s) that types.json turns back into Binary', hits: hiddenType,
            why: 'The extract prints the part as hex: its text, struct or pointers are not read, and its type is a claim nobody sees.',
            fix: 'A `types` operation of `blocks` that sets the offset to null, then read the part as its type. If the type is wrong, retype the part instead.' },
        { id: 'called-hex', level: 'wrong', what: 'label(s) that code jumps to or calls, printed as hex', hits: [...called.values()],
            why: 'What a JSR, JSL, JMP or branch lands on is code, whether or not a log saw it run. If it is not, the caller is no code either.',
            fix: 'Read the caller, then the target. Type the target Code (remove its types entry, or a `part` operation), or the caller data.' },
        { id: 'name-type', level: 'wrong', what: 'part(s) named binary_X and typed Code, or code_X and typed Binary', hits: misnamed,
            why: 'The name is the first thing a reader believes. It says which decision was changed and never finished.',
            fix: 'Decide which one is right by reading. Then give the routine or the table a name that says what it does.' },
        { id: 'runs-on', level: 'wrong', what: 'data part(s) that run on into code', hits: [...wide].map(([p, w]) => ({ at: p.start, label: p.name, text: `${p.type}, ${p.end - p.start} bytes; code from ${hex(w.first)}, ${w.count} routine(s) in it` })),
            why: 'The table ends where its last entry ends, not where the next known part starts. The map claims code is a table. A table of pointers to code (`&Code`) counts too: it holds addresses, not the code.',
            fix: 'End the part at its last entry (`split-part`), and type the rest Code.' },
        { id: 'binary-in-code', level: 'read', what: 'Binary entr(ies) of types.json inside a Code part, after an instruction that does not end the flow', hits: binaryInCode,
            why: 'The code before runs on into these bytes, so they are most likely code that a log did not see run, printed as hex.',
            fix: 'Read the bytes as code. Code: remove the entry (a `types` operation, null), checked by the byte-exact test. Data after all (a BRK trap, inline arguments, a JSR that does not return): say so in a note.' },
        { id: 'rewrite-at-part', level: 'wrong', what: 'rewrites.json entr(ies) from the first byte of a part', hits: rewritten,
            why: 'A reference to the part prints as another label plus a distance (`table+2000, X`), not as the part: mostly an entry from before a `split-part` cut there.',
            fix: 'Remove it in a `blocks` spec, `{ "op": "rewrites", "set": { "<offset>": null } }`, unless the code really indexes the other table from there; the byte-exact test proves it either way.' },
        { id: 'dead-overrides', level: 'wrong', what: 'overrides.json entr(ies) at no instruction', hits: deadOverrides.map(d => ({ at: d.at, label: hex(d.at), text: `${JSON.stringify(d.entry)} ${d.text}` })),
            why: 'The extractor reads an override only where an instruction starts: these do nothing, and come back with a state nobody checked when the place is read as code again.',
            fix: 'Remove them in a `blocks` spec, `{ "op": "overrides", "set": { "<offset>": null } }`; the byte-exact test proves it. The list: `audit --overrides`.' },
        { id: 'stale-types', level: 'wrong', what: 'types.json entr(ies) at an offset with no label', hits: stale,
            why: 'They do nothing: most lie in ranges that are files now. They bury the entries that count, and come back to life if the range is code or data again.',
            fix: 'Remove all of them in one `types` operation (null); the byte-exact test proves it. Offsets: `audit --sanity --json=<path>`.' },
        { id: 'orphan-types', level: 'read', what: 'Binary entr(ies) of types.json that nothing refers to, inside a Binary part', hits: orphans,
            why: 'The entry is the only reason for its label: it cuts data into pieces at places that mean nothing, mostly targets of garbage that was once read as code.',
            fix: 'Remove them after the stale ones, one or a few banks per spec, with --dry-run. Where the byte-exact test then fails, an entry holds something: read that place and type it.' },
        { id: 'islands', level: 'read', what: 'Binary part(s) between two Code parts', hits: islands,
            why: 'A log saw both sides run and not the middle. "Did not run" is a fact about the playthrough, not about the bytes: most are branches not taken, or small tables.',
            fix: 'Read each with its neighbors. Code: join the three parts. A table: type it. Neither: say in a part note what was tried.' },
        { id: 'binary', level: 'read', what: 'Binary part(s) without a note', hits: binary,
            why: 'Binary means "nobody has looked". Left without a reason, the next reader has to start over.',
            fix: 'Type it. What stays Binary gets a part note: what it probably is, and what would settle it.' },
        { id: 'note-address', level: 'read', what: 'note(s) that state a RAM address the code below them does not use', hits: noteAddresses(tree, offsetOf, ramNames),
            why: 'Notes are shared between the regions. Where a region has its RAM elsewhere, an address in a note is that of another region, or of code the note does not stand above, and a reader takes it as right.',
            fix: 'Name the variable instead of its address (a shared note says what holds in every region). A region whose code differs gets a line of its own. An address that is right where it stands (a value, a caller\'s variable): leave it.' },
        { id: 'unk-structs', level: 'read', what: 'struct(s) named unkN', hits: ownStructs.filter(n => /^unk\d+$/.test(n)).map(n => ({ at: -1, label: n, text: 'says nothing about the record' })),
            why: 'A number tells a reader that a layout exists, not what it is for.',
            fix: 'Read the code that reads the record, and name the struct after what it does.' },
    ];
    checks.push(...assetChecks(sorted, structs, fileTypes));
    for (const c of checks) c.hits.sort((a, b) => a.at - b.at);
    return { checks, counts: Object.fromEntries(checks.map(c => [c.id, c.hits.length])), bytes, binaryBytes };
}

/**
 * The offsets of `types` that `audit --sanity` calls orphan-types in this extract: Binary entries inside a Binary part,
 * after hex, that nothing refers to. `blocks` is blocks.json in its `parts` form (census --resolve, dkc-F2).
 */
export function orphanTypes(tree: AsmTree, blocks: Record<string, Record<string, { parts?: Record<string, { start: number; end: number; type: string }> }>>, types: Readonly<Record<string, string>>): number[] {
    const parts: SanityPart[] = [];
    for (const members of Object.values(blocks)) for (const [block, b] of Object.entries(members)) for (const [name, p] of Object.entries(b.parts ?? {})) parts.push({ name, block, start: p.start, end: p.end, type: p.type });
    const report = mapSanity({ tree, parts, types, structs: {}, ownStructs: [], offsets: new Map(parts.map(p => [p.name, p.start])), explained: () => true });
    return report.checks.find(c => c.id === 'orphan-types')!.hits.map(h => h.at);
}

/** The report as text: a line for each check that found something, its reason, what to do, and the first places */
export function printSanity(report: SanityReport, top = 5): string[] {
    const { checks, bytes, binaryBytes } = report, out = [`Sanity: ${((100 * binaryBytes) / (bytes || 1)).toFixed(1)} % of the bytes in blocks.json are Binary (${binaryBytes} of ${bytes})`];
    for (const c of checks) {
        out.push(`  ${String(c.hits.length).padStart(6)}  ${c.level.padEnd(5)}  ${c.id.padEnd(12)} ${c.what}`);
        if (!c.hits.length) continue;
        out.push(`          Why it matters: ${c.why}`, `          Do: ${c.fix}`);
        for (const h of c.hits.slice(0, top)) out.push(`            ${h.label}: ${h.text}`);
        if (c.hits.length > top) out.push(`            ... ${c.hits.length - top} more (--top=N, --json=<path> for all)`);
    }
    out.push('  "wrong" must reach 0. "read" goes down by reading, never by renaming a type: Binary retyped Byte only hides the gap.');
    return out;
}
