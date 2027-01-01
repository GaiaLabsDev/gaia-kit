/**
 * `metrics`: how much of a region is mapped, how much of that something supports, and how much of it is explained, as one
 * report. The three are never added up: a map can have a type for every byte and be wrong, or be right and unexplained.
 *
 * The report holds offsets, counts and names, never bytes of the ROM, so it can go into the repository.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { DbGameRomModule } from '@gaialabs/core';
import { loadNotes } from '../audit/audit.ts';
import { dataAsCode, unlikeTwins } from '../audit/suspects.ts';
import { copOperandSize } from '../census/census.ts';
import { handlesBrk } from '../census/follow.ts';
import type { CopLists } from '../census/census.ts';
import { AUTO_LABEL, loadAsmTree } from '../lib/asm-index.ts';
import type { AsmTree } from '../lib/asm-index.ts';
import { opcodeTable } from '../lib/overruns.ts';
import { collectEvidence, type TraceReadResult, CHECK, DISPUTED, NOTHING, REFERENCE, REVIEW, TRACE, TWIN } from './evidence.ts';
import { SIMILAR, addressMask, likeness, matchUnits, portSide, sameInstructions, sameMasked } from '../port/port.ts';
import { loadGameProject, relPath } from '../project.ts';
import type { Project } from '../project.ts';
import type { Finding, Unverified } from './evidence.ts';
import { bankBytes, measureDocumented, namedInCodePart, namedInDataPart } from './documented.ts';
import { countComments, countOperands } from './readable.ts';
import type { CommentCount, OperandCount } from './readable.ts';
import type { DocumentedCount, DocumentedPlace } from './documented.ts';
import { checkFiles } from './files.ts';
import { generatedKinds, generatedName } from './generated.ts';
import { buildMap, hasStarted, isFiller, RAW_ARRAY_MIN, readMapInput } from './map.ts';
import type { ExtractType, MapInput, RawBlock, RomMap } from './map.ts';
import { extractTypes } from './extract-types.ts';
import { currentReviews, readReviews } from './review.ts';
import { inlineTablesPath, readInlineTables } from './inline-tables.ts';
import { readTraces, traceFiles, tracesDir } from './trace.ts';
import type { TraceRun } from './trace.ts';
import { checkFillers } from './filler-check.ts';
import { innerReferences } from './inner-refs.ts';
import { LUMPS_MAX, PALETTE_MAX, fileLumps, lumpLine, unverifyLumps } from './lumps.ts';
import type { FileLump } from './lumps.ts';
import { noteProblem } from '../audit/note-floor.ts';
import type { InnerReferences } from './inner-refs.ts';
import { span } from '../lib/timing.ts';
import { unexplainedTwins } from './twin-notes.ts';
import type { FillerCheck } from './filler-check.ts';
import { factsOf, milestoneOf, milestoneTitle, readThresholds } from './milestone.ts';
import type { Milestone, MilestoneFacts, MilestoneId } from './milestone.ts';

export const METRICS_FORMAT = 2;
/** Bytes of one cell of the map picture (`cells`), and the longest list of data without a reference in a report */
export const CELL = 512;
const UNREFERENCED_MAX = 100;
/** Labels of each part that `lists.unnamed` names */
const UNNAMED_EXAMPLES = 3;

/** brainlord-F18: the top-level labels that Named counts as unnamed in one part, or in one asm file where no part holds them */
export interface UnnamedPart {
    /** The label of the part of blocks.json that holds them; the asm file when they lie in no part */
    name: string;
    /** ROM offset of the part; absent for an asm file */
    at?: number;
    /** How many labels of it Named counts as unnamed */
    labels: number;
    /** References from other units to those labels */
    refs: number;
    /** The most referenced of them, at most UNNAMED_EXAMPLES */
    examples: string[];
}
/** The longest list of raw blocks in a report; `rawBlocks` has the totals */
const RAW_BLOCKS_MAX = 100;

export interface GroupMetrics {
    bytes: number; mapped: number; verified: number;
    /** Top-level labels with a name of their own, or that count as named through their part (documented.ts: namedInDataPart, namedInCodePart), of all */
    named: number; of: number;
    /** Routines (top-level code labels) with a part note, of all */
    noted: number; routines: number;
    /** Parts and files with a current review record, of all */
    reviewed: number; parts: number;
    /** References to labels that have no name yet: what a name would help most */
    unnamedRefs: number;
    /** Mapped bytes in documented units (documented.ts). Format 2 */
    documented?: number;
}

export interface MetricsReport {
    format: number;
    game: string;
    region: string;
    /** YYYY-MM-DD */
    date: string;
    /** Git ID of the game folder that was measured, when the caller knows it */
    folder: string | null;
    core: { version: string | null; build: string | null };
    rom: { sha1: string; size: number };
    /** `setup`: the map says no more than the header. `started`: it does. Nobody sets this by hand */
    stage: 'setup' | 'started';
    /** Result of the byte-exact test, when the caller ran it */
    test: 'pass' | 'fail' | null;
    /** `opaque` and `arrays` (map.ts) count as not mapped, like `binary`; reports before 2026-12-27 lack them */
    mapped: { bytes: number; of: number; binary: number; opaque?: number; arrays?: number };
    /** Entries of raw bytes of RAW_ARRAY_MIN bytes or more (Binary, opaque files, bare arrays): what the gate counts */
    rawBlocks?: { min: number; count: number; bytes: number;
        /** Raw blocks (not opaque files) that references land inside, after their start: records, not an array (inner-refs.ts) */
        inner?: { count: number; bytes: number; refs: number } };
    /** Stored files that are probably several things in one range (lumps.ts): their bytes count as not verified since 2027-01-01. Reports before 2026-12-31 lack it */
    lumps?: { count: number; bytes: number; palettes: number; inner: number };
    /** `bytes` is the sum of the four `by` numbers. The accuracy is bytes / (mapped.bytes + opaque + arrays): `accuracyOf` */
    verified: { bytes: number; byTrace: number; byReference: number; byCheck: number; byReview: number; byTwin?: number; disputed: number };
    /** The region whose verified bytes count here where this one has the same bytes or code (`byTwin`), or why not */
    twin?: { with: string; bytes: number } | { with: string; skipped: string } | null;
    /** Format 2 adds the fields of DocumentedCount: `bytes` of `of` (mapped bytes without the header) are in documented units */
    documented: Partial<DocumentedCount> & {
        /** `parts`: the parts (or asm files) that hold the unnamed labels, `lists.unnamed` (brainlord-F18; absent before 2026-12-29).
         *  `baseAddress`: the labels whose name is a name of the base region and this region's own address
         *  (`cm_npc_master_record_00741C` for `cm_npc_master_record`), as a port leaves them; Named counts them as generated.
         *  Only in a region that extends another (blazer-R10; absent before 2026-12-30) */
        named: { labels: number; of: number; parts?: number; baseAddress?: number };
        described: { blocks: number; ofBlocks: number; routines: number; ofRoutines: number };
        /** blazer-R11: instructions with a comment of their own, and in a second region those with one in the same routine of the base (readable.ts; absent before 2026-12-30) */
        comments?: CommentCount;
        /** blazer-R11: memory operands, those with a name and those with a placeholder name (readable.ts; absent before 2026-12-30) */
        operands?: OperandCount;
        /** Bytes of typed parts and files with a current review record; `people` and `agents` add up to `bytes` */
        reviewed: { bytes: number; people: number; agents: number };
    };
    /** Names shared with the region this one extends, and those that mean something else there. Null: it extends none, or that one has no extract */
    agreement: { with: string; shared: number; conflicts: number;
        /** Routines with a base routine's name and other instructions that port's Similar test still finds the same (iog-F11; absent before 2026-12-29). They do not count in `conflicts` */
        similar?: number;
        /** Code twins that differ from the base and have neither a part note of this region nor a mention in the plans or docs (P1; blazer-R13, absent before 2026-12-30). Null: the plans folder of local/ is not there, not checked */
        unexplained?: number | null } | null;
    groups: Record<string, GroupMetrics>;
    lists: {
        disputed: Finding[];
        unfit: Finding[];
        conflicts: { name: string; why: string }[];
        /** The routines of `agreement.similar`, with where they part and how many bytes are the same (iog-F11) */
        similarToBase?: { name: string; why: string }[];
        /** The twins of `agreement.unexplained`, the first 100, with where they part from the base (blazer-R13) */
        unexplainedTwins?: { name: string; why: string }[];
        /** The largest ones; `unreferenced` has the totals */
        unreferencedData: Omit<Finding, 'why'>[];
        /** Units and files with mapped bytes that nothing verifies, the largest first, with why (rs1-R31); `unverified` has the totals */
        unverified?: Unverified[];
        /** The largest raw blocks; `rawBlocks` has the totals */
        rawBlocks?: RawBlock[];
        /** Raw blocks with references inside, the most referenced first */
        rawInner?: InnerReferences[];
        /** The largest files of `lumps`, with why */
        lumps?: FileLump[];
        /** Every range the extract reads with another type than the map gives (extract-types.ts): `mappedOf` needs all of them. Reports before 2026-12-29 lack it */
        extractTypes?: ExtractType[];
        /** Every bare array of RAW_ARRAY_MIN bytes or more that counts as mapped (explainedArrays): `mappedOf` needs all of them */
        explainedArrays?: string[];
        /** Filler with more than one byte value, which counts as Binary: those without a check that passes */
        mixedFillers: string[];
        /** Every filler with more than one byte value, and whether its `Checked filler:` note passes (filler-check.ts) */
        fillerChecks?: FillerCheck[];
        /** Format 2: undocumented units, the most referenced first and then the largest, and those that miss nothing but the floor of their note (the largest first) */
        undocumented?: DocumentedPlace[];
        thinNotes?: DocumentedPlace[];
        /** Units that miss nothing but a name of their own */
        onlyName?: DocumentedPlace[];
        /** brainlord-F18: the labels Named counts as unnamed, grouped by the part that holds them, the most first; `documented.named.parts` has the total. Reports before 2026-12-29 lack it */
        unnamed?: UnnamedPart[];
    };
    unreferenced: { places: number; bytes: number };
    /** All units and files of `lists.unverified`, and their bytes. Reports before 2026-12-27 lack it */
    unverified?: { places: number; bytes: number };
    traces: string[];
    /** Each trace with read ranges: whether its reads count (it ran no code the map does not know), and the data bytes that only its reads support */
    reads?: TraceReadResult[];
    /** One line for each 64 KiB, one letter for each 512 bytes: `v` verified, `t` typed, `d` disputed, `.` not mapped */
    cells: string[];
    /** The rung of the milestone ladder this region stands on, each rung with its check, and the recorded evidence (milestone.ts). Reports before 2026-12-28 lack it */
    milestone?: Milestone;
}

const readJson = (path: string): any => existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')) : {};

/** Filler parts and files that hold more than one byte value */
export function mixedFillers(map: RomMap, rom: Uint8Array): string[] {
    const mixed: string[] = [];
    for (const [i, e] of map.entries.entries()) {
        if (!isFiller(e.type)) continue;
        let value = -1;
        // only the bytes that are its own: another entry inside its range has a type of its own
        if (e.ranges.some(([s, t]) => { for (let at = s; at < t; at++) if (map.owner[at] === i + 1) { if (value < 0) value = rom[at]; else if (rom[at] !== value) return true; } return false; })) mixed.push(e.name);
    }
    return mixed.sort();
}

/**
 * The map of a region. With the ROM, filler that is no filler counts as Binary, unless its note names traces that show
 * nobody uses it (filler-check.ts); without the ROM (null) every filler is believed.
 */
export function mapOf(project: Project, rom: Uint8Array | null, size = rom?.length, options: { traces?: string; explainedArrays?: ReadonlySet<string>; extractTypes?: readonly ExtractType[] } = {}): RomMap & { mixed: string[]; fillerChecks: FillerCheck[] } {
    let input: MapInput;
    const length = size ?? romSizeOf(project);
    if (project.game) input = readMapInput(project.game.folder, project.region, length, [], options.explainedArrays ?? [], options.extractTypes ?? []);
    else {
        const read = (file: string) => readJson(join(project.dbDir, file)), names: number[] = [];
        if (existsSync(project.namesDir)) for (const f of readdirSync(project.namesDir)) if (f.endsWith('.json')) for (const at of Object.keys(readJson(join(project.namesDir, f)))) if (/^\d+$/.test(at)) names.push(Number(at));
        const config = read('config.json');
        input = { memoryMode: project.memoryMode, size: length, blocks: read('blocks.json'), files: read('files.json'), types: read('types.json'), names, extendedHeader: config.developerId === 51, fileTypes: read('fileTypes.json'), explainedArrays: options.explainedArrays, extractTypes: options.extractTypes };
    }
    const map = buildMap(input), all = rom ? mixedFillers(map, rom) : [];
    let fillerChecks: FillerCheck[] = [];
    if (rom && all.length) {
        const blockNotes = loadNotes(project, 'blockNotes'), partNotes = loadNotes(project, 'partNotes'), own = (notes: Record<string, string>, key: string) => Object.hasOwn(notes, key) && typeof notes[key] === 'string' ? notes[key] : undefined;
        const partsOf = new Map<string, number>();
        for (const e of map.entries) if (e.source === 'part') partsOf.set(e.owner, (partsOf.get(e.owner) ?? 0) + 1);
        fillerChecks = checkFillers({
            map, mixed: all, region: project.region, sha1: createHash('sha1').update(rom).digest('hex'),
            traces: traceFiles(options.traces === undefined ? tracesDir(project) : resolve(options.traces)),
            // as for Documented: its part note, or the block note of a file or of a block of one part
            noteOf: e => own(partNotes, e.name) ?? (e.source === 'file' || partsOf.get(e.owner) === 1 ? own(blockNotes, e.owner) : undefined),
        });
    }
    const counted = new Set(fillerChecks.filter(c => c.counted).map(c => c.name)), mixed = all.filter(name => !counted.has(name));
    return { ...(mixed.length ? buildMap({ ...input, mixedFillers: new Set(mixed) }) : map), mixed, fillerChecks };
}

/** Size of the ROM as game.json has it, else up to the last mapped byte */
function romSizeOf(project: Project): number {
    const known = project.game ? readJson(join(project.game.folder, 'game.json')).regions?.[project.region]?.rom?.size : undefined;
    if (typeof known === 'number') return known;
    let end = 0;
    const walk = (value: any): void => { if (value && typeof value === 'object') { if (typeof value.end === 'number') end = Math.max(end, value.end); for (const v of Object.values(value)) walk(v); } };
    walk(readJson(join(project.dbDir, 'blocks.json'))); walk(readJson(join(project.dbDir, 'files.json')));
    return end;
}

/** `Mapped` of a region of a game folder, without a ROM: what CI compares a report with */
export function mappedOf(gameFolder: string, region: string, report: { mapped: MetricsReport['mapped']; lists: Pick<MetricsReport['lists'], 'mixedFillers' | 'explainedArrays' | 'extractTypes'> }): { bytes: number; binary: number; of: number; opaque: number; arrays: number } {
    const { mapped, binary, opaque, arrays } = buildMap(readMapInput(gameFolder, region, report.mapped.of, report.lists.mixedFillers, report.lists.explainedArrays ?? [], report.lists.extractTypes ?? []));
    return { bytes: mapped, binary, of: report.mapped.of, opaque, arrays };
}

/**
 * Bare arrays of RAW_ARRAY_MIN bytes or more that count as mapped: a name of their own (part name, or the name at their
 * offset), a part note above the floor, and no reference into them after their start (`read`: those that inner-refs.ts found)
 */
export function explainedArrays(map: RomMap, read: ReadonlySet<string>, names: Readonly<Record<string, string>>, partNotes: Readonly<Record<string, string>>): Set<string> {
    const explained = new Set<string>();
    for (const b of map.rawBlocks) {
        if (b.kind !== 'array' || read.has(b.name)) continue;
        const label = Object.hasOwn(names, String(b.at)) ? names[String(b.at)] : b.name, note = Object.hasOwn(partNotes, label) ? partNotes[label] : undefined;
        if (AUTO_LABEL.test(label) || /^[0-9A-F]{6}$/.test(label) || typeof note !== 'string' || noteProblem(note, label) !== null) continue;
        explained.add(b.name);
    }
    return explained;
}

/** Bytes the accuracy is a share of: the mapped ones, and those of opaque files and bare arrays, which nothing verifies */
export const accuracyBase = (r: Pick<MetricsReport, 'mapped'>): number => r.mapped.bytes + (r.mapped.opaque ?? 0) + (r.mapped.arrays ?? 0);

/** Bytes of one value of a type as gaia-core reads it, null when that depends on the data */
export function typeSizer(structs: Record<string, any>, memberTypes: Record<string, { size: number }>, strings: Record<string, unknown>): (type: string) => number | null {
    const known = new Map<string, number | null>(), parents = new Set(Object.values(structs).map(s => s?.parent).filter(Boolean));
    const sizeOf = (type: string): number | null => {
        const array = /^(.*)\[([0-9A-Fa-f]+)\]$/.exec(type);
        if (array) { const one = sizeOf(array[1]); return one === null ? null : one * parseInt(array[2], 16); }
        const name = type.replace(/^~/, '').replace(/!$/, ''), fixed = /^(.*)\(([0-9A-Fa-f]+)\)$/.exec(name);
        if (fixed) return parseInt(fixed[2], 16) || null;
        if (Object.hasOwn(memberTypes, name)) return memberTypes[name].size;
        if (Object.hasOwn(strings, name)) return null;
        const pointer = ({ '&': 2, '@': 3, '%': 3, '^': 1, '*': 2 } as Record<string, number>)[name[0]];
        if (pointer !== undefined) return pointer;
        if (name === 'Byte') return 1;
        if (name === 'Word') return 2;
        const struct = Object.hasOwn(structs, name) ? structs[name] : undefined;
        if (!struct || !Array.isArray(struct.types) || parents.has(name) || ['parent', 'delimiter', 'discriminator', 'null', 'tail'].some(k => struct[k] !== undefined && struct[k] !== null)) return null;
        if (known.has(name)) return known.get(name)!;
        known.set(name, null);   // a struct that holds itself has no size
        const sizes = struct.types.map(sizeOf) as (number | null)[], sum = sizes.some(n => n === null) ? null : (sizes as number[]).reduce((n, x) => n + x, 0) || null;
        known.set(name, sum);
        return sum;
    };
    return sizeOf;
}

/**
 * Names that mean something else in the region this one extends: code there and data here, or other instructions.
 * iog-F11 (User decision 2026-12-29, option a): a routine with other instructions is still the same routine when port's
 * Similar test takes it (`similar`: the share of the base routine's bytes that are the same at the start of the routine
 * here, `SIMILAR` or more), as with a run of instructions inserted or removed near the end. Those go to `similar`, not
 * to the conflicts. Without the shares (no base ROM) each such routine stays a conflict.
 */
export function regionConflicts(tree: AsmTree, main: AsmTree, ownNotes: Readonly<Record<string, string>>, similar: ReadonlyMap<string, number> = new Map()): { shared: number; conflicts: { name: string; why: string }[]; similar: { name: string; why: string }[] } {
    const kinds = new Map<string, string>(), conflicts = new Map<string, string>();
    for (const file of main.files.values()) for (const u of file.units) kinds.set(u.label, u.kind);
    let shared = 0;
    for (const file of tree.files.values()) for (const u of file.units) {
        const there = kinds.get(u.label);
        if (there === undefined || AUTO_LABEL.test(u.label)) continue;
        shared++;
        if ((there === 'code') !== (u.kind === 'code')) conflicts.set(u.label, `${u.kind === 'code' ? 'code' : 'data'} here, ${there === 'code' ? 'code' : 'data'} in the main region`);
    }
    const alike = new Map<string, string>();
    for (const s of unlikeTwins(tree, main, ownNotes)) {
        if (conflicts.has(s.label)) continue;
        const share = similar.get(s.label);
        if (share !== undefined && share >= SIMILAR) alike.set(s.label, `${s.reason}; port's Similar: ${Math.round(share * 100)} % of the bytes the same`);
        else conflicts.set(s.label, s.reason);
    }
    const sorted = (m: Map<string, string>) => [...m].map(([name, why]) => ({ name, why })).sort((a, b) => (a.name < b.name ? -1 : 1));
    return { shared, conflicts: sorted(conflicts), similar: sorted(alike) };
}

export interface MeasureOptions {
    date?: string;
    folder?: string | null;
    /** Version and build of gaia-core, when the caller knows them */
    core?: { version: string | null; build: string | null };
    test?: 'pass' | 'fail' | null;
    /** Folder with trace files, in place of metrics/<game>/traces */
    traces?: string;
    /** false: no "by twin" evidence from the region this one extends */
    twin?: boolean;
    /** The counts of `audit --sanity` that the milestone reads (milestone.ts sanityFacts); without them M4 and M5 are not known */
    sanity?: { wrong: number; calledHex: number } | null;
}

/** The map of a region with what supports it. Needs its ROM and a complete extract that is as new as the map. */
export async function evidenceOf(project: Project, options: Pick<MeasureOptions, 'traces'> = {}) {
    const { core } = project, rom = span('read ROM', () => new Uint8Array(readFileSync(project.romPath()))), sha1 = createHash('sha1').update(rom).digest('hex');
    const state = core.readExtractState(project.extractedDir);
    if (state?.status !== 'complete') throw new Error(`${project.extracted}/ is ${state ? 'incomplete' : 'missing'}: run ${project.commands.extractTagged}`);
    const tree = loadAsmTree(project.extractedDir), module: DbGameRomModule = await span('load game', () => project.loadDb());
    // the evidence goes by address: without the tags every routine would count as not reached
    const lines = [...tree.files.values()].flatMap(f => f.units).filter(u => u.instructions > 0);
    if (lines.length && !lines.some(u => u.body.some(l => /;\s*\{\d+\}/.test(l)))) throw new Error(`${project.extracted}/ has no address tags: run ${project.commands.extractTagged}`);
    const first = span('build map', () => mapOf(project, rom, rom.length, options)), loRom = project.memoryMode === 'Lo';

    const offsets = new Map<string, number>();
    for (const e of first.entries) if (e.source === 'part') offsets.set(e.name, e.start);
    for (const [at, name] of Object.entries<string>((module.names ?? {}) as any)) if (/^\d+$/.test(at)) offsets.set(name, Number(at));
    // what the extract reads with another type than the map gives counts by that type (extract-types.ts)
    const targetTypes = Object.values((module.memberTypes ?? {}) as Record<string, { target?: string }>).flatMap(t => typeof t?.target === 'string' ? [t.target] : []);
    const byExtract = span('extract types', () => extractTypes(tree, first, offsets, targetTypes));
    const raw = byExtract.length ? span('build map', () => mapOf(project, rom, rom.length, { ...options, extractTypes: byExtract })) : first;
    // a bare array that is explained counts as mapped: it needs the extract, to see that nothing reads into it
    const inner = span('inner references', () => innerReferences(tree, raw, offsets)), read = new Set(inner.map(b => b.name));
    const lumps = span('file lumps', () => fileLumps(tree, raw, offsets, (module.files ?? {}) as any, (module.fileTypes ?? {}) as any));
    const explained = explainedArrays(raw, read, (module.names ?? {}) as Record<string, string>, loadNotes(project, 'partNotes'));
    const map = explained.size ? span('build map', () => mapOf(project, rom, rom.length, { ...options, explainedArrays: explained, extractTypes: byExtract })) : raw;
    const opcodes = opcodeTable(core.snes.addressingModes as any), copdef = (module.copdef ?? {}) as Record<string, any>;
    const halting = new Set(Object.values(copdef).filter(d => d?.halt).map(d => Number(d.id)));
    const strings = Object.values((module.strings ?? {}) as Record<string, any>).filter(s => typeof s?.delimiter === 'string').map(s => ({ delimiter: s.delimiter as string, hexCommands: new Set(Object.keys(s.commands ?? {}).filter(c => /^[0-9A-F]{2}$/.test(c))) }));
    const chains = new Map<string, string[]>(), links = new Map<string, any[]>();
    for (const scenes of Object.values(module.files ?? {})) for (const files of Object.values(scenes)) for (const [name, f] of Object.entries<any>(files)) if (f.chain) links.set(f.chain, [...(links.get(f.chain) ?? []), { name, start: f.start }]);
    for (const list of links.values()) { list.sort((a, b) => a.start - b.start); list.forEach((f, i) => chains.set(f.name, list.slice(i + 1).map(x => x.name))); }

    // a dispute needs proof. Terranigma and Robotrek kept a debug handler, and BRK where a search must not fail
    const brkRuns = handlesBrk(rom, loRom), impossible = new Map(dataAsCode(tree, { brkRuns }).map(s => [s.label, `${s.reason}, which no game runs`]));
    const traces = readTraces(project, sha1, options.traces === undefined ? undefined : resolve(options.traces));
    const reviews = currentReviews(readReviews(project), map.entries);
    const evidence = span('collect evidence', () => collectEvidence({
        tree, rom, map, loRom, offsets, impossible, brk: brkRuns, strings, chains, files: checkFiles(core, module, rom), executed: traces.executed, reads: traces.reads,
        entryPoints: (module.config.entryPoints ?? []).map(e => e.location),
        size(at) {
            const n = opcodes[rom[at]];
            if (typeof n === 'number') return 1 + n;
            if (n !== 'c') return null;
            const operands = copOperandSize(rom, at + 2, copdef as any, core as unknown as CopLists);
            return operands === null ? null : 2 + operands;
        },
        halts: id => halting.has(id),
        typeSize: typeSizer((project.structs ?? module.structs ?? {}) as Record<string, any>, module.memberTypes ?? {}, module.strings ?? {}),
        reviewed: new Set([...reviews].filter(([, r]) => r.verified).map(([name]) => name)),
        inlineTables: Object.keys(readInlineTables(project)),
    }));
    if (evidence.inline.unknown.length) console.warn(`Warning: ${relPath(project, inlineTablesPath(project))} names what is no routine in ${project.extracted}/: ${evidence.inline.unknown.join(', ')}. A call to it goes on into the next byte`);

    // N4: a name is generated when it is a kind the tools write for this game and an address (generated.ts)
    const generated = generatedName(generatedKinds({ types: map.entries.map(e => e.type), structs: (project.structs ?? module.structs ?? {}) as any, strings: module.strings, fileTypes: module.fileTypes as any, copdef: copdef as any, memberTypes: module.memberTypes }), new Set(map.entries.filter(e => e.source === 'file').map(e => e.name)));
    return { rom, sha1, tree, map, evidence, reviews, traces: traces.files, executed: traces.executed, runs: traces.runs, textDelimiters: strings.map(s => s.delimiter), inner,
        // a reviewer who read a sheet that code takes slices of says that it is one file
        lumps: lumps.filter(l => l.why !== 'inner' || !reviews.get(l.name)?.verified), explained, extractTypes: byExtract, generated, fileTypes: (module.fileTypes ?? {}) as Record<string, { type?: unknown; note?: unknown }>, chains };
}

/** D3: a routine here with the name of a routine of the base that is documented on its own, and where `port` put that one */
export interface SameName { name: string; base: { start: number; end: number }; here: { start: number; end: number }; same: boolean }

/**
 * "By twin": a byte that nothing here supports counts as verified when `port` finds its part or file in the region this one
 * extends, with the same type there and here, and that byte is verified there. Needs that region's ROM and extract.
 *
 * D3 (User decision 2026-12-29, option a): given the units of this region, also the routines here that are the same as a
 * routine of the base documented on its own (`sameAsBase`): the same name, a code unit on both sides, the same length, and
 * the same instructions with the addresses set aside, routine by routine (`sameInstructions`: every operand that is no
 * immediate constant is an address, direct page, absolute, long or a branch target, and may differ; opcodes, modes and
 * constants may not; or, where decoding cannot follow, `port`'s address mask of the base extract). Whether `port` found the part around it does not matter. `sameName` lists every routine here with
 * the name of such a base routine, the same or not. Without the base (no ROM, no extract) both stay empty.
 */
export async function twinEvidence(project: Project, map: RomMap, state: Uint8Array, units: readonly { label: string; start: number; end: number; code: boolean }[] = []): Promise<{ twin: MetricsReport['twin']; sameAsBase: Set<string>; sameName: SameName[]; similar: Map<string, number>; sameCode: Set<string>; baseTree: AsmTree | null }> {
    const none = () => ({ sameAsBase: new Set<string>(), sameName: [] as SameName[], similar: new Map<string, number>(), sameCode: new Set<string>(), baseTree: null });
    if (!project.game) return { twin: null, ...none() };
    const main = project.core.readGameManifest(project.game.folder).regions[project.region]?.extends;
    if (!main) return { twin: null, ...none() };
    let base: Project, from: ReturnType<typeof portSide>, baseEvidence: Awaited<ReturnType<typeof evidenceOf>>;
    try {
        base = await loadGameProject(project.game.folder, { region: main });
        baseEvidence = await evidenceOf(base);
        from = portSide(base, false);
    } catch (error) { return { twin: { with: main, skipped: (error as Error).message.split('\n')[0] }, ...none() }; }
    const rom = new Uint8Array(readFileSync(project.romPath()));
    const matches = matchUnits(from, { rom, map: { ...from.map }, overrides: {}, names: new Map() }, opcodeTable(project.core.snes.addressingModes as any));
    const twin = { with: main, bytes: markTwins(matches, baseEvidence.map, baseEvidence.evidence.state, map, state) };
    if (!units.length) return { twin, ...none() };
    const similar = similarShares(baseEvidence.evidence.units, from.rom, units, rom);
    const opcodes = opcodeTable(project.core.snes.addressingModes as any);
    // the instructions as the base extract prints them, every operand but an immediate constant set aside (it knows M and X
    // and the operands of COP); without an extract, decoded from the start of the routine
    const operands = units.length ? addressMask(base.extractedDir, from.rom, opcodes, { everyOperand: true }) : undefined;
    const alike = (b: Span, h: Span) => operands?.some(Boolean) ? sameMasked(from.rom, b.start, rom, h.start, b.end - b.start, operands)
        : sameInstructions(from.rom, b.start, rom, h.start, b.end - b.start, opcodes, ...flagsOf(from.overrides, b.start));
    // blazer-R11: every routine here that is the same as the base routine of its name, documented there or not
    const sameCode = sameRoutines(new Set(baseEvidence.evidence.units.filter(u => u.code).map(u => u.label)), baseEvidence.evidence.units, units, alike).sameAsBase;
    return { twin, ...sameAsBaseOf(base, baseEvidence, alike, units), similar, sameCode, baseTree: baseEvidence.tree };
}

/** D3: see `twinEvidence`. The routines of the base that pass the test of Documented on their own, with the notes as the base reads them */
function sameAsBaseOf(base: Project, b: Awaited<ReturnType<typeof evidenceOf>>, alike: (base: Span, here: Span) => boolean, units: readonly Span[]): { sameAsBase: Set<string>; sameName: SameName[] } {
    const own = measureDocumented({ map: b.map, units: b.evidence.units, tree: b.tree, partNotes: loadNotes(base, 'partNotes'), blockNotes: loadNotes(base, 'blockNotes'), textDelimiters: b.textDelimiters, generated: b.generated, fileTypes: b.fileTypes, referredBy: b.evidence.referredBy, chains: b.chains }).own;
    return sameRoutines(own, b.evidence.units, units, alike);
}

/** iog-F11: for each routine here with the name of a routine of the base, port's `likeness` of the base routine's bytes at its start here */
export function similarShares(baseUnits: readonly Span[], baseRom: Uint8Array, units: readonly Span[], rom: Uint8Array): Map<string, number> {
    const here = new Map(units.filter(u => u.code && u.start >= 0).map(u => [u.label, u])), out = new Map<string, number>();
    for (const b of baseUnits) {
        const h = b.code && b.start >= 0 ? here.get(b.label) : undefined;
        if (h && !out.has(b.label)) out.set(b.label, likeness(baseRom, b.start, b.end, rom, h.start));
    }
    return out;
}

/** M and X at a routine's start, from the base's overrides.json; 8 bits where it says nothing */
const flagsOf = (overrides: Record<string, { M?: number; X?: number }>, at: number): [boolean, boolean] => { const o = overrides[String(at)] ?? {}; return [o.M === undefined || o.M === 1, o.X === undefined || o.X === 1]; };

type Span = { label: string; start: number; end: number; code: boolean };

/** D3: of the base routines in `own`, those with a routine of their name and length here that `alike` takes as the same code */
export function sameRoutines(own: ReadonlySet<string>, baseUnits: readonly Span[], units: readonly Span[], alike: (base: Span, here: Span) => boolean): { sameAsBase: Set<string>; sameName: SameName[] } {
    const here = new Map(units.filter(u => u.code && u.start >= 0).map(u => [u.label, u])), sameName: SameName[] = [], sameAsBase = new Set<string>();
    for (const u of baseUnits) {
        if (!u.code || u.start < 0 || !own.has(u.label)) continue;
        const mine = here.get(u.label);
        if (!mine) continue;
        const same = mine.end - mine.start === u.end - u.start && alike(u, mine);
        sameName.push({ name: u.label, base: { start: u.start, end: u.end }, here: { start: mine.start, end: mine.end }, same });
        if (same) sameAsBase.add(u.label);
    }
    return { sameAsBase, sameName };
}

/** Marks TWIN where a match carries a verified byte of the base to a typed byte here of the same type that nothing supports */
export function markTwins(matches: readonly { entry: { start: number; end: number }; at: number }[], baseMap: RomMap, baseState: Uint8Array, map: RomMap, state: Uint8Array): number {
    const typeAt = (m: RomMap, at: number) => m.owner[at] ? m.entries[m.owner[at] - 1].type : null;
    let bytes = 0;
    for (const m of matches) for (let i = 0; i < m.entry.end - m.entry.start; i++) {
        const b = m.entry.start + i, t = m.at + i, s = baseState[b];
        if (!map.typed[t] || state[t] !== NOTHING || s === NOTHING || s === DISPUTED) continue;
        const type = typeAt(map, t);
        if (type === null || type !== typeAt(baseMap, b)) continue;
        state[t] = TWIN; bytes++;
    }
    return bytes;
}

/** Measures one region: `evidenceOf`, counted */
export async function measureRegion(project: Project, options: MeasureOptions = {}): Promise<MetricsReport> {
    const { core } = project, { rom, sha1, tree, map, evidence, reviews, traces, executed, runs, textDelimiters, inner, lumps, explained, extractTypes: typedByExtract, generated, fileTypes, chains } = await span('evidence', () => evidenceOf(project, options));
    const twins = options.twin === false ? null : await span('twin evidence', () => twinEvidence(project, map, evidence.state, evidence.units)), twin = twins?.twin ?? null;
    const unverified = span('unverified units', () => evidence.unverified());
    // a lump counts as not verified (User decision 2027-01-01): one pointer to its start proves nothing about where it ends.
    // After the twins and the list above, so that no twin verifies it and it is listed once, under Lumps
    unverifyLumps(evidence.state, lumps);

    // ---- bytes, by evidence and by group
    const by = [0, 0, 0, 0, 0, 0, 0], groups: Record<string, GroupMetrics> = {};
    const group = (name: string) => groups[name] ??= { bytes: 0, mapped: 0, verified: 0, named: 0, of: 0, noted: 0, routines: 0, reviewed: 0, parts: 0, unnamedRefs: 0, documented: 0 };
    const reviewedBytes = { person: 0, agent: 0 }, cells: string[] = [];
    const blockNotes = loadNotes(project, 'blockNotes'), partNotes = loadNotes(project, 'partNotes');
    const documented = measureDocumented({ map, units: evidence.units, tree, partNotes, blockNotes, references: evidence.references, textDelimiters, generated, fileTypes, referredBy: evidence.referredBy, chains, sameAsBase: twins?.sameAsBase });
    const recordOf = new Map([...reviews].map(([name, r]) => [name, r.kind]));
    // a types entry inside a part belongs to the review of the part
    const partOf = map.entries.map(e => e.source === 'types' ? map.entries.find(p => p.source === 'part' && p.start <= e.start && e.start < p.end)?.name ?? '' : e.name);
    let row = '';
    for (let from = 0; from < rom.length; from += CELL) {
        const seen = [0, 0, 0, 0];   // nothing, typed, verified, disputed
        for (let at = from; at < Math.min(from + CELL, rom.length); at++) {
            const owner = map.owner[at], entry = owner ? map.entries[owner - 1] : null, s = evidence.state[at];
            const g = entry && entry.source !== 'header' ? group(entry.group) : null;
            if (g) g.bytes++;
            if (!map.typed[at]) { seen[0]++; continue; }
            by[s]++;
            if (g) { g.mapped++; if (s !== NOTHING && s !== DISPUTED) g.verified++; if (documented.byte[at]) g.documented!++; }
            const kind = recordOf.get(partOf[owner - 1]);
            if (kind) reviewedBytes[kind]++;
            seen[s === DISPUTED ? 3 : s === NOTHING ? 1 : 2]++;
        }
        row += seen[3] ? 'd' : seen[0] >= seen[1] + seen[2] ? '.' : seen[2] >= seen[1] ? 'v' : 't';
        if (row.length === 0x10000 / CELL) { cells.push(row); row = ''; }
    }
    if (row) cells.push(row);

    // ---- names and notes. Labels inside a file of files.json are the game's data format, not something to name
    const assets = new Set(map.entries.filter(e => e.source === 'file').map(e => e.name)), blockGroup = new Map(map.entries.filter(e => e.source === 'part').map(e => [e.owner, e.group]));
    // N2: a data label with a generated name inside a data part whose own label has a name of its own counts as named (no note asked);
    // N3: a code label with a generated name inside an explained data part (a name of its own and a note above the floor) too
    // terranigma-F9: a label with a generated name inside a code part whose own label has a name of its own counts as named
    // D10 (blazer-R10): no label counts through a part that is a whole bank
    // blazer-R10 (User decision 2026-12-30): in a second region, a name of the base with this region's own address added is
    // generated for Named, as a label and as the name of a part (`baseWithAddress`). Documented keeps N4
    const baseComplete = !!(project.game && project.mainExtractedDir && core.readExtractState(project.mainExtractedDir)?.status === 'complete');
    const baseTree = baseComplete ? loadAsmTree(project.mainExtractedDir!) : null;
    const withAddress = baseTree ? baseWithAddress(tree, baseTree, evidence.units, assets, generated) : new Set<string>();
    const unnamedName = (name: string) => generated(name) || withAddress.has(name);
    const bank = bankBytes(project.memoryMode);
    const through = namedInDataPart(map, evidence.units, tree, part => !unnamedName(part), part => !withAddress.has(part) && documented.explained(part), unnamedName, bank);
    for (const key of namedInCodePart(map, evidence.units, tree, unnamedName, bank)) through.add(key);
    const named: MetricsReport['documented']['named'] = { labels: 0, of: 0 }, unnamed: { file: string; label: string }[] = [], described = { blocks: 0, ofBlocks: 0, routines: 0, ofRoutines: 0 };
    for (const [block] of blockGroup) { described.ofBlocks++; if (blockNotes[block] !== undefined) described.blocks++; }
    for (const file of tree.files.values()) {
        if (assets.has(file.name)) continue;
        const g = group(blockGroup.get(file.name) ?? file.group);
        for (const u of file.units) {
            named.of++; g.of++;
            if (!unnamedName(u.label) || through.has(`${file.name}\n${u.label}`)) { named.labels++; g.named++; }
            else unnamed.push({ file: file.name, label: u.label });
            if (u.kind !== 'code') continue;
            described.ofRoutines++; g.routines++;
            if (partNotes[u.label] !== undefined) { described.routines++; g.noted++; }
        }
    }
    for (const e of map.entries) if (e.source === 'part' || e.source === 'file') { const g = group(e.group); g.parts++; if (reviews.has(e.name)) g.reviewed++; }
    for (const r of tree.refs) if (unnamedName(r.to) && !assets.has(r.toFile) && labelTop(tree, r.to) !== r.fromLabel) group(blockGroup.get(r.toFile) ?? '').unnamedRefs++;
    const unnamedParts = span('unnamed by part', () => unnamedByPart(map, evidence.units, tree, unnamed));
    named.parts = unnamedParts.length;
    if (baseTree) named.baseAddress = withAddress.size;

    // ---- the region this one extends
    let agreement: MetricsReport['agreement'] = null, conflicts: { name: string; why: string }[] = [], similarToBase: { name: string; why: string }[] = [], unexplained: { name: string; why: string }[] = [];
    if (project.game && baseTree) {
        const main = core.readGameManifest(project.game.folder).regions[project.region].extends!;
        const found = regionConflicts(tree, baseTree, loadNotes(project, 'partNotes', false), twins?.similar);
        conflicts = found.conflicts; similarToBase = found.similar;
        const own = loadNotes(project, 'partNotes', false);
        const twinsLeft = span('twins without a note', () => unexplainedTwins(project.extractedDir, project.mainExtractedDir!, project.region, main, own, project.localDir ? join(project.localDir, 'plans') : null, project.docsDirs));
        unexplained = twinsLeft.list;
        agreement = { with: main, shared: found.shared, conflicts: conflicts.length, similar: similarToBase.length, unexplained: twinsLeft.count };
    }

    const report: MetricsReport = {
        format: METRICS_FORMAT, game: project.game?.id ?? '', region: project.region, date: options.date ?? new Date().toISOString().slice(0, 10), folder: options.folder ?? null,
        core: options.core ?? { version: null, build: null }, rom: { sha1, size: rom.length },
        stage: hasStarted(map) ? 'started' : 'setup', test: options.test ?? null,
        mapped: { bytes: map.mapped, of: rom.length, binary: map.binary, opaque: map.opaque, arrays: map.arrays },
        rawBlocks: { min: RAW_ARRAY_MIN, count: map.rawBlocks.length, bytes: map.rawBlocks.reduce((n, b) => n + b.bytes, 0), inner: { count: inner.length, bytes: inner.reduce((n, b) => n + b.bytes, 0), refs: inner.reduce((n, b) => n + b.refs, 0) } },
        ...(lumps.length ? { lumps: { count: lumps.length, bytes: lumps.reduce((n, l) => n + l.bytes, 0), palettes: lumps.filter(l => l.why === 'palette').length, inner: lumps.filter(l => l.why === 'inner').length } } : {}),
        verified: { bytes: by[TRACE] + by[REFERENCE] + by[CHECK] + by[REVIEW] + by[TWIN], byTrace: by[TRACE], byReference: by[REFERENCE], byCheck: by[CHECK], byReview: by[REVIEW], byTwin: by[TWIN], disputed: by[DISPUTED] },
        twin,
        documented: { ...documented.count, named, described, reviewed: { bytes: reviewedBytes.person + reviewedBytes.agent, people: reviewedBytes.person, agents: reviewedBytes.agent },
            comments: span('comments', () => countComments(tree, twins?.baseTree ?? null, twins?.sameCode)), operands: span('operands', () => countOperands(tree)) },
        agreement,
        groups: Object.fromEntries(Object.entries(groups).sort(([a], [b]) => (a < b ? -1 : 1))),
        lists: {
            disputed: evidence.disputed, unfit: evidence.unfit, conflicts, ...(agreement ? { similarToBase, unexplainedTwins: unexplained.slice(0, UNREFERENCED_MAX) } : {}),
            unreferencedData: evidence.unreferenced.slice(0, UNREFERENCED_MAX).map(({ name, at, bytes }) => ({ name, at, bytes })),
            unverified: unverified.slice(0, UNREFERENCED_MAX),
            rawBlocks: map.rawBlocks.slice(0, RAW_BLOCKS_MAX),
            rawInner: inner.slice(0, RAW_BLOCKS_MAX),
            ...(lumps.length ? { lumps: lumps.slice(0, LUMPS_MAX) } : {}),
            ...(typedByExtract.length ? { extractTypes: typedByExtract } : {}),
            ...(explained.size ? { explainedArrays: [...explained].sort() } : {}),
            mixedFillers: map.mixed,
            ...(map.fillerChecks.length ? { fillerChecks: map.fillerChecks } : {}),
            undocumented: documented.undocumented, thinNotes: documented.thinNotes, onlyName: documented.onlyName,
            unnamed: unnamedParts.slice(0, UNREFERENCED_MAX),
        },
        unreferenced: { places: evidence.unreferenced.length, bytes: evidence.unreferenced.reduce((n, f) => n + f.bytes, 0) },
        unverified: { places: unverified.length, bytes: unverified.reduce((n, f) => n + f.bytes, 0) },
        traces, ...(evidence.reads.length ? { reads: evidence.reads } : {}), cells,
    };
    report.milestone = milestoneOfRegion(project, report, {
        outsideCode: { bytes: evidence.outsideCode.bytes, places: evidence.outsideCode.places.slice(0, 20) },
        executed: executedBytes(executed, rom.length),
        vectors: numberVectors(readJson(join(project.dbDir, 'config.json')), rom, project.memoryMode === 'Lo', runs),
        sanity: options.sanity ?? null,
    });
    return report;
}

/**
 * blazer-R10: the top-level labels of a second region whose name is a top-level name of the base region, `_` and the
 * label's own file offset in six hex digits (`cm_npc_master_record_00741C`, where the base has `cm_npc_master_record`).
 * `port` leaves such names when the base still had an address in the name, or when two units here met one name there.
 * Named counts them as generated (User decision 2026-12-30): the words are the base's, the address says only where the unit
 * lies here, and a reader or patch that looks for the base name does not find it. Documented keeps them as names (N4).
 * Labels inside a file of files.json and generated names are not in the set.
 */
export function baseWithAddress(tree: AsmTree, base: AsmTree, units: readonly { file: string; label: string; start: number }[], assets: ReadonlySet<string>, generated: (name: string) => boolean): Set<string> {
    const names = new Set<string>();
    for (const file of base.files.values()) for (const u of file.units) names.add(u.label);
    const startOf = new Map<string, number>();
    for (const u of units) { const key = `${u.file}\n${u.label}`; if (u.start >= 0 && !startOf.has(key)) startOf.set(key, u.start); }
    const found = new Set<string>();
    for (const file of tree.files.values()) {
        if (assets.has(file.name)) continue;
        for (const u of file.units) {
            const m = /^(.+)_([0-9A-F]{6})$/.exec(u.label);
            if (m && !generated(u.label) && names.has(m[1]) && startOf.get(`${file.name}\n${u.label}`) === parseInt(m[2], 16)) found.add(u.label);
        }
    }
    return found;
}

/** Vectors that the handlers of the CPU use, in config.json */
const VECTOR_NAMES = ['nativeCop', 'nativeBrk', 'nativeAbort', 'nativeNmi', 'nativeIrq', 'emulationCop', 'emulationAbort', 'emulationNmi', 'emulationReset', 'emulationBrk'];

/** Bytes that at least one trace ran */
export function executedBytes(executed: readonly (readonly [number, number])[], size: number): number {
    const ran = new Uint8Array(size);
    for (const [from, to] of executed) ran.fill(1, from, Math.min(to, size));
    return ran.reduce((n, b) => n + b, 0);
}

/**
 * Vectors of config.json that are still numbers where the CPU takes them in this game: M4 wants a label there.
 * A filler vector of a handler the game never has stays an integer (core guide 12, "Vectors"). One counts when
 * - it is emulationReset: the CPU takes it at every power-on;
 * - it is no ABORT vector (the SNES has no source of ABORT), and a trace records that code was entered at its target
 *   (the entry point flag of the log, which Mesen2 sets where an interrupt or a call entered);
 * - only for traces made before they recorded entries: it is a native vector, its target ran, and that byte is no RTI.
 *   An emulation vector counts there never: a game leaves emulation mode in its first instructions, so a value that
 *   ran is the middle of other code (terranigma eu), and an RTI that ran is the end of another handler (harvestmoon us).
 */
export function numberVectors(config: Record<string, unknown>, rom: Uint8Array, loRom: boolean, runs: readonly TraceRun[]): string[] {
    const ran = new Uint8Array(rom.length), entered = new Uint8Array(rom.length);
    for (const t of runs) {
        if (t.entered) { for (const at of t.entered) if (at < rom.length) entered[at] = 1; continue; }
        for (const [from, to] of t.executed) ran.fill(1, from, Math.min(to, rom.length));
    }
    const RTI = 0x40;
    return VECTOR_NAMES.filter(name => {
        const value = config[name];
        if (typeof value !== 'number' || value < 0x8000) return false;
        const at = loRom ? value - 0x8000 : value;
        if (at >= rom.length) return false;
        if (name === 'emulationReset') return true;
        if (name.endsWith('Abort')) return false;
        if (entered[at]) return true;
        return name.startsWith('native') && ran[at] === 1 && rom[at] !== RTI;
    });
}

/**
 * The milestone of a region from its report: the evidence and the day of the last report of metrics/<game>/<region>.json
 * stay, a region that extends another reads that one's milestone, and metrics/settings.json gives the thresholds
 */
export function milestoneOfRegion(project: Project, report: MetricsReport, more: Partial<MilestoneFacts>): Milestone {
    const dir = project.game ? join(project.root, 'metrics', project.game.id) : null, previous = dir ? readJson(join(dir, `${project.region}.json`)) : {};
    let base: MilestoneFacts['base'] = null;
    const from = project.game ? project.core.readGameManifest(project.game.folder).regions[project.region]?.extends : undefined;
    if (from) {
        const other = dir ? readJson(join(dir, `${from}.json`)) : {};
        const reached: MilestoneId | null = other.milestone ? other.milestone.reached : other.mapped ? milestoneOf(factsOf(other), { ladder: 'base', thresholds: readThresholds(project.root) }).reached : null;
        base = { region: from, reached };
    }
    const facts = factsOf(report, { ...more, base, evidence: { ...previous.milestone?.evidence } });
    return milestoneOf(facts, { ladder: from ? 'port' : 'base', thresholds: readThresholds(project.root), previous: previous.milestone ?? null, date: report.date });
}

const labelTop = (tree: AsmTree, label: string) => tree.labels.get(label)?.top;

/**
 * brainlord-F18: the labels Named counts as unnamed (`unnamed`, as `<asm file>` and label), grouped by the part of blocks.json
 * whose range holds the start of each (any type, also its own label), else by their asm file. The most labels first, then
 * the most references from other units. The labels of all groups add up to the unnamed labels of Named.
 */
export function unnamedByPart(map: RomMap, units: readonly { file: string; label: string; start: number }[], tree: AsmTree, unnamed: readonly { file: string; label: string }[]): UnnamedPart[] {
    const size = map.owner.length, partAt = new Int32Array(size).fill(-1);
    for (const [i, e] of map.entries.entries()) if (e.source === 'part') partAt.fill(i, Math.max(0, e.start), Math.min(size, e.end));
    const startOf = new Map<string, number>();
    for (const u of units) { const key = `${u.file}\n${u.label}`; if (u.start >= 0 && !startOf.has(key)) startOf.set(key, u.start); }
    const wanted = new Set(unnamed.map(u => `${u.file}\n${u.label}`)), refs = new Map<string, number>();
    for (const r of tree.refs) {
        const top = labelTop(tree, r.to) ?? r.to, key = `${r.toFile}\n${top}`;
        if (top !== r.fromLabel && wanted.has(key)) refs.set(key, (refs.get(key) ?? 0) + 1);
    }
    const groups = new Map<string, { part: UnnamedPart; labels: { label: string; refs: number }[] }>();
    for (const u of unnamed) {
        const key = `${u.file}\n${u.label}`, at = startOf.get(key), index = at === undefined || at >= size ? -1 : partAt[at];
        const name = index < 0 ? u.file : map.entries[index].name, id = index < 0 ? `file\n${name}` : `part\n${name}`;
        const g = groups.get(id) ?? groups.set(id, { part: { name, ...(index < 0 ? {} : { at: map.entries[index].start }), labels: 0, refs: 0, examples: [] }, labels: [] }).get(id)!;
        const n = refs.get(key) ?? 0;
        g.part.labels++; g.part.refs += n; g.labels.push({ label: u.label, refs: n });
    }
    return [...groups.values()].map(({ part, labels }) => {
        part.examples = labels.sort((a, b) => b.refs - a.refs).slice(0, UNNAMED_EXAMPLES).map(l => l.label);
        return part;
    }).sort((a, b) => b.labels - a.labels || b.refs - a.refs || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** A share as people read it. Never "100.0 %" or "0.0 %" for what is only close to it */
export function percent(part: number, of: number): string {
    if (of === 0) return '-';
    const p = (100 * part) / of;
    if (part > 0 && p < 0.05) return '<0.1 %';
    if (part < of && p >= 99.95) return '99.9 %';
    return `${p.toFixed(1)} %`;
}

/** The report in one line: what the gate prints */
export function metricsLine(r: MetricsReport): string {
    if (r.stage === 'setup') return 'Set up, mapping not started';
    return `Mapped ${percent(r.mapped.bytes, r.mapped.of)}, accuracy ${percent(r.verified.bytes, accuracyBase(r))}, named ${percent(r.documented.named.labels, r.documented.named.of)}${r.documented.of ? `, documented ${percent(r.documented.bytes ?? 0, r.documented.of)}` : ''}${r.verified.disputed ? `, ${r.verified.disputed} bytes disputed` : ''}`;
}

/** "  Milestone  M3 Traced; next M4 Code reached: 48,210 executed bytes outside Code ..." */
export function milestoneLine(m: Milestone): string {
    const next = m.next ? m.rungs.find(r => r.id === m.next) : null;
    return `  Milestone  ${milestoneTitle(m.reached)}${m.since ? ` since ${m.since}` : ''}${next ? `; next ${milestoneTitle(next.id)}: ${next.now}` : '; the ladder is done'}${m.unknown?.length ? ` (not known in this report: ${m.unknown.join(', ')})` : ''}`;
}

export function printMetrics(r: MetricsReport, top = 10, options: { unnamed?: boolean } = {}): string[] {
    const v = r.verified, d = r.documented, out = [
        `${r.game} ${r.region}: ${metricsLine(r)}`,
        ...(r.milestone ? [milestoneLine(r.milestone)] : []),
        `  Mapped     ${percent(r.mapped.bytes, r.mapped.of).padStart(7)}  ${r.mapped.bytes} of ${r.mapped.of} bytes have a type that says what they are; ${r.mapped.binary} are Binary${r.mapped.opaque ? `, ${r.mapped.opaque} in files whose type reads as Binary` : ''}${r.mapped.arrays ? `, ${r.mapped.arrays} in bare Byte or Word arrays of ${r.rawBlocks?.min ?? RAW_ARRAY_MIN} bytes or more` : ''}`,
        ...(r.rawBlocks?.count ? [`  Raw blocks ${String(r.rawBlocks.count).padStart(7)}  entries of ${r.rawBlocks.min} bytes or more that print as hex or as bare numbers, ${r.rawBlocks.bytes} bytes${r.rawBlocks.inner?.count ? `; ${r.rawBlocks.inner.count} of them have ${r.rawBlocks.inner.refs} references inside` : ''}. A finished region has none`] : []),
        ...(r.lumps?.count ? [`  Lumps      ${String(r.lumps.count).padStart(7)}  stored files that are probably several things, ${r.lumps.bytes} bytes: ${r.lumps.palettes} palette file(s) over ${PALETTE_MAX} bytes, ${r.lumps.inner} with references inside. They count as not verified`] : []),
        `  Accuracy   ${percent(v.bytes, accuracyBase(r)).padStart(7)}  of those${r.mapped.opaque || r.mapped.arrays ? ' and the opaque files and bare arrays, which count as not verified' : ''}: ${v.byTrace} by a trace, ${v.byReference} by reference, ${v.byCheck} by their bytes, ${v.byReview} by review${v.byTwin ? `, ${v.byTwin} by the twin in ${(r.twin as { with: string }).with}` : ''}; ${v.disputed} disputed`,
        `  Named      ${percent(d.named.labels, d.named.of).padStart(7)}  ${d.named.labels} of ${d.named.of} labels${d.named.parts ? `; the ${d.named.of - d.named.labels} unnamed lie in ${d.named.parts} part(s), --unnamed lists them` : ''}${d.named.baseAddress ? `; ${d.named.baseAddress} count as unnamed because they are a name of ${(r.agreement as { with: string } | null)?.with ?? 'the base'} with this region's address added: give them the base name` : ''}`,
        ...(d.comments ? [`  Comments   ${percent(d.comments.own, d.comments.instructions).padStart(7)}  ${d.comments.own} of ${d.comments.instructions} instructions have a comment of their own${d.comments.twin !== undefined ? `; ${d.comments.twin} more (${percent(d.comments.twin, d.comments.instructions)}) have none here and one in the same routine of ${(r.twin as { with: string } | null)?.with ?? 'the base'}` : ''}`] : []),
        ...(d.operands ? [`  Operands   ${percent(d.operands.named, d.operands.of).padStart(7)}  ${d.operands.named} of ${d.operands.of} memory operands have a name; ${d.operands.placeholders} a placeholder name (D_temp1280), ${d.operands.of - d.operands.named - d.operands.placeholders} a number`] : []),
        `  Described  ${percent(d.described.routines, d.described.ofRoutines).padStart(7)}  ${d.described.routines} of ${d.described.ofRoutines} routines have a note, and ${d.described.blocks} of ${d.described.ofBlocks} blocks`,
        `  Reviewed   ${percent(d.reviewed.bytes, r.mapped.bytes).padStart(7)}  ${d.reviewed.people} bytes by people, ${d.reviewed.agents} by agents`,
    ];
    if (d.of && d.missing && d.rule) {
        const m = d.missing;
        out.push(`  Documented ${percent(d.bytes ?? 0, d.of).padStart(7)}  ${d.units} of ${d.ofUnits} units: a name, a note of ${d.rule.noteWords} words or more, a comment for each ${d.rule.commentEvery} instructions in a routine of more than ${d.rule.commentFrom}${d.parts ? '' : `; code ${percent(d.code!.bytes, d.code!.of)}, data ${percent(d.data!.bytes, d.data!.of)}`}`,
            // D1 (iog-F10): code, data and files apart, so that files without notes do not hide how far the code is
            ...(d.parts ? [`             by part: ${(['code', 'data', 'files'] as const).map(k => `${k} ${percent(d.parts![k].bytes, d.parts![k].of)} (${d.parts![k].bytes} of ${d.parts![k].of} bytes)`).join(', ')}`] : []),
            ...(d.through && Object.values(d.through).some(n => n) ? [`             through a parent: ${d.through.pieces} code pieces, ${d.through.leaves} table leaves, ${d.through.records} records of one table, ${d.through.texts} texts a documented unit shows${d.through.parents ? `, ${d.through.parents} records only documented data reaches` : ''}${d.through.fileTypes ? `, ${d.through.fileTypes} files of a documented file type` : ''}${d.through.base ? `, ${d.through.base} routines the same as a documented one of the base` : ''}`] : []),
            `             missing: ${m.name} a name${d.onlyName ? ` (${d.onlyName} of them nothing else)` : ''}, ${m.note} a note, ${m.thinNote} a note above the floor, ${m.comments} comments. Says nothing about whether they are right`);
    }
    if (r.reads?.length) {
        const counted = r.reads.filter(t => t.counted), left = r.reads.filter(t => !t.counted);
        out.push(`  Reads      ${counted.reduce((n, t) => n + t.bytes, 0)} bytes of data that nothing else reaches count "by a trace", because it read them; from ${counted.length} of ${r.reads.length} traces with reads${counted.length ? `: ${counted.map(t => `${t.trace} ${t.bytes}`).join(', ')}` : ''}`);
        for (const t of left) out.push(`    left out: ${t.trace}: ${t.why}`);
    }
    if (r.twin && 'skipped' in r.twin) out.push(`  By twin: not counted, ${r.twin.skipped}`);
    if (r.agreement) out.push(`  Shares ${r.agreement.shared} names with ${r.agreement.with}; ${r.agreement.conflicts} mean something else there${r.agreement.similar ? ` (${r.agreement.similar} the same through Similar)` : ''}${r.agreement.unexplained === undefined ? '' : r.agreement.unexplained === null ? '; differing code twins not checked: no local plans folder' : `; ${r.agreement.unexplained} differing code twin(s) without a note of this region or a mention in the plans or docs`}`);
    const list = (title: string, items: { name: string; at?: number; bytes?: number; why?: string; refs?: number }[], total = items.length) => {
        if (!total) return;
        out.push(`  ${title}: ${total}`);
        const shown = items.slice(0, top);
        for (const f of shown) out.push(`    ${f.name}${f.at === undefined ? '' : ` (${f.at.toString(16).toUpperCase().padStart(6, '0')}, ${f.bytes} bytes${f.refs === undefined ? '' : `, ${f.refs} ref${f.refs === 1 ? '' : 's'}`})`}${f.why ? `: ${f.why}` : ''}`);
        // a report keeps the largest 100 of a long list: say so, rather than send the reader to --top for more
        if (total > shown.length) out.push(`    ... ${total - shown.length} more (${items.length < total ? `the report keeps the first ${items.length}; --top=N shows up to those` : '--top=N, --json=<path>'})`);
    };
    list(`Raw blocks, the largest first: type them for what they are (a struct, code, text, a file type that says what it holds)`, (r.lists.rawBlocks ?? []).map(b => ({ name: `${b.name} ${b.type}`, at: b.at, bytes: b.bytes })), r.rawBlocks?.count ?? 0);
    list(`Raw blocks that references land inside: records, not an array. Fields are +N on its own label, members a reader uses; the code says the record size. Inner labels every N bytes: likely records of N bytes. Cut them there, or type the struct`, (r.lists.rawInner ?? []).map(b => ({ name: `${b.name} ${b.type}`, at: b.at, bytes: b.bytes, why: `${b.refs} reference${b.refs === 1 ? '' : 's'} to ${b.offsets} offset${b.offsets === 1 ? '' : 's'} inside${b.fields?.length ? `; fields ${b.fields.map(f => '+' + f.toString(16).toUpperCase()).join(' ')}: a record longer than the last` : ''}${b.stride ? `; inner labels every ${b.stride} bytes` : ''}` })), r.rawBlocks?.inner?.count ?? 0);
    list(`Lumps: stored files that are probably several things. They count as not verified until they are cut, get a view that says so, or are reviewed (core guide 10, "Lumps")`, (r.lists.lumps ?? []).map(l => ({ name: `${l.name} ${l.type}`, at: l.at, bytes: l.bytes, why: lumpLine(l) })), r.lumps?.count ?? 0);
    list('Disputed: the bytes speak against the type', r.lists.disputed);
    list('Reached, but the range does not fit the type', r.lists.unfit);
    list('Names that mean something else in the other region', r.lists.conflicts);
    list(`Differing code twins without a part note of this region or a mention in the plans or docs (P1): write what differs in a part note, or name it in the plan or the page of differences. All of them: npm run audit -- --port=${r.agreement?.with ?? '<base>'}`, r.lists.unexplainedTwins ?? [], r.agreement?.unexplained ?? 0);
    list(`The same routine through port's Similar, though the instructions differ: not counted as meaning something else (iog-F11)`, r.lists.similarToBase ?? []);
    if (r.unverified) list(`Unverified, the largest first, ${r.unverified.bytes} bytes: each routine, part or file with mapped bytes that nothing verifies, and why. Settle the start of a chain first: one link verifies what waits behind it`, r.lists.unverified ?? [], r.unverified.places);
    list(`Typed data that nothing refers to, ${r.unreferenced.bytes} bytes. Mostly the map lacks a link: a pointer that is still a number, or a chain`, r.lists.unreferencedData, r.unreferenced.places);
    const why = new Map((r.lists.fillerChecks ?? []).map(c => [c.name, c]));
    list('Filler with more than one value, counted as Binary: its note lacks "Checked filler: <trace>.json", or a trace speaks against it', r.lists.mixedFillers.map(name => ({ name, why: why.get(name)?.why })));
    list('Filler with more than one value that traces show nobody uses, counted as mapped', (r.lists.fillerChecks ?? []).filter(c => c.counted).map(({ name, why: text }) => ({ name, why: text })));
    if (d.ofUnits) {
        // a report from before the references has no refs: its list is the largest first
        const ranked = (r.lists.undocumented ?? []).some(p => p.refs !== undefined) ? 'the most referenced first, then the largest' : 'the largest first';
        list(`Undocumented, ${ranked}`, r.lists.undocumented ?? [], d.ofUnits - (d.units ?? 0));
        list('Thin notes: only the note is below the floor', r.lists.thinNotes ?? [], d.thin);
        list('Only the name is missing, the most referenced first: a note above the floor and the comments are there, a rename documents them', r.lists.onlyName ?? [], d.onlyName ?? 0);
    }
    // brainlord-F18: only with --unnamed, the line of Named says how many there are
    if (options.unnamed && d.named.parts) {
        const parts = r.lists.unnamed ?? [], shown = parts.slice(0, top);
        out.push(`  Unnamed, by part, the most first: ${d.named.of - d.named.labels} labels in ${d.named.parts} part(s). A name of its own for a part names every label in it when it is a Code part (terranigma-F9), and the data labels in a data part (N2); code labels in a data part also need its note above the floor (N3)`);
        for (const p of shown) out.push(`    ${p.name}${p.at === undefined ? ' (asm file, in no part)' : ` (${p.at.toString(16).toUpperCase().padStart(6, '0')})`}: ${p.labels} unnamed, ${p.refs} ref${p.refs === 1 ? '' : 's'}; ${p.examples.join(', ')}${p.labels > p.examples.length ? ', ...' : ''}`);
        if (d.named.parts > shown.length) out.push(`    ... ${d.named.parts - shown.length} more (${parts.length < d.named.parts ? `the report keeps the first ${parts.length}; --top=N shows up to those` : '--top=N, --json=<path>'})`);
    }
    return out;
}

export async function runMetrics(project: Project, options: MeasureOptions & { json?: string; top?: number; unnamed?: boolean }): Promise<boolean> {
    const report = await measureRegion(project, options);
    console.log(printMetrics(report, options.top, { unnamed: options.unnamed }).join('\n'));
    if (options.json) {
        const path = resolve(options.json);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, 'utf-8');
    }
    return true;
}
