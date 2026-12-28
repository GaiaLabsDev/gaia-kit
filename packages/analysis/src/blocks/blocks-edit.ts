/**
 * Blocks Merge: `npm run blocks`
 *
 * Regroups the code of `<db>/blocks.json` from a JSON spec, so that merging blocks, moving a part, renaming a block and
 * setting `scene` / `group` / `order` / `movable` never needs an ad-hoc script. `blocks.json`, `transforms.json`, the
 * block-note keys under `notes/blockNotes/` and the text that mentions a renamed block change together, all or nothing.
 * Labels, part notes, comments and names are never touched (they are keyed by label or address, which a regroup keeps).
 *
 * Spec: a JSON array of operations, applied in order (each sees the result of the one before). `row` and `note` are
 * free text for the audit trail and ignored.
 *
 *   { "op": "merge", "blocks": ["lib_0100", "lib_0101"], "into": "lib_0100" }
 *       All parts of the listed blocks become one block `into` (one of them, or a new name). Properties (`movable`,
 *       `order`, `scene`) and the group must agree between the blocks, or be set in the op (`movable`, `order`, `scene`,
 *       `group`; `null` removes). Block notes: at most one block may have one, or give `"notes": "join"` to concatenate
 *       them in the listed order. `transforms.json` lists are concatenated. Whole-word mentions of the absorbed block
 *       names in notes/ text, docs/, baserom/ and <db>/*.json are rewritten to `into`, as for a rename.
 *       Not re-appliable (the merged blocks are gone).
 *
 *   { "op": "move-part", "parts": ["code_012345"], "to": "lib_0100" }
 *       Moves parts (by part name) into another block. `"from"` is optional (checked when given). `to` may be a new block:
 *       add `"create": { "group": "library", "scene": "...", "movable": true, "order": -1 }` (group required).
 *       A block cannot be emptied by it (merge it away instead). Re-appliable (a part already in `to` is unchanged).
 *
 *   { "op": "split-part", "part": "HandleIrq", "at": 2612, "name": "DetectHitSourceCollisions", "to": "engine_combat" }
 *       Cuts one part of blocks.json in two at the file offset `at` (the decimal `; {n}` tag of the first instruction of the
 *       second half, strictly inside the part). The first half keeps the name and the old start; the second half is named
 *       `name` (give it the label that the extraction prints at `at`: a different name would lose that label and the text check
 *       fails) and copies the type of the part. `to` (optional) moves the second half into another block, with the rules and the
 *       `create` option of `move-part`. Several cuts of one part are written as several operations, in any order. The tool
 *       cannot see fall-through: the instruction before `at` must end the routine (RTS, RTL, RTI, JMP, BRA, BRL), otherwise the
 *       CPU runs on into whatever the packer puts next. Re-appliable (a part `name` that starts at `at` is unchanged).
 *       Data: when the part is `Binary` (or any type but `Code`, such as a `Word` table), there is no label at `at` yet. The split then creates the label `name` and
 *       shortens the hex text of `part`; both are expected, and the check is that the byte-exact test still passes
 *       (otherwise the split is refused). Use it to carve a data region
 *       out of a raw bank; give the new part a neutral name (`binary_<offset>`) or the region's name.
 *
 *   { "op": "type", "part": "monster_names", "type": "NameString(A)" }
 *   { "op": "type", "part": "event_script_pool", "type": "event_script", "labels": "new" }
 *       `labels: "new"`: the type has pointer operands, so labels may appear (at their targets); none may disappear
 *       Sets the type of one part (a struct, string type or other type that <db>/structs.json, <db>/stringTypes.json or
 *       gaia-core defines; add the struct/string type first). The part's text changes on purpose; the check is that the
 *       byte-exact test still passes and no label appears or disappears. Re-appliable (same type = unchanged).
 *
 *   { "op": "join-parts", "part": "binary_009A07", "with": "code_00A08D", "type": "Code" }
 *       Folds the part `with` (which must start where `part` ends, in the same block) into `part`; `type` is optional.
 *
 *   { "op": "to-file", "part": "title_map", "type": "Tilemap", "group": "system", "scene": "title" }
 *       Turns a Binary part into a files.json file of a type of <db>/fileTypes.json. `with` (optional) names the part right
 *       after it that belongs to the same file. The block keeps its other parts, on both sides of the hole.
 *
 *   { "op": "rename", "block": "lib_0100", "to": "text_renderer" }
 *       Renames a block: blocks.json key, transforms.json key, block-note key, and the whole-word mentions in notes/ text,
 *       docs/, baserom/ and <db>/*.json. If the old name is also a label of the code (a part with the same name as its block),
 *       the text is left alone and a warning says so: rename the label with `npm run names` first (it rewrites the block
 *       key too). A file under baserom/ named after the block must be renamed by hand. Re-appliable.
 *
 *   { "op": "file-tail", "file": "world_map_jelton", "at": 828176, "name": "world_map_unused", "type": "Byte",
 *     "block": "world_map_unused_block", "group": "world_map", "scene": "world_tables" }
 *       Ends a files.json file at `at` and makes the bytes from `at` to its old end a part (`name`, `type`) of a new
 *       block (`block`, in `group`/`scene`). For a file whose format says where it ends (a compressed stream) and that
 *       was cut up to the next known start. The byte-exact test must still pass. Re-appliable.
 *
 *   { "op": "set", "blocks": ["a", "b"], "scene": "engine", "group": "system", "order": 3, "movable": true }
 *       Sets properties on one block (`"block"`) or several (`"blocks"`); `null` removes `scene`, `order` and `base`; `movable: false`
 *       removes the property. `base` (gaia-core): the 2-byte pointers of the block are read as offsets from the block's
 *       first byte minus `base` (a table of offsets relative to some origin: base = block start - origin). `group` moves the block to another top-level key of blocks.json (an unknown group needs
 *       `"createGroup": true`). Re-appliable.
 *   { "op": "set", "blocks": ["field_main_loop"], "direct": 6144 }
 *   { "op": "set", "parts": ["SoundSampleDirUpload"], "direct": 7936, "index": null }
 *       `direct`, `index`, `indexY` (gaia-core): the D register at the start of every routine of the block or part
 *       (<db>/config.json `directPage` when not set), and the base of the slot that X (`index`) or Y (`indexY`, default
 *       `index`) holds for indexed operands below $100. Integers 0-$FFFF, `null` removes. On a block they apply to all
 *       its parts; with `"part"`/`"parts"` (instead of `block`/`blocks`) they are set on those parts of blocks.json and
 *       win over the block's value. Only these three keys can be set on parts. The operands of the routines are then named
 *       after <db>/mnemonics.json (`D_name`, `F_name`), so their text changes on purpose: the check is that the byte-exact
 *       test still passes and no label appears or disappears.
 *
 *   { "op": "types" | "overrides" | "copdef", "set": { ... } }
 *       Change types.json, overrides.json or copdef.json, checked in the same scratch rebuild: src/blocks/database-edit.ts.
 *
 *   { "op": "json", "file": "stringTypes", "path": [...], "set": ... }
 *       A `json` operation (src/json/json-edit.ts), for a region that does not pass yet: checked with the rest of the spec.
 *
 *   { "op": "file", "name": "map_fr35", "end": 973309 }
 *   { "op": "file", "name": "filler_0EB9FD", "group": "unused", "scene": "", "start": 973309, "end": 973312, "type": "Filler" }
 *   { "op": "file", "name": "palette_1B4166", "remove": true }
 *       Edits files.json. An existing file takes the keys given (`start`, `end`, `type`, `compressed`: true or false;
 *       `chain`: the name of a chain of records a loader walks, `upper`: HiROM half of a bank, `split`: true for a HiROM file that
 *       goes on in the same half of the next bank (it covers only the halves of its start), each `null` to remove it;
 *       `sameBank`: a block or file of fixed bank (not movable, or `?BANK`) whose bank the file is placed in;
 *       `view`: how a program shows the file, `{ "codec": "snes-planar", "bpp": 2 }`, false for not at all, null to take that of its type;
 *       `group` and `scene` move it); a new name needs `group`, `start`, `end` and `type` (`scene` defaults to "");
 *       The files of a chain must lie back to back in the order of their start (in HiROM a chain may go on in the same half of the
 *       next bank), share one `upper`, and an `upper` file must start in that half (see chainErrors).
 *       `remove` drops the entry, and its bytes must then belong to something else in the same spec or stay unmapped.
 *       The type must be one of <db>/fileTypes.json, or one an earlier json operation of the spec adds. No two files may overlap, and no file may overlap a part.
 *       The byte-exact test must pass after the change. Re-appliable.
 *
 *   { "op": "add-block", "block": "inventory_spritemap", "group": "system", "scene": "inventory",
 *     "parts": { "inventory_spritemap": { "start": 1081344, "end": 1085191, "type": "&sprite_set" } } }
 *       A new block over bytes that no part and no file covers (`scene`, `movable`, `order` optional; an unknown group needs
 *       `"createGroup": true`). Its labels are new; the byte-exact test must pass after the change. Re-appliable.
 *
 *   { "op": "part", "part": "h_ec11_voice", "end": 326007 }
 *   { "op": "part", "part": "parallax_thinker", "start": 47867, "end": 48638, "type": "thinker-def" }
 *   { "op": "part", "part": "code_04F977", "to": "ec11_voice" }
 *   { "op": "part", "part": "code_0BE8C5", "remove": true }
 *       Edits a part in place: its range (`start`, `end`), its `type`, the block it belongs to (`to`, with `create` as in
 *       move-part for a new block), or drops it (`remove`, alone; an emptied block is removed too). No new overlap with
 *       another part or a file. Generated labels may come and go; the byte-exact test must pass after the change.
 *       Re-appliable.
 *
 * A project whose current blocks do not extract or rebuild (a region being mapped) can still take `types`, `overrides`,
 * `copdef`, `rewrites`, `labels`, `json`, `file`, `add-block`, `part`, `file-tail`, `type`, `split-part` and `move-part` operations: then only the new
 * state is checked, and it must extract, rebuild and pass the byte-exact test. A dry run reports the first error the new state still has, so a spec
 * can be grown until it passes, and applied once.
 *
 * Validation, before anything is written (one error aborts everything):
 *   - structure: no part crosses a bank, no two parts overlap, a non-movable block lies in one bank and every block fits one
 *     bank, block and part names are unique and do not collide with each other or with files.json, identifiers are valid
 *   - the blocks as they would be extracted and rebuilt are compared with the current ones in a scratch folder
 *     (src/blocks/blocks-verify.ts): the text of every label unchanged, no label lost or created, the project still rebuilds
 *     (0 undefined references), `?INCLUDE` closure consistent, 2-byte references keep their bank guarantee
 *   - a new block name is not already a label of the code
 *
 * Flags: `--dry-run` (everything above, nothing written).
 *
 * The operations are in ops-blocks.ts (whole blocks), ops-parts.ts (parts) and ops-files.ts (files.json); the state of a run
 * and the rules they share in blocks-work.ts. This file plans a spec, checks it and writes the result.
 *
 * Workflow:
 *   1. `npm run extract:lt` (the report and later notes work from a fresh tree)
 *   2. write the spec, e.g. plans/extracted-audit/edits/I010_blocks.json
 *   3. `npm run blocks -- <spec.json> --dry-run`, read the report, then without --dry-run
 *   4. `npm run extract:lt`, `npm run rebuild`, `npm run merge -- --check`, `npm run names -- --check`
 */

import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { writeFileAtomic } from '../lib/write-file.ts';
import { join, resolve } from 'node:path';
import { addAliases } from '../lib/aliases.ts';
import { bankFileName, loadJsonFile, serializeJson } from '../lib/notes-common.ts';
import { replaceWords } from '../lib/asm-index.ts';
import { writeErrors } from './rebuild-errors.ts';
import { moduleOf, normalizeBlocks, verifyRegroup } from './blocks-verify.ts';
import { statesOf } from '../audit/override-state.ts';
export { normalizeBlocks };
import { DatabaseEdits } from './database-edit.ts';
import { JsonEdits } from '../json/json-edit.ts';
import { writeCopdef } from '../lib/json-layout.ts';
import { writeDatabase } from '../lib/json-layout.ts';
import type { BlocksFile, Snapshot } from './blocks-verify.ts';
import { renamedReviews } from '../metrics/review.ts';
import { renamedInlineTables } from '../metrics/inline-tables.ts';
import { relPath } from '../project.ts';
import { newAssetPartWarnings, partsOfBlocks } from '../audit/assets.ts';
import type { Project } from '../project.ts';

import { bankOfStart, check, eolOf, groupOf, isSorted, loadNoteBanks, minStart, partOwner, validateStructure, walk, withEol, writeBlocks } from './blocks-work.ts';
import type { BlocksOptions, BlocksResult, Raw, Work } from './blocks-work.ts';
import { opAddBlock, opGeneratedNames, opMerge, opMovePart, opRename, opSet, opType } from './ops-blocks.ts';
import { chainErrors, fileEntries, fileOverlaps, opFile, opFileTail, opToFile, serializeFiles } from './ops-files.ts';
import { opJoinParts, opPart, opSplitPart } from './ops-parts.ts';
export { serializeBlocks, writeBlocks } from './blocks-work.ts';
export type { BlocksOptions, BlocksResult } from './blocks-work.ts';
export { fileRanges, chainErrors, fileOverlaps, serializeFiles } from './ops-files.ts';

// ---------------------------------------------------------------------------------------------------------------- command

/** The state of the project, and the operations of a spec applied to a copy of it in memory (nothing is written). */
export async function planBlocks(project: Project, raw: unknown[], errors: string[], warnings: string[]) {
    // ------------------------------------------------------------------ current state
    const blocksPath = join(project.dbDir, 'blocks.json');
    const blocksText = readFileSync(blocksPath, 'utf-8');
    const blocksEol = eolOf(blocksText);
    const { blocks: current, flat: flatBlocks } = normalizeBlocks(JSON.parse(blocksText) as BlocksFile);
    const knownBlocks = new Set(Object.values(current).flatMap(m => Object.keys(m)));
    if (withEol(writeBlocks(current, flatBlocks, knownBlocks), blocksEol) !== blocksText) warnings.push(`${project.db}/blocks.json is not in the canonical format; the tool will rewrite it in that format (a spec of no operations, [], does only that)`);
    const transformsPath = join(project.dbDir, 'transforms.json');
    const transformsText = existsSync(transformsPath) ? readFileSync(transformsPath, 'utf-8') : '{}';
    const currentTransforms = JSON.parse(transformsText) as Record<string, any>;

    const noteBanks = loadNoteBanks(project, 'blockNotes');
    const noteText = new Map<string, string>();
    const noteBankOf = new Map<string, number>();
    for (const [bank, data] of noteBanks) for (const [k, v] of Object.entries(data)) { noteText.set(k, v); noteBankOf.set(k, bank); }

    const fileNames = new Set<string>();
    const filesJsonPath = join(project.dbDir, 'files.json');
    const filesText = existsSync(filesJsonPath) ? readFileSync(filesJsonPath, 'utf-8') : '{}\n';
    const currentFiles = JSON.parse(filesText) as Record<string, Record<string, Record<string, any>>>;
    for (const scenes of Object.values(currentFiles)) for (const scene of Object.values(scenes)) for (const name of Object.keys(scene)) fileNames.add(name);
    if (existsSync(filesJsonPath) && withEol(serializeFiles(currentFiles, filesText), eolOf(filesText)) !== filesText) warnings.push(`${project.db}/files.json is not in the canonical format (one line per file); the tool will rewrite it in that format (a spec of no operations, [], does only that)`);
    const copdefPath = join(project.dbDir, 'copdef.json');
    if (existsSync(copdefPath)) { const c = readFileSync(copdefPath, 'utf-8'); if (withEol(writeCopdef(JSON.parse(c), c), eolOf(c)) !== c) warnings.push(`${project.db}/copdef.json is not in the canonical format (one line per command); a spec of no operations, [], rewrites it in that format`); }
    const fileTypes = project.fileTypes ?? JSON.parse(readFileSync(join(project.dbDir, 'fileTypes.json'), 'utf-8')) as Record<string, unknown>;
    const db = await project.loadDb();

    const w: Work = {
        blocks: structuredClone(current),
        transforms: structuredClone(currentTransforms),
        notes: new Map(noteText),
        renames: new Map(),
        binarySplits: new Map(),
        retyped: new Set(),
        labelsMayAppear: false,
        touched: new Set(),
        files: structuredClone(currentFiles),
        toFiles: new Set(),
        partNotes: new Map([...loadNoteBanks(project, 'partNotes').values()].flatMap(data => Object.entries(data))),
        movedPartNotes: new Set(),
        joined: new Set(),
        partRenames: new Map(),
        renamedFiles: new Set(),
        sortedGroups: new Set(Object.entries(current).filter(([, m]) => isSorted(m)).map(([g]) => g)),
        database: new DatabaseEdits(project, db),
        json: new JsonEdits(project),
        filesEdited: new Set(),
        addedParts: new Set(),
        partsEdited: new Set(),
        log: [],
        changed: false,
    };

    // ------------------------------------------------------------------ operations
    const renamedBy = new Map<string, { op: number; to: string }>();   // a part or file name an operation of this spec renamed (iog-F4)
    raw.forEach((entry, i) => {
        if (errors.length > 0) return;
        const before = new Map(w.partRenames), errorsBefore = errors.length;
        try { applyOp(entry, i); } finally {
            for (let k = errorsBefore; k < errors.length; k++) errors[k] = withRenameHint(errors[k], renamedBy);
            for (const [o, n] of w.partRenames) if (before.get(o) !== n) renamedBy.set(before.get(o) ?? o, { op: i + 1, to: n });
        }
    });
    function applyOp(entry: unknown, i: number): void {
        const where = `operation #${i + 1}${entry && typeof entry === 'object' && (entry as Raw).row ? ` (${(entry as Raw).row})` : ''}`;
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) { errors.push(`${where}: must be an object`); return; }
        const spec = entry as Raw;
        if (!check(spec, where, errors)) return;
        switch (spec.op) {
            case 'set': opSet(w, spec, where, errors, warnings); break;
            case 'rename': opRename(w, spec, where, errors, fileNames); break;
            case 'merge': opMerge(w, spec, where, errors, warnings, fileNames); break;
            case 'move-part': opMovePart(w, spec, where, errors, warnings, fileNames); break;
            case 'split-part': opSplitPart(w, spec, where, errors, warnings, fileNames); break;
            case 'join-parts': opJoinParts(w, spec, where, errors); break;
            case 'type': opType(w, spec, where, errors); break;
            case 'generated-names': opGeneratedNames(w); break;
            // a file type that an earlier json operation of this spec adds counts
            case 'to-file': opToFile(w, spec, where, errors, fileNames, w.json.current('fileTypes') ?? fileTypes); break;
            case 'file-tail': opFileTail(w, spec, where, errors, fileNames); break;
            case 'types': case 'overrides': case 'copdef': case 'rewrites': case 'labels': w.log.push(...w.database.apply(spec, where, errors)); break;
            case 'json': w.log.push(...w.json.apply(spec, where, errors)); break;
            case 'file': opFile(w, spec, where, errors, fileNames, w.json.current('fileTypes') ?? fileTypes); break;
            case 'add-block': opAddBlock(w, spec, where, errors, fileNames); break;
            case 'part': opPart(w, spec, where, errors, warnings, fileNames); break;
        }
    }
    w.database.finish(errors);
    if (w.database.size) w.changed = true;
    w.json.finish(errors, warnings);
    // a removed part whose first byte is now the first byte of another part or a file: that label takes its references (rs1-R11)
    {
        const starts = new Set<number>();
        for (const g of Object.values(w.blocks)) for (const blk of Object.values(g)) for (const q of Object.values<any>(blk.parts)) starts.add(q.start);
        for (const scenes of Object.values(w.files)) for (const members of Object.values(scenes)) for (const f of Object.values<any>(members)) starts.add(f.start);
        const owners = partOwner(w);
        for (const g of Object.values(current)) for (const blk of Object.values(g)) for (const [n, q] of Object.entries<any>(blk.parts)) {
            if (owners.has(n) || w.joined.has(n) || w.toFiles.has(n) || w.renames.has(n) || w.partRenames.has(n) || !starts.has(q.start)) continue;
            w.joined.add(n);
            w.labelsMayAppear = true;
            w.log.push(`  label    ${n} goes to the part or file that starts at ${q.start} now`);
        }
    }
    if (w.json.size) w.changed = true;
    // a renamed file whose first byte has its old name in names/: that entry would still print the old name (rs1-R19)
    const fileRenames = [...w.partRenames].filter(([, n]) => w.renamedFiles.has(n));
    if (fileRenames.length && existsSync(project.namesDir)) {
        const after = fileEntries(w.files);
        for (const f of readdirSync(project.namesDir).filter(f => f.endsWith('.json'))) {
            const data = loadJsonFile(join(project.namesDir, f)) as Record<string, string>;
            for (const [o, n] of fileRenames) {
                const start = after.get(n)?.[2].start;
                if (start !== undefined && data[start] === o) errors.push(`file '${o}' -> '${n}': names/${f} names its first byte '${o}' (${start}), and would print that name: rename it with names instead ({ "address": ${start}, "old": "${o}", "new": "${n}" }), which renames the file too`);
            }
        }
    }
    console.log(`Blocks: ${raw.length} operation(s)`);
    for (const l of w.log) console.log(l);
    if (errors.length > 0) return null;

    // sorted groups stay sorted (new blocks go to their place by offset); emptied groups disappear
    for (const g of w.touched) {
        if (!(g in w.blocks)) continue;
        if (Object.keys(w.blocks[g]).length === 0) { delete w.blocks[g]; console.log(`  group ${g} is now empty and removed`); continue; }
        if (w.sortedGroups.has(g)) w.blocks[g] = Object.fromEntries(Object.entries<any>(w.blocks[g]).sort((a, b) => minStart(a[1]) - minStart(b[1])));
    }

    return { blocksPath, blocksText, blocksEol, current, flatBlocks, knownBlocks, transformsPath, transformsText, currentTransforms, noteBanks, noteText, noteBankOf, fileNames, filesJsonPath, filesText, currentFiles, db, w };
}

/**
 * The text of each path with the mentions of renamed names rewritten (textMap), into `writes`. A path the spec already
 * writes (files.json after `file` operations, types.json, ...) starts from that planned text, not from the disk: else the
 * rename would drop the earlier operations of the spec (rs1-R19). Returns the paths that change.
 */
export function mentionRewrites(paths: readonly string[], textMap: ReadonlyMap<string, string>, writes: Map<string, string>): string[] {
    const changed: string[] = [];
    const planned = new Map([...writes.keys()].map(k => [resolve(k), k]));
    for (const f of paths) {
        const key = planned.get(resolve(f)) ?? f;
        const text = writes.get(key) ?? readFileSync(f, 'utf-8');
        const out = replaceWords(text, textMap);
        if (out !== text) { writes.set(key, out); changed.push(key); }
    }
    return changed;
}

/**
 * An error that a part or file does not exist, with the operation of the spec that renamed it, and the name it has now
 * (iog-F4): a `type` that gives `code_00BF07` its generated name `thinker_def_00BF07` before a `split-part` of `code_00BF07`.
 */
export function withRenameHint(error: string, renamedBy: ReadonlyMap<string, { op: number; to: string }>): string {
    const m = /\b(part|file) '([^']+)' does not exist/.exec(error);
    if (!m || !renamedBy.has(m[2])) return error;
    const steps: string[] = [];
    let name = m[2];
    for (let hop = renamedBy.get(name); hop !== undefined && steps.length < 16; hop = renamedBy.get(name)) {
        steps.push(`operation #${hop.op} renamed it '${hop.to}'`);
        name = hop.to;
    }
    return `${error}: ${steps.join(', then ')}; use '${name}' after that operation`;
}

/** The renames whose old name a labels.json value can hold: renamed files and renamed generated parts (the labels they start with). */
export function labelRenames(w: Work): Map<string, string> {
    const m = new Map<string, string>();
    for (const [o, n] of w.renames) if (w.renamedFiles.has(n)) m.set(o, n);
    for (const [o, n] of w.partRenames) m.set(o, n);
    return m;
}

/**
 * labels.json values that name a renamed file or part (`&name+N`, `^name`, `*name`) with the new name (terranigma-R18), or
 * null when none does. The written labels.json gets the same text from the mention rewrite of the database folder; this
 * is the module the verification extracts and rebuilds with. rewrites.json holds file offsets only, so no name.
 */
export function renamedLabelValues(labels: Record<string, any>, renames: ReadonlyMap<string, string>): Record<string, any> | null {
    if (renames.size === 0) return null;
    let changed = false;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(labels)) {
        const nv = typeof v === 'string' ? replaceWords(v, renames) : v;
        if (nv !== v) changed = true;
        out[k] = nv;
    }
    return changed ? out : null;
}

/**
 * Puts the name of each joined data part that a reference reaches into names/ at its first byte (in `nameWrites`, from
 * the text planned there or on disk), unless names/ has another name there. A bank file that is not there yet is left
 * to `names`, with a warning. Returns the names kept: name -> offset (rs1-R21).
 */
export function keepJoinedNames(project: Project, targets: ReadonlyMap<string, number>, nameWrites: Map<string, string>, warnings: string[]): Map<string, number> {
    const kept = new Map<string, number>();
    for (const [n, at] of targets) {
        const f = bankFileName(Math.floor(at / 65536));
        const path = join(project.namesDir, f);
        if (!existsSync(path)) { warnings.push(`${n} (${at}): a reference reaches the joined part, but names/${f} does not exist; add the name with names ({ "address": ${at}, "old": null, "new": "${n}" }) before the join`); continue; }
        const data = JSON.parse(nameWrites.get(path) ?? readFileSync(path, 'utf-8')) as Record<string, string>;
        if (data[at] !== undefined && data[at] !== n) continue;
        const had = data[at] === n;
        data[at] = n;
        const sorted = Object.fromEntries(Object.entries(data).sort(([a], [b]) => Number(a) - Number(b)));
        nameWrites.set(path, withEol(serializeJson(sorted), eolOf(readFileSync(path, 'utf-8'))));
        console.log(`  name     ${n} (${at}) ${had ? 'stays' : 'added'} in names/${f}: a reference reaches the joined part, its label keeps the name`);
        kept.set(n, at);
    }
    return kept;
}

/**
 * names/ entries that a join drops: the start of a part joined into the one before it is no longer a label (brainlord-R4).
 * The start of a Code part keeps its name: a reference to it still gets a label inside the routine (blazer-R3).
 */
export function joinedNameStarts(current: BlocksFile, joined: ReadonlySet<string>): Map<number, string> {
    const out = new Map<number, string>();
    for (const g of Object.values(current)) for (const blk of Object.values(g)) for (const [n, q] of Object.entries<any>(blk.parts)) if (joined.has(n) && q.type !== 'Code') out.set(q.start, n);
    return out;
}

export async function applyBlocks(project: Project, specPath: string, options: BlocksOptions = {}): Promise<BlocksResult> {
    const result: BlocksResult = { ok: false, errors: [], warnings: [], filesChanged: [] };
    const errors = result.errors, warnings = result.warnings;

    // ------------------------------------------------------------------ spec
    const specAbs = resolve(specPath);
    if (!existsSync(specAbs)) { errors.push(`spec file not found: ${specPath}`); return report(project, result, options); }
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(specAbs, 'utf-8')); } catch (e) { errors.push(`spec is not valid JSON: ${e}`); return report(project, result, options); }
    if (!Array.isArray(raw)) { errors.push('spec must be a JSON array of operations ({ "op": "merge" | "move-part" | "split-part" | "rename" | "set", ... })'); return report(project, result, options); }

    const plan = await planBlocks(project, raw, errors, warnings);
    if (plan === null) return report(project, result, options);
    const { blocksPath, blocksText, blocksEol, current, flatBlocks, knownBlocks, transformsPath, transformsText, currentTransforms, noteBanks, noteText, noteBankOf, fileNames, filesJsonPath, filesText, currentFiles, db, w } = plan;

    if (!w.changed && raw.length === 0) {
        // a spec of no operations puts blocks.json, files.json and copdef.json into the canonical format: the same JSON, so nothing to verify
        const layout: [string, string, string][] = [[blocksPath, blocksText, withEol(writeBlocks(current, flatBlocks, knownBlocks), blocksEol)]];
        if (existsSync(filesJsonPath)) layout.push([filesJsonPath, filesText, withEol(serializeFiles(currentFiles, filesText), eolOf(filesText))]);
        const copdefPath = join(project.dbDir, 'copdef.json');
        if (existsSync(copdefPath)) { const c = readFileSync(copdefPath, 'utf-8'); layout.push([copdefPath, c, withEol(writeCopdef(JSON.parse(c), c), eolOf(c))]); }
        const changed = layout.filter(([, before, after]) => before !== after);
        if (changed.length > 0) {
            for (const [path, , out] of changed) {
                console.log(`  format   ${relPath(project, path)}: layout only, nothing else changed`);
                if (!options.dryRun) writeFileAtomic(path, out);
                result.filesChanged.push(relPath(project, path));
            }
            result.warnings.length = 0;
            result.ok = true;
            return report(project, result, options);
        }
    }
    if (!w.changed) { console.log('\nNothing to change.'); result.ok = true; return result; }

    // ------------------------------------------------------------------ structure
    const before = new Set(validateStructure(current, fileNames, project.bankShift));
    for (const e of validateStructure(w.blocks, fileNames, project.bankShift)) (before.has(e) ? warnings : errors).push(before.has(e) ? `already so before: ${e}` : e);
    const overlapsBefore = new Set(fileOverlaps(current, currentFiles));
    for (const e of fileOverlaps(w.blocks, w.files)) (overlapsBefore.has(e) ? warnings : errors).push(overlapsBefore.has(e) ? `already so before: ${e}` : e);
    const chainsBefore = new Set(chainErrors(currentFiles, project.bankShift));
    for (const e of chainErrors(w.files, project.bankShift)) (chainsBefore.has(e) ? warnings : errors).push(chainsBefore.has(e) ? `already so before: ${e}` : e);
    for (const key of Object.keys(w.transforms)) {
        if (w.transforms[key]?.length && groupOf(w, key) === null) errors.push(`transforms.json has rules for '${key}', which is not a block`);
    }
    if (errors.length > 0) return report(project, result, options);

    // ------------------------------------------------------------------ block notes: the key follows the block, and lives in the bank of the block's first byte
    const filesAfter = fileEntries(w.files);
    const noteKeyBank = (key: string): number => {
        const g = groupOf(w, key);
        if (g !== null) return bankOfStart(minStart(w.blocks[g][key]));
        const file = filesAfter.get(key);   // a file's block note lives in the bank of its first byte too
        return file ? bankOfStart(file[2].start) : (noteBankOf.get(key) ?? 0);
    };

    // ------------------------------------------------------------------ verification (scratch extract + rebuild, before and after)
    const snap = (blocks: BlocksFile, transforms: Record<string, any>, notes: Map<string, string>, files: Snapshot['files']): Snapshot => ({ blocks, transforms, blockNotes: Object.fromEntries(notes), files });
    const joinedStarts = joinedNameStarts(current, w.joined);
    const nameWrites = new Map<string, string>(), droppedNames = new Set<string>();
    if (joinedStarts.size && existsSync(project.namesDir)) for (const f of readdirSync(project.namesDir).filter(f => f.endsWith('.json'))) {
        const path = join(project.namesDir, f);
        const data = loadJsonFile(path) as Record<string, string>;
        const gone = Object.keys(data).filter(k => joinedStarts.has(+k));
        if (!gone.length) continue;
        for (const k of gone) { console.log(`  name     ${data[k]} (${k}) dropped from names/${f}: the part there was joined or removed`); droppedNames.add(k); delete data[k]; }
        nameWrites.set(path, withEol(serializeJson(data), eolOf(readFileSync(path, 'utf-8'))));
    }
    if (w.joined.size) for (const [, data] of loadNoteBanks(project, 'partNotes')) for (const j of w.joined) if (j in data && !w.partRenames.has(j)) warnings.push(`partNotes has a note for ${j}, which was joined or removed: fold it into the note of the part that holds its bytes now`);
    const moduleAfter = w.json.module(db);
    if (droppedNames.size) (moduleAfter as any).names = Object.fromEntries(Object.entries((db as any).names ?? {}).filter(([k]) => !droppedNames.has(k)));
    const after: Snapshot = { ...snap(w.blocks, w.transforms, w.notes, w.files), types: w.database.after('types'), overrides: w.database.after('overrides'), copdef: w.database.after('copdef'), rewrites: w.database.after('rewrites'), labels: renamedLabelValues(w.database.now('labels'), labelRenames(w)) ?? w.database.after('labels'), module: moduleAfter };
    // a part that the spec names, retypes or adds so that it goes on the asset-parts list of audit --sanity (rs1-F5)
    {
        const structsBefore = ((db as any).structs ?? {}) as Record<string, unknown>;
        warnings.push(...newAssetPartWarnings(partsOfBlocks(current), partsOfBlocks(w.blocks), structsBefore, ((moduleAfter as any).structs ?? structsBefore) as Record<string, unknown>));
    }
    const runVerify = () => verifyRegroup(project, db, snap(current, currentTransforms, noteText, currentFiles), after, w.binarySplits, w.retyped, w.labelsMayAppear, w.toFiles, w.joined, w.database.size > 0 || w.json.size > 0 || w.filesEdited.size > 0 || w.addedParts.size > 0 || w.partsEdited.size > 0, w.partRenames);
    let verify = await runVerify();
    // a joined data part that a reference reaches: the new extract labels its first byte (a typed pointer), so a names/
    // entry with its name keeps the text of the references; checked again with that entry (rs1-R21)
    const kept = keepJoinedNames(project, verify.joinedTargets ?? new Map(), nameWrites, warnings);
    if (kept.size) {
        (moduleAfter as any).names = { ...((moduleAfter as any).names ?? (db as any).names ?? {}), ...Object.fromEntries([...kept].map(([n, at]) => [String(at), n])) };
        verify = await runVerify();
    }
    for (const e of verify.errors) errors.push(e);
    if (verify.rebuildErrors) result.rebuildErrors = verify.rebuildErrors;
    for (const x of verify.warnings) warnings.push(x);
    for (const l of verify.info) console.log(`  verify   ${l}`);
    if (errors.length > 0) return report(project, result, options);

    // an overrides entry the spec sets that changes nothing: a warning, since the verdict holds for the map as it is now
    const setOverrides = w.database.setKeys('overrides').map(Number);
    if (setOverrides.length) {
        const states = statesOf(project, moduleOf(db, after), new Uint8Array(readFileSync(project.romPath())), setOverrides);
        for (const s of states) if (s.verdict !== 'needed') warnings.push(`overrides ${s.at}: ${s.verdict === 'dead' ? 'no instruction is read there, so the entry never acts' : s.verdict === 'redundant' ? 'the state already arrives there with these values on every read; the entry changes nothing (a link may be what is missing: guide 06)' : `only ${Object.keys(s.keep ?? {}).join(', ')} change(s) what is read; the other keys arrive with their values already`}`);
    }

    // a new block name must not be a label (unless the label is the block's own first part, as in meta_tables_008000)
    const oldNames = new Set(Object.values(current).flatMap(m => Object.keys(m)));
    const owners = partOwner(w);
    for (const g of Object.keys(w.blocks)) for (const name of Object.keys(w.blocks[g])) {
        if (!oldNames.has(name) && verify.beforeLabels.has(name) && owners.get(name) !== name) errors.push(`'${name}' is a label of the code; a block of that name shadows it in the assembler`);
    }
    if (errors.length > 0) return report(project, result, options);

    // ------------------------------------------------------------------ plan the writes
    const writes = new Map<string, string>();
    const perFile: Array<[string, number]> = [];
    const rel = (p: string) => relPath(project, p);

    const blocksOut = withEol(writeBlocks(w.blocks, flatBlocks, knownBlocks), blocksEol);
    if (JSON.stringify(w.blocks) !== JSON.stringify(current) && blocksOut !== blocksText) writes.set(blocksPath, blocksOut);
    if (JSON.stringify(w.files) !== JSON.stringify(currentFiles)) writes.set(filesJsonPath, withEol(serializeFiles(w.files, filesText), eolOf(filesText)));
    if (JSON.stringify(w.transforms) !== JSON.stringify(currentTransforms)) writes.set(transformsPath, withEol(writeDatabase('transforms', w.transforms, transformsText), eolOf(transformsText)));
    for (const [p, text] of w.database.writes()) writes.set(p, text);
    for (const [p, , text] of w.json.writes()) writes.set(p, text);
    for (const [p, text] of nameWrites) writes.set(p, text);

    // text that mentions a renamed block (names that are also labels are left alone)
    const textMap = new Map<string, string>();
    for (const [o, n] of w.renames) {
        if (w.renamedFiles.has(n)) { textMap.set(o, n); continue; }   // a renamed file (blazer-R4): its name is recorded, its mentions follow
        if (verify.beforeLabels.has(o) || owners.has(o)) { warnings.push(`'${o}' is also a label of the code: text that mentions it was left unchanged (rename the label with npm run names)`); continue; }
        textMap.set(o, n);
    }

    if (project.aliasesPath !== null) {
        const text = addAliases(project.aliasesPath, textMap);
        if (text !== null) writes.set(project.aliasesPath, text);
    }
    // a generated part name that a type change replaced: its note moves, text that mentions it follows (not an alias: no name of its own)
    for (const [o, n] of w.partRenames) { textMap.delete(o); textMap.set(o, n); }

    // notes/: block-note keys move with the block (and into the bank of its first byte); all three tiers get the text rewrite
    const noteEol = (bank: number, kind: string) => { const p = join(project.notesDir, kind, bankFileName(bank)); return existsSync(p) ? eolOf(readFileSync(p, 'utf-8')) : '\n'; };
    const newBanks = new Map<number, Record<string, string>>();
    for (const [key, text] of w.notes) {
        const bank = noteKeyBank(key);
        const data = newBanks.get(bank) ?? newBanks.set(bank, {}).get(bank)!;
        data[key] = replaceWords(text, textMap);
    }
    for (const bank of new Set([...noteBanks.keys(), ...newBanks.keys()])) {
        const next = newBanks.get(bank) ?? {};
        const prev = noteBanks.get(bank) ?? {};
        if (JSON.stringify(Object.entries(next).sort()) === JSON.stringify(Object.entries(prev).sort())) continue;
        const p = join(project.notesDir, 'blockNotes', bankFileName(bank));
        writes.set(p, withEol(serializeJson(next), noteEol(bank, 'blockNotes')));
        perFile.push([rel(p), Object.keys(next).length]);
    }
    if (textMap.size > 0 || w.movedPartNotes.size > 0) {
        for (const kind of ['partNotes', 'comments']) {
            for (const [bank, data] of loadNoteBanks(project, kind)) {
                let n = 0;
                const out: Record<string, string> = {};
                for (const [k, v] of Object.entries(data)) {
                    if (kind === 'partNotes' && w.movedPartNotes.has(k)) { n++; continue; }
                    const nk = kind === 'partNotes' ? (w.partRenames.get(k) ?? k) : k;
                    const nv = replaceWords(v, textMap);
                    if (nv !== v || nk !== k) n++;
                    out[nk] = nv;
                }
                if (n > 0) {
                    const p = join(project.notesDir, kind, bankFileName(bank));
                    writes.set(p, withEol(serializeJson(out), noteEol(bank, kind)));
                    perFile.push([rel(p), n]);
                }
            }
        }
        const files: string[] = [];
        const skip = (p: string) => resolve(p) === project.namesDir;
        for (const d of project.textDirs) walk(d, files, skip);
        const own = [blocksPath, transformsPath, ...(project.aliasesPath !== null ? [project.aliasesPath] : [])];   // aliases.json holds old names on purpose
        for (const f of mentionRewrites(files.filter(f => !own.some(o => resolve(o) === resolve(f))), textMap, writes)) perFile.push([rel(f), 1]);
        if (existsSync(project.baseromDir)) {
            const stale: string[] = [];
            const all: string[] = [];
            walk(project.baseromDir, all, () => false);
            for (const f of all) if (textMap.has(f.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '').replace(/\.patch$/, ''))) stale.push(rel(f));
            for (const s of stale) warnings.push(`${s} is named after a renamed block: rename the file by hand`);
        }
    }

    const reviews = renamedReviews(project, textMap);
    if (reviews) { writes.set(reviews.path, reviews.text); perFile.push([rel(reviews.path), reviews.count]); }
    const inline = renamedInlineTables(project, textMap);
    if (inline) { writes.set(inline.path, inline.text); perFile.push([rel(inline.path), inline.count]); }

    for (const p of writes.keys()) result.filesChanged.push(rel(p));
    for (const [f, n] of perFile.sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${String(n).padStart(5)} note/text  ${f}`);
    if (errors.length > 0) return report(project, result, options);

    if (!options.dryRun) {
        for (const [p, content] of writes) {
            mkdirSync(join(p, '..'), { recursive: true });
            writeFileAtomic(p, content);
        }
    }
    result.ok = true;
    return report(project, result, options);
}

function report(project: Project, result: BlocksResult, options: BlocksOptions): BlocksResult {
    for (const w of result.warnings) console.warn(`  ! ${w}`);
    if (options.errors) writeErrors(options.errors, result);
    if (result.errors.length > 0) {
        console.error('\nNothing written (fix the errors and re-run).\n\nErrors:');
        for (const e of result.errors) console.error(`  X ${e}`);
        return result;
    }
    if (options.dryRun) console.log(`\n[DRY RUN] ${result.filesChanged.length} file(s) would change; nothing written.`);
    else if (result.filesChanged.length > 0) console.log(`\nWrote ${result.filesChanged.length} file(s): ${result.filesChanged.join(', ')}\n\nNext: ${project.commands.extractTagged}, ${project.commands.rebuild}, npm run merge -- --check${project.regionFlag}, npm run names -- --check${project.regionFlag}.`);
    else console.log('\nNothing to change.');
    return result;
}
