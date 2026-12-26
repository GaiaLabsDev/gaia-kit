// The state of one run of `blocks`, the rules every operation follows, and how blocks.json is written. Split from blocks-edit.ts (phase 6 of the plan); the command is there.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadJsonFile } from '../lib/notes-common.ts';
import { JsonEdits, JSON_OP_KEYS } from '../json/json-edit.ts';
import type { Project } from '../project.ts';
import { denormalizeBlocks } from './blocks-verify.ts';
import { DatabaseEdits } from './database-edit.ts';
import type { BlocksFile } from './blocks-verify.ts';

export interface BlocksOptions { dryRun?: boolean }
export interface BlocksResult { ok: boolean; errors: string[]; warnings: string[]; filesChanged: string[] }

export type Raw = Record<string, unknown>;
export const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const PATH_PART = /^[A-Za-z0-9_]+$/;
export const TEXT_EXT = /\.(asm|md|json|txt|mdc)$/i;
export const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'extracted', 'extracted-jp', 'plans', 'temp', 'artifacts', 'rebuilt', 'archived']);
export const PROP_ORDER = ['scene', 'movable', 'order', 'base', 'origin', 'direct', 'index', 'indexY', 'postProcess'];
/** gaia-core's direct page settings: D for the direct page operands, and the slot base in X (`index`) or Y (`indexY`). */
export const DIRECT_KEYS = ['direct', 'index', 'indexY'];

export const ALLOWED: Record<string, string[]> = {
    'merge': ['op', 'blocks', 'into', 'group', 'scene', 'order', 'movable', 'notes', 'createGroup', 'row', 'note'],
    'move-part': ['op', 'part', 'parts', 'from', 'to', 'create', 'row', 'note'],
    'split-part': ['op', 'part', 'at', 'name', 'to', 'create', 'row', 'note'],
    'join-parts': ['op', 'part', 'with', 'type', 'row', 'note'],
    'type': ['op', 'part', 'type', 'labels', 'row', 'note'],
    'generated-names': ['op', 'row', 'note'],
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

export interface Work {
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
    /** Part notes by label, as they are before the spec */
    partNotes: Map<string, string>;
    /** Part notes that a `to-file` made the block note of the new file (terranigma-R13): they leave partNotes */
    movedPartNotes: Set<string>;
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

export const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
export const withEol = (text: string, eol: string) => (eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text);
export const minStart = (b: any) => Math.min(...Object.values<any>(b.parts).map(p => p.start));
export const bankOfStart = (n: number) => Math.floor(n / 65536);

export function groupOf(w: Work, block: string): string | null {
    for (const [g, blocks] of Object.entries(w.blocks)) if (block in blocks) return g;
    return null;
}

export function partOwner(w: Work): Map<string, string> {
    const m = new Map<string, string>();
    for (const blocks of Object.values(w.blocks)) for (const [name, b] of Object.entries(blocks)) for (const p of Object.keys(b.parts)) m.set(p, name);
    return m;
}

export function isSorted(blocks: Record<string, any>): boolean {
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

export function walk(dir: string, out: string[], skip: (p: string) => boolean): void {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !skip(p)) walk(p, out, skip); }
        else if (TEXT_EXT.test(e.name)) out.push(p);
    }
}

export function loadNoteBanks(project: Project, kind: string): Map<number, Record<string, string>> {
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
export function validateStructure(blocks: BlocksFile, fileNames: ReadonlySet<string>, bankShift: number): string[] {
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

export function check(spec: Raw, where: string, errors: string[]): boolean {
    const op = spec.op;
    if (typeof op !== 'string' || !(op in ALLOWED)) { errors.push(`${where}: 'op' must be one of ${Object.keys(ALLOWED).join(', ')}`); return false; }
    for (const k of Object.keys(spec)) if (!ALLOWED[op].includes(k)) { errors.push(`${where}: unknown key '${k}' for '${op}'`); return false; }
    return true;
}

export function strList(v: unknown): string[] | null {
    return Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string') ? (v as string[]) : null;
}

export function ensureGroup(w: Work, group: string, create: boolean, where: string, errors: string[]): boolean {
    if (typeof group !== 'string' || !PATH_PART.test(group)) { errors.push(`${where}: group '${group}' is not a valid folder name`); return false; }
    if (group in w.blocks) return true;
    if (!create) { errors.push(`${where}: group '${group}' does not exist in blocks.json (add "createGroup": true to create it)`); return false; }
    w.blocks[group] = {};
    w.sortedGroups.add(group);
    w.log.push(`  new group ${group}`);
    return true;
}

export function applyProps(target: any, spec: Raw, where: string, errors: string[]): void {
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
