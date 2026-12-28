/**
 * Verification of a regroup (`npm run blocks`): extract and rebuild the project twice in a scratch folder,
 * once with the blocks as they are and once with the blocks as the spec would leave them, and compare.
 * Nothing in the project is touched: the scratch folder lives under the system temp directory and is removed.
 *
 * Checks (all comparisons are between the two scratch trees, never against the source ROM):
 *
 *   text      every label (top-level and sub-label) has the same text before and after. The comparison ignores the
 *             part-note lines, the `block.` qualifier of cross-file references and the padding before trailing `;`
 *             comments (the extractor aligns them by printed width), all of which legitimately change
 *             when a label changes file; the `; {address}` tags are part of the text, so a label that moved to
 *             another address would be caught as well. Label set equal: no label lost, none created.
 *   rebuild   the "after" tree assembles as the normal build does, with baserom/ (an undefined reference, a duplicate
 *             label, a relative branch that no longer reaches, a bank that overflows all stop the rebuild). Its SHA-1 may
 *             change: the normal build places blocks where it likes, so a regroup moves code.
 *   exact     the byte-exact test of gaia-core (testByteExact: the tree alone, pinned, against the original ROM) passes
 *             after the change when it passed before. Splits of data, retypes, to-file and blocks.tolerantReferences
 *             need it to pass after the change.
 *   includes  every `?INCLUDE` names an existing block or asset, and every cross-file reference has its `?INCLUDE`
 *             (a gap that the "before" tree already had is only a warning), and `block.label` qualifiers name the
 *             block that holds the label.
 *   banks     the 2-byte references (`&`, `$&`, JSR/JMP, branches) that were guaranteed to stay in one bank before
 *             (same file, or two blocks pinned to the same bank) still are, and a block that is the target of a
 *             cross-file 2-byte reference keeps its bank pin. The `?BANK` of a non-movable block is the bank of its
 *             first part, so this also catches a part moved into a block of another bank.
 */

import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { DbGameRomModule } from '@gaialabs/core';
import { AUTO_LABEL, canonicalUnitText, listAssetNames, loadAsmTree, replaceWords } from '../lib/asm-index.ts';
import { addStringDelimiters } from '../lib/notes-common.ts';
import type { AsmTree } from '../lib/asm-index.ts';
import { findOverruns, grownChunk, opcodeTable } from '../lib/overruns.ts';
import { listAsmFiles } from '../lib/notes-common.ts';
import type { MemoryMode, Project } from '../project.ts';
import { farLabelEntries, labelLocations, operandSizeEntries } from './label-reach.ts';
import { failureText, rebuildErrorDetails, type RebuildErrorDetail } from './rebuild-errors.ts';
import { calledHex } from '../audit/sanity.ts';

/**
 * SNES addresses of file offsets. LoROM: $BB:8000-FFFF is offset (BB & $7F) * $8000. HiROM: the low 22 bits are the
 * offset, in banks $40-$7D and $C0-$FF, and in the upper half of banks $00-$3F and $80-$BF.
 * `fileOffset` is -1 for an address outside the ROM; `longAddress` and `nearAddress` give one canonical spelling.
 */
export function addressing(memoryMode: MemoryMode) {
    const hex = (n: number, digits: number) => n.toString(16).toUpperCase().padStart(digits, '0');
    if (memoryMode === 'Lo') return {
        fileOffset: (v: number) => (v & 0xFFFF) >= 0x8000 ? ((v >> 16) & 0x7F) * 0x8000 + (v & 0xFFFF) - 0x8000 : -1,
        longAddress: (o: number) => hex(((o >> 15) << 16) | (0x8000 + (o & 0x7FFF)), 6),
        nearAddress: (o: number) => hex(0x8000 + (o & 0x7FFF), 4),
    };
    return {
        fileOffset: (v: number) => {
            const bank = v >> 16;
            if (bank === 0x7E || bank === 0x7F) return -1;
            return (bank & 0x40) || (v & 0xFFFF) >= 0x8000 ? v & 0x3FFFFF : -1;
        },
        longAddress: (o: number) => hex(0xC00000 | o, 6),
        nearAddress: (o: number) => hex(o & 0xFFFF, 4),
    };
}

export type BlocksFile = Record<string, Record<string, any>>;

/** Block properties; the other keys of a one-part block (`{ "start", "end", "type", "scene" }`) belong to its part. */
export const BLOCK_KEYS = new Set(['scene', 'movable', 'order', 'base', 'origin', 'postProcess', 'group']);

/**
 * gaia-core also reads a block of one part written without `parts` (`"name": { "start": 1, "end": 2, "type": "Code" }`).
 * That part has no name of its own: a names file may label its first byte, otherwise it is named as the block. The tool
 * works on the `parts` form, where the part has the name of the block, so an extraction needs the short form back (moduleOf); `flat` remembers which blocks were written so.
 */
export function normalizeBlocks(raw: BlocksFile): { blocks: BlocksFile; flat: Map<string, string[]> } {
    const blocks: BlocksFile = {}, flat = new Map<string, string[]>();
    for (const [g, members] of Object.entries(raw)) {
        blocks[g] = {};
        for (const [name, b] of Object.entries<any>(members)) {
            if (b.parts !== undefined && b.parts !== null) {
                blocks[g][name] = Array.isArray(b.parts)
                    ? { ...b, parts: Object.fromEntries((b.parts as number[][]).map(([start, end], i) => [`${name}_${i}`, { start, end }])) }
                    : b;
                continue;
            }
            const props: Record<string, any> = {}, part: Record<string, any> = {};
            for (const [k, v] of Object.entries(b)) (BLOCK_KEYS.has(k) ? props : part)[k] = v;
            blocks[g][name] = { ...props, parts: { [name]: part } };
            flat.set(name, Object.keys(b));
        }
    }
    return { blocks, flat };
}

/** The blocks with the one-part form back where the file had it (and for a new block of one part named after it, when the file uses that form). */
export function denormalizeBlocks(blocks: BlocksFile, flat: ReadonlyMap<string, string[]>, known: ReadonlySet<string>): BlocksFile {
    const out: BlocksFile = {};
    for (const [g, members] of Object.entries(blocks)) {
        out[g] = {};
        for (const [name, b] of Object.entries<any>(members)) {
            const parts = Object.entries<any>(b.parts);
            const one = parts.length === 1 && parts[0][0] === name;
            if (one && (flat.has(name) || (!known.has(name) && flat.size > 0))) {
                const { parts: _, ...props } = b;
                const merged: Record<string, any> = { ...parts[0][1], ...props }, order = flat.get(name) ?? [];
                const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
                out[g][name] = Object.fromEntries(Object.entries(merged).sort((x, y) => rank(x[0]) - rank(y[0])));
            } else out[g][name] = b;
        }
    }
    return out;
}

/** The blocks as they will be written, for an extraction: `original` is the module's own blocks, which have the form of the file. */
function asWritten(blocks: BlocksFile, original: BlocksFile): BlocksFile {
    const flat = normalizeBlocks(original).flat;
    return denormalizeBlocks(blocks, flat, new Set(Object.values(original).flatMap(m => Object.keys(m))));
}

export interface Snapshot {
    blocks: BlocksFile;
    transforms: Record<string, unknown>;
    blockNotes: Record<string, string>;
    /** files.json; the module's own when absent. */
    files?: Record<string, Record<string, Record<string, any>>>;
    /** types.json, overrides.json and copdef as the extractor sees them; the module's own when absent (src/blocks/database-edit.ts). */
    types?: Record<string, string>;
    overrides?: Record<string, Record<string, number>>;
    copdef?: Record<string, any>;
    rewrites?: Record<string, number>;
    labels?: Record<string, string>;
    /** Other parts of the module as they would be after a change (`json`: strings, structs, fileTypes, groups). */
    module?: Partial<DbGameRomModule>;
}

export interface VerifyReport {
    errors: string[];
    warnings: string[];
    info: string[];
    /** Labels of the "before" tree (used by the caller for collision checks and text rewrites). */
    beforeLabels: Set<string>;
    /** The state before does not extract or rebuild, so the new state was checked alone. */
    alone?: boolean;
    /** Every error of the failed rebuild of the new state, with the place of its reference (mariokart-F3); `--errors=<file>` writes them */
    rebuildErrors?: RebuildErrorDetail[];
    /** Joined data parts whose first byte a reference reaches, so that the new extract gives it a generated label: name -> offset (rs1-R21). */
    joinedTargets?: Map<string, number>;
}

/**
 * Joined data parts that a reference reaches and that the new extract labels at their first byte (a typed pointer makes
 * a label there, such as `do_script_0F7B9A`): a names/ entry with the part's name keeps that label, so the references
 * keep their text (rs1-R21). A Code part keeps its name anyway (blazer-R3).
 */
export function joinedTargets(joined: ReadonlySet<string>, beforeBlocks: BlocksFile, referenced: ReadonlySet<string>, before: { has(l: string): boolean }, after: Iterable<string>): Map<string, number> {
    const out = new Map<string, number>();
    const afterLabels = [...after];
    for (const g of Object.values(beforeBlocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) {
        if (!joined.has(n) || q.type === 'Code' || !referenced.has(n)) continue;
        const suffix = `_${q.start.toString(16).toUpperCase().padStart(6, '0')}`;
        if (afterLabels.some(l => l.endsWith(suffix) && AUTO_LABEL.test(l) && !before.has(l))) out.set(n, q.start);
    }
    return out;
}

const SHOW = 8;

/** An error message on one line: its first line, and up to SHOW more (the files the layout could not place, ...). */
/** Where the byte-exact test found differences, for the end of its error */
function whereDiffer(differences: string[] = []): string {
    return differences.length ? `:\n${differences.slice(0, 20).map(l => `      ${l}`).join('\n')}${differences.length > 20 ? `\n      ... and ${differences.length - 20} more` : ''}` : '';
}

function firstLines(message: string): string {
    const lines = message.split(/\r?\n/).filter(l => l.trim() !== '');
    return lines.length === 1 ? lines[0] : `${lines[0]}: ${lines.slice(1, SHOW + 1).join(', ')}${lines.length > SHOW + 1 ? ', ...' : ''}`;
}

/**
 * A label the rebuild could not find that names a place inside Binary data (`binary_00BBFD`): core cuts Binary data at
 * a pointer's target only when it knows the target before it reads the data, which it does not for a target that lies
 * before its pointer. A `types` entry of "Binary" at the target tells it in time. Returns the hint, or undefined.
 */
/**
 * Calls and jumps (JSR, JSL, JMP, JML) of Code parts whose target lies inside a part typed Binary: target offset -> the
 * offset of the first call and the Binary part. The extractor reads such a target as code up to the next label or the end
 * of the part (mariokart-F1, demonscrest-F4). Only generated target labels count (they end in their file offset).
 */
export function binaryCallees(tree: AsmTree, blocks: BlocksFile, types: Readonly<Record<string, string>> = {}): Map<number, { from: number; part: string }> {
    const binary: [number, number, string][] = [], code: [number, number][] = [];
    for (const group of Object.values(blocks)) for (const [blockName, block] of Object.entries<any>(group)) {
        for (const [name, p] of Object.entries<any>(block.parts ?? { [blockName]: block })) {
            if (typeof p?.start !== 'number') continue;
            if (p.type === 'Binary') binary.push([p.start, p.end, name]);
            else if (p.type === 'Code') code.push([p.start, p.end]);
        }
    }
    const inside = (ranges: [number, number, ...unknown[]][], n: number) => ranges.find(r => n >= r[0] && n < r[1]);
    const out = new Map<number, { from: number; part: string }>();
    if (!binary.length || !code.length) return out;
    const CALL = /^\s+J(?:SR|SL|MP|ML)\s+\$?[&@]?(\w+)\b[^;]*;\s*\{(\d+)\}/;
    for (const file of tree.files.values()) for (const unit of file.units) for (const line of unit.body) {
        const m = CALL.exec(line);
        if (!m) continue;
        const from = Number(m[2]), target = /_([0-9A-F]{6})$/.exec(m[1]);
        if (!target || !inside(code, from)) continue;
        const to = parseInt(target[1], 16), part = inside(binary, to);
        // the first byte of a Binary part keeps its type: only a target after it is read as code
        // a types entry decides how the target is read
        if (part && to > part[0] && types[String(to)] === undefined && !out.has(to)) out.set(to, { from, part: part[2] as string });
    }
    return out;
}

export function missingBinaryTargets(tree: AsmTree, failure: string | undefined | null, files?: Snapshot['files']): string | undefined {
    if (!failure || !/binary_[0-9A-F]{6}/i.test(failure)) return undefined;
    // target -> the place of its first pointer
    const at = new Map<number, string>();
    for (const file of tree.files.values()) for (const unit of file.units) for (const line of unit.body) {
        const code = line.replace(/;.*$/, '');
        for (const m of code.matchAll(/[!@&^*](?:\w+\.)?(binary_([0-9A-F]{6}))\b/g)) {
            const n = parseInt(m[2], 16);
            if (!tree.labels.has(m[1]) && !at.has(n)) at.set(n, `${unit.label} in ${file.name}`);
        }
    }
    if (!at.size) return undefined;
    // a target inside a file of files.json: no label can be there, so a types entry does not help (robotrek-R4)
    const fileAt = (n: number) => { for (const scenes of Object.values(files ?? {})) for (const members of Object.values(scenes)) for (const [name, f] of Object.entries(members)) if (n >= f.start && n < f.end) return name; return undefined; };
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
    const inFile: string[] = [], inData: number[] = [];
    for (const n of [...at.keys()].sort((x, y) => x - y)) { const f = fileAt(n); if (f) inFile.push(`${hex(n)} in file ${f} (pointer: ${at.get(n)})`); else inData.push(n); }
    const out: string[] = [];
    if (inData.length) {
        const set = Object.fromEntries(inData.map(n => [String(n), 'Binary']));
        out.push(`${inData.length} pointer target(s) inside Binary data have no label: core cuts Binary data only at targets it knows before it reads the data. ` +
            `Add them to types.json in the same spec, before the op that types the pointers: { "op": "types", "set": ${JSON.stringify(set)} } (pointers: ${inData.map(n => `${hex(n)} from ${at.get(n)}`).join(', ')})`);
    }
    if (inFile.length) out.push(`${inFile.length} pointer target(s) lie inside a file of files.json, where no label can be, so a types entry does not help: ${inFile.join(', ')}. ` +
        'Read the bytes at the pointer. If they are no pointer, its place needs another type (types, copdef or overrides). If it is one (a frame of a set of tiles), ' +
        'a rewrites entry from the target to the start of the file prints it as &file+N; do not split the file.');
    return out.join('\n');
}

/** Placement of every block: `bank` is the bank a non-movable block is pinned to, null for a movable block. */
export function placementOf(blocks: BlocksFile, bankShift: number): Map<string, { movable: boolean; bank: number | null }> {
    const out = new Map<string, { movable: boolean; bank: number | null }>();
    for (const group of Object.values(blocks)) {
        for (const [name, b] of Object.entries(group)) {
            const parts = Object.values<any>(b.parts ?? {});
            const first = parts.reduce((m, p) => (m === null || (p.order ?? p.start) < (m.order ?? m.start) ? p : m), null as any);
            out.set(name, { movable: b.movable === true, bank: b.movable === true || !first ? null : first.start >> bankShift });
        }
    }
    return out;
}

/** Runs `fn` with console output off; with `logFile`, the output goes to that file instead (GAIA_BLOCKS_KEEP). */
export async function quiet<T>(fn: () => Promise<T>, logFile?: string): Promise<T> {
    const saved = { log: console.log, warn: console.warn, info: console.info };
    const lines: string[] = [];
    console.log = console.warn = console.info = logFile ? (...args: unknown[]) => { lines.push(args.map(String).join(' ')); } : () => {};
    try { return await fn(); } finally {
        console.log = saved.log; console.warn = saved.warn; console.info = saved.info;
        if (logFile) writeFileSync(logFile, lines.join('\n') + '\n');
    }
}

export function moduleOf(db: DbGameRomModule, s: Snapshot): DbGameRomModule {
    return {
        ...db,
        blocks: structuredClone(asWritten(s.blocks, db.blocks as BlocksFile)) as DbGameRomModule['blocks'],
        transforms: structuredClone(s.transforms) as DbGameRomModule['transforms'],
        blockNotes: { ...s.blockNotes },
        files: structuredClone(s.files ?? db.files),
        types: structuredClone(s.types ?? db.types),
        overrides: structuredClone(s.overrides ?? db.overrides),
        copdef: structuredClone(s.copdef ?? db.copdef),
        ...(s.rewrites ? { rewrites: structuredClone(s.rewrites) } : {}),
        ...(s.labels ? { labels: structuredClone(s.labels) } : {}),
        ...(s.module ? structuredClone(s.module) : {}),
        // a json op on config.json (binaryCallTargets) gives the config as it will be
        config: { ...db.config, ...((s.module as { config?: object } | undefined)?.config ?? {}), emitLineTracking: true },
    };
}

interface Build {
    tree: AsmTree; assets: Set<string>; rom: { sha1: string; size: number } | null; failure: string | null;
    /** Every error of a failed rebuild, with where its reference is; null when the rebuild passed */
    failureErrors: RebuildErrorDetail[] | null;
    /** The byte-exact test of the tree; null with `exactFailure` when it could not run */
    exact: { passed: boolean; differing: number; differences: string[] } | null; exactFailure: string | null;
}

export async function build(project: Project, db: DbGameRomModule, s: Snapshot, dir: string): Promise<Build> {
    const romPath = project.romPath();
    const { DbRootUtils, extractWithSweep, testByteExact } = project.core;
    const extracted = join(dir, 'extracted');
    // with the state marker that the byte-exact test asks for
    const keep = (step: string) => process.env.GAIA_BLOCKS_KEEP ? join(dir, `${step}.log`) : undefined;
    const module = moduleOf(db, s);
    await quiet(async () => extractWithSweep(extracted, 'tagged', () => DbRootUtils.extractAllContent(DbRootUtils.fromGameModule(module), romPath, extracted)), keep('extract'));
    // a string type the spec adds may bring a delimiter of its own
    addStringDelimiters(Object.values<{ delimiter?: unknown }>((module.strings ?? {}) as Record<string, { delimiter?: unknown }>).map(t => t?.delimiter));
    const tree = loadAsmTree(extracted);
    const assets = listAssetNames(extracted);
    let rom: Build['rom'] = null;
    let failure: string | null = null;
    let failureErrors: RebuildErrorDetail[] | null = null;
    try {
        const baserom = project.baseromDir;
        const inputs = existsSync(baserom) ? [extracted, baserom] : [extracted];
        // patch graphics that are kept as deltas against the extracted files, as npm run rebuild adds them
        const unpacked = join(dir, 'unpacked');
        if (existsSync(baserom) && project.core.unpackPatchAssets?.(baserom, extracted, unpacked)) inputs.push(unpacked);
        const out = await quiet(async () => DbRootUtils.rebuildAllContent(DbRootUtils.fromGameModule(moduleOf(db, s)), inputs, join(dir, 'rebuilt.smc')), keep('rebuild'));
        rom = { sha1: createHash('sha1').update(out.romData).digest('hex'), size: out.romData.length };
    } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        // core lists every error in `errors` (its text stops after 50); an older core has the text only
        const all = (error as { errors?: unknown })?.errors;
        const messages = Array.isArray(all) ? all.map(String) : failure.split(/\r?\n/).slice(1).map(l => l.trim()).filter(l => l && !/^\.\.\. and \d+ more$/.test(l));
        try { failureErrors = rebuildErrorDetails(messages.length ? messages : [failure.split(/\r?\n/)[0]], tree, new Uint8Array(readFileSync(romPath))); } catch { failureErrors = null; }
        // the text of the report: every error, each with the place of its reference
        if (failureErrors && (messages.length > 1 || Array.isArray(all))) failure = failureText(failureErrors, /\nKeep both files in one bank/.test(failure) ? `\n      ${failure.split(/\r?\n/).at(-1)}` : '');
    }
    let exact: Build['exact'] = null;
    let exactFailure: string | null = null;
    try {
        const result = await quiet(async () => testByteExact(moduleOf(db, s), { romPath, extractedPath: extracted, outPath: join(dir, 'pinned-test.smc'), mapping: project.byteExact }), keep('byte-exact'));
        exact = { passed: result.passed, differing: result.differing, differences: result.differences };
    } catch (error) {
        exactFailure = error instanceof Error ? error.message : String(error);
    }
    // a block that grew: name the instructions that need more bytes than their part has
    const grew = (msg: string | null) => {
        const room = grownChunk(msg);
        if (!room) return msg;
        const files = listAsmFiles(extracted).filter(p => p.replace(/\\/g, '/').endsWith(`/${room.name}.asm`));
        const over = findOverruns(files, new Uint8Array(readFileSync(romPath)), opcodeTable(project.core.snes.addressingModes as any));
        return over.length ? `${msg} (it grows at ${over.map(o => `${o.op} at ${o.at.toString(16).toUpperCase().padStart(6, '0')} in ${o.label}: ${o.size} bytes, ${o.room} before the next line`).join('; ')})` : msg;
    };
    return { tree, assets, rom, failure: grew(failure), failureErrors, exact, exactFailure: grew(exactFailure) };
}

/**
 * labels.json entries the change sets whose target is too far from every label for core to name it (rs1-R22, rs1-R23),
 * or whose form writes an operand of another size than the instruction has (terranigma-F2). `sizeTree`: the extract
 * of the state before when there is one, whose instructions are decoded as the ROM has them.
 */
function farLabels(project: Project, db: DbGameRomModule, before: Snapshot | null, after: Snapshot, tree: AsmTree, report: VerifyReport, sizeTree: AsmTree = tree): void {
    try {
        const old = before?.labels ?? db.labels as Record<string, string> ?? {};
        const now = after.labels ?? db.labels as Record<string, string> ?? {};
        const changed = Object.entries(now).filter(([k, v]) => old[k] !== v);
        if (!changed.length) return;
        const rom = new Uint8Array(readFileSync(project.romPath()));
        try { report.errors.push(...operandSizeEntries(changed, rom, opcodeTable(project.core.snes.addressingModes as any), sizeTree)); } catch { /* no opcodes: nothing to say */ }
        const names = (after.module?.names ?? db.names) as Record<string, string> | undefined;
        const labels = labelLocations(partStarts(before ?? after, after, db.files as Snapshot['files']), names, tree.labels.keys());
        const maxRange = project.core.BlockReaderConstants.REF_SEARCH_MAX_RANGE;
        report.errors.push(...farLabelEntries(changed, rom, db.config.memoryMode as MemoryMode, labels, after.rewrites ?? db.rewrites ?? {}, maxRange));
    } catch { /* a target that cannot be computed: nothing to say */ }
}

/**
 * A project whose current blocks do not extract or rebuild: there is nothing to compare with, so the new state alone must
 * extract, rebuild and pass the byte-exact test. Any error of the new state is reported, so that a dry run shows what is
 * left to fix.
 */
async function verifyAlone(project: Project, db: DbGameRomModule, after: Snapshot, dir: string, beforeFailure: string, report: VerifyReport): Promise<void> {
    report.alone = true;
    report.info.push(`${beforeFailure}: nothing to compare with, so the new state alone must extract, rebuild and pass the byte-exact test`);
    let a: Build;
    try {
        a = await build(project, db, after, dir);
    } catch (error) {
        report.errors.push(`the new state does not extract yet: ${error instanceof Error ? error.message : error}`);
        return;
    }
    farLabels(project, db, null, after, a.tree, report);
    if (a.failure) {
        report.errors.push(`the new state does not rebuild yet: ${a.failure}`);
        if (a.failureErrors) report.rebuildErrors = a.failureErrors;
        const binaryHint = missingBinaryTargets(a.tree, a.failure, after.files ?? db.files as Snapshot['files']);
        if (binaryHint) report.errors.push(binaryHint);
        return;
    }
    report.info.push(`rebuild: OK, ${a.rom!.size} bytes, SHA-1 ${a.rom!.sha1.slice(0, 12)}...`);
    if (a.exactFailure) { report.errors.push(`the byte-exact test does not run with the new state: ${firstLines(a.exactFailure)}`); return; }
    if (!a.exact?.passed) { report.errors.push(`the byte-exact test fails with the new state: ${a.exact?.differing} bytes differ from the original ROM${whereDiffer(a.exact?.differences)}`); return; }
    report.info.push('byte-exact test: passes with the new state');
    for (const [label, files] of a.tree.duplicates) report.errors.push(`label '${label}' is defined in ${files.join(' and ')}`);
    const dangling = new Set<string>();
    for (const f of a.tree.files.values()) for (const inc of f.includes) if (!a.tree.files.has(inc) && !a.assets.has(inc)) dangling.add(`${f.name} -> ${inc}`);
    if (dangling.size) report.errors.push(`${dangling.size} ?INCLUDE target(s) do not exist: ${sample([...dangling])}`);
    report.beforeLabels = new Set(a.tree.labels.keys());
}

const SUB_LINE = /^\s{2}(\w+):\s*(?:;.*)?$/;
const BARE_HEADER = /^\w+\s+[{\[]\s*$/;

function sample(list: string[], n = SHOW): string {
    return list.slice(0, n).join('; ') + (list.length > n ? `; ... (+${list.length - n})` : '');
}

function closureGaps(tree: AsmTree, files: ReadonlySet<string> = new Set()): Set<string> {
    const gaps = new Set<string>();
    for (const r of tree.refs) {
        if (r.fileName !== r.toFile && !files.has(r.toFile) && !tree.files.get(r.fileName)!.includes.includes(r.toFile)) gaps.add(`${r.fileName} -> ${r.toFile}`);
    }
    return gaps;
}

/**
 * The 2-byte references (`short`) whose label also gives its bank to the same routine or table (`#$&label` with
 * `#$^label`): a long pointer built from one label, which moves with its bank (brainlord-R3, as audit R-2).
 */
export function bankPaired<R extends { form: string; fromLabel: string; to: string }>(refs: R[]): Set<R> {
    const bank = new Set(refs.filter(r => r.form === 'bank').map(r => `${r.fromLabel}\u0000${r.to}`));
    return new Set(refs.filter(r => r.form === 'short' && bank.has(`${r.fromLabel}\u0000${r.to}`)));
}

/**
 * The references without an ?INCLUDE that a change adds, as file pairs: a reference from the same label to the same label
 * that had no ?INCLUDE before is not new, also when a cut puts it in another file (iog-R2). A reference to a file of
 * files.json (`files`) needs none: ?INCLUDE joins blocks, and the rebuild finds a file, also one with a struct that
 * extracts as asm (a sprite set, iog-R5), by its name.
 */
export function newClosureGaps(before: AsmTree, after: AsmTree, files: ReadonlySet<string> = new Set()): Set<string> {
    const key = (r: AsmTree['refs'][number]) => `${r.fromLabel}\u0000${r.to}`;
    const open = (tree: AsmTree) => tree.refs.filter(r => r.fileName !== r.toFile && !files.has(r.toFile) && !tree.files.get(r.fileName)!.includes.includes(r.toFile));
    const pair = (r: AsmTree['refs'][number]) => `${r.fileName} -> ${r.toFile}`;
    const old = new Set(open(before).map(key));
    // the same target from the same file is known too when the label the reference stands under is renamed (a retyped
    // part whose generated labels take the new struct's name: robotrek-R3)
    const target = (r: AsmTree['refs'][number]) => `${r.fileName}\u0000${r.to}`;
    const oldTargets = new Set(open(before).map(target));
    return new Set(open(after).filter(r => !old.has(key(r)) && !oldTargets.has(target(r))).map(pair));
}

/** The top-level labels after the start label of a retyped part, up to the next part start, in each file of the tree. */
export function unitsInsideRetyped(tree: AsmTree, partStart: ReadonlyMap<string, number>, retyped: ReadonlySet<string>): string[] {
    const out: string[] = [];
    if (retyped.size) for (const f of tree.files.values()) {
        let inside = false;
        for (const u of f.units) {
            if (partStart.has(u.label)) inside = retyped.has(u.label);
            else if (inside) out.push(u.label);
        }
    }
    return out;
}

/**
 * How the new text of a Binary split is written back in the old form before the comparison: each new label as
 * `<label that existed before>+<distance>` (`splitBack`), and each cut offset as that form too (`rawAt`, for raw
 * addresses of the old text). A cut at a label the old text already had (`hadLabel`) keeps its name on both sides,
 * so it is left out, and a chain of cuts stops at it.
 */
export function splitBackRules(binarySplits: ReadonlyMap<string, string>, partStart: ReadonlyMap<string, number>, hadLabel: (label: string) => boolean) {
    const splitBack: [RegExp, string, number][] = [];
    // a raw long address of the old text (`$@1CAE20`, no label there before) that a split now labels
    const rawAt = new Map<number, string>();
    for (const [name, source] of binarySplits) {
        if (hadLabel(name)) continue;
        let src = source, delta = (partStart.get(name) ?? 0) - (partStart.get(source) ?? 0);
        // a part cut from a part that was itself cut in this run: follow the chain to a label that existed before
        while (binarySplits.has(src) && !hadLabel(src)) { const up = binarySplits.get(src)!; delta += (partStart.get(src) ?? 0) - (partStart.get(up) ?? 0); src = up; }
        splitBack.push([new RegExp(`\\b${name}(?:\\+([0-9A-F]+))?\\b`, 'g'), src, delta]);
        rawAt.set(partStart.get(name) ?? -1, `${src}+${delta.toString(16).toUpperCase()}`);
    }
    return { splitBack, rawAt };
}

/** The start of every part and file, before (preferred) and after: a file-tail cut names a file (brainlord-R4). */
/**
 * Label texts with renamed parts and files written with their new names, in the label and in the text. Both sides of the
 * text check go through it: the extract after the spec still reads comments and notes from disk, where a comment that
 * names a renamed file keeps the old name until the spec is written (blazer-R4).
 */
export function withRenames(m: Map<string, string>, renames: ReadonlyMap<string, string>): Map<string, string> {
    return renames.size ? new Map([...m].map(([k, v]) => [renames.get(k) ?? k, replaceWords(v, renames)])) : m;
}

export function partStarts(before: Snapshot, after: Snapshot, moduleFiles?: Snapshot['files']): Map<string, number> {
    const partStart = new Map<string, number>();
    for (const s of [before, after]) for (const g of Object.values(s.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) if (!partStart.has(n) || s === before) partStart.set(n, q.start);
    for (const s of [before, after]) for (const scenes of Object.values(s.files ?? moduleFiles ?? {})) for (const members of Object.values(scenes)) for (const [n, f] of Object.entries<any>(members)) if (!partStart.has(n)) partStart.set(n, f.start);
    return partStart;
}

/**
 * Old text to new: a reference to a part joined into the one before it (`with+2`) reads as that part plus the distance
 * (`part+4`); one to a removed part whose bytes now start another part or a file reads as that one (rs1-R11).
 */
export function joinBack(joined: ReadonlySet<string>, partStart: ReadonlyMap<string, number>, afterBlocks: BlocksFile, afterFiles?: Snapshot['files']): (text: string) => string {
    const afterParts: [string, number, number][] = [];
    for (const g of Object.values(afterBlocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) afterParts.push([n, q.start, q.end]);
    for (const scenes of Object.values(afterFiles ?? {})) for (const members of Object.values(scenes)) for (const [n, f] of Object.entries<any>(members)) afterParts.push([n, f.start, f.end]);
    const rules: [RegExp, string, number][] = [];
    for (const j of joined) {
        const at = partStart.get(j);
        const into = at === undefined ? undefined : afterParts.find(([n, s]) => n !== j && s === at) ?? afterParts.find(([, s, e]) => s < at && at < e);
        if (into) rules.push([new RegExp(`\\b${j}(?:\\+([0-9A-F]+))?\\b`, 'g'), into[0], at! - into[1]]);
    }
    return text => rules.reduce((acc, [re, into, d]) => acc.replace(re, (_m, off) => { const o = d + (off ? parseInt(off, 16) : 0); return o ? `${into}+${o.toString(16).toUpperCase()}` : into; }), text);
}

/**
 * The labels before that parts which became files account for. `toFiles` holds the part names that `to-file` took;
 * a later `file` operation of the spec may have renamed the file (`partRenames`, harvestmoon-F7), so the file goes by
 * its new name. `becameFiles`: such a part's own label, now an asset of that name. `dropped`: a generated label that
 * nothing refers to, inside one of the new files or a range of `retypedRanges` (the extractor made it up while the part
 * was raw data; a file has no labels). A label with a name of its own is in neither, and so still counts as lost.
 */
export function goneIntoNewFiles(beforeLabels: readonly string[], afterLabels: { has(l: string): boolean }, referenced: ReadonlySet<string>, assets: ReadonlySet<string>, afterFiles: Record<string, Record<string, Record<string, { start: number; end: number }>>>, toFiles: ReadonlySet<string>, partRenames: ReadonlyMap<string, string>, retypedRanges: readonly [number, number][] = []): { newFiles: Set<string>; dropped: string[]; becameFiles: Set<string> } {
    const fileNameAfter = (n: string) => partRenames.get(n) ?? n;
    const newFiles = new Set([...toFiles].map(fileNameAfter));
    const ranges: [number, number][] = [...retypedRanges];
    for (const g of Object.values(afterFiles)) for (const scene of Object.values(g)) for (const [n, f] of Object.entries(scene)) if (newFiles.has(n)) ranges.push([f.start, f.end]);
    const unreferencedInside = (l: string) => {
        if (!ranges.length || !AUTO_LABEL.test(l) || referenced.has(l)) return false;
        const o = parseInt(l.slice(-6), 16);
        return ranges.some(([s, e]) => o >= s && o < e);
    };
    const gone = beforeLabels.filter(l => !afterLabels.has(l));
    return {
        newFiles,
        dropped: gone.filter(unreferencedInside),
        becameFiles: new Set(gone.filter(l => toFiles.has(l) && assets.has(fileNameAfter(l)))),
    };
}

/**
 * The scratch folder of a verification. GAIA_BLOCKS_KEEP keeps it (mariokart-F7): `1` in local/<game>/kept/, which a
 * `.gitignore` of its own keeps out of every commit, and which no cleanup of the system removes; a path puts it there
 * instead. A project without local/<game> (gaia.config.ts) keeps it in the system's temporary folder, and says so.
 */
/**
 * Generated labels that disappear because a part now starts at their offset under another name (dkc-F6): a
 * `split-part` at `code_398582` that names the new part `binary_398582` takes the label away from the code that
 * refers to it. Each with the part, how many references it had, and what to name the part instead.
 */
export function cutRenamedLabels(lost: readonly string[], afterBlocks: BlocksFile, refs: readonly { to: string; fromLabel: string }[]): string[] {
    const starts = new Map<number, string>();
    for (const g of Object.values(afterBlocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts ?? {})) starts.set(q.start, n);
    const uses = new Map<string, number>();
    for (const r of refs) if (r.to !== r.fromLabel) uses.set(r.to, (uses.get(r.to) ?? 0) + 1);
    const out: string[] = [];
    for (const label of lost) {
        const m = /^([a-z][a-z0-9_]*)_([0-9A-F]{6})$/.exec(label);
        if (!m) continue;
        const part = starts.get(parseInt(m[2], 16));
        if (part === undefined || part === label) continue;
        const n = uses.get(label) ?? 0;
        const kind = m[1] === 'code' || m[1] === 'loc' || m[1] === 'sub' ? ` and type it Code (a part code_X typed Binary is a name-type error of audit --sanity)` : '';
        out.push(`'${label}' disappears: the part '${part}' now starts at ${m[2]}${n ? ` and ${n} reference(s) use '${label}'` : ''}. A cut at a label must keep the label's name: name the new part '${label}'${kind}; give it a real name afterwards with names`);
    }
    return out;
}

/**
 * The labels of `after` that code calls and that print as hex, and that `before` did not have so: each as
 * `<label> in <part> (<JSR> in <caller>)`.
 */
export function newCalledHex(before: AsmTree, after: AsmTree, afterBlocks: BlocksFile): string[] {
    const was = calledHex(before);
    const parts: [number, number, string][] = [];
    for (const g of Object.values(afterBlocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts ?? {})) parts.push([q.start, q.end, n]);
    return [...calledHex(after)].filter(([label]) => !was.has(label)).sort((x, y) => x[1].at - y[1].at)
        .map(([label, h]) => { const p = parts.find(([s, e]) => h.at >= s && h.at < e); return `${label}${p && p[2] !== label ? ` in ${p[2]}` : ''} (${h.text})`; });
}

export function scratchFolder(project: Pick<Project, 'localDir'>, keep = process.env.GAIA_BLOCKS_KEEP, now = new Date()): { dir: string; note: string } {
    if (!keep) return { dir: mkdtempSync(join(tmpdir(), 'gaia-blocks-')), note: '' };
    const named = !/^(1|true|yes)$/i.test(keep);
    const parent = named ? resolve(keep) : project.localDir ? join(project.localDir, 'kept') : null;
    if (!parent) return { dir: mkdtempSync(join(tmpdir(), 'gaia-blocks-')), note: ' (a temporary folder: the system may remove it; GAIA_BLOCKS_KEEP=<folder> keeps it there)' };
    mkdirSync(parent, { recursive: true });
    if (!named && !existsSync(join(parent, '.gitignore'))) writeFileSync(join(parent, '.gitignore'), '# Scratch folders that GAIA_BLOCKS_KEEP kept (npm run blocks, npm run json): never committed\n*\n');
    const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    return { dir: mkdtempSync(join(parent, `blocks-${stamp}-`)), note: ' (stays until you remove it)' };
}

/**
 * Compares the state before and after in a scratch folder. When the state before does not extract or rebuild there is
 * nothing to compare with, whatever the operations are: the new state alone must then extract, rebuild and pass the
 * byte-exact test.
 *
 * `binarySplits` (new label -> the Binary part it was cut from): labels a `split-part` of raw data creates on purpose.
 * They may appear and their source part's hex text may shorten, but only if the byte-exact test passes.
 */
export async function verifyRegroup(project: Project, db: DbGameRomModule, before: Snapshot, after: Snapshot, binarySplits: ReadonlyMap<string, string> = new Map(), retyped: ReadonlySet<string> = new Set(), labelsMayAppear = false, toFiles: ReadonlySet<string> = new Set(), joined: ReadonlySet<string> = new Set(), databaseEdited = false, partRenames: ReadonlyMap<string, string> = new Map()): Promise<VerifyReport> {
    const report: VerifyReport = { errors: [], warnings: [], info: [], beforeLabels: new Set() };
    const { dir: scratch, note: keptNote } = scratchFolder(project);
    try {
        let b: Build | undefined, a: Build;
        let beforeFailure: string | null = null;
        try {
            b = await build(project, db, before, join(scratch, 'before'));
            if (b.failure) beforeFailure = `the current blocks do not rebuild (${b.failure.split(/\r?\n/)[0].replace(/:$/, '')})`;
        } catch (error) {
            beforeFailure = `the current blocks do not extract (${error instanceof Error ? error.message : error})`;
        }
        if (beforeFailure !== null) {
            await verifyAlone(project, db, after, join(scratch, 'after'), beforeFailure, report);
            return report;
        }
        if (!b) return report;
        report.beforeLabels = new Set(b.tree.labels.keys());
        try {
            a = await build(project, db, after, join(scratch, 'after'));
        } catch (error) {
            report.errors.push(`extraction with the new blocks failed: ${error instanceof Error ? error.message : error}`);
            return report;
        }

        farLabels(project, db, before, after, a.tree, report, b.tree);

        // calls into Binary parts that the change adds: the extractor reads each target as code to the next label
        const calleesBefore = binaryCallees(b.tree, before.blocks, before.types ?? (db.types as Record<string, string>));
        const callees = [...binaryCallees(a.tree, after.blocks, after.types ?? (db.types as Record<string, string>))].filter(([to]) => !calleesBefore.has(to)).sort((x, y) => x[0] - y[0]);
        if (callees.length) {
            const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
            const mode = (db.config as { binaryCallTargets?: string } | undefined)?.binaryCallTargets ?? 'decode';
            const reads = mode === 'label' ? 'keeps each Binary, with a label' : 'reads each as code up to the next label';
            report.warnings.push(`${callees.length} call target(s) of Code parts lie inside Binary parts, and the extractor ${reads}: ` +
                `${sample(callees.map(([to, c]) => `${hex(to)} in ${c.part} (from ${hex(c.from)})`))}. Cut each routine out and type it (split-part, type), or keep the call target Binary with a types entry, in the same spec`);
        }

        // labels that code calls and that print as hex after the change, and did not before: what audit --sanity counts as
        // called-hex. A switch of config.json binaryCallTargets to "label" makes them all at once (demonscrest-F6)
        const hexNow = newCalledHex(b.tree, a.tree, after.blocks);
        if (hexNow.length) report.warnings.push(`${hexNow.length} label(s) that code calls or jumps to print as hex after the change (audit --sanity: called-hex, wrong): ${sample(hexNow)}. ` +
            'Type each in the same spec: split-part at the target with its label as the name and type it Code up to where the routine ends (core guide 06, "Switch binaryCallTargets in a map"); or, if the caller is no code, type the caller data');

        // ---------------------------------------------------------------- rebuild
        if (a.failure) report.errors.push(`rebuild with the new blocks failed: ${a.failure}`);
        if (a.failure && a.failureErrors) report.rebuildErrors = a.failureErrors;
        const binaryHint = missingBinaryTargets(a.tree, a.failure ?? a.exactFailure, after.files ?? db.files as Snapshot['files']);
        if (binaryHint) report.errors.push(binaryHint);
        else if (b.rom && a.rom) {
            const same = a.rom.sha1 === b.rom.sha1;
            report.info.push(`rebuild: OK, ${a.rom.size} bytes, SHA-1 ${a.rom.sha1.slice(0, 12)}... (${same ? 'identical to the current build' : `current build ${b.rom.sha1.slice(0, 12)}..., ${b.rom.size} bytes`})`);
            if (!same) report.info.push('the normal build changes: it places blocks where it likes, so a regroup may move code (the byte-exact test checks the bytes)');
        }

        // ---------------------------------------------------------------- byte-exact test
        const exactAfter = a.exact?.passed === true;
        if (a.exactFailure) report.errors.push(`the byte-exact test does not run with the new blocks: ${firstLines(a.exactFailure)}`);
        else if (b.exactFailure) report.warnings.push(`the byte-exact test does not run with the current blocks (${b.exactFailure.split(/\r?\n/)[0]}); not compared`);
        else if (b.exact && a.exact) {
            if (b.exact.passed && !a.exact.passed) report.errors.push(`the byte-exact test fails with the new blocks: ${a.exact.differing} bytes differ from the original ROM${whereDiffer(a.exact.differences)}`);
            else if (!b.exact.passed) report.warnings.push(`the byte-exact test fails already with the current blocks (${b.exact.differing} bytes differ), and ${a.exact.passed ? 'passes' : `${a.exact.differing} bytes differ`} with the new ones`);
            else report.info.push('byte-exact test: passes with the current and the new blocks');
        }
        if (!exactAfter && binarySplits.size) report.errors.push(`${binarySplits.size} Binary part split(s) must keep the byte-exact test passing`);
        if (!exactAfter && retyped.size) report.errors.push(`${retyped.size} retyped part(s) must keep the byte-exact test passing`);
        if (!exactAfter && joined.size) report.errors.push(`${joined.size} joined or removed part(s) must keep the byte-exact test passing`);
        if (!exactAfter && toFiles.size) report.errors.push(`${toFiles.size} part(s) that became files must keep the byte-exact test passing`);
        if (!exactAfter && databaseEdited) report.errors.push('changes to types, overrides or copdef must leave the byte-exact test passing');

        // ---------------------------------------------------------------- label sets and text
        for (const [label, files] of a.tree.duplicates) report.errors.push(`label '${label}' is defined in ${files.join(' and ')} after the change`);
        // a generated label may change its prefix when a retype makes its address a pointer target (`loc_008AD0` ->
        // `code_008AD0`): the same address, so the same label
        const GEN = /^(?:loc|code|sub)_([0-9A-F]{6})$/;
        const renamedGen = (l: string, tree: AsmTree) => { const m = GEN.exec(l); return !!m && labelsMayAppear && ['loc', 'code', 'sub'].some(k => tree.labels.has(`${k}_${m[1]}`)); };
        // a generated label inside a part that is now typed (a string, a table) or now a file, that nothing refers to: the
        // extractor made it up while the part was raw data, and the new type or the file has no line there (the byte-exact
        // test checks the bytes)
        const retypedRanges: [number, number][] = [];
        for (const g of Object.values(after.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) if (retyped.has(n)) retypedRanges.push([q.start, q.end]);
        const afterFiles = after.files ?? db.files ?? {};
        const referenced = new Set(b.tree.refs.map(r => r.to));
        const { newFiles, dropped, becameFiles } = goneIntoNewFiles([...b.tree.labels.keys()], a.tree.labels, referenced, a.assets, afterFiles, toFiles, partRenames, retypedRanges);
        if (dropped.length) report.info.push(`labels: ${dropped.length} unreferenced generated label(s) inside retyped parts or new files gone: ${sample(dropped)}`);
        const droppedSet = new Set(dropped);
        const lost = [...b.tree.labels.keys()].filter(l => !a.tree.labels.has(l) && !becameFiles.has(l) && !joined.has(l) && !renamedGen(l, a.tree) && !droppedSet.has(l) && !(partRenames.has(l) && a.tree.labels.has(partRenames.get(l)!)));
        if (toFiles.size) report.info.push(`files: ${toFiles.size} part(s) became files, ${[...newFiles].filter(l => a.assets.has(l)).length} found as assets; checked by the byte-exact test`);
        const renamedTo = new Set(partRenames.values());
        const gained = [...a.tree.labels.keys()].filter(l => !b.tree.labels.has(l) && !binarySplits.has(l) && !renamedTo.has(l));
        if (partRenames.size) report.info.push(`labels: ${partRenames.size} renamed part(s) or file(s), their references read with the new name: ${sample([...partRenames].map(([o, n]) => `${o} -> ${n}`))}`);
        const splitSources = new Set([...binarySplits.values(), ...retyped]);
        if (retyped.size && a.failure) report.errors.push('retyped parts need a rebuild to prove the bytes are unchanged');
        if (retyped.size) report.info.push(`retyped: ${retyped.size} part(s), their text changes and is checked by the byte-exact test`);
        if (binarySplits.size && a.failure) report.errors.push('Binary part splits need a rebuild to prove the bytes are unchanged');
        if (binarySplits.size) report.info.push(`binary splits: ${binarySplits.size} new data label(s), checked by the byte-exact test`);
        if (databaseEdited) {
            // types, overrides and copdef change how the code is read: generated labels (ending in their file offset)
            // may come and go, a label with a name of its own may not
            const named = lost.filter(l => !/_[0-9A-F]{6}$/.test(l));
            if (named.length) report.errors.push(`${named.length} named label(s) disappear: ${sample(named)}`);
            report.info.push(`labels: ${lost.length} generated label(s) gone, ${gained.length} new (types, overrides or copdef changed; checked by the byte-exact test)`);
            // a generated label that a cut took away is no matter of the types: say it as without them (dkc-F6)
            for (const e of cutRenamedLabels(lost, after.blocks, b.tree.refs).slice(0, SHOW)) report.warnings.push(e);
        }
        else if (lost.length) {
            report.errors.push(`${lost.length} label(s) disappear: ${sample(lost)}`);
            for (const e of cutRenamedLabels(lost, after.blocks, b.tree.refs).slice(0, SHOW)) report.errors.push(e);
        }
        if (databaseEdited) { /* reported above */ }
        else if (gained.length && labelsMayAppear && retyped.size) report.info.push(`labels: ${gained.length} new label(s) at targets of the retyped parts' pointers, checked by the byte-exact test`);
        else if (gained.length) report.errors.push(`${gained.length} label(s) appear: ${sample(gained)}`);

        const names = new Set<string>([...b.tree.files.keys(), ...a.tree.files.keys()]);
        const none = new Map<string, string>();
        // One entry per label, top-level or sub-label: the lines up to the next label of either kind. Braces are cosmetic
        // (the flat namespace ignores them), and a `split-part` may cut at a sub-label, which then opens a unit of its own.
        const unitOf = new Map<string, string>(); // label (top or sub) -> its unit's top label, in the new tree
        const textOf = (tree: AsmTree) => {
            const m = new Map<string, string>();
            const own = tree === a.tree;
            for (const f of tree.files.values()) for (const u of f.units) {
                let label = u.label;
                if (own) unitOf.set(label, u.label);
                let buf: string[] = [];
                const flush = () => {
                    while (buf.length > 0 && /^[}\]]\s*$/.test(buf[buf.length - 1])) buf.pop();
                    m.set(label, buf.join('\n'));
                };
                canonicalUnitText(u, names, none).split('\n').forEach((line, i) => {
                    if (i === 0 && BARE_HEADER.test(line)) return;
                    const sub = i > 0 ? line.match(SUB_LINE) : null;
                    if (sub) { flush(); label = sub[1]; buf = []; if (own) unitOf.set(label, u.label); return; }
                    buf.push(line);
                });
                flush();
            }
            return m;
        };
        const genKey = (m: Map<string, string>) => labelsMayAppear ? new Map([...m].map(([k, v]) => [k.replace(GEN, 'gen_$1'), v.replace(/\b(?:loc|code|sub)_([0-9A-F]{6})\b/g, 'gen_$1')])) : m;
        // a part that took the generated name of its type (terranigma-R8), or a renamed file (blazer-R4): the old text reads
        // with the new name; so does the new one, whose comments are rewritten only when the spec is written
        const tb = genKey(withRenames(textOf(b.tree), partRenames)), ta = genKey(withRenames(textOf(a.tree), partRenames));
        if (labelsMayAppear) for (const [l, u] of [...unitOf]) unitOf.set(l.replace(GEN, 'gen_$1'), u);
        // A Binary split gives the bytes at the cut a label, so a reference that read `source+N` now reads `name` (or
        // `name+M`): write such references back in the old form before comparing.
        const partStart = partStarts(before, after, db.files);
        const { splitBack, rawAt } = splitBackRules(binarySplits, partStart, l => b.tree.labels.has(l));
        const unsplit = (s: string) => splitBack.reduce((acc, [re, src, delta]) => acc.replace(re, (_m, off) => `${src}+${(delta + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase()}`), s);
        if (splitBack.length) for (const [label, text] of ta) ta.set(label, unsplit(text));
        // a part joined into the one before it: its old name reads as that part plus the distance, as the new text writes
        // it; the byte-exact test, which a join must pass, checks the bytes (brainlord-R4)
        // A joined name that is still a label (the start of a Code part that a reference reaches: blazer-R3) reads as itself
        const joinedGone = new Set([...joined].filter(j => !a.tree.labels.has(j)));
        if (joinedGone.size) report.joinedTargets = joinedTargets(joinedGone, before.blocks, referenced, b.tree.labels, a.tree.labels.keys());
        if (joinedGone.size && exactAfter) { const back = joinBack(joinedGone, partStart, after.blocks, after.files ?? db.files); for (const [label, text] of tb) tb.set(label, back(text)); }
        const { fileOffset, longAddress, nearAddress } = addressing(project.memoryMode);
        const bankSize = 1 << project.bankShift;
        // (a field of the labelled data, `$@03F0C1` = label + 1: a few bytes back)
        // the nearest cut at or before it in the same bank: the new text names that part plus the distance
        const cutsAt = [...rawAt.keys()].filter(o => o >= 0).sort((x, y) => x - y);
        const rawLong = (o: number) => {
            let at = -1;
            for (const c of cutsAt) { if (c > o) break; at = c; }
            if (at < 0 || (at >> project.bankShift) !== (o >> project.bankShift)) return null;
            const [src, d] = rawAt.get(at)!.split('+');
            return `${src}+${(parseInt(d, 16) + o - at).toString(16).toUpperCase()}`;
        };
        // (both sides: the new text may keep a raw address far from the cut)
        if (rawAt.size) for (const m of [tb, ta]) for (const [label, text] of m) m.set(label, text.replace(/\$@([0-9A-F]{6})\b/g, (m, h) => { const o = fileOffset(parseInt(h, 16)); const r = o >= 0 ? rawLong(o) : null; return r ? `$@${r}` : m; }));
        // the same for a raw 2-byte address (`LDA $C800, X` with the data bank set at run time): the bank is not in the
        // text, so it is matched by its offset within a bank, and only when exactly one new label has that offset
        // (the byte-exact test checks the rest)
        if (rawAt.size) {
            const byInBank = new Map<number, string[]>();
            for (const [o, ref] of rawAt) if (o >= 0) byInBank.set(o % bankSize, [...(byInBank.get(o % bankSize) ?? []), ref]);
            for (const [label, text] of tb) tb.set(label, text.replace(/\$([0-9A-F]{4})\b/g, (m, h) => {
                const v = parseInt(h, 16);
                if (v < 0x8000) return m;
                // a field of the labelled data (`$C801` = label + 1): look a few bytes back
                for (let k = 0; k < 4; k++) {
                    const refs = byInBank.get(v % bankSize - k);
                    if (!refs) continue;
                    if (refs.length !== 1) return m;
                    const [src, d] = refs[0].split('+');
                    return `$&${src}+${(parseInt(d, 16) + k).toString(16).toUpperCase()}`;
                }
                return m;
            }));
        }
        // A 2-byte operand that the extractor reads as a reference to a part (`AND #$&bank05_audio+3000`) may read as a
        // number after a cut or a move between blocks, or the other way: compare both sides with references to parts
        // written as the raw address (the byte-exact test checks the bytes).
        // Always for a Binary split; for any other regroup only with `blocks.tolerantReferences`.
        const blockOfPart = (s: Snapshot) => { const m = new Map<string, string>(); for (const g of Object.values(s.blocks)) for (const [bn, blk] of Object.entries(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) m.set(n, bn + ':' + q.start + ':' + q.end); return m; };
        const pb = blockOfPart(before), pa = blockOfPart(after);
        const regrouped = [...pa].some(([n, v]) => pb.has(n) && pb.get(n) !== v) || pa.size !== pb.size;
        if (project.tolerantReferences && regrouped && !exactAfter) report.errors.push('blocks.tolerantReferences compares references by address, so this regroup must keep the byte-exact test passing');
        if (binarySplits.size || (project.tolerantReferences && regrouped)) {
            // 3-byte references too: `$@binary_12C75E+35` before a cut and `$@word_pointers` after it name the same byte
            const raw = (s: string) => s.replace(/\$([&@])([A-Za-z_][A-Za-z0-9_]*)(?:\+([0-9A-F]+))?/g, (m, kind, n, off) => {
                // a part start, or a generated label whose name ends in its file offset (`loc_000194`)
                const at = partStart.get(n) ?? (/_([0-9A-F]{6})$/.test(n) ? parseInt(n.slice(-6), 16) : undefined);
                if (at === undefined) return m;
                const o = at + (off ? parseInt(off, 16) : 0);
                return kind === '@' ? `$@${longAddress(o)}` : `$${nearAddress(o)}`;
            });
            // the RAM/register names (<db>/mnemonics.json) that a block defines depend on what else is in the block: write
            // `$party_record0_name_lo` back as `$0000`
            const value = new Map<string, number>();
            for (const [o, n] of Object.entries(db.mnemonics ?? {})) { const [base, off] = String(n).split(/(?=[+-])/); value.set(base, +o - (off ? parseInt(off, 16) * (off[0] === '-' ? -1 : 1) : 0)); }
            const unname = (s: string) => s.replace(/\$([A-Za-z_][A-Za-z0-9_]*)(?:\+([0-9A-F]+))?/g, (m, n, off) => {
                const v = value.get(n);
                return v === undefined ? m : `$${(v + (off ? parseInt(off, 16) : 0)).toString(16).toUpperCase().padStart(4, '0')}`;
            });
            for (const [label, text] of tb) tb.set(label, unname(raw(text)));
            for (const [label, text] of ta) ta.set(label, unname(raw(text)));
        }
        // a unit that was cut or retyped, or that a new label now cuts (labels: "new"), may read differently in all its labels
        // A part that became a file is a label the extractor may now use for a long address it printed raw before
        // (`$@03D79A` -> `$@title_map_d400+39A`): write long references to parts and files as raw addresses on both sides
        if (toFiles.size) {
            const startOf = new Map<string, number>(partStart);
            for (const s of [before, after]) for (const g of Object.values(s.files ?? {})) for (const sc of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(sc)) if (!startOf.has(n)) startOf.set(n, q.start);
            // a HiROM offset has two spellings ($C1:8000 = $81:8000): bring raw addresses to the canonical one first
            const canonical = (t: string) => project.memoryMode === 'Lo' ? t : t.replace(/\$@([0-9A-F]{6})\b/g, (m, h) => { const o = fileOffset(parseInt(h, 16)); return o < 0 ? m : `$@${longAddress(o)}`; });
            const rawLongRefs = (t: string) => canonical(t).replace(/\$@(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)(?:\+([0-9A-F]+))?/g, (m, n, off) => { const at = startOf.get(n); return at === undefined ? m : `$@${longAddress(at + (off ? parseInt(off, 16) : 0))}`; });
            for (const m of [tb, ta]) for (const [label, text] of m) m.set(label, rawLongRefs(text));
        }
        const changedUnits = new Set<string>([...splitSources].map(l => unitOf.get(l) ?? l));
        // the units after a retyped part's start label up to the next part start are read with the new type too, also
        // those with names of their own (`chest_list_scene_0E` inside `scene_chest_table`): their text changes on purpose,
        // and the byte-exact test checks their bytes
        let insideRetyped = 0;
        // a joined data part whose name stays a label (names/, rs1-R21) is no part start any more: its text now runs on over
        // the joined parts after it that nothing reaches, as the text of the part it was joined into does
        const keptData = new Set<string>();
        for (const g of Object.values(before.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) if (joined.has(n) && q.type !== 'Code' && a.tree.labels.has(n)) keptData.add(n);
        const startsAfter = keptData.size ? new Map([...partStart].filter(([n]) => !keptData.has(n))) : partStart;
        for (const l of unitsInsideRetyped(a.tree, startsAfter, retyped)) if (!changedUnits.has(l)) { changedUnits.add(l); insideRetyped++; }
        if (insideRetyped) report.info.push(`text: ${insideRetyped} label(s) inside the retyped parts read with the new type, checked by the byte-exact test`);
        if (labelsMayAppear && retyped.size) for (const l of gained) changedUnits.add(unitOf.get(l) ?? l);
        // the same by location: a generated label (`name_0E97D8`) inside such a part, found by its file-offset suffix
        const partRanges: [number, number, string][] = [];
        for (const g of Object.values(after.blocks)) for (const blk of Object.values(g as Record<string, any>)) for (const [n, q] of Object.entries<any>(blk.parts)) partRanges.push([q.start, q.end, n]);
        const offsetOf = (l: string) => { const m = l.match(/_([0-9A-F]{6})$/); return m ? parseInt(m[1], 16) : -1; };
        const partAt = (o: number) => partRanges.find(([s, e]) => o >= s && o < e)?.[2];
        const changedParts = new Set<string>(splitSources);
        for (const [name] of binarySplits) changedParts.add(name);
        if (labelsMayAppear && retyped.size) for (const l of gained) { const p = partAt(offsetOf(l)); if (p) changedParts.add(p); }
        // a named label inside such a part (a routine of a part with direct page names) has no offset in its name: take the
        // line-tracking offset of its first line
        const firstOffset = (t: string | undefined) => { const m = t?.match(/\{(\d+)\}/); return m ? parseInt(m[1], 10) : -1; };
        const inChangedPart = (l: string, t?: string) => { const o = offsetOf(l); const p = partAt(o >= 0 ? o : firstOffset(t)); return p !== undefined && changedParts.has(p); };
        const different: string[] = [];
        let firstDiff: string | null = null;
        let compared = 0;
        for (const [label, text] of tb) {
            const other = ta.get(label);
            if (other === undefined || splitSources.has(label) || changedUnits.has(unitOf.get(label) ?? label) || inChangedPart(label, text)) continue;
            compared++;
            if (other !== text) {
                different.push(label);
                if (firstDiff === null) {
                    const x = text.split('\n'), y = other.split('\n');
                    let i = 0;
                    while (i < x.length && i < y.length && x[i] === y[i]) i++;
                    firstDiff = `first difference in ${label}, line ${i + 1}: '${(x[i] ?? '(end)').trim()}' became '${(y[i] ?? '(end)').trim()}'`;
                }
            }
        }
        if (different.length && databaseEdited) report.info.push(`text: ${different.length} label(s) read differently with the new types, overrides or copdef (npm run compare shows them): ${sample(different)}`);
        else if (different.length) report.errors.push(`the text of ${different.length} label(s) changes: ${sample(different)}; ${firstDiff}`);
        report.info.push(`text: ${compared} labels compared, ${compared - different.length} identical; ${b.tree.labels.size} labels before, ${a.tree.labels.size} after`);

        // ---------------------------------------------------------------- includes and qualifiers
        const dangling = new Set<string>();
        for (const f of a.tree.files.values()) for (const inc of f.includes) if (!a.tree.files.has(inc) && !a.assets.has(inc)) dangling.add(`${f.name} -> ${inc}`);
        if (dangling.size) report.errors.push(`${dangling.size} ?INCLUDE target(s) do not exist: ${sample([...dangling])}`);
        const badQualifier = a.tree.refs.filter(r => r.qualifier !== null && r.qualifier !== r.toFile).map(r => `${r.fileName}: ${r.qualifier}.${r.to}`);
        if (badQualifier.length) report.errors.push(`${badQualifier.length} qualified reference(s) name the wrong block: ${sample(badQualifier)}`);
        // the files of files.json after the spec: references to them need no ?INCLUDE (newClosureGaps)
        const fileNames = new Set<string>();
        for (const g of Object.values(after.files ?? db.files ?? {})) for (const sc of Object.values(g as Record<string, any>)) for (const n of Object.keys(sc)) fileNames.add(n);
        const gapsBefore = closureGaps(b.tree, fileNames), gapsAfter = closureGaps(a.tree, fileNames), gapsNew = newClosureGaps(b.tree, a.tree, fileNames);
        if (gapsNew.size) report.errors.push(`?INCLUDE closure: ${gapsAfter.size} file pair(s) reference each other without an ?INCLUDE (${gapsBefore.size} before), new: ${sample([...gapsNew])}`);
        else if (gapsAfter.size > 0) report.warnings.push(`?INCLUDE closure: ${gapsAfter.size} file pair(s) reference each other without an ?INCLUDE (${gapsBefore.size} before, none from a new reference): ${sample([...gapsAfter])}`);
        const incBefore = new Set([...b.tree.files.values()].flatMap(f => f.includes.map(i => `${f.name}>${i}`)));
        const incAfter = new Set([...a.tree.files.values()].flatMap(f => f.includes.map(i => `${f.name}>${i}`)));
        const crossBefore = b.tree.refs.filter(r => r.fileName !== r.toFile).length, crossAfter = a.tree.refs.filter(r => r.fileName !== r.toFile).length;
        report.info.push(`files: ${b.tree.files.size} -> ${a.tree.files.size}; ?INCLUDE lines ${incBefore.size} -> ${incAfter.size}; cross-file references ${crossBefore} -> ${crossAfter} (of ${b.tree.refs.length} -> ${a.tree.refs.length})`);

        // ---------------------------------------------------------------- bank pins for 2-byte references
        const pinBefore = placementOf(before.blocks, project.bankShift), pinAfter = placementOf(after.blocks, project.bankShift);
        const fixed = (m: Map<string, { movable: boolean; bank: number | null }>, file: string) => m.get(file)?.bank ?? null;
        const broken = new Map<string, string>();
        const pinLost = new Map<string, string>();
        let checked = 0;
        // a 2-byte reference whose label also gives its bank to the same routine (`#$&label` with `#$^label`, a long
        // pointer built from one label) moves with its bank: no pin needed, as in audit R-2 (brainlord-R3)
        const withBank = bankPaired(b.tree.refs);
        let paired = 0;
        for (const r of b.tree.refs) {
            if (r.form !== 'short' && r.form !== 'rel') continue;
            if (withBank.has(r)) { paired++; continue; }
            const sf = a.tree.labels.get(r.fromLabel)?.file, tf = a.tree.labels.get(r.to)?.file;
            if (sf === undefined || tf === undefined) continue;
            const s0 = fixed(pinBefore, r.fileName), t0 = fixed(pinBefore, r.toFile);
            const sameBefore = r.fileName === r.toFile || (s0 !== null && s0 === t0);
            if (sameBefore) {
                checked++;
                const sameAfter = sf === tf || (fixed(pinAfter, sf) !== null && fixed(pinAfter, sf) === fixed(pinAfter, tf));
                if (!sameAfter) broken.set(`${r.fromLabel} -> ${r.to}`, `${r.fromLabel} (in ${sf}) -> ${r.to} (in ${tf})`);
            } else if (r.fileName !== r.toFile && t0 !== null) {
                checked++;
                if (fixed(pinAfter, tf) !== t0) pinLost.set(r.to, `${r.to} (in ${tf}, pinned to bank ${t0} before)`);
            }
        }
        if (broken.size) report.errors.push(`${broken.size} 2-byte reference(s) were guaranteed to stay in one bank (same file, or both blocks pinned to the same bank) and no longer are: ${sample([...broken.values()], 4)}`);
        if (pinLost.size) report.errors.push(`${pinLost.size} label(s) that other files reach with a 2-byte reference lose their bank pin: ${sample([...pinLost.values()], 4)}`);
        report.info.push(`banks: ${checked} 2-byte references with a bank guarantee checked, ${broken.size + pinLost.size} broken${paired ? `; ${paired} left out, their routine also loads the bank of the same label` : ''}`);
    } finally {
        // GAIA_BLOCKS_KEEP=1 keeps the scratch extracts, ROMs and the tools' logs (extract.log, rebuild.log, byte-exact.log), to look at what failed
        if (process.env.GAIA_BLOCKS_KEEP) console.log(`  scratch kept: ${scratch}${keptNote}`);
        else try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp dir cleanup is best effort */ }
    }
    return report;
}
