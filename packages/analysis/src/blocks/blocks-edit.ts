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
import { denormalizeBlocks, normalizeBlocks, verifyRegroup } from './blocks-verify.ts';
export { normalizeBlocks };
import { DatabaseEdits, TYPE_NAME } from './database-edit.ts';
import { JsonEdits, JSON_OP_KEYS } from '../json/json-edit.ts';
import { writeCopdef, writeFiles } from '../lib/json-layout.ts';
import type { BlocksFile, Snapshot } from './blocks-verify.ts';
import { renamedReviews } from '../metrics/review.ts';
import { relPath } from '../project.ts';
import type { Project } from '../project.ts';

export interface BlocksOptions { dryRun?: boolean }
export interface BlocksResult { ok: boolean; errors: string[]; warnings: string[]; filesChanged: string[] }

type Raw = Record<string, unknown>;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PATH_PART = /^[A-Za-z0-9_]+$/;
const TEXT_EXT = /\.(asm|md|json|txt|mdc)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'extracted', 'extracted-jp', 'plans', 'temp', 'artifacts', 'rebuilt', 'archived']);
const PROP_ORDER = ['scene', 'movable', 'order', 'base', 'origin', 'direct', 'index', 'indexY', 'postProcess'];
/** gaia-core's direct page settings: D for the direct page operands, and the slot base in X (`index`) or Y (`indexY`). */
const DIRECT_KEYS = ['direct', 'index', 'indexY'];

const ALLOWED: Record<string, string[]> = {
    'merge': ['op', 'blocks', 'into', 'group', 'scene', 'order', 'movable', 'notes', 'createGroup', 'row', 'note'],
    'move-part': ['op', 'part', 'parts', 'from', 'to', 'create', 'row', 'note'],
    'split-part': ['op', 'part', 'at', 'name', 'to', 'create', 'row', 'note'],
    'join-parts': ['op', 'part', 'with', 'type', 'row', 'note'],
    'type': ['op', 'part', 'type', 'labels', 'row', 'note'],
    'rename': ['op', 'block', 'to', 'row', 'note'],
    'to-file': ['op', 'part', 'with', 'type', 'group', 'scene', 'row', 'note'],
    'file-tail': ['op', 'file', 'at', 'name', 'type', 'block', 'group', 'scene', 'createGroup', 'row', 'note'],
    'set': ['op', 'block', 'blocks', 'part', 'parts', 'scene', 'group', 'order', 'movable', 'base', 'origin', 'direct', 'index', 'indexY', 'createGroup', 'row', 'note'],
    'types': ['op', 'set', 'row', 'note'],
    'overrides': ['op', 'set', 'row', 'note'],
    'copdef': ['op', 'set', 'row', 'note'],
    'rewrites': ['op', 'set', 'row', 'note'],
    'json': ['op', ...JSON_OP_KEYS],
    'labels': ['op', 'set', 'row', 'note'],
    'file': ['op', 'name', 'group', 'scene', 'start', 'end', 'type', 'compressed', 'chain', 'upper', 'split', 'sameBank', 'view', 'remove', 'rename', 'row', 'note'],
    'add-block': ['op', 'block', 'group', 'scene', 'movable', 'order', 'parts', 'createGroup', 'row', 'note'],
    'part': ['op', 'part', 'start', 'end', 'type', 'to', 'create', 'remove', 'row', 'note'],
};

interface Work {
    blocks: BlocksFile;
    transforms: Record<string, any>;
    notes: Map<string, string>;
    renames: Map<string, string>;
    /** Labels created by splitting a Binary part: new label -> the part it was cut from. */
    binarySplits: Map<string, string>;
    /** Parts whose type a `type` operation changed. */
    retyped: Set<string>;
    /** A `type` operation said `"labels": "new"`: the new type may create labels (pointer operands), none may disappear. */
    labelsMayAppear: boolean;
    touched: Set<string>;
    /** files.json as it will be written (`to-file` adds entries). */
    files: Record<string, Record<string, Record<string, any>>>;
    /** Parts a `to-file` operation turned into files: their labels become file names. */
    toFiles: Set<string>;
    /** Parts a `join-parts` operation folded into the part before, and removed parts whose start another part or a file now starts at (rs1-R11): their labels may disappear, a reference to them reads as the label that holds their bytes now. */
    joined: Set<string>;
    /** Parts whose generated name a type change replaced (`binary_X` -> `code_X` and back, terranigma-R8): old -> new. */
    partRenames: Map<string, string>;
    /** Files a `file` operation renamed: their new names. */
    renamedFiles: Set<string>;
    sortedGroups: Set<string>;
    /** types, overrides and copdef operations (src/blocks/database-edit.ts) */
    database: DatabaseEdits;
    /** json operations: stringTypes, structs, fileTypes, groups (src/json/json-edit.ts) */
    json: JsonEdits;
    /** Files that a `file` operation added, changed or removed. */
    filesEdited: Set<string>;
    /** Parts that an `add-block` operation created. */
    addedParts: Set<string>;
    /** Parts whose range or type a `part` operation changed, or that it removed. */
    partsEdited: Set<string>;
    log: string[];
    changed: boolean;
}

// ---------------------------------------------------------------------------------------------------------------- helpers

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
const withEol = (text: string, eol: string) => (eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text);
const minStart = (b: any) => Math.min(...Object.values<any>(b.parts).map(p => p.start));
const bankOfStart = (n: number) => Math.floor(n / 65536);

function groupOf(w: Work, block: string): string | null {
    for (const [g, blocks] of Object.entries(w.blocks)) if (block in blocks) return g;
    return null;
}

function partOwner(w: Work): Map<string, string> {
    const m = new Map<string, string>();
    for (const blocks of Object.values(w.blocks)) for (const [name, b] of Object.entries(blocks)) for (const p of Object.keys(b.parts)) m.set(p, name);
    return m;
}

function isSorted(blocks: Record<string, any>): boolean {
    let prev = -1;
    for (const b of Object.values(blocks)) { const s = minStart(b); if (s < prev) return false; prev = s; }
    return true;
}

/** `blocks.json` in the format the project keeps it: 4-space indent, one line per part, block properties before `parts`. */
export function serializeBlocks(blocks: BlocksFile): string {
    const q = JSON.stringify;
    const rank = (k: string) => { const i = PROP_ORDER.indexOf(k); return i < 0 ? PROP_ORDER.length : i; };
    const lines: string[] = ['{'];
    const groups = Object.entries(blocks);
    groups.forEach(([group, members], gi) => {
        lines.push(`    ${q(group)}: {`);
        const entries = Object.entries(members);
        entries.forEach(([name, b], bi) => {
            if (b.parts === undefined) { lines.push(`        ${q(name)}: { ${Object.entries(b).map(([k, v]) => `${q(k)}: ${q(v)}`).join(', ')} }${bi < entries.length - 1 ? ',' : ''}`); return; }
            lines.push(`        ${q(name)}: {`);
            for (const [k, v] of Object.entries(b).filter(([k]) => k !== 'parts').sort((x, y) => rank(x[0]) - rank(y[0]))) lines.push(`            ${q(k)}: ${q(v)},`);
            lines.push('            "parts": {');
            const parts = Object.entries<any>(b.parts);
            parts.forEach(([pn, p], pi) => {
                lines.push(`                ${q(pn)}: { ${Object.entries(p).map(([k, v]) => `${q(k)}: ${q(v)}`).join(', ')} }${pi < parts.length - 1 ? ',' : ''}`);
            });
            lines.push('            }');
            lines.push(`        }${bi < entries.length - 1 ? ',' : ''}`);
        });
        lines.push(`    }${gi < groups.length - 1 ? ',' : ''}`);
    });
    lines.push('}');
    return lines.join('\n') + '\n';
}

/** blocks.json as it will be written, always in the canonical format (iog-R4). */
export function writeBlocks(blocks: BlocksFile, flat: ReadonlyMap<string, string[]>, known: ReadonlySet<string>): string {
    return serializeBlocks(denormalizeBlocks(blocks, flat, known));
}

function walk(dir: string, out: string[], skip: (p: string) => boolean): void {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !skip(p)) walk(p, out, skip); }
        else if (TEXT_EXT.test(e.name)) out.push(p);
    }
}

function loadNoteBanks(project: Project, kind: string): Map<number, Record<string, string>> {
    const dir = join(project.notesDir, kind);
    const out = new Map<number, Record<string, string>>();
    if (!existsSync(dir)) return out;
    for (const f of readdirSync(dir)) {
        const m = f.match(/^bank([0-9A-Fa-f]{2})\.json$/);
        if (m) out.set(parseInt(m[1], 16), loadJsonFile(join(dir, f)));
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------- structure rules

/** Structural rules of blocks.json. Messages are stable so that errors the project already has can be told from new ones. */
function validateStructure(blocks: BlocksFile, fileNames: ReadonlySet<string>, bankShift: number): string[] {
    const bankSize = 1 << bankShift;
    const errors: string[] = [];
    const blockOwner = new Map<string, string>();
    const partOwnerMap = new Map<string, string>();
    const spans: Array<{ start: number; end: number; part: string; block: string }> = [];
    for (const [group, members] of Object.entries(blocks)) {
        if (!PATH_PART.test(group)) errors.push(`group '${group}' is not a valid folder name`);
        for (const [name, b] of Object.entries<any>(members)) {
            if (!IDENT.test(name)) errors.push(`block '${name}' is not a valid identifier`);
            if (blockOwner.has(name)) errors.push(`block '${name}' exists in groups '${blockOwner.get(name)}' and '${group}'`);
            blockOwner.set(name, group);
            if (fileNames.has(name)) errors.push(`block '${name}' has the name of a file in files.json`);
            if (b.scene !== undefined && (typeof b.scene !== 'string' || !PATH_PART.test(b.scene))) errors.push(`block '${name}': scene must be a folder name`);
            if (b.order !== undefined && !Number.isInteger(b.order)) errors.push(`block '${name}': order must be an integer`);
            const parts = Object.entries<any>(b.parts ?? {});
            if (parts.length === 0) { errors.push(`block '${name}' has no parts`); continue; }
            const banks = new Set<number>();
            let bytes = 0;
            for (const [pn, p] of parts) {
                if (!IDENT.test(pn)) errors.push(`part '${pn}' (block '${name}') is not a valid identifier`);
                if (partOwnerMap.has(pn)) errors.push(`part '${pn}' is in blocks '${partOwnerMap.get(pn)}' and '${name}'`);
                partOwnerMap.set(pn, name);
                if (!Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start >= p.end) { errors.push(`part '${pn}' has an invalid range ${p.start}..${p.end}`); continue; }
                if (p.start >> bankShift !== (p.end - 1) >> bankShift) errors.push(`part '${pn}' (${p.start}..${p.end}) crosses a bank boundary`);
                banks.add(p.start >> bankShift);
                bytes += p.end - p.start;
                spans.push({ start: p.start, end: p.end, part: pn, block: name });
            }
            if (b.movable !== true && banks.size > 1) errors.push(`block '${name}' is not movable but its parts lie in ${banks.size} banks (${[...banks].map(x => x.toString(16)).join(', ')})`);
            if (bytes > bankSize) errors.push(`block '${name}' is ${bytes} bytes, more than one bank (${bankSize})`);
        }
    }
    for (const [part, block] of partOwnerMap) {
        const owner = blockOwner.get(part);
        if (owner !== undefined && part !== block) errors.push(`part '${part}' (block '${block}') has the name of the block '${part}'`);
    }
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < spans.length; i++) {
        if (spans[i].start < spans[i - 1].end) errors.push(`parts '${spans[i - 1].part}' (${spans[i - 1].block}) and '${spans[i].part}' (${spans[i].block}) overlap`);
    }
    return errors;
}

// ---------------------------------------------------------------------------------------------------------------- operations

function check(spec: Raw, where: string, errors: string[]): boolean {
    const op = spec.op;
    if (typeof op !== 'string' || !(op in ALLOWED)) { errors.push(`${where}: 'op' must be one of ${Object.keys(ALLOWED).join(', ')}`); return false; }
    for (const k of Object.keys(spec)) if (!ALLOWED[op].includes(k)) { errors.push(`${where}: unknown key '${k}' for '${op}'`); return false; }
    return true;
}

function strList(v: unknown): string[] | null {
    return Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string') ? (v as string[]) : null;
}

function ensureGroup(w: Work, group: string, create: boolean, where: string, errors: string[]): boolean {
    if (typeof group !== 'string' || !PATH_PART.test(group)) { errors.push(`${where}: group '${group}' is not a valid folder name`); return false; }
    if (group in w.blocks) return true;
    if (!create) { errors.push(`${where}: group '${group}' does not exist in blocks.json (add "createGroup": true to create it)`); return false; }
    w.blocks[group] = {};
    w.sortedGroups.add(group);
    w.log.push(`  new group ${group}`);
    return true;
}

function applyProps(target: any, spec: Raw, where: string, errors: string[]): void {
    if ('scene' in spec) {
        const v = spec.scene;
        if (v === null) delete target.scene;
        else if (typeof v === 'string' && PATH_PART.test(v)) target.scene = v;
        else errors.push(`${where}: 'scene' must be a folder name or null`);
    }
    if ('order' in spec) {
        const v = spec.order;
        if (v === null) delete target.order;
        else if (Number.isInteger(v)) target.order = v;
        else errors.push(`${where}: 'order' must be an integer or null`);
    }
    if ('base' in spec) {
        const v = spec.base;
        if (v === null) delete target.base;
        else if (Number.isInteger(v) && (v as number) >= 0) target.base = v;
        else errors.push(`${where}: 'base' must be a non-negative integer or null`);
    }
    if ('origin' in spec) {
        const v = spec.origin;
        if (v === null) delete target.origin;
        else if (typeof v === 'string' && IDENT.test(v)) target.origin = v;
        else errors.push(`${where}: 'origin' must be the name of a file or block, or null`);
    }
    if (target.origin !== undefined && target.base !== undefined) errors.push(`${where}: a block has 'base' or 'origin', not both: set the other to null`);
    for (const k of DIRECT_KEYS) if (k in spec) {
        const v = spec[k];
        if (v === null) delete target[k];
        else if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xFFFF) target[k] = v;
        else errors.push(`${where}: '${k}' must be an integer from 0 to 65535 (0xFFFF) or null`);
    }
    if ('movable' in spec) {
        const v = spec.movable;
        if (v === true) target.movable = true;
        else if (v === false || v === null) delete target.movable;
        else errors.push(`${where}: 'movable' must be true or false`);
    }
}

function opSet(w: Work, spec: Raw, where: string, errors: string[], warnings: string[]): void {
    const given = ['block', 'blocks', 'part', 'parts'].filter(k => spec[k] !== undefined);
    if (given.length !== 1) { errors.push(`${where}: give one of 'block', 'blocks', 'part' or 'parts'`); return; }
    if (given[0].startsWith('part')) { opSetParts(w, spec, where, errors); return; }
    const names = spec.blocks !== undefined ? strList(spec.blocks) : typeof spec.block === 'string' ? [spec.block] : null;
    if (names === null) { errors.push(`${where}: give 'block' (a name) or 'blocks' (a list of names)`); return; }
    if (!['scene', 'group', 'order', 'movable', 'base', 'origin', ...DIRECT_KEYS].some(k => k in spec)) { errors.push(`${where}: nothing to set (scene, group, order, movable, base, origin, direct, index or indexY)`); return; }
    if ('group' in spec && !ensureGroup(w, spec.group as string, spec.createGroup === true, where, errors)) return;
    for (const name of names) {
        const g = groupOf(w, name);
        if (g === null) { errors.push(`${where}: block '${name}' does not exist`); continue; }
        const block = w.blocks[g][name];
        const before = JSON.stringify(block);
        const probe: any = { ...block };
        applyProps(probe, spec, where, errors);
        let newGroup = g;
        if ('group' in spec && spec.group !== g) newGroup = spec.group as string;
        if (JSON.stringify(probe) === before && newGroup === g) { w.log.push(`  =set      ${name} (unchanged)`); continue; }
        if (probe.movable === true && block.movable !== true && w.transforms[name]?.length) warnings.push(`${where}: '${name}' has transforms.json rules`);
        w.blocks[g][name] = probe;
        if (newGroup !== g) {
            delete w.blocks[g][name];
            w.blocks[newGroup][name] = probe;
            w.touched.add(newGroup);
        }
        w.touched.add(g);
        w.changed = true;
        if (DIRECT_KEYS.some(k => JSON.stringify(block[k]) !== JSON.stringify(probe[k]))) markDirect(w, Object.keys(probe.parts));
        const diff = ['scene', 'order', 'movable', 'base', 'origin', ...DIRECT_KEYS].filter(k => JSON.stringify(block[k]) !== JSON.stringify(probe[k])).map(k => `${k} ${block[k] === undefined ? '-' : JSON.stringify(block[k])} -> ${probe[k] === undefined ? '-' : JSON.stringify(probe[k])}`);
        if (newGroup !== g) diff.unshift(`group ${g} -> ${newGroup}`);
        w.log.push(`  set      ${name}: ${diff.join(', ')}`);
    }
}

/** The text of these parts changes with their direct page settings; the rebuild proves the bytes stay the same. */
function markDirect(w: Work, parts: string[]): void {
    for (const p of parts) w.retyped.add(p);
}

/** `set` on parts: only `direct`, `index`, `indexY`. */
function opSetParts(w: Work, spec: Raw, where: string, errors: string[]): void {
    const names = spec.parts !== undefined ? strList(spec.parts) : typeof spec.part === 'string' ? [spec.part] : null;
    if (names === null) { errors.push(`${where}: give 'part' (a name) or 'parts' (a list of names)`); return; }
    const other = ['scene', 'group', 'order', 'movable', 'base', 'origin', 'createGroup'].filter(k => k in spec);
    if (other.length) { errors.push(`${where}: only direct, index and indexY can be set on parts (not ${other.join(', ')})`); return; }
    if (!DIRECT_KEYS.some(k => k in spec)) { errors.push(`${where}: nothing to set (direct, index or indexY)`); return; }
    const owner = partOwner(w);
    for (const name of names) {
        const blockName = owner.get(name);
        if (blockName === undefined) { errors.push(`${where}: part '${name}' does not exist`); continue; }
        const g = groupOf(w, blockName)!;
        const part = w.blocks[g][blockName].parts[name];
        const probe: any = { ...part };
        applyProps(probe, spec, where, errors);
        const diff = DIRECT_KEYS.filter(k => JSON.stringify(part[k]) !== JSON.stringify(probe[k]));
        if (!diff.length) { w.log.push(`  =set      ${blockName}.${name} (unchanged)`); continue; }
        // keep start, end, type first, as the file has them
        const ordered: any = {};
        for (const k of Object.keys(part)) if (!DIRECT_KEYS.includes(k)) ordered[k] = part[k];
        for (const k of DIRECT_KEYS) if (probe[k] !== undefined) ordered[k] = probe[k];
        w.blocks[g][blockName].parts[name] = ordered;
        markDirect(w, [name]);
        w.touched.add(g);
        w.changed = true;
        w.log.push(`  set      ${blockName}.${name}: ${diff.map(k => `${k} ${part[k] === undefined ? '-' : JSON.stringify(part[k])} -> ${probe[k] === undefined ? '-' : JSON.stringify(probe[k])}`).join(', ')}`);
    }
}

function opRename(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const from = spec.block, to = spec.to;
    if (typeof from !== 'string' || typeof to !== 'string') { errors.push(`${where}: 'block' and 'to' must be names`); return; }
    if (!IDENT.test(to)) { errors.push(`${where}: '${to}' is not a valid identifier`); return; }
    const g = groupOf(w, from);
    if (g === null) {
        if (groupOf(w, to) !== null) { w.log.push(`  =rename   ${from} -> ${to} (already done)`); return; }
        errors.push(`${where}: block '${from}' does not exist`); return;
    }
    if (from === to) { errors.push(`${where}: block and 'to' are both '${from}'`); return; }
    if (groupOf(w, to) !== null) { errors.push(`${where}: a block named '${to}' already exists`); return; }
    // a block may take the name of its only part (as gaia-core reads a one-part block written without `parts`)
    const partHolder = partOwner(w).get(to);
    if (partHolder !== undefined && !(partHolder === from && Object.keys(w.blocks[g][from].parts).length === 1)) {
        errors.push(`${where}: '${to}' is already the name of a part${partHolder === from ? ` of '${from}', which has other parts too` : ''}`); return;
    }
    if (fileNames.has(to)) { errors.push(`${where}: '${to}' is the name of a file in files.json`); return; }
    const members = w.blocks[g];
    const rebuilt: Record<string, any> = {};
    for (const [k, v] of Object.entries(members)) rebuilt[k === from ? to : k] = v;
    w.blocks[g] = rebuilt;
    if (w.transforms[from] !== undefined) { w.transforms[to] = w.transforms[from]; delete w.transforms[from]; }
    if (w.notes.has(from)) { w.notes.set(to, w.notes.get(from)!); w.notes.delete(from); }
    recordNameChange(w, from, to);
    w.changed = true;
    w.log.push(`  rename   ${from} -> ${to}`);
}

/** Text that names `from` (a renamed block, or a block a merge absorbed) must name `to`; chains collapse (A -> B, B -> C gives A -> C). */
function recordNameChange(w: Work, from: string, to: string): void {
    for (const [o, n] of w.renames) if (n === from) w.renames.set(o, to);
    w.renames.set(from, to);
    // an `origin` that names the block follows it (terranigma-R10)
    for (const members of Object.values(w.blocks)) for (const b of Object.values(members) as Array<{ origin?: string }>) if (b?.origin === from) b.origin = to;
}

function opMerge(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const names = strList(spec.blocks);
    const into = spec.into;
    if (names === null || names.length < 2 || new Set(names).size !== names.length) { errors.push(`${where}: 'blocks' must list at least two different block names`); return; }
    if (typeof into !== 'string' || !IDENT.test(into)) { errors.push(`${where}: 'into' must be a block name (one of 'blocks' or a new name)`); return; }
    if (spec.notes !== undefined && spec.notes !== 'join') { errors.push(`${where}: 'notes' can only be "join"`); return; }
    const groups = names.map(n => groupOf(w, n));
    const missing = names.filter((_, i) => groups[i] === null);
    if (missing.length) { errors.push(`${where}: block(s) not found: ${missing.join(', ')} (a merge cannot be applied twice)`); return; }
    if (!names.includes(into)) {
        if (groupOf(w, into) !== null) { errors.push(`${where}: a block named '${into}' already exists and is not in 'blocks'`); return; }
        if (partOwner(w).has(into)) { errors.push(`${where}: '${into}' is already the name of a part`); return; }
        if (fileNames.has(into)) { errors.push(`${where}: '${into}' is the name of a file in files.json`); return; }
    }
    const defs = names.map((n, i) => w.blocks[groups[i]!][n]);

    // properties: the blocks agree, or the op decides
    const result: any = {};
    const propKeys = new Set<string>(defs.flatMap(d => Object.keys(d).filter(k => k !== 'parts')));
    for (const key of propKeys) {
        const values = defs.map(d => (d[key] === undefined ? undefined : JSON.stringify(d[key])));
        if (new Set(values).size > 1 && !(key in spec)) {
            errors.push(`${where}: the blocks disagree on '${key}' (${names.map((n, i) => `${n}=${values[i] ?? '-'}`).join(', ')}); set it in the op`);
            continue;
        }
        if (defs[0][key] !== undefined) result[key] = defs[0][key];
        else { const d = defs.find(x => x[key] !== undefined); if (d) result[key] = d[key]; }
    }
    applyProps(result, spec, where, errors);
    let group = groups[0]!;
    if ('group' in spec) {
        if (!ensureGroup(w, spec.group as string, spec.createGroup === true, where, errors)) return;
        group = spec.group as string;
    } else if (new Set(groups).size > 1) {
        errors.push(`${where}: the blocks are in different groups (${[...new Set(groups)].join(', ')}); set 'group' in the op`);
    }
    if (errors.length) return;

    // notes and transforms
    const noted = names.filter(n => w.notes.has(n));
    let note: string | undefined;
    if (noted.length > 1 && spec.notes !== 'join') { errors.push(`${where}: ${noted.length} of the blocks have a block note (${noted.join(', ')}); give "notes": "join" or combine them first with npm run merge`); return; }
    if (noted.length) note = noted.map(n => w.notes.get(n)!).join('\n\n');
    const rules = names.flatMap(n => (Array.isArray(w.transforms[n]) ? w.transforms[n] : []));
    if (rules.length) warnings.push(`${where}: ${rules.length} transforms.json rule(s) of the merged blocks now apply to the whole new block`);

    // apply
    const parts: Record<string, any> = {};
    for (const d of defs) Object.assign(parts, d.parts);
    const sorted = Object.fromEntries(Object.entries(parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
    for (let i = 0; i < names.length; i++) {
        delete w.blocks[groups[i]!][names[i]];
        w.touched.add(groups[i]!);
        delete w.transforms[names[i]];
        w.notes.delete(names[i]);
        if (names[i] !== into) recordNameChange(w, names[i], into);
    }
    w.blocks[group][into] = { ...result, parts: sorted };
    w.touched.add(group);
    if (rules.length) w.transforms[into] = rules;
    if (note !== undefined) w.notes.set(into, note);
    w.changed = true;
    w.log.push(`  merge    ${names.join(' + ')} -> ${into} (${Object.keys(parts).length} parts, group ${group})`);
}

function opMovePart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const parts = spec.parts !== undefined ? strList(spec.parts) : typeof spec.part === 'string' ? [spec.part] : null;
    if ((spec.parts !== undefined) === (spec.part !== undefined) || parts === null) { errors.push(`${where}: give 'part' (a name) or 'parts' (a list of names)`); return; }
    const to = spec.to;
    if (typeof to !== 'string' || !IDENT.test(to)) { errors.push(`${where}: 'to' must be a block name`); return; }
    if (spec.from !== undefined && typeof spec.from !== 'string') { errors.push(`${where}: 'from' must be a block name`); return; }
    const owners = partOwner(w);
    for (const p of parts) if (!owners.has(p)) { errors.push(`${where}: part '${p}' does not exist`); return; }
    if (spec.from !== undefined) for (const p of parts) if (owners.get(p) !== spec.from && owners.get(p) !== to) { errors.push(`${where}: part '${p}' is in '${owners.get(p)}', not in '${spec.from}'`); return; }
    if (parts.every(p => owners.get(p) === to)) { w.log.push(`  =move     ${parts.join(', ')} -> ${to} (already done)`); return; }
    if (parts.some(p => owners.get(p) === to)) { errors.push(`${where}: some of the parts are already in '${to}' and some are not`); return; }

    let dg = groupOf(w, to);
    let created = false;
    if (dg === null) {
        const c = spec.create;
        if (c === undefined || typeof c !== 'object' || c === null || Array.isArray(c)) { errors.push(`${where}: block '${to}' does not exist (add "create": { "group": ... } to make it)`); return; }
        const cr = c as Raw;
        for (const k of Object.keys(cr)) if (!['group', 'scene', 'order', 'movable', 'createGroup'].includes(k)) { errors.push(`${where}: unknown key '${k}' in 'create'`); return; }
        if (typeof cr.group !== 'string') { errors.push(`${where}: 'create' needs a 'group'`); return; }
        // the new block may take the name of the one part it gets
        if ((owners.has(to) && !(parts.length === 1 && parts[0] === to)) || fileNames.has(to)) { errors.push(`${where}: '${to}' is already the name of a part or a file`); return; }
        if (!ensureGroup(w, cr.group, cr.createGroup === true, where, errors)) return;
        const fresh: any = {};
        applyProps(fresh, cr, where, errors);
        if (errors.length) return;
        fresh.parts = {};
        w.blocks[cr.group][to] = fresh;
        dg = cr.group;
        created = true;
    }
    const dest = w.blocks[dg][to];
    const sources = new Map<string, string[]>();
    for (const p of parts) { const s = owners.get(p)!; sources.set(s, [...(sources.get(s) ?? []), p]); }
    for (const [s, moved] of sources) {
        if (moved.length >= Object.keys(w.blocks[groupOf(w, s)!][s].parts).length) {
            errors.push(`${where}: moving ${moved.join(', ')} would leave '${s}' without parts (merge the blocks instead)`);
            if (created) delete w.blocks[dg][to];
            return;
        }
        if (w.transforms[s]?.length) warnings.push(`${where}: '${s}' has transforms.json rules and loses part(s)`);
    }
    if (w.transforms[to]?.length) warnings.push(`${where}: '${to}' has transforms.json rules and gains part(s)`);
    for (const p of parts) {
        const s = owners.get(p)!;
        const sg = groupOf(w, s)!;
        dest.parts[p] = w.blocks[sg][s].parts[p];
        delete w.blocks[sg][s].parts[p];
        w.touched.add(sg);
    }
    dest.parts = Object.fromEntries(Object.entries<any>(dest.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
    w.touched.add(dg);
    w.changed = true;
    w.log.push(`  move     ${parts.join(', ')} -> ${to}${created ? ' (new block)' : ''} from ${[...sources.keys()].join(', ')}`);
}

function opType(w: Work, spec: Raw, where: string, errors: string[]): void {
    const part = spec.part, type = spec.type;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof type !== 'string' || !TYPE_NAME.test(type)) { errors.push(`${where}: 'type' must be a type name`); return; }
    const owner = partOwner(w).get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    const group = groupOf(w, owner)!;
    const p = w.blocks[group][owner].parts[part];
    if (p.type === type) { if (!renameGenerated(w, group, owner, part)) w.log.push(`  =type     ${part} ${type} (already)`); return; }
    w.log.push(`  type     ${part} ${p.type} -> ${type}`);
    if (spec.labels !== undefined && spec.labels !== 'new') { errors.push(`${where}: 'labels' must be "new"`); return; }
    p.type = type;
    w.retyped.add(part);
    if (spec.labels === 'new') w.labelsMayAppear = true;
    w.touched.add(group);
    w.changed = true;
    const renamed = renameGenerated(w, group, owner, part);
    if (renamed) w.retyped.add(renamed);
}

/**
 * A part named `binary_X` that is Code, or `code_X` / `loc_X` that is Binary, X its start, takes the generated name of its type
 * (terranigma-R8). Its references, its part note and the text that mentions it follow; a name of its own (names/) stays. Returns the new name.
 */
function renameGenerated(w: Work, group: string, owner: string, part: string): string | undefined {
    const block = w.blocks[group][owner], p = block.parts[part];
    const m = /^(binary|code|loc)_([0-9A-F]{6})$/.exec(part);
    if (!m || parseInt(m[2], 16) !== p.start) return undefined;
    const prefix = p.type === 'Code' ? 'code' : p.type === 'Binary' ? 'binary' : undefined;
    if (prefix === undefined || (prefix === 'code') === (m[1] !== 'binary')) return undefined;
    const to = `${prefix}_${m[2]}`;
    if (partOwner(w).has(to) || groupOf(w, to) !== null || Object.values(w.files).some(s => Object.values(s).some(f => to in f))) { w.log.push(`  =name    ${part} keeps its name: ${to} is taken`); return undefined; }
    block.parts = Object.fromEntries(Object.entries(block.parts).map(([k, v]) => [k === part ? to : k, v]));
    if (owner === part && Object.keys(block.parts).length === 1) { w.blocks[group] = Object.fromEntries(Object.entries(w.blocks[group]).map(([k, v]) => [k === owner ? to : k, v])); recordNameChange(w, owner, to); }
    let first = part;
    for (const [o, n] of w.partRenames) if (n === part) first = o;
    w.partRenames.delete(part);
    w.partRenames.set(first, to);
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  name     ${part} -> ${to} (the generated name of a ${p.type} part)`);
    return to;
}

/** Takes a Binary part out of its block for a file. The block keeps the parts on both sides of the hole: gaia-core places
 *  each run of adjacent parts at its original place in the byte-exact test, and the normal build packs them together. */
function takePart(w: Work, part: string, where: string, errors: string[]): { start: number; end: number; group: string } | null {
    const owner = partOwner(w).get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return null; }
    const g = groupOf(w, owner)!;
    const block = w.blocks[g][owner];
    const p = block.parts[part];
    if (p.type !== 'Binary') { errors.push(`${where}: part '${part}' is ${p.type}; only a Binary part becomes a file`); return null; }
    delete block.parts[part];
    if (Object.keys(block.parts).length === 0) { delete w.blocks[g][owner]; w.log.push(`  block    ${owner} is now empty and removed`); }
    w.touched.add(g);
    return { start: p.start, end: p.end, group: g };
}

function opToFile(w: Work, spec: Raw, where: string, errors: string[], fileNames: Set<string>, fileTypes: Record<string, unknown>): void {
    const part = spec.part, type = spec.type;
    const group = (spec.group ?? 'system') as string, scene = (spec.scene ?? '') as string;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof type !== 'string' || !(type in fileTypes)) { errors.push(`${where}: 'type' must be a file type of <db>/fileTypes.json, or one that an earlier json operation adds`); return; }
    if (typeof group !== 'string' || !PATH_PART.test(group) || typeof scene !== 'string' || (scene !== '' && !PATH_PART.test(scene))) { errors.push(`${where}: 'group'/'scene' must be folder names`); return; }
    const existing = Object.values(w.files).flatMap(g => Object.values(g)).find(s => part in s);
    if (existing) {
        if (existing[part].type === type) { w.log.push(`  =to-file  ${part} ${type} (already)`); return; }
        errors.push(`${where}: '${part}' is already a file of type ${existing[part].type}`); return;
    }
    const p = takePart(w, part, where, errors);
    if (!p) return;
    // `with`: the part right after it in the next bank (a file the ROM lays across a bank boundary)
    let end = p.end, crossPage = false;
    if (spec.with !== undefined) {
        if (typeof spec.with !== 'string') { errors.push(`${where}: 'with' must be a part name`); return; }
        const owner2 = partOwner(w).get(spec.with);
        if (owner2 === undefined) { errors.push(`${where}: part '${spec.with}' does not exist`); return; }
        const q2 = w.blocks[groupOf(w, owner2)!][owner2].parts[spec.with];
        if (q2.start !== p.end) { errors.push(`${where}: '${spec.with}' (${q2.start}) does not start where '${part}' ends (${p.end})`); return; }
        const q = takePart(w, spec.with, where, errors);
        if (!q) return;
        end = q.end; crossPage = (p.start >> 15) !== ((end - 1) >> 15);
        w.joined.add(spec.with);
    }
    ((w.files[group] ??= {})[scene] ??= {})[part] = { start: p.start, end, type, ...(crossPage ? { crossPage: true } : {}) };
    fileNames.add(part);
    w.toFiles.add(part);
    w.log.push(`  to-file  ${part} (${p.start}..${end}) -> files.json ${group}/${scene || '-'} ${type}${crossPage ? ' crossPage' : ''}`);
    const dropped = w.database.dropTypes(p.start, end);
    if (dropped) w.log.push(`  types    ${dropped} entr${dropped === 1 ? 'y' : 'ies'} inside ${part} removed: a file has no labels`);
    w.changed = true;
}

function opFileTail(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const { file, at, name, type, block } = spec as Record<string, any>;
    const group = spec.group as string, scene = (spec.scene ?? null) as string | null;
    if (typeof file !== 'string') { errors.push(`${where}: 'file' must be a file name of files.json`); return; }
    if (typeof at !== 'number' || !Number.isInteger(at)) { errors.push(`${where}: 'at' must be an integer file offset`); return; }
    if (typeof name !== 'string' || !IDENT.test(name) || typeof block !== 'string' || !IDENT.test(block)) { errors.push(`${where}: 'name' and 'block' must be valid identifiers`); return; }
    if (typeof type !== 'string') { errors.push(`${where}: 'type' must be a part type`); return; }
    if (typeof group !== 'string') { errors.push(`${where}: 'group' must be a group of blocks.json`); return; }
    const entry = Object.values(w.files).flatMap(g => Object.values(g)).find(sc => file in sc)?.[file];
    if (!entry) { errors.push(`${where}: file '${file}' does not exist`); return; }
    const owner = partOwner(w).get(name);
    if (owner !== undefined) {
        const q = w.blocks[groupOf(w, owner)!][owner].parts[name];
        if (owner === block && q.start === at && entry.end === at) { w.log.push(`  =file-tail ${file} at ${at} (already done)`); return; }
        errors.push(`${where}: '${name}' is already a part`); return;
    }
    if (!(at > entry.start && at < entry.end)) { errors.push(`${where}: 'at' (${at}) must lie strictly inside file '${file}' (${entry.start}..${entry.end})`); return; }
    if (groupOf(w, block) !== null || fileNames.has(block) || fileNames.has(name)) { errors.push(`${where}: '${block}' or '${name}' is already a block or file name`); return; }
    if (!ensureGroup(w, group, spec.createGroup === true, where, errors)) return;
    w.blocks[group][block] = { ...(scene ? { scene } : {}), parts: { [name]: { start: at, end: entry.end, type } } };
    w.log.push(`  file-tail ${file} (${entry.start}..${at}) + ${name} (${at}..${entry.end}) in new block ${group}/${block}`);
    entry.end = at;
    w.binarySplits.set(name, file);
    w.touched.add(group);
    w.changed = true;
}

function opSplitPart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const part = spec.part, name = spec.name, at = spec.at;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    if (typeof name !== 'string' || !IDENT.test(name)) { errors.push(`${where}: 'name' must be a valid identifier (the label at 'at')`); return; }
    if (typeof at !== 'number' || !Number.isInteger(at)) { errors.push(`${where}: 'at' must be an integer file offset`); return; }
    if (spec.create !== undefined && spec.to === undefined) { errors.push(`${where}: 'create' needs 'to'`); return; }
    if (spec.to !== undefined && (typeof spec.to !== 'string' || !IDENT.test(spec.to))) { errors.push(`${where}: 'to' must be a block name`); return; }
    const owners = partOwner(w);
    const owner = owners.get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    const group = groupOf(w, owner)!;
    const block = w.blocks[group][owner];
    const p = block.parts[part];
    // an offset in the name that is not 'at' is a slip, such as hex 0ECCD5 for 970005 (0ECD15): it may be another label (terranigma-R5)
    const named = /^[a-z][a-z0-9_]*_([0-9A-F]{6})$/.exec(name);
    if (named && parseInt(named[1], 16) !== at) warnings.push(`${where}: '${name}' names offset ${named[1]} (${parseInt(named[1], 16)}), but 'at' is ${at} (${at.toString(16).toUpperCase().padStart(6, '0')}): check both`);
    const existing = owners.get(name);
    if (existing !== undefined) {
        const q = w.blocks[groupOf(w, existing)!][existing].parts[name];
        if (q.start === at && p.end === at) w.log.push(`  =split    ${part} at ${at} -> ${name} (already done)`);
        else { errors.push(`${where}: '${name}' is already a part (${q.start}..${q.end}) and does not start at ${at}`); return; }
    } else {
        if (groupOf(w, name) !== null) { errors.push(`${where}: '${name}' is already the name of a block`); return; }
        if (fileNames.has(name)) { errors.push(`${where}: '${name}' is the name of a file in files.json`); return; }
        if (!(at > p.start && at < p.end)) { errors.push(`${where}: 'at' (${at}) must lie strictly inside part '${part}' (${p.start}..${p.end})`); return; }
        const second = { ...p, start: at };
        p.end = at;
        block.parts[name] = second;
        if (p.type !== 'Code') w.binarySplits.set(name, part);
        block.parts = Object.fromEntries(Object.entries<any>(block.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
        if (w.transforms[owner]?.length) warnings.push(`${where}: '${owner}' has transforms.json rules and now has one more part`);
        w.touched.add(group);
        w.changed = true;
        w.log.push(`  split    ${part} (${p.start}..${at}) + ${name} (${at}..${second.end}) in ${owner}`);
    }
    if (spec.to !== undefined) opMovePart(w, { op: 'move-part', part: name, to: spec.to, ...(spec.create !== undefined ? { create: spec.create } : {}) }, where, errors, warnings, fileNames);
}

/**
 *   { "op": "join-parts", "part": "binary_009A07", "with": "code_00A08D", "type": "Code" }
 *       Folds the part `with` (which must start where `part` ends, in the same block) into `part`, and optionally retypes
 *       the result. For a cut in the wrong place (an instruction that runs over the end of a part). The label of `with`
 *       may disappear; the check is that the byte-exact test still passes. Not re-appliable.
 */
function opJoinParts(w: Work, spec: Raw, where: string, errors: string[]): void {
    const part = spec.part, other = spec.with;
    if (typeof part !== 'string' || typeof other !== 'string') { errors.push(`${where}: 'part' and 'with' must be part names`); return; }
    const owners = partOwner(w);
    const owner = owners.get(part);
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    if (owners.get(other) !== owner) { errors.push(`${where}: '${other}' is not a part of block '${owner}'`); return; }
    const group = groupOf(w, owner)!;
    const block = w.blocks[group][owner];
    const p = block.parts[part], q = block.parts[other];
    if (q.start !== p.end) { errors.push(`${where}: '${other}' (${q.start}) does not start where '${part}' ends (${p.end})`); return; }
    p.end = q.end;
    delete block.parts[other];
    if (typeof spec.type === 'string') p.type = spec.type;
    w.retyped.add(part);
    w.joined.add(other);
    w.labelsMayAppear = true;
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  join     ${part} + ${other} -> ${part} (${p.start}..${p.end}) ${p.type}`);
}

/** Every files.json entry: name -> [group, scene, entry]. */
function fileEntries(files: Work['files']): Map<string, [string, string, Record<string, any>]> {
    const m = new Map<string, [string, string, Record<string, any>]>();
    for (const [g, scenes] of Object.entries(files)) for (const [sc, members] of Object.entries(scenes)) for (const [n, e] of Object.entries(members)) m.set(n, [g, sc, e]);
    return m;
}

function opFile(w: Work, spec: Raw, where: string, errors: string[], fileNames: Set<string>, fileTypes: Record<string, unknown>): void {
    const name = spec.name;
    if (typeof name !== 'string' || !IDENT.test(name)) { errors.push(`${where}: 'name' must be a valid identifier`); return; }
    for (const k of ['start', 'end']) if (k in spec && (!Number.isInteger(spec[k]) || (spec[k] as number) < 0)) { errors.push(`${where}: '${k}' must be a non-negative integer file offset`); return; }
    if ('type' in spec && (typeof spec.type !== 'string' || !(spec.type in fileTypes))) { errors.push(`${where}: 'type' must be a file type of <db>/fileTypes.json, or one that an earlier json operation adds`); return; }
    if ('compressed' in spec && typeof spec.compressed !== 'boolean') { errors.push(`${where}: 'compressed' must be true or false`); return; }
    if ('chain' in spec && spec.chain !== null && (typeof spec.chain !== 'string' || !IDENT.test(spec.chain))) { errors.push(`${where}: 'chain' must be a name (an identifier) or null`); return; }
    if ('upper' in spec && spec.upper !== null && typeof spec.upper !== 'boolean') { errors.push(`${where}: 'upper' must be true, false or null`); return; }
    if ('split' in spec && spec.split !== null && spec.split !== true) { errors.push(`${where}: 'split' must be true or null`); return; }
    if ('sameBank' in spec && spec.sameBank !== null && (typeof spec.sameBank !== 'string' || !IDENT.test(spec.sameBank))) { errors.push(`${where}: 'sameBank' must be the name of a block or file, or null`); return; }
    if ('view' in spec && spec.view !== null && spec.view !== false && typeof (spec.view as Raw | undefined)?.codec !== 'string') { errors.push(`${where}: 'view' must be { "codec": "<name>", ... }, false or null`); return; }
    if ('group' in spec && (typeof spec.group !== 'string' || !PATH_PART.test(spec.group))) { errors.push(`${where}: 'group' must be a folder name`); return; }
    if ('scene' in spec && (typeof spec.scene !== 'string' || (spec.scene !== '' && !PATH_PART.test(spec.scene)))) { errors.push(`${where}: 'scene' must be a folder name or ""`); return; }
    const found = fileEntries(w.files).get(name);
    if (spec.rename !== undefined) {
        // a new name for a file (blazer-R4): its entry keeps its place; its block note, the text that mentions it and the references follow
        const to = spec.rename;
        if (typeof to !== 'string' || !IDENT.test(to) || Object.keys(spec).some(k => !['op', 'name', 'rename', 'row', 'note'].includes(k))) { errors.push(`${where}: 'rename' must be a valid identifier and comes alone`); return; }
        if (!found) {
            if (fileEntries(w.files).has(to)) { w.log.push(`  =file     ${name} -> ${to} (already done)`); return; }
            errors.push(`${where}: file '${name}' does not exist`); return;
        }
        if (to === name) { w.log.push(`  =file     ${name} (already so)`); return; }
        if (fileNames.has(to) || groupOf(w, to) !== null || partOwner(w).has(to)) { errors.push(`${where}: '${to}' is already the name of a file, block or part`); return; }
        const [g, sc] = found;
        w.files[g][sc] = Object.fromEntries(Object.entries(w.files[g][sc]).map(([k, v]) => [k === name ? to : k, v]));
        fileNames.delete(name); fileNames.add(to);
        if (w.notes.has(name)) { w.notes.set(to, w.notes.get(name)!); w.notes.delete(name); }
        let first = name;
        for (const [o, n] of w.partRenames) if (n === name) first = o;
        w.partRenames.delete(name);
        w.partRenames.set(first, to);
        w.renamedFiles.add(to);
        recordNameChange(w, name, to);
        w.changed = true;
        w.log.push(`  file     ${name} -> ${to}`);
        return;
    }
    if (spec.remove !== undefined) {
        if (spec.remove !== true || Object.keys(spec).some(k => !['op', 'name', 'remove', 'row', 'note'].includes(k))) { errors.push(`${where}: 'remove' must be true and comes alone`); return; }
        if (!found) { w.log.push(`  =file     ${name} (already absent)`); return; }
        const [g, sc] = found;
        delete w.files[g][sc][name];
        if (Object.keys(w.files[g][sc]).length === 0) delete w.files[g][sc];
        if (Object.keys(w.files[g]).length === 0) delete w.files[g];
        fileNames.delete(name);
        w.filesEdited.add(name);
        w.changed = true;
        w.log.push(`  file     ${name} removed (${found[2].start}..${found[2].end} ${found[2].type})`);
        return;
    }
    if (!found) {
        for (const k of ['group', 'start', 'end', 'type']) if (!(k in spec)) { errors.push(`${where}: new file '${name}' needs '${k}'`); return; }
        if (groupOf(w, name) !== null || partOwner(w).has(name)) { errors.push(`${where}: '${name}' is already a block or part name`); return; }
        const entry: Record<string, any> = { start: spec.start, end: spec.end, type: spec.type, ...(spec.compressed === true ? { compressed: true } : {}), ...(typeof spec.upper === 'boolean' ? { upper: spec.upper } : {}), ...(spec.split === true ? { split: true } : {}), ...(typeof spec.chain === 'string' ? { chain: spec.chain } : {}), ...(typeof spec.sameBank === 'string' ? { sameBank: spec.sameBank } : {}), ...('view' in spec && spec.view !== null ? { view: spec.view } : {}) };
        if (entry.start >= entry.end) { errors.push(`${where}: 'start' must be below 'end'`); return; }
        ((w.files[spec.group as string] ??= {})[(spec.scene ?? '') as string] ??= {})[name] = entry;
        fileNames.add(name);
        w.filesEdited.add(name);
        w.changed = true;
        w.log.push(`  file     ${name} added (${entry.start}..${entry.end} ${entry.type}${entry.compressed ? ' compressed' : ''}) in ${spec.group}/${spec.scene || '-'}`);
        return;
    }
    const [g, sc, entry] = found;
    const old = JSON.stringify(entry);
    const next: Record<string, any> = { ...entry };
    for (const k of ['start', 'end', 'type']) if (k in spec) next[k] = spec[k];
    if (spec.compressed === true) next.compressed = true; else if (spec.compressed === false) delete next.compressed;
    for (const k of ['upper', 'split', 'chain', 'sameBank', 'view']) if (k in spec) { if (spec[k] === null) delete next[k]; else next[k] = spec[k]; }
    if (next.start >= next.end) { errors.push(`${where}: 'start' must be below 'end'`); return; }
    const ng = (spec.group ?? g) as string, nsc = (spec.scene ?? sc) as string;
    if (JSON.stringify(next) === old && ng === g && nsc === sc) { w.log.push(`  =file     ${name} (already so)`); return; }
    // the entry keeps its place among its neighbours, and its keys their order
    if (ng === g && nsc === sc) w.files[g][sc] = Object.fromEntries(Object.entries(w.files[g][sc]).map(([k, v]) => [k, k === name ? next : v]));
    else {
        delete w.files[g][sc][name];
        if (Object.keys(w.files[g][sc]).length === 0) delete w.files[g][sc];
        if (Object.keys(w.files[g]).length === 0) delete w.files[g];
        ((w.files[ng] ??= {})[nsc] ??= {})[name] = next;
    }
    w.filesEdited.add(name);
    w.changed = true;
    const extra = (e: Record<string, any>) => `${e.compressed ? ' compressed' : ''}${e.chain !== undefined ? ` chain ${e.chain}` : ''}${e.upper !== undefined ? ` upper ${e.upper}` : ''}${e.split ? ' split' : ''}${e.sameBank !== undefined ? ` sameBank ${e.sameBank}` : ''}${e.view !== undefined ? ` view ${JSON.stringify(e.view)}` : ''}`;
    w.log.push(`  file     ${name} ${entry.start}..${entry.end} ${entry.type}${extra(entry)} -> ${next.start}..${next.end} ${next.type}${extra(next)}${ng !== g || nsc !== sc ? ` in ${ng}/${nsc || '-'}` : ''}`);
}

function opAddBlock(w: Work, spec: Raw, where: string, errors: string[], fileNames: ReadonlySet<string>): void {
    const block = spec.block, group = spec.group, parts = spec.parts;
    if (typeof block !== 'string' || !IDENT.test(block)) { errors.push(`${where}: 'block' must be a valid identifier`); return; }
    if (typeof group !== 'string') { errors.push(`${where}: 'group' must be a group of blocks.json`); return; }
    if (parts === null || typeof parts !== 'object' || Array.isArray(parts) || Object.keys(parts).length === 0) { errors.push(`${where}: 'parts' must be an object of one or more parts`); return; }
    const owners = partOwner(w);
    const existing = groupOf(w, block);
    if (existing !== null) {
        const have = w.blocks[existing][block].parts;
        if (JSON.stringify(have) === JSON.stringify(parts)) { w.log.push(`  =add-block ${block} (already)`); return; }
        errors.push(`${where}: block '${block}' already exists`); return;
    }
    if (fileNames.has(block) || owners.has(block) && !(block in (parts as Raw))) { errors.push(`${where}: '${block}' is already a part or file name`); return; }
    const out: Record<string, any> = {};
    for (const [pn, p] of Object.entries(parts as Record<string, any>)) {
        if (!IDENT.test(pn)) { errors.push(`${where}: part '${pn}' is not a valid identifier`); return; }
        if (owners.has(pn) || fileNames.has(pn) || groupOf(w, pn) !== null && pn !== block) { errors.push(`${where}: '${pn}' is already a block, part or file name`); return; }
        if (p === null || typeof p !== 'object' || !Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start >= p.end || typeof p.type !== 'string') { errors.push(`${where}: part '${pn}' needs integer 'start' < 'end' and a 'type'`); return; }
        if (Object.keys(p).some(k => !['start', 'end', 'type', 'order', ...DIRECT_KEYS].includes(k))) { errors.push(`${where}: part '${pn}' takes only start, end, type, order, ${DIRECT_KEYS.join(', ')}`); return; }
        out[pn] = { ...p };
    }
    if (!ensureGroup(w, group, spec.createGroup === true, where, errors)) return;
    const b: Record<string, any> = { parts: out };
    applyProps(b, spec, where, errors);
    w.blocks[group][block] = b;
    for (const pn of Object.keys(out)) w.addedParts.add(pn);
    w.touched.add(group);
    w.changed = true;
    w.log.push(`  add-block ${group}/${block}: ${Object.entries(out).map(([n, p]) => `${n} (${p.start}..${p.end} ${p.type})`).join(', ')}`);
}

function opPart(w: Work, spec: Raw, where: string, errors: string[], warnings: string[], fileNames: ReadonlySet<string>): void {
    const part = spec.part;
    if (typeof part !== 'string') { errors.push(`${where}: 'part' must be a part name`); return; }
    for (const k of ['start', 'end']) if (k in spec && (!Number.isInteger(spec[k]) || (spec[k] as number) < 0)) { errors.push(`${where}: '${k}' must be a non-negative integer file offset`); return; }
    if ('type' in spec && (typeof spec.type !== 'string' || !TYPE_NAME.test(spec.type))) { errors.push(`${where}: 'type' must be a type name`); return; }
    if (spec.create !== undefined && spec.to === undefined) { errors.push(`${where}: 'create' needs 'to'`); return; }
    const owner = partOwner(w).get(part);
    if (spec.remove !== undefined) {
        if (spec.remove !== true || Object.keys(spec).some(k => !['op', 'part', 'remove', 'row', 'note'].includes(k))) { errors.push(`${where}: 'remove' must be true and comes alone`); return; }
        if (owner === undefined) { w.log.push(`  =part     ${part} (already absent)`); return; }
        const g = groupOf(w, owner)!;
        const block = w.blocks[g][owner];
        const p = block.parts[part];
        delete block.parts[part];
        if (Object.keys(block.parts).length === 0) {
            delete w.blocks[g][owner];
            if (w.notes.has(owner)) warnings.push(`${where}: block '${owner}' is removed with its last part; its block note stays: move what it still says with a \`merge\` spec, then \`merge --check\` lists it for \`--prune\``);
            w.log.push(`  block    ${owner} is now empty and removed`);
        }
        w.partsEdited.add(part);
        w.touched.add(g);
        w.changed = true;
        w.log.push(`  part     ${part} removed (${p.start}..${p.end} ${p.type ?? ''}) from ${owner}`);
        return;
    }
    if (owner === undefined) { errors.push(`${where}: part '${part}' does not exist`); return; }
    if (!('start' in spec || 'end' in spec || 'type' in spec || 'to' in spec)) { errors.push(`${where}: give 'start', 'end', 'type', 'to' or 'remove'`); return; }
    const g = groupOf(w, owner)!;
    const p = w.blocks[g][owner].parts[part];
    const next = { start: (spec.start ?? p.start) as number, end: (spec.end ?? p.end) as number, type: (spec.type ?? p.type) as string | undefined };
    if (next.start >= next.end) { errors.push(`${where}: 'start' must be below 'end' (${next.start}..${next.end})`); return; }
    if (next.start !== p.start || next.end !== p.end || next.type !== p.type) {
        w.log.push(`  part     ${part} ${p.start}..${p.end} ${p.type ?? ''} -> ${next.start}..${next.end} ${next.type ?? ''}`);
        p.start = next.start; p.end = next.end;
        if (next.type !== undefined) p.type = next.type;
        const block = w.blocks[g][owner];
        block.parts = Object.fromEntries(Object.entries<any>(block.parts).sort((a, b) => (a[1].order ?? a[1].start) - (b[1].order ?? b[1].start)));
        w.partsEdited.add(part);
        w.touched.add(g);
        w.changed = true;
    } else if (spec.to === undefined) w.log.push(`  =part     ${part} (already so)`);
    if (spec.to !== undefined) opMovePart(w, { op: 'move-part', part, to: spec.to, ...(spec.create !== undefined ? { create: spec.create } : {}) }, where, errors, warnings, fileNames);
}

/** The ranges a file covers: a split file (`"split": true`) holds only the 32 KiB halves whose bit 15 is that of its start. */
export function fileRanges(e: { start: number; end: number; split?: boolean }): Array<[number, number]> {
    if (!e.split) return [[e.start, e.end]];
    const out: Array<[number, number]> = [];
    for (let s = e.start; s < e.end;) {
        const halfEnd = Math.min(e.end, (s | 0x7FFF) + 1);
        if (((s ^ e.start) & 0x8000) === 0) out.push([s, halfEnd]);
        s = halfEnd;
    }
    return out;
}

/**
 * Chains (files.json `chain`), as core's RomLayout places them: the files of one chain, in the order of their start, lie back to
 * back (in HiROM a chain may also go on from the end of a half of a bank to the same half of the next bank), all with the
 * same `upper`, and in HiROM a file with `upper` starts in that half.
 */
export function chainErrors(files: Work['files'], bankShift: number): string[] {
    const errors: string[] = [];
    const chains = new Map<string, Array<[string, any]>>();
    for (const [n, [, , e]] of fileEntries(files)) if (typeof (e as any).chain === 'string') { const c = chains.get((e as any).chain) ?? []; c.push([n, e]); chains.set((e as any).chain, c); }
    const hi = bankShift === 16;
    for (const [chain, members] of chains) {
        members.sort(([, a], [, b]) => a.start - b.start);
        const uppers = new Set(members.map(([, e]) => e.upper));
        if (uppers.size > 1) errors.push(`chain '${chain}': its files do not share one 'upper' (${[...uppers].map(String).join(', ')})`);
        for (let i = 0; i < members.length; i++) {
            const [n, e] = members[i];
            if (hi && typeof e.upper === 'boolean' && ((e.start & 0x8000) !== 0) !== e.upper) errors.push(`chain '${chain}': file '${n}' (${e.start}..${e.end}) starts in the ${e.upper ? 'lower' : 'upper'} half of a bank, but has upper ${e.upper}`);
            if (i === 0) continue;
            const [pn, p] = members[i - 1];
            const next = p.end === e.start || (hi && (p.end & 0x7FFF) === 0 && e.start === p.end + 0x8000);
            if (!next) errors.push(`chain '${chain}': file '${n}' (${e.start}..${e.end}) does not start where '${pn}' (${p.start}..${p.end}) ends`);
        }
    }
    return errors;
}

/** Overlaps of files with files and of files with parts (validateStructure checks parts against parts). */
export function fileOverlaps(blocks: BlocksFile, files: Work['files']): string[] {
    const spans: Array<{ start: number; end: number; what: string }> = [];
    for (const [n, [, , e]] of fileEntries(files)) if (Number.isInteger(e.start) && Number.isInteger(e.end)) for (const [s, t] of fileRanges(e as any)) spans.push({ start: s, end: t, what: `file '${n}'` });
    for (const members of Object.values(blocks)) for (const [bn, b] of Object.entries<any>(members)) for (const [pn, p] of Object.entries<any>(b.parts ?? {})) spans.push({ start: p.start, end: p.end, what: `part '${pn}' (${bn})` });
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    const errors: string[] = [];
    let last = spans[0];
    for (let i = 1; i < spans.length; i++) {
        const s = spans[i];
        if (s.start < last.end && (s.what.startsWith('file') || last.what.startsWith('file'))) errors.push(`${last.what} (${last.start}..${last.end}) and ${s.what} (${s.start}..${s.end}) overlap`);
        if (s.end > last.end) last = s;
    }
    return errors;
}

/** files.json in the layout of lib/json-layout.ts: one line per file, keys in the order `original` has them. */
export function serializeFiles(files: Work['files'], original: string): string {
    return writeFiles(files, original);
}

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
    raw.forEach((entry, i) => {
        if (errors.length > 0) return;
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
            // a file type that an earlier json operation of this spec adds counts
            case 'to-file': opToFile(w, spec, where, errors, fileNames, w.json.current('fileTypes') ?? fileTypes); break;
            case 'file-tail': opFileTail(w, spec, where, errors, fileNames); break;
            case 'types': case 'overrides': case 'copdef': case 'rewrites': case 'labels': w.log.push(...w.database.apply(spec, where, errors)); break;
            case 'json': w.log.push(...w.json.apply(spec, where, errors)); break;
            case 'file': opFile(w, spec, where, errors, fileNames, w.json.current('fileTypes') ?? fileTypes); break;
            case 'add-block': opAddBlock(w, spec, where, errors, fileNames); break;
            case 'part': opPart(w, spec, where, errors, warnings, fileNames); break;
        }
    });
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
    const noteKeyBank = (key: string): number => {
        const g = groupOf(w, key);
        return g === null ? (noteBankOf.get(key) ?? 0) : bankOfStart(minStart(w.blocks[g][key]));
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
    const after: Snapshot = { ...snap(w.blocks, w.transforms, w.notes, w.files), types: w.database.after('types'), overrides: w.database.after('overrides'), copdef: w.database.after('copdef'), rewrites: w.database.after('rewrites'), labels: w.database.after('labels'), module: moduleAfter };
    const verify = await verifyRegroup(project, db, snap(current, currentTransforms, noteText, currentFiles), after, w.binarySplits, w.retyped, w.labelsMayAppear, w.toFiles, w.joined, w.database.size > w.database.idle || w.json.size > 0 || w.filesEdited.size > 0 || w.addedParts.size > 0 || w.partsEdited.size > 0, w.partRenames);
    for (const e of verify.errors) errors.push(e);
    for (const x of verify.warnings) warnings.push(x);
    for (const l of verify.info) console.log(`  verify   ${l}`);
    if (errors.length > 0) return report(project, result, options);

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
    if (JSON.stringify(w.transforms) !== JSON.stringify(currentTransforms)) writes.set(transformsPath, withEol(JSON.stringify(w.transforms, null, 4) + '\n', eolOf(transformsText)));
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
    if (textMap.size > 0) {
        for (const kind of ['partNotes', 'comments']) {
            for (const [bank, data] of loadNoteBanks(project, kind)) {
                let n = 0;
                const out: Record<string, string> = {};
                for (const [k, v] of Object.entries(data)) {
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
        for (const f of files) {
            if (resolve(f) === resolve(blocksPath) || resolve(f) === resolve(transformsPath)) continue;
            if (project.aliasesPath !== null && resolve(f) === resolve(project.aliasesPath)) continue;   // holds old names on purpose
            const text = readFileSync(f, 'utf-8');
            const out = replaceWords(text, textMap);
            if (out !== text) { writes.set(f, out); perFile.push([rel(f), 1]); }
        }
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
