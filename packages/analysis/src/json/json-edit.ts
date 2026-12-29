/**
 * `json`: sets and removes single values in the region's plain JSON database files that no other command owns
 * (`stringTypes.json`, `structs.json`, `fileTypes.json`, `groups.json`, `records.json`), keeping the file's own layout, and checks the
 * result with the scratch extract, rebuild and byte-exact test of `blocks`. The same operations go into a `blocks`
 * spec as `{ "op": "json", ... }`, which is the way while a region does not build yet: there they
 * are checked together with the rest of the spec.
 *
 *   { "file": "stringTypes", "path": ["DialogString", "dictionaries", "kanji1", "entries", "$69"], "set": "一",
 *     "note": "glyph 一 in kanji_font_1; text reads 一人, 一度" }
 *   { "file": "structs", "path": ["actor-def", "tail"], "remove": true }
 *
 * Why an allowlist: every other file of a region has a command that checks what it means (`blocks` checks blocks,
 * files, types, overrides, copdef, rewrites, labels and transforms against the code, `names` checks names and aliases
 * everywhere they are mentioned, `merge` notes and comments). An edit there by path would skip those checks, so this
 * command refuses them and names the right one. `config.json` is edited by hand.
 *
 * Checks before the rebuild: the file is one of the allowlist and the region's own; a path only reaches values that
 * exist (or appends one key or array element); the root and the kind (object, array, value) of each top-level entry
 * stay as they were. In stringTypes a character slot (`layers[n].map[i]`, `dictionaries.<name>.entries[i]`) must
 * exist or be the next one at the end (its index is the byte: `map[<length>]`, or the whole map set to a longer array
 * whose old slots keep their values; rs1-R32), takes a non-empty string without the type's delimiter, or
 * null; a dictionary entry may be several characters. No string may be mapped to two slots of one string type (the
 * rebuild would write one back as the other); one that was there before is a warning.
 */
import { existsSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from '../lib/write-file.ts';
import { join, relative } from 'node:path';
import type { DbGameRomModule } from '@gaialabs/core';
import type { Project } from '../project.ts';
import { normalizeBlocks, verifyRegroup } from '../blocks/blocks-verify.ts';
import type { Snapshot } from '../blocks/blocks-verify.ts';
import { canonicalText, inline, inlineDepth, layoutOf } from '../lib/json-layout.ts';

/** The files this command edits -> the module field gaia-core reads each into. */
export const JSON_FILES: Record<string, keyof DbGameRomModule> = { stringTypes: 'strings', structs: 'structs', fileTypes: 'fileTypes', groups: 'groups', records: 'records' };
/** The files other commands own, and what to use for them. */
const OTHER_COMMAND: Record<string, string> = {
    blocks: 'npm run blocks', files: 'npm run blocks', transforms: 'npm run blocks', types: 'npm run blocks (op "types")',
    overrides: 'npm run blocks (op "overrides")', copdef: 'npm run blocks (op "copdef")', rewrites: 'npm run blocks (op "rewrites")',
    labels: 'npm run blocks (op "labels")', names: 'npm run names', aliases: 'npm run names', comments: 'npm run merge',
    blockNotes: 'npm run merge', partNotes: 'npm run merge', notes: 'npm run merge', byteExact: 'a hand edit, with a reason',
    config: 'a hand edit (only "binaryCallTargets" is set here, so that its dry run lists the calls it turns into hex)', mnemonics: 'npm run names (RAM names)',
};
/** The one key of config.json that this command sets */
const CONFIG_KEY = 'binaryCallTargets';
export const JSON_OP_KEYS = ['file', 'path', 'set', 'remove', 'note', 'row'];

export interface JsonOptions { dryRun?: boolean }
export interface JsonResult { ok: boolean; errors: string[]; warnings: string[]; filesChanged: string[] }

type Key = string | number;

// ---------------------------------------------------------------------------- a JSON parser that keeps where each value is

export interface Node {
    kind: 'object' | 'array' | 'value';
    start: number;
    end: number;
    /** object members, in order: key, where the member starts (the key's quote) and ends (end of the value) */
    members?: { key: string; start: number; node: Node }[];
    items?: Node[];
}

export function parseSpans(text: string): Node {
    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    const fail = (what: string): never => { throw new Error(`invalid JSON at ${i}: ${what}`); };
    const str = (): string => {
        const s = i;
        i++;
        while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
        if (i >= text.length) fail('unterminated string');
        i++;
        return JSON.parse(text.slice(s, i));
    };
    const value = (): Node => {
        ws();
        const start = i;
        const c = text[i];
        if (c === '{') {
            i++;
            const members: Node['members'] = [];
            ws();
            if (text[i] === '}') { i++; return { kind: 'object', start, end: i, members }; }
            for (;;) {
                ws();
                if (text[i] !== '"') fail('expected a key');
                const mStart = i;
                const key = str();
                ws();
                if (text[i] !== ':') fail("expected ':'");
                i++;
                const node = value();
                members.push({ key, start: mStart, node });
                ws();
                if (text[i] === ',') { i++; continue; }
                if (text[i] === '}') { i++; return { kind: 'object', start, end: i, members }; }
                fail("expected ',' or '}'");
            }
        }
        if (c === '[') {
            i++;
            const items: Node[] = [];
            ws();
            if (text[i] === ']') { i++; return { kind: 'array', start, end: i, items }; }
            for (;;) {
                items.push(value());
                ws();
                if (text[i] === ',') { i++; continue; }
                if (text[i] === ']') { i++; return { kind: 'array', start, end: i, items }; }
                fail("expected ',' or ']'");
            }
        }
        if (c === '"') { str(); return { kind: 'value', start, end: i }; }
        const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i));
        if (!m) fail('unexpected character');
        i += m![0].length;
        return { kind: 'value', start, end: i };
    };
    const root = value();
    ws();
    if (i !== text.length) fail('text after the value');
    return root;
}

function indexOf(key: Key): number | null {
    if (typeof key === 'number') return Number.isInteger(key) && key >= 0 ? key : null;
    if (/^\$[0-9A-Fa-f]+$/.test(key)) return parseInt(key.slice(1), 16);
    if (/^(0|[1-9][0-9]*)$/.test(key)) return Number(key);
    return null;
}

/** The text with one value set or removed; the layout of everything else is kept. A value at a depth of `inlineFrom`
 *  or more (lib/json-layout.ts: 1 for a struct of structs.json) is written on one line. Throws with a reason. */
export function editText(text: string, path: Key[], op: { set?: unknown; remove?: boolean }, inlineFrom = Infinity): string {
    if (path.length === 0) throw new Error('path is empty');
    let node = parseSpans(text);
    for (let d = 0; d < path.length - 1; d++) {
        const key = path[d];
        const next = child(node, key);
        if (!next) throw new Error(`${show(path.slice(0, d + 1))} does not exist`);
        node = next;
    }
    const last = path[path.length - 1];
    const lineIndent = (pos: number) => { const s = text.lastIndexOf('\n', pos - 1) + 1; return /^[ \t]*/.exec(text.slice(s))![0]; };
    if (node.kind === 'object') {
        if (typeof last !== 'string') throw new Error(`${show(path.slice(0, -1))} is an object: its keys are strings`);
        const members = node.members!;
        const at = members.findIndex(m => m.key === last);
        if (op.remove) {
            if (at < 0) throw new Error(`${show(path)} does not exist`);
            const m = members[at];
            if (members.length === 1) return text.slice(0, node.start + 1) + text.slice(node.end - 1);
            if (at < members.length - 1) return text.slice(0, m.start) + text.slice(members[at + 1].start);
            const prevEnd = members[at - 1].node.end;
            return text.slice(0, prevEnd) + text.slice(m.node.end);
        }
        const oneLineHere = path.length >= inlineFrom;
        const value = oneLineHere ? inline(op.set) : JSON.stringify(op.set);
        if (at >= 0) { const n = members[at].node; return text.slice(0, n.start) + value + text.slice(n.end); }
        // a new key in a file laid out one key per line is written the same way, in the file's indentation (evermore-R1)
        const eol = text.includes('\r\n') ? '\r\n' : '\n';
        const unit = /\n([ \t]+)"/.exec(text)?.[1] ?? '    ';
        const pretty = (indent: string) => JSON.stringify(op.set, null, unit).replace(/\n/g, eol + indent);
        if (members.length === 0) {
            const isRoot = node.start === text.length - text.trimStart().length;
            if (!isRoot && !text.trim().includes('\n')) return text.slice(0, node.start + 1) + `${JSON.stringify(last)}: ${value}` + text.slice(node.end - 1);
            const outer = isRoot ? '' : lineIndent(node.start), inner = outer + unit;
            return text.slice(0, node.start + 1) + eol + inner + `${JSON.stringify(last)}: ${oneLineHere ? value : pretty(inner)}` + eol + outer + text.slice(node.end - 1);
        }
        const lastMember = members[members.length - 1];
        const sameLine = !text.slice(members[0].start, lastMember.start).includes('\n') && members.length > 1
            || !text.slice(node.start, lastMember.start).includes('\n');
        const indent = lineIndent(lastMember.start);
        // siblings that are objects or arrays on one line each (copdef.json, files.json) take a new one on one line too
        const oneLine = lastMember.node.kind !== 'value' && !text.slice(lastMember.node.start, lastMember.node.end).includes('\n');
        const entry = `${JSON.stringify(last)}: ${sameLine || oneLine || oneLineHere ? value : pretty(indent)}`;
        const sep = sameLine ? ', ' : `,${eol}${indent}`;
        return text.slice(0, lastMember.node.end) + sep + entry + text.slice(lastMember.node.end);
    }
    if (node.kind === 'array') {
        const index = indexOf(last);
        if (index === null) throw new Error(`${show(path.slice(0, -1))} is an array: '${last}' is not an index`);
        if (op.remove) throw new Error(`${show(path)}: an array element cannot be removed (set it to null)`);
        const items = node.items!;
        const value = JSON.stringify(op.set);
        if (index < items.length) { const n = items[index]; return text.slice(0, n.start) + value + text.slice(n.end); }
        if (index === items.length) {
            if (items.length === 0) return text.slice(0, node.start + 1) + value + text.slice(node.end - 1);
            const end = items[items.length - 1].end;
            return text.slice(0, end) + appendSeparator(text, items) + value + text.slice(end);
        }
        throw new Error(`${show(path)}: index ${index} is past the end (${items.length} entries)`);
    }
    throw new Error(`${show(path.slice(0, -1))} is not an object or an array`);
}

/** What goes before a new last element: `, ` on the last line while it holds fewer elements than the fullest line (a
 *  character map of 16 slots to a line, rs1-R32), else a new line in the indentation of the last line's first element. */
function appendSeparator(text: string, items: Node[]): string {
    const lineOf = (n: Node) => text.lastIndexOf('\n', n.start);
    const rows = new Map<number, Node[]>();
    for (const n of items) (rows.get(lineOf(n)) ?? rows.set(lineOf(n), []).get(lineOf(n))!).push(n);
    if (rows.size === 1) return ', ';
    const width = Math.max(...[...rows.values()].map(r => r.length));
    const last = [...rows.values()].pop()!;
    if (last.length < width) return last.length > 1 ? text.slice(last[last.length - 2].end, last[last.length - 1].start) : ', ';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    return ',' + eol + /^[ \t]*/.exec(text.slice(lineOf(last[0]) + 1))![0];
}

function child(node: Node, key: Key): Node | undefined {
    if (node.kind === 'object') return typeof key === 'string' ? node.members!.find(m => m.key === key)?.node : undefined;
    if (node.kind === 'array') { const i = indexOf(key); return i === null ? undefined : node.items![i]; }
    return undefined;
}

const show = (path: Key[]) => path.map(k => typeof k === 'number' ? `[${k}]` : /^\$|^\d+$/.test(k) ? `[${k}]` : `.${k}`).join('').replace(/^\./, '');

// ---------------------------------------------------------------------------- stringTypes checks

/** Every character slot of each string type: char -> slots ("layers[1][$73]", "kanji1[$69]"). */
export function stringSlots(strings: Record<string, any>): Map<string, Map<string, string[]>> {
    const out = new Map<string, Map<string, string[]>>();
    for (const [type, def] of Object.entries(strings ?? {})) {
        const chars = new Map<string, string[]>();
        const add = (c: unknown, slot: string) => { if (typeof c === 'string' && c !== '') (chars.get(c) ?? chars.set(c, []).get(c)!).push(slot); };
        const hex = (i: number) => '$' + i.toString(16).toUpperCase().padStart(2, '0');
        (def?.layers ?? []).forEach((l: any, li: number) => (l?.map ?? []).forEach((c: unknown, i: number) => add(c, `layers[${li}][${hex((l.base ?? 0) + i)}]`)));
        for (const [name, d] of Object.entries<any>(def?.dictionaries ?? {})) (d?.entries ?? []).forEach((c: unknown, i: number) => add(c, `${name}[${hex(i)}]`));
        out.set(type, chars);
    }
    return out;
}

function duplicates(strings: Record<string, any>): Set<string> {
    const out = new Set<string>();
    for (const [type, chars] of stringSlots(strings)) for (const [c, slots] of chars) if (slots.length > 1) out.add(`${type}: '${c}' is mapped to ${slots.join(' and ')}`);
    return out;
}

// ---------------------------------------------------------------------------- fileTypes checks

/** File types that share an extension. Core finds the type of a source file by its extension, and the last type wins: the
 *  files of the others then lose their place in the rebuild (`placeSource` looks them up by name and type). */
export function sharedExtensions(fileTypes: Record<string, any>): Set<string> {
    const byExtension = new Map<string, string[]>();
    for (const [name, type] of Object.entries(fileTypes ?? {})) {
        const ext = type?.extension;
        if (typeof ext === 'string' && ext) byExtension.set(ext, [...(byExtension.get(ext) ?? []), name]);
    }
    const out = new Set<string>();
    for (const [ext, names] of byExtension) if (names.length > 1) {
        const last = names[names.length - 1], others = names.slice(0, -1);
        out.add(`fileTypes: ${names.join(' and ')} have the same extension '${ext}': a rebuild reads every .${ext} file as ${last}, so the files of ${others.join(' and ')} lose their place and the byte-exact test fails. Give each type an extension of its own`);
    }
    return out;
}

// ---------------------------------------------------------------------------- the edits, shared with blocks' "json" op

interface Pending { name: string; path: string; before: string; after: string }

export class JsonEdits {
    private readonly files = new Map<string, Pending>();
    private readonly project: Project;
    constructor(project: Project) { this.project = project; }

    /** Applies one operation (keys of JSON_OP_KEYS, plus `op` from a blocks spec); returns the log lines. */
    apply(op: Record<string, unknown>, where: string, errors: string[]): string[] {
        const extra = Object.keys(op).filter(k => k !== 'op' && !JSON_OP_KEYS.includes(k));
        if (extra.length) { errors.push(`${where}: unknown key(s) ${extra.join(', ')}`); return []; }
        const file = op.file;
        if (typeof file !== 'string' || !/^[A-Za-z][A-Za-z0-9]*(\.json)?$/.test(file)) { errors.push(`${where}: 'file' must be the name of a JSON file of the region, without folder (${Object.keys(JSON_FILES).join(', ')})`); return []; }
        const name = file.replace(/\.json$/, '');
        // config.json: binaryCallTargets alone, whose switch in a map that has code changes what the extract reads as code (demonscrest-F6)
        const config = name === 'config';
        if (config) {
            const bad = !Array.isArray(op.path) || op.path.length !== 1 || op.path[0] !== CONFIG_KEY ? `'path' must be ["${CONFIG_KEY}"]: the rest of config.json is a hand edit`
                : Object.hasOwn(op, 'set') && op.set !== 'label' && op.set !== 'decode' ? `${CONFIG_KEY} is "label" or "decode"` : null;
            if (bad) { errors.push(`${where}: config.json: ${bad}`); return []; }
        }
        if (Object.hasOwn(OTHER_COMMAND, name) && !config) { errors.push(`${where}: ${name}.json is not edited here: use ${OTHER_COMMAND[name]}`); return []; }
        if (!Object.hasOwn(JSON_FILES, name) && !config) { errors.push(`${where}: ${name}.json: this command edits only ${Object.keys(JSON_FILES).map(f => f + '.json').join(', ')}`); return []; }
        const abs = join(this.project.dbDir, `${name}.json`);
        // a region that extends another takes the file from there; a main region without the file starts one from {}
        const own = existsSync(abs);
        if (!own && this.project.mainExtractedDir !== null) { errors.push(`${where}: region '${this.project.region}' has no ${name}.json of its own; it takes it from the region it extends, so edit it there`); return []; }
        const path = op.path;
        if (!Array.isArray(path) || path.length === 0 || path.some(k => typeof k !== 'string' && typeof k !== 'number')) { errors.push(`${where}: 'path' must be a non-empty array of keys and indexes`); return []; }
        const hasSet = Object.hasOwn(op, 'set');
        if (op.remove !== undefined && op.remove !== true) { errors.push(`${where}: 'remove' must be true`); return []; }
        if (hasSet === (op.remove === true)) { errors.push(`${where}: give either 'set' or "remove": true`); return []; }
        const t = this.files.get(name) ?? (() => { const text = own ? readFileSync(abs, 'utf-8') : '{}\n'; const e = { name, path: abs, before: text, after: text }; this.files.set(name, e); return e; })();
        let root: any;
        try { root = JSON.parse(t.after); } catch (e) { errors.push(`${where}: ${name}.json is not valid JSON: ${e}`); return []; }
        if (name === 'stringTypes') {
            const bad = slotProblem(root, path, hasSet ? op.set : undefined, op.remove === true);
            if (bad) { errors.push(`${where}: ${show(path)}: ${bad}`); return []; }
            // a whole map set to a longer array whose old slots keep their values: the new slots, appended one by one (rs1-R32)
            const list = slotList(root, path);
            if (path.length === 4 && list) {
                if (list.length === (op.set as unknown[]).length) return [`=json    ${name} ${show(path)} already these ${list.length} slots`];
                return (op.set as unknown[]).slice(list.length).flatMap((v, k) => this.apply({ file, path: [...path, list.length + k], set: v, ...(op.note !== undefined ? { note: op.note } : {}) }, where, errors));
            }
        }
        try {
            // a file in the layout of its name (lib/json-layout.ts) stays in it; another keeps its own, new values on one line where the layout has them
            const edited = editText(t.after, path, hasSet ? { set: op.set } : { remove: true }, inlineDepth(layoutOf(name)));
            const next = canonicalText(name, t.after) === t.after ? canonicalText(name, edited) ?? edited : edited;
            const old = valueAt(t.after, path);
            const shape = config ? null : shapeProblem(root, JSON.parse(next));
            if (shape) { errors.push(`${where}: ${show(path)}: ${shape}`); return []; }
            const note = typeof op.note === 'string' ? `   ${op.note}` : '';
            const line = next === t.after ? `=json    ${name} ${show(path)} already ${JSON.stringify(op.set)}`
                : `${hasSet ? 'json' : 'json del'} ${name} ${show(path)}: ${old === undefined ? '(none)' : JSON.stringify(old)} -> ${hasSet ? JSON.stringify(op.set) : '(removed)'}${note}`;
            t.after = next;
            return [line];
        } catch (e) { errors.push(`${where}: ${(e as Error).message}`); return []; }
    }

    get size(): number { return [...this.files.values()].filter(t => t.after !== t.before).length; }

    /** A file as the operations so far leave it (parsed), or undefined when none touched it. */
    current(name: string): Record<string, unknown> | undefined {
        const t = this.files.get(name);
        return t ? JSON.parse(t.after) : undefined;
    }

    /** The checks over the whole new file: duplicate characters in stringTypes, extensions that two file types share. */
    finish(errors: string[], warnings: string[]): void {
        for (const [name, check] of [['stringTypes', duplicates], ['fileTypes', sharedExtensions]] as const) {
            const t = this.files.get(name);
            if (!t || t.after === t.before) continue;
            const before = check(JSON.parse(t.before));
            for (const d of check(JSON.parse(t.after))) (before.has(d) ? warnings : errors).push(before.has(d) ? `already so before: ${d}` : d);
        }
    }

    /** The module fields as gaia-core would load them after the change (entries taken from an extended region kept). */
    module(db: DbGameRomModule): Partial<DbGameRomModule> {
        const out: Partial<DbGameRomModule> = {};
        for (const t of this.files.values()) {
            if (t.after === t.before) continue;
            if (t.name === 'config') {
                // the loaded config with the one key this command sets: the rest of the file stays as core loaded it
                const value = JSON.parse(t.after)[CONFIG_KEY], loaded: Record<string, unknown> = { ...((db as any).config ?? {}) };
                if (value === undefined) delete loaded[CONFIG_KEY]; else loaded[CONFIG_KEY] = value;
                (out as any).config = loaded;
                continue;
            }
            const value = JSON.parse(t.after), field = JSON_FILES[t.name];
            const loaded: Record<string, unknown> = { ...((db as any)[field] ?? {}) };
            for (const key of Object.keys(JSON.parse(t.before))) if (!Object.hasOwn(value, key)) delete loaded[key];
            (out as any)[field] = { ...loaded, ...value };
        }
        return out;
    }

    writes(): Array<[string, string, string]> {
        return [...this.files.values()].filter(t => t.after !== t.before).map(t => [t.path, t.before, t.after]);
    }
}

/** The state the scratch check starts from. A one-part block in the short form (`{ start, end, type }`) gets its parts, as
 *  the blocks command reads it: the check reads `parts` of every block. */
export function snapshotOf(db: DbGameRomModule): Snapshot {
    return { blocks: normalizeBlocks(db.blocks as any).blocks as any, transforms: db.transforms as any, blockNotes: db.blockNotes ?? {} };
}

/** The character map or dictionary table a stringTypes path reaches (`layers[n].map`, `dictionaries.<name>.entries`). */
function slotList(root: any, path: Key[]): unknown[] | undefined {
    const def = root?.[path[0] as string];
    const list = path[1] === 'layers' && path[3] === 'map' ? def?.layers?.[indexOf(path[2]) ?? -1]?.map
        : path[1] === 'dictionaries' && path[3] === 'entries' ? def?.dictionaries?.[path[2] as string]?.entries : undefined;
    return Array.isArray(list) ? list : undefined;
}

/** A stringTypes edit that reaches a character slot or a whole map: what is wrong with it, or null. A slot's index is
 *  its byte, so a new slot only goes at the end (an index equal to the length, or a longer array whose old slots keep
 *  their values, rs1-R32); no slot is inserted, removed or moved. */
function slotProblem(root: any, path: Key[], value: unknown, remove: boolean): string | null {
    const def = root?.[path[0] as string];
    const isMap = path[1] === 'layers' && path[3] === 'map', isDict = path[1] === 'dictionaries' && path[3] === 'entries';
    if (!(isMap || isDict)) return null;
    const what = isMap ? 'map' : 'table';
    const list = slotList(root, path);
    const byte = (n: number) => '$' + n.toString(16).toUpperCase().padStart(2, '0');
    const range = (n: number) => n === 0 ? 'no slots' : `${n} slots ($00-$${(n - 1).toString(16).toUpperCase()})`;
    const charProblem = (v: unknown, at: string): string | null => {
        if (v === null) return null;
        if (typeof v !== 'string' || v === '') return `${at}a character slot takes a non-empty string, or null for a byte that is not a character`;
        if (typeof def?.delimiter === 'string' && def.delimiter !== '' && v.includes(def.delimiter)) return `${at}'${v}' contains the delimiter of ${String(path[0])} (${def.delimiter})`;
        return null;
    };
    if (path.length === 4) {
        if (!list) return `a character slot is the last step of the path (there is no ${what} here to add slots to)`;
        if (remove || !Array.isArray(value)) return `a whole ${what} is only set to a longer array that keeps its ${range(list.length)} as they are; a character slot is the last step of the path`;
        if (value.length < list.length) return `the ${what} has ${range(list.length)}: its index is the byte, so slots are not removed (set one to null)`;
        const changed = list.findIndex((c, i) => c !== value[i]);
        if (changed >= 0) return `slot ${byte(changed)} would change from ${JSON.stringify(list[changed])} to ${JSON.stringify(value[changed])}: a whole ${what} only adds slots at the end; set one slot by its index`;
        for (let i = list.length; i < value.length; i++) { const bad = charProblem(value[i], `new slot ${byte(i)}: `); if (bad) return bad; }
        return null;
    }
    if (path.length !== 5) return 'a character slot is the last step of the path';
    if (!list) return null;
    const i = indexOf(path[4]);
    if (i === null || i > list.length || (i === list.length && remove)) return `no such slot: the ${what} has ${range(list.length)}; its index is the byte, so a new slot only goes at the end, index ${list.length} (${byte(list.length)})`;
    if (remove) return null;
    return charProblem(value, '');
}

/** The root and the kind of each top-level entry must stay as they were. */
function shapeProblem(before: any, after: any): string | null {
    const kind = (v: unknown) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : 'value';
    if (kind(after) !== 'object') return 'the file must stay a JSON object';
    for (const key of Object.keys(before)) if (Object.hasOwn(after, key) && kind(before[key]) !== kind(after[key])) return `the top-level entry '${key}' would change from ${kind(before[key])} to ${kind(after[key])}`;
    for (const key of Object.keys(after)) if (!Object.hasOwn(before, key) && kind(after[key]) !== 'object') return `a new top-level entry '${key}' must be an object, like the others`;
    return null;
}

// ---------------------------------------------------------------------------- the command

export async function applyJson(project: Project, specPath: string, options: JsonOptions = {}): Promise<JsonResult> {
    const result: JsonResult = { ok: false, errors: [], warnings: [], filesChanged: [] };
    const { errors, warnings } = result;
    const done = () => report(project, result, options);
    let spec: unknown;
    try { spec = JSON.parse(readFileSync(specPath, 'utf-8')); } catch (e) { errors.push(`spec is not valid JSON: ${e}`); return done(); }
    if (!Array.isArray(spec) || spec.length === 0) { errors.push('spec must be a JSON array of operations ({ "file", "path", "set" | "remove" })'); return done(); }

    const edits = new JsonEdits(project);
    console.log(`JSON: ${spec.length} operation(s)`);
    spec.forEach((op: unknown, n: number) => {
        const where = `operation ${n + 1}`;
        if (op === null || typeof op !== 'object' || Array.isArray(op)) { errors.push(`${where}: must be an object`); return; }
        if ('op' in op) { errors.push(`${where}: 'op' belongs to a blocks spec ({ "op": "json", ... }); here an operation is { "file", "path", "set" | "remove" }`); return; }
        for (const l of edits.apply(op as Record<string, unknown>, where, errors)) console.log(`  ${l}`);
    });
    if (errors.length) return done();
    if (edits.size === 0) { console.log('\nNothing to change.'); result.ok = true; return result; }
    edits.finish(errors, warnings);
    if (errors.length) return done();

    // the scratch check of blocks; while the region does not pass yet, the change goes into a blocks spec instead
    const db = await project.loadDb();
    const snap = snapshotOf(db);
    const verify = await verifyRegroup(project, db, snap, { ...snap, module: edits.module(db) }, new Map(), new Set(), false, new Set(), new Set(), true);
    for (const l of verify.info) console.log(`  verify   ${l}`);
    for (const x of verify.warnings) warnings.push(x);
    if (verify.errors.length) {
        errors.push(...verify.errors);
        if (verify.alone) errors.push('this change alone does not repair the region: put it into the blocks spec that does, as { "op": "json", "file", "path", "set" }, and blocks checks them together');
        return done();
    }

    for (const [path, before, after] of edits.writes()) {
        result.filesChanged.push(relative(process.cwd(), path) || path);
        if (options.dryRun) { console.log(`\n--- ${relative(process.cwd(), path) || path}`); for (const line of diffLines(before, after)) console.log(line); }
        else writeFileAtomic(path, after);
    }
    result.ok = true;
    return done();
}

function valueAt(text: string, path: Key[]): unknown {
    let v: any = JSON.parse(text);
    for (const k of path) {
        if (v === null || typeof v !== 'object') return undefined;
        v = Array.isArray(v) ? v[indexOf(k) ?? -1] : v[k as string];
    }
    return v;
}

/** The lines that differ, with their numbers (the edits keep the line count, or add or drop a few lines at one place). */
export function diffLines(a: string, b: string): string[] {
    const x = a.split('\n'), y = b.split('\n');
    let s = 0;
    while (s < x.length && s < y.length && x[s] === y[s]) s++;
    let ex = x.length, ey = y.length;
    while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
    return [...x.slice(s, ex).map((l, i) => `-${s + i + 1}: ${l}`), ...y.slice(s, ey).map((l, i) => `+${s + i + 1}: ${l}`)];
}

function report(project: Project, result: JsonResult, options: JsonOptions): JsonResult {
    for (const w of result.warnings) console.warn(`  ! ${w}`);
    if (result.errors.length) {
        console.error('\nNothing written (fix the errors and re-run).\n\nErrors:');
        for (const e of result.errors) console.error(`  X ${e}`);
        result.ok = false;
        return result;
    }
    if (options.dryRun) console.log(`\n[DRY RUN] ${result.filesChanged.length} file(s) would change; nothing written.`);
    else if (result.filesChanged.length) console.log(`\nWrote ${result.filesChanged.join(', ')}\n\nNext: ${project.commands.extractTagged}, ${project.commands.rebuild}, npm test.`);
    return result;
}
