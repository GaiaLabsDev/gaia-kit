/**
 * `Documented`: the share of the mapped bytes whose narrowest unit is explained: a routine for code, a part (or the
 * labelled range inside it) for data and text, a file of files.json. A unit counts when it has all of
 *
 *   - a name of its own (not a generated `kind_XXXXXX`),
 *   - a part note above the floor of `audit` (audit/note-floor.ts); a file may have it as its block note,
 *   - for a routine of more than COMMENT_FROM instructions: a line comment for each COMMENT_EVERY instructions. An
 *     unrolled run (brainlord-F13, `unrolledInstructions`) counts as one copy of its block.
 *
 * A short code piece may count through its parent instead (blazer-F5, `PIECE_MAX`): see `measureDocumented`. A leaf of an
 * explained data table (`namedThroughParent`, blazer-F4) counts through the table. A data unit that only one explained table
 * refers to counts through that table (terranigma-F6), a text that a fully documented routine shows counts through the
 * routine (blazer-F10), a text with a name of its own counts when any documented unit refers to it (blazer-R9), and a data
 * unit with a generated name counts when only documented data units refer to it (brainlord-F15): see `measureDocumented`. None of these rules makes a unit a parent for another.
 *
 * Block notes of blocks.json and notes on sub-labels count nothing. The metric measures that the explaining was done,
 * never that it is right: that is what Accuracy and reviews are for.
 *
 * `namedThroughParent` gives Documented the leaves of explained tables (blazer-F4). For Named (metrics.ts) `namedInDataPart` gives the
 * records inside a data part with a name of its own (N2), `namedInCodePart` the labels inside a code part with a name of its own (terranigma-F9).
 */
import type { AsmTree } from '../lib/asm-index.ts';
import { AUTO_LABEL } from '../lib/asm-index.ts';

/** Whether a name is generated: by default any `kind_XXXXXX` (AUTO_LABEL); metrics passes the kinds of the game (generated.ts, N4) */
export type IsGenerated = (name: string) => boolean;
const AUTO: IsGenerated = name => AUTO_LABEL.test(name);
import { NOTE_WORDS, noteProblem, templateLeads } from '../audit/note-floor.ts';
import type { EvidenceUnit } from './evidence.ts';
import { isRawType } from './map.ts';
import type { RomMap } from './map.ts';

/** A routine of more than COMMENT_FROM instructions needs one commented instruction for each COMMENT_EVERY */
export const COMMENT_FROM = 16;
export const COMMENT_EVERY = 8;
/** A code piece of at most PIECE_MAX instructions can count as documented through its parent (blazer-F5) */
export const PIECE_MAX = 6;
/** How many stubs in a row (`_Far` -> `_Entry` -> the routine) a stub may follow to its routine (rs1-F6) */
export const STUB_HOPS = 4;
/** brainlord-F13: a block repeated UNROLL_REPEATS times or more in a row, UNROLL_MIN instructions or more in all, is an unrolled run */
export const UNROLL_REPEATS = 4;
export const UNROLL_MIN = 8;
/** The longest lists of a report */
export const DOCUMENTED_LIST_MAX = 100;

/** `refs`: references to the unit from other units (calls, jumps, reads, table entries), when the caller counted them */
export interface DocumentedPlace { name: string; at: number; bytes: number; why: string; refs?: number }

export interface DocumentedCount {
    /** Mapped bytes (without the header) in documented units, of all mapped bytes without the header */
    bytes: number; of: number;
    units: number; ofUnits: number;
    code: { bytes: number; of: number };
    /** Data and the files of files.json together, as before `parts` */
    data: { bytes: number; of: number };
    /** D1 (iog-F10): the same bytes in three parts, code, data (without files) and the files of files.json. Reports before 2026-12-29 lack it */
    parts?: { code: { bytes: number; of: number }; data: { bytes: number; of: number }; files: { bytes: number; of: number } };
    /** Units that miss each criterion; a unit can miss several */
    missing: { name: number; note: number; thinNote: number; comments: number };
    /** Units that miss nothing but the floor of their note: `thinNotes` lists the largest */
    thin: number;
    /** Units that miss nothing but a name of their own (a note above the floor and their comments): `onlyName` lists them */
    onlyName?: number;
    /** Units that fail their own test and count through a parent, by rule: a code piece (blazer-F5), a leaf of an explained
     *  table (blazer-F4), a record that only one explained table refers to (terranigma-F6), a text a documented routine shows (blazer-F10)
     *  or, with a name of its own, any documented unit refers to (blazer-R9), a record with a generated name that only documented data units reach
     *  (`parents`, brainlord-F15; absent in reports from before) */
    through?: { pieces: number; leaves: number; records: number; texts: number; parents?: number;
        /** D2: files of files.json that count through the note of their file type (absent before 2026-12-29) */
        fileTypes?: number;
        /** D3: routines of a second region that are the same as a routine of the base documented on its own (absent before 2026-12-29) */
        base?: number };
    /** The rule this report was measured with */
    rule: { noteWords: number; commentEvery: number; commentFrom: number };
}

export interface DocumentedResult {
    count: DocumentedCount;
    /** Undocumented units, the most referenced first, then the largest */
    undocumented: DocumentedPlace[];
    /** Units that miss nothing but the floor of their note, the largest first */
    thinNotes: DocumentedPlace[];
    /** Units that miss nothing but a name of their own, the most referenced first, then the largest: a rename pass documents them */
    onlyName: DocumentedPlace[];
    /** For each byte 1 when it counts as documented */
    byte: Uint8Array;
    /** Whether a part's own label has a name of its own and a note that counts, by the test of the units. Not in the report */
    explained: (part: string) => boolean;
    /** The code units that pass the whole test on their own, by name (D3: what a second region's routine can count through). Not in the report */
    own: Set<string>;
}

export interface DocumentedInput {
    map: RomMap;
    units: readonly EvidenceUnit[];
    tree: AsmTree;
    partNotes: Readonly<Record<string, string>>;
    blockNotes: Readonly<Record<string, string>>;
    /** In place of COMMENT_EVERY and COMMENT_FROM: to measure what another rule would give */
    comments?: { every: number; from: number };
    /** Unit or file name -> references to it (`Evidence.references`): orders the lists of undocumented units. Without it they are the largest first */
    references?: ReadonlyMap<string, number>;
    /** fileTypes.json: the type each file type reads as, and its note (D2) */
    fileTypes?: Readonly<Record<string, { type?: unknown; note?: unknown } | undefined>>;
    /** Unit or file -> the units and files that refer to it (`Evidence.referredBy`): D2 needs it */
    referredBy?: ReadonlyMap<string, ReadonlySet<string>>;
    /** File -> the files of its chain after it (`chain` in files.json, as evidence follows them): D2 counts a file of a chain that a documented unit refers to, or to a file of the same chain before it (iog-F14) */
    chains?: ReadonlyMap<string, readonly string[]>;
    /** D3: names of code units of this region that `port` matched, with the same bytes, to a routine of the base region that is documented on its own (metrics.ts `twinEvidence`) */
    sameAsBase?: ReadonlySet<string>;
    /** Which names are generated (generated.ts, N4); without it any `kind_XXXXXX` */
    generated?: IsGenerated;
    /** The delimiters of the string types (` ~ | ...): a data unit whose label line opens a string with one is a text (blazer-F10) */
    textDelimiters?: readonly string[];
}

/** What a routine lacks in comments, or null. `counted`: the instructions the floor goes by, fewer than `instructions` when unrolled runs count as one copy (brainlord-F13) */
export function commentProblem(instructions: number, commented: number, every = COMMENT_EVERY, from = COMMENT_FROM, counted = instructions): string | null {
    if (counted <= from || commented * every >= counted) return null;
    return `${commented} of ${instructions} instructions have a comment${counted < instructions ? ` (${counted} with each unrolled run as one copy)` : ''}, the floor is ${Math.ceil(counted / every)}`;
}

const UNROLL_LINE = /^\s+([A-Z]{3})(?=\s|$)\s*([^;]*)/;

/**
 * brainlord-F13: the instructions of a routine that the comment floor goes by, when each unrolled run counts as one copy of
 * its block. An unrolled run is a block of instructions that follows itself UNROLL_REPEATS times or more in a row, with
 * UNROLL_MIN instructions or more in all, where each copy is the one before it with every number moved by the same step:
 *
 *   - each instruction of a copy has the mnemonic and the operand of the same instruction of the block, written the same
 *     way (addressing mode, pointer signs, `,X`), with the same label names;
 *   - only numbers differ (`$2118`, `#$0010`, `+400`, the address of a generated label `loc_02D246`), and each number
 *     differs from the copy before by the same step in every copy (a step of 0 too).
 *
 * Copies whose data differ (other texts, other masks), or a block that changes from copy to copy, are no unrolled run:
 * a comment there says what differs. Sub-labels and comments do not matter. Runs are found from the start, the run that
 * covers the most instructions first; a run ends where a copy differs.
 */
export function unrolledInstructions(body: readonly string[]): number {
    const lines: { shape: string; values: number[] }[] = [];
    for (const line of body.slice(1)) {
        const m = line.match(UNROLL_LINE);
        if (!m) continue;
        const values: number[] = [];
        const operand = m[2].trim().replace(/_([0-9A-F]{6})\b/g, (_, hex: string) => (values.push(parseInt(hex, 16)), '_#'))
            .replace(/[A-Za-z_][A-Za-z0-9_.]*|[0-9A-F]+\b/g, t => /^[0-9A-F]+$/.test(t) ? (values.push(parseInt(t, 16)), '#') : t);
        lines.push({ shape: `${m[1]} ${operand}`, values });
    }
    const n = lines.length, step = (a: number, b: number) => lines[b].values.map((v, k) => v - lines[a].values[k]).join();
    let counted = n;
    for (let i = 0; i < n;) {
        let best = { block: 0, copies: 0 };
        for (let block = 1; block * UNROLL_REPEATS <= n - i; block++) {
            let copies = 1;
            const steps: string[] = [];
            copy: for (; i + (copies + 1) * block <= n; copies++) {
                for (let j = 0; j < block; j++) {
                    const a = i + (copies - 1) * block + j, b = a + block;
                    if (lines[b].shape !== lines[i + j].shape) break copy;
                    const s = step(a, b);
                    if (copies > 1 && s !== steps[j]) break copy;
                    steps[j] = s;
                }
            }
            if (copies >= UNROLL_REPEATS && copies * block >= UNROLL_MIN && copies * block > best.copies * best.block) best = { block, copies };
        }
        if (best.block) { counted -= (best.copies - 1) * best.block; i += best.copies * best.block; } else i++;
    }
    return counted;
}

/**
 * Documented, unit by unit. A code unit that fails its own test still counts (blazer-F5) when all of these hold:
 *
 *   - it has PIECE_MAX instructions or fewer, and lies in the span of a parent. A parent is a code unit that passes the
 *     whole test on its own (name, note above the floor, comments). Its span is the parent and the units right after it
 *     in the same part of blocks.json that are code pieces (code of PIECE_MAX instructions or fewer that fails its own
 *     test) or data with a generated name (an inline table); any other unit, and the end of the part, ends the span;
 *   - only the parent reaches it: every reference to its label or its sub-labels (calls, jumps, branches, table entries)
 *     comes from a unit of that span. One reference from anywhere else, and it needs its own name and note. Falling
 *     through into it from the unit before needs no reference.
 *
 * A stub (rs1-F6: one `JML`, `JMP` or `BRL`, or one `JSR` or `JSL` and then `RTL` or `RTS`; `stubTargets`) with no part
 * note counts with the pieces when the routine it leads to is documented: passes on its own or counts as a piece through
 * its parent. A stub that leads to another stub follows it, up to STUB_HOPS stubs, to the routine at the end; a stub is
 * never what another stub counts through. A stub with a thin note of its own stays undocumented; it needs no own name.
 *
 * A data unit that fails its own test still counts (terranigma-F6, a record) when every reference to its label or its
 * sub-labels comes from data units that start in one and the same part of blocks.json, that part is no `Code` part, and
 * it is explained (its own label has a name of its own and a note above the floor). A unit nothing refers to, or one
 * reference from code or from another part, and it needs its own name and note. Struct types have no notes
 * (structs.json), so a struct type cannot explain its records: only the table form applies.
 *
 * A text (blazer-F10: a data unit whose label line opens a string, `textDelimiters`) that fails its own test still counts
 * when at least one code unit that passes the whole test on its own refers to it. Other references do not matter. Its own
 * words never count.
 *
 * blazer-R9: a text with a name of its own (no generated `kind_XXXXXX`) and no part note counts as well when any unit that
 * counts as documented by the rules above refers to it: a code piece through its parent, a table on its own, a record. Its
 * words are readable; the name is what it must bring itself. A text with a generated name never counts this way.
 *
 * brainlord-F15/F16: a data unit with a generated name (`frame_def_X`, `map_entry_X`, `event_list_X`) and no part note,
 * that is no text, counts as well when at least one unit refers to it and every reference to it comes from data units that
 * count as documented by the rules above: on their own (an animation, a table) or through a parent (a record of one table).
 * One reference from code (a routine reads it directly), from a unit that is not documented, or from a unit that counts by
 * this rule itself, and it needs its own name and note. Applied once, after the other rules.
 *
 * Strict: a parent passes on its own. A unit that counts through a parent is never the parent of another. Named does not
 * change with these rules: it has its own (`namedInDataPart`, `namedInCodePart`).
 */
export function measureDocumented({ map, units, tree, partNotes, blockNotes, comments = { every: COMMENT_EVERY, from: COMMENT_FROM }, references, textDelimiters = [], generated = AUTO, fileTypes = {}, referredBy = new Map(), chains = new Map(), sameAsBase = new Set() }: DocumentedInput): DocumentedResult {
    const size = map.owner.length, unitAt = new Int32Array(size).fill(-1);
    for (const [i, u] of units.entries()) if (u.start >= 0) unitAt.fill(i, u.start, Math.min(u.end, size));
    const asm = new Map<string, { instructions: number; commented: number; body: string[] }>();
    for (const file of tree.files.values()) for (const u of file.units) asm.set(`${file.name}\n${u.label}`, u);

    // the narrowest unit of each mapped byte: a label of the asm, else its part, else its file
    interface Place { index: number; name: string; at: number; bytes: number; code: boolean; file: boolean; asmKey: string | null; type?: string }
    const places = new Map<string, Place>(), placeAt = new Int32Array(size).fill(-1), list: Place[] = [];
    for (let at = 0; at < size; at++) {
        const owner = map.owner[at];
        if (!owner || !map.typed[at]) continue;
        const entry = map.entries[owner - 1];
        if (entry.source === 'header') continue;
        let key: string, make: () => Place;
        if (entry.source === 'file') { key = `file\n${entry.name}`; make = () => ({ index: list.length, name: entry.name, at, bytes: 0, code: false, file: true, asmKey: null, type: entry.type }); }
        else if (unitAt[at] >= 0) { const u = units[unitAt[at]]; key = `unit\n${unitAt[at]}`; make = () => ({ index: list.length, name: u.label, at, bytes: 0, code: u.code, file: false, asmKey: `${u.file}\n${u.label}` }); }
        else { key = `entry\n${owner}`; make = () => ({ index: list.length, name: entry.name, at, bytes: 0, code: entry.type === 'Code', file: false, asmKey: null }); }
        let place = places.get(key);
        if (!place) { place = make(); places.set(key, place); list.push(place); }
        place.bytes++;
        placeAt[at] = place.index;
    }

    // blazer-F5: the part of each place, and who refers to a label
    const partAt = new Int32Array(size).fill(-1);
    for (const [i, e] of map.entries.entries()) if (e.source === 'part') partAt.fill(i, Math.max(0, e.start), Math.min(size, e.end));
    const placeOf = new Map<string, number>();
    for (const [i, p] of list.entries()) if (p.asmKey !== null) placeOf.set(p.asmKey, i);
    const callers = new Map<string, Set<string>>();
    for (const r of tree.refs) {
        const top = tree.labels.get(r.to)?.top ?? r.to, key = `${r.toFile}\n${top}`, from = `${r.fileName}\n${r.fromLabel}`;
        if (from !== key) (callers.get(key) ?? callers.set(key, new Set()).get(key)!).add(from);
    }

    // as in audit: a block note explains a part only when the part is the whole block, and a file has its own as block note
    const partsOf = new Map<string, number>(), blockOf = new Map<string, string>();
    for (const e of map.entries) if (e.source === 'part') { partsOf.set(e.owner, (partsOf.get(e.owner) ?? 0) + 1); blockOf.set(e.name, e.owner); }
    const wholeBlock = (name: string) => { const block = blockOf.get(name); return block !== undefined && partsOf.get(block) === 1 ? block : undefined; };
    const own = (notes: Readonly<Record<string, string>>, key: string | undefined) => key !== undefined && Object.hasOwn(notes, key) && typeof notes[key] === 'string' ? notes[key] : undefined;
    const noteOf = (p: Place) => own(partNotes, p.name) ?? own(blockNotes, p.file ? p.name : wholeBlock(p.name));
    // D4 (User decision 2026-12-29): the "same 6 words" rule compares the notes of units and parts, not those of files of
    // files.json: a hundred files of one format may start alike. A file note still needs the rest of the floor
    const templates = templateLeads(list.filter(p => !p.file).map(noteOf).filter((n): n is string => typeof n === 'string')), none = new Map<string, number>();
    const noteCounts = (note: string | undefined, name: string) => typeof note === 'string' && !!note.trim() && noteProblem(note, name, templates) === null;
    const explained = (part: string) => !generated(part) && noteCounts(own(partNotes, part) ?? own(blockNotes, wholeBlock(part)), part);
    const count: DocumentedCount = {
        bytes: 0, of: 0, units: 0, ofUnits: list.length, code: { bytes: 0, of: 0 }, data: { bytes: 0, of: 0 }, parts: { code: { bytes: 0, of: 0 }, data: { bytes: 0, of: 0 }, files: { bytes: 0, of: 0 } },
        missing: { name: 0, note: 0, thinNote: 0, comments: 0 }, thin: 0, onlyName: 0, through: { pieces: 0, leaves: 0, records: 0, texts: 0, parents: 0, fileTypes: 0, base: 0 }, rule: { noteWords: NOTE_WORDS, commentEvery: comments.every, commentFrom: comments.from },
    };
    // first each unit on its own, then the pieces whose parent passes on its own
    const good = new Uint8Array(list.length), undocumented: DocumentedPlace[] = [], thinNotes: DocumentedPlace[] = [], onlyName: DocumentedPlace[] = [];
    const missed = list.map(p => {
        const why: string[] = [], note = noteOf(p), flags = { name: false, note: false, thin: null as string | null, comments: false };
        if (generated(p.name)) { why.push('no name of its own'); flags.name = true; }
        if (typeof note !== 'string' || !note.trim()) { why.push('no part note'); flags.note = true; }
        else if ((flags.thin = noteProblem(note, p.name, p.file ? none : templates))) why.push(flags.thin);
        if (p.code) {
            const a = p.asmKey ? asm.get(p.asmKey) : undefined, instructions = a?.instructions ?? 0, commented = a?.commented ?? 0;
            // brainlord-F13: only a routine short of its floor is searched for unrolled runs
            const problem = commentProblem(instructions, commented, comments.every, comments.from) && commentProblem(instructions, commented, comments.every, comments.from, unrolledInstructions(a!.body));
            if (problem) { why.push(problem); flags.comments = true; }
        }
        return { why, ...flags };
    });
    // the span of each parent: in address order, a unit of the asm in a part either is a parent, goes on its span, or ends it
    const spanOf = new Int32Array(list.length).fill(-1), current = new Map<number, number>();
    const piece = (i: number) => { const p = list[i], a = p.asmKey ? asm.get(p.asmKey) : undefined; return p.code && a !== undefined && a.instructions <= PIECE_MAX && missed[i].why.length > 0; };
    for (const [i, p] of list.entries()) {
        const part = partAt[p.at];
        if (part < 0 || p.file || p.asmKey === null) continue;
        if (p.code && missed[i].why.length === 0) current.set(part, i);
        else if (!(piece(i) || (!p.code && missed[i].name))) current.delete(part);
        if (current.has(part)) spanOf[i] = current.get(part)!;
    }
    const inSpan = (i: number) => {
        const parent = spanOf[i];
        return parent >= 0 && parent !== i && piece(i) && [...callers.get(list[i].asmKey!) ?? []].every(from => { const at = placeOf.get(from); return at !== undefined && spanOf[at] === parent; });
    };
    // rs1-F6: a stub (one jump, or one call and a return) whose last target is documented on its own or as a piece
    const stubTarget = stubTargets(list, asm, tree, placeOf);
    const throughStub = (i: number) => {
        if (!list[i].code || !missed[i].note || !stubTarget.has(i)) return false;
        let at = stubTarget.get(i)!;
        for (let hops = 0; stubTarget.has(at) && at !== i && hops < STUB_HOPS; hops++) at = stubTarget.get(at)!;
        return at !== i && !stubTarget.has(at) && list[at].code && (missed[at].why.length === 0 || inSpan(at));
    };
    // a stub counts with the pieces (`through.pieces`): a code piece that rests on the documentation of another routine
    const throughParent = (i: number) => inSpan(i) || throughStub(i);
    // blazer-F4: a leaf of an explained data table, by the same rule as Named
    // terranigma-F12 (User decision 2026-12-30): a leaf with a name of its own counts too, so that naming it never lowers Documented
    const leaves = namedThroughParent(map, units, tree, explained, () => true);
    // terranigma-F6: every reference from data units of one explained data part
    const fromOf = (i: number) => [...callers.get(list[i].asmKey!) ?? []].map(from => placeOf.get(from));
    const throughTable = (i: number) => {
        const from = fromOf(i);
        if (!from.length || from.some(at => at === undefined || list[at].code || partAt[list[at].at] < 0)) return false;
        const parts = new Set(from.map(at => partAt[list[at!].at]));
        if (parts.size !== 1) return false;
        const part = map.entries[[...parts][0]];
        return part.type !== 'Code' && explained(part.name);
    };
    // blazer-F10: a text that a routine shows, when the routine passes on its own
    const isText = (i: number) => {
        const a = asm.get(list[i].asmKey!), line = a?.body[0]?.slice(list[i].name.length).trimStart() ?? '';
        return textDelimiters.some(d => d && line.startsWith(d));
    };
    const shownByRoutine = (i: number) => isText(i) && fromOf(i).some(at => at !== undefined && list[at].code && missed[at].why.length === 0);
    // a leaf, record or text with a note of its own that fails the test stays undocumented: its note is to repair, not to hide
    type Rule = keyof NonNullable<DocumentedCount['through']> | null | undefined;
    // D3: a routine that is the same as a routine of the base documented on its own (its comments are there, one link away)
    const rules: Rule[] = list.map((p, i): Rule => !missed[i].why.length ? null : throughParent(i) ? 'pieces' as const : p.code && !missed[i].thin && sameAsBase.has(p.name) ? 'base' as const : p.asmKey === null || !missed[i].note ? undefined : leaves.has(p.asmKey) ? 'leaves' as const
        : p.code || p.file ? undefined : throughTable(i) ? 'records' as const : shownByRoutine(i) ? 'texts' as const : undefined);
    // blazer-R9: a text with a name of its own that any unit documented by the rules above refers to (a piece through its
    // parent, a table on its own). Its words are readable; a generated name never counts this way
    const documentedBefore = rules.map(r => r !== undefined);
    for (const [i, p] of list.entries()) {
        if (rules[i] !== undefined || p.asmKey === null || p.code || p.file || !missed[i].note || missed[i].name || !isText(i)) continue;
        if (fromOf(i).some(at => at !== undefined && at !== i && documentedBefore[at])) rules[i] = 'texts';
    }
    // brainlord-F15/F16: a record that only documented data units reach (frames of an animation, the lists of a map entry).
    // terranigma-F12 (User decision 2026-12-30): also one with a name of its own, so that naming it never lowers Documented.
    // Once, after the rules above: what counts this way is never the parent of another
    for (const [i, p] of list.entries()) {
        if (rules[i] !== undefined || p.asmKey === null || p.code || p.file || !missed[i].note || isText(i)) continue;
        const from = fromOf(i);
        if (from.length && from.every(at => at !== undefined && at !== i && !list[at].code && documentedBefore[at])) rules[i] = 'parents';
    }
    // D2: a file whose file type has a note above the floor, reads as no Binary, and that a documented unit refers to. A file
    // with a thin note of its own stays: repair that note. Its own name does not matter
    const typeCounts = new Map<string, boolean>(), unitNamed = new Map<string, number>();
    const typeExplained = (type: string) => {
        if (!typeCounts.has(type)) {
            const t = Object.hasOwn(fileTypes, type) ? fileTypes[type] : undefined, note = t?.note;
            typeCounts.set(type, !!t && !isRawType(String(t.type ?? '')) && typeof note === 'string' && !!note.trim() && noteProblem(note, type) === null);
        }
        return typeCounts.get(type)!;
    };
    for (const [i, p] of list.entries()) if (!p.file && !unitNamed.has(p.name)) unitNamed.set(p.name, i);
    const chainedBefore = new Map<string, string[]>();
    for (const [first, rest] of chains) for (const name of rest) (chainedBefore.get(name) ?? chainedBefore.set(name, []).get(name)!).push(first);
    for (const [i, p] of list.entries()) {
        if (rules[i] !== undefined || !p.file || missed[i].thin || p.type === undefined || !typeExplained(p.type)) continue;
        // iog-F14: the loader walks a chain from the file a unit names, so a reference to a file before it in its chain reaches it too
        if ([p.name, ...chainedBefore.get(p.name) ?? []].some(file => [...referredBy.get(file) ?? []].some(from => { const at = unitNamed.get(from); return at !== undefined && rules[at] !== undefined; }))) rules[i] = 'fileTypes';
    }
    for (const [i, p] of list.entries()) {
        const { why, thin } = missed[i], unnamed = missed[i].name;
        const side = p.code ? count.code : count.data, part = count.parts![p.code ? 'code' : p.file ? 'files' : 'data'];
        side.of += p.bytes; part.of += p.bytes; count.of += p.bytes;
        const rule = rules[i];
        if (rule !== undefined) {
            good[i] = 1; count.units++; count.bytes += p.bytes; side.bytes += p.bytes; part.bytes += p.bytes;
            if (rule) count.through![rule] = (count.through![rule] ?? 0) + 1;
            continue;
        }
        if (missed[i].name) count.missing.name++;
        if (missed[i].note) count.missing.note++;
        if (thin) count.missing.thinNote++;
        if (missed[i].comments) count.missing.comments++;
        const place: DocumentedPlace = { name: p.name, at: p.at, bytes: p.bytes, why: why.join('; '), ...(references ? { refs: references.get(p.name) ?? 0 } : {}) };
        undocumented.push(place);
        if (thin && why.length === 1) count.thin++, thinNotes.push({ ...place, why: thin });
        if (unnamed && why.length === 1) count.onlyName!++, onlyName.push(place);
    }
    const byte = new Uint8Array(size);
    for (let at = 0; at < size; at++) if (placeAt[at] >= 0 && good[placeAt[at]]) byte[at] = 1;
    // what a reader meets most comes first (brainlord-F4); among units referenced as often, and among those nothing refers to
    // (most files and tables of a fresh map), the largest, which is the most bytes for one note (blazer-F2)
    const largest = (a: DocumentedPlace, b: DocumentedPlace) => b.bytes - a.bytes || a.at - b.at;
    const reached = (a: DocumentedPlace, b: DocumentedPlace) => (b.refs ?? 0) - (a.refs ?? 0) || largest(a, b);
    return { count, undocumented: undocumented.sort(reached).slice(0, DOCUMENTED_LIST_MAX), thinNotes: thinNotes.sort(largest).slice(0, DOCUMENTED_LIST_MAX), onlyName: onlyName.sort(reached).slice(0, DOCUMENTED_LIST_MAX), byte, explained,
        own: new Set(list.filter((p, i) => p.code && rules[i] === null).map(p => p.name)) };
}

/**
 * blazer-F4: the top-level labels that count as named through their parent, as `<asm file>\n<label>`. Such a label
 *
 *   - has a generated name (`word_0680C5`) and is no code label,
 *   - starts inside a data part: its offset lies in [start, end) of a part of blocks.json whose type is not `Code`, and
 *     it is not the part's own label,
 *   - and that part is explained: its own label has a name of its own and a note that counts (`explained`).
 *
 * The leaves of such a table (its steps, frames, words) have no honest name but an index; the table's note explains them.
 * Labels inside a file of files.json are not counted by Named at all. Code parts: `namedInCodePart`.
 */
export function namedThroughParent(map: RomMap, units: readonly EvidenceUnit[], tree: AsmTree, explained: (part: string) => boolean, generated: IsGenerated = AUTO): Set<string> {
    const size = map.owner.length, partAt = new Int32Array(size).fill(-1);
    for (const [i, e] of map.entries.entries()) if (e.source === 'part' && e.type !== 'Code') partAt.fill(i, Math.max(0, e.start), Math.min(size, e.end));
    const startOf = new Map<string, number>();
    for (const u of units) { const key = `${u.file}\n${u.label}`; if (u.start >= 0 && !startOf.has(key)) startOf.set(key, u.start); }
    const named = new Set<string>(), seen = new Map<string, boolean>();
    for (const file of tree.files.values()) for (const u of file.units) {
        if (u.kind === 'code' || !generated(u.label)) continue;
        const key = `${file.name}\n${u.label}`, at = startOf.get(key);
        if (at === undefined || at >= size || partAt[at] < 0) continue;
        const part = map.entries[partAt[at]].name;
        if (part === u.label) continue;
        if (!seen.has(part)) seen.set(part, explained(part));
        if (seen.get(part)) named.add(key);
    }
    return named;
}

/**
 * D10 (User decision 2026-12-30, terranigma-F14, blazer-R10): the size from which a part of blocks.json is a whole bank, one
 * bank of the ROM file: 32 KB for LoROM, 64 KB for HiROM and ExHiROM. Such a part is a cut by address (the `chunk_` of
 * `npm run new`, a bank no one has cut yet), not one routine or one table that someone read, so its name says nothing about
 * the labels in it: Named counts no label through it (`namedInDataPart`, `namedInCodePart`). A part cannot cross a bank,
 * so its size alone decides.
 */
export function bankBytes(memoryMode: string | undefined): number {
    return memoryMode === 'Lo' ? 0x8000 : 0x10000;
}

/**
 * Named (User decisions N2 and N3, 2026-12-29): the top-level labels with a generated name that count as named through
 * the data part they lie in, as `<asm file>\n<label>`. Such a label starts inside a part of blocks.json whose type is not
 * `Code` (its offset lies in [start, end) of the part), is not the part's own label, and
 *
 *   - N2: is no code label, and the part's own label has a name of its own (`named`). No note is asked: the part's name
 *     says what its records are. Documented keeps blazer-F4 (`namedThroughParent`: a name and a note above the floor);
 *   - N3: is a code label (script code inside script data, iog), and the part is explained (`explained`: a name of its
 *     own and a note above the floor). Named only: Documented does not change.
 *
 * A part of `bank` bytes or more (a whole bank, `bankBytes`, D10) gives no label this credit.
 */
export function namedInDataPart(map: RomMap, units: readonly EvidenceUnit[], tree: AsmTree, named: (part: string) => boolean, explained: (part: string) => boolean = () => false, generated: IsGenerated = AUTO, bank = Infinity): Set<string> {
    const size = map.owner.length, partAt = new Int32Array(size).fill(-1);
    for (const [i, e] of map.entries.entries()) if (e.source === 'part' && e.type !== 'Code' && e.end - e.start < bank) partAt.fill(i, Math.max(0, e.start), Math.min(size, e.end));
    const startOf = new Map<string, number>();
    for (const u of units) { const key = `${u.file}\n${u.label}`; if (u.start >= 0 && !startOf.has(key)) startOf.set(key, u.start); }
    const out = new Set<string>(), seen = new Map<string, boolean>(), seenCode = new Map<string, boolean>();
    for (const file of tree.files.values()) for (const u of file.units) {
        if (!generated(u.label)) continue;
        const key = `${file.name}\n${u.label}`, at = startOf.get(key);
        if (at === undefined || at >= size || partAt[at] < 0) continue;
        const part = map.entries[partAt[at]].name;
        if (part === u.label) continue;
        const cache = u.kind === 'code' ? seenCode : seen;
        if (!cache.has(part)) cache.set(part, (u.kind === 'code' ? explained : named)(part));
        if (cache.get(part)) out.add(key);
    }
    return out;
}

/**
 * terranigma-F9: the top-level labels that count as named through the code part they lie in, as `<asm file>\n<label>`.
 * Such a label has a generated name (`code_0A1234`, also a data label such as `word_0A1240`), starts inside a part of
 * blocks.json whose type is `Code` (its offset lies in [start, end) of the part), is not the part's own label, and that
 * part's own label has a name of its own. No note is asked: User's rule is "labels inside a named part count as named",
 * as most of them are branch targets of the routine the part is named after. Also a label that code outside the part
 * calls counts. Named only: Documented does not change, a code piece still needs its own test or a parent's span.
 * Data parts keep blazer-F4 (`namedThroughParent`): a name and a note above the floor. A part of `bank` bytes or more (a
 * whole bank, `bankBytes`, D10) gives no label this credit.
 */
export function namedInCodePart(map: RomMap, units: readonly EvidenceUnit[], tree: AsmTree, generated: IsGenerated = AUTO, bank = Infinity): Set<string> {
    const size = map.owner.length, partAt = new Int32Array(size).fill(-1);
    for (const [i, e] of map.entries.entries()) if (e.source === 'part' && e.type === 'Code' && !generated(e.name) && e.end - e.start < bank) partAt.fill(i, Math.max(0, e.start), Math.min(size, e.end));
    const startOf = new Map<string, number>();
    for (const u of units) { const key = `${u.file}\n${u.label}`; if (u.start >= 0 && !startOf.has(key)) startOf.set(key, u.start); }
    const named = new Set<string>();
    for (const file of tree.files.values()) for (const u of file.units) {
        if (!generated(u.label)) continue;
        const key = `${file.name}\n${u.label}`, at = startOf.get(key);
        if (at === undefined || at >= size || partAt[at] < 0 || map.entries[partAt[at]].name === u.label) continue;
        named.add(key);
    }
    return named;
}

const STUB_JUMPS = new Set(['JML', 'JMP', 'BRL']), STUB_CALLS = new Set(['JSR', 'JSL']), STUB_RETURNS = new Set(['RTS', 'RTL']);

/**
 * rs1-F6: the code places that are stubs, with the place their jump or call leads to. A stub is decided by its
 * instructions, never by its name: one `JML`, `JMP` or `BRL`, or one `JSR` or `JSL` followed by `RTL` or `RTS`, nothing
 * else, with a direct operand (no `(...)` or `[...]`), and every reference of the unit names one and the same other
 * unit of the asm (a jump into a routine's sub-label leads to that routine).
 */
export function stubTargets(list: readonly { code: boolean; asmKey: string | null }[], asm: ReadonlyMap<string, { instructions: number; body: string[] }>, tree: AsmTree, placeOf: ReadonlyMap<string, number>): Map<number, number> {
    const to = new Map<string, Set<string>>();
    for (const r of tree.refs) {
        const from = `${r.fileName}\n${r.fromLabel}`, top = tree.labels.get(r.to)?.top ?? r.to;
        (to.get(from) ?? to.set(from, new Set()).get(from)!).add(`${r.toFile}\n${top}`);
    }
    const stubs = new Map<number, number>();
    for (const [i, p] of list.entries()) {
        const a = p.asmKey === null ? undefined : asm.get(p.asmKey);
        if (!p.code || !a || a.instructions < 1 || a.instructions > 2) continue;
        const lines = a.body.slice(1).map(l => l.match(/^\s+([A-Z]{3})(?=\s|$)\s*([^;]*)/)).filter(m => m !== null);
        if (lines.length !== a.instructions) continue;
        const [first, second] = lines, operand = (first[2] ?? '').trim();
        if (!operand || /^[([]/.test(operand)) continue;
        if (!(lines.length === 1 ? STUB_JUMPS.has(first[1]) : STUB_CALLS.has(first[1]) && STUB_RETURNS.has(second[1]))) continue;
        const targets = to.get(p.asmKey!);
        if (!targets || targets.size !== 1) continue;
        const target = placeOf.get([...targets][0]);
        if (target !== undefined && target !== i) stubs.set(i, target);
    }
    return stubs;
}
