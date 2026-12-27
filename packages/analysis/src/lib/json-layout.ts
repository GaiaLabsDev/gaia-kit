/**
 * The layout of copdef.json and files.json, as iog us keeps them: one line per COP command, one line per file.
 *
 *   copdef.json   2 spaces, `"Name": {"id":0,"parts":["Byte"]},`; `conditions` one per line under the command (robotrek us)
 *   files.json    4 spaces, group -> scene -> `"name": {"start":1,"end":2,"type":"Bitmap"},`
 *
 * Keys keep the order of the text they come from (JSON.parse puts keys such as "13" first); new keys follow.
 */
import { parseSpans, type Node } from '../json/json-edit.ts';
import { serializeJson } from './notes-common.ts';

const q = JSON.stringify;

/** The entries of `obj`, in the order of the object `node` of the old text, then the new ones. */
function ordered(obj: Record<string, unknown>, node: Node | undefined): [string, unknown][] {
    const keys = (node?.kind === 'object' ? node.members!.map(m => m.key) : []).filter(k => Object.hasOwn(obj, k));
    const seen = new Set(keys);
    for (const k of Object.keys(obj)) if (!seen.has(k)) keys.push(k);
    return keys.map(k => [k, obj[k]]);
}

function member(node: Node | undefined, key: string): Node | undefined {
    return node?.kind === 'object' ? node.members!.find(m => m.key === key)?.node : undefined;
}

function spans(text: string): Node | undefined {
    try { return parseSpans(text); } catch { return undefined; }
}

function lines(entries: [string, unknown][], indent: string, value: (k: string, v: unknown) => string): string[] {
    return entries.map(([k, v], i) => `${indent}${q(k)}: ${value(k, v)}${i < entries.length - 1 ? ',' : ''}`);
}

/** copdef.json: one command per line. `original` gives the order of the keys. */
export function writeCopdef(copdef: Record<string, unknown>, original = ''): string {
    const entries = ordered(copdef, spans(original));
    if (entries.length === 0) return '{}\n';
    return ['{', ...lines(entries, '  ', (_k, v) => command(v)), '}'].join('\n') + '\n';
}

/** A command on one line; its `conditions`, when it has any, one per line under it. */
function command(v: unknown): string {
    const c = (v as { conditions?: unknown } | null)?.conditions;
    if (!Array.isArray(c) || c.length === 0) return q(v);
    const head = q({ ...(v as object), conditions: [] });
    const at = head.indexOf('"conditions":[') + '"conditions":['.length;
    return `${head.slice(0, at)}\n${c.map(x => `    ${q(x)}`).join(',\n')}\n  ]${head.slice(at + 1)}`;
}

/** files.json: groups and scenes on lines of their own, one file per line. `original` gives the order of the keys. */
export function writeFiles(files: Record<string, Record<string, Record<string, unknown>>>, original = ''): string {
    const root = spans(original);
    const groups = ordered(files, root);
    if (groups.length === 0) return '{}\n';
    const out = ['{'];
    groups.forEach(([g, scenes], gi) => {
        const gNode = member(root, g);
        out.push(`    ${q(g)}: {`);
        const sc = ordered(scenes as Record<string, unknown>, gNode);
        sc.forEach(([s, members], si) => {
            out.push(`        ${q(s)}: {`);
            out.push(...lines(ordered(members as Record<string, unknown>, member(gNode, s)), '            ', (_k, v) => q(v)));
            out.push(`        }${si < sc.length - 1 ? ',' : ''}`);
        });
        out.push(`    }${gi < groups.length - 1 ? ',' : ''}`);
    });
    out.push('}');
    return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------- the layout of every database file

/**
 * How each JSON file of a region's database is laid out. Every writer of these files goes through this table
 * (`json-format.ts`), and `json --format` puts a file into its layout.
 *
 *   entries   one entry per line under the root, its value on that line:   "32768": { "M": 1, "X": 1 },
 *             overrides, types, labels, rewrites, structs, fileTypes (its view inline), records
 *   blocks    the layout of blocks-work.ts serializeBlocks: one line per part
 *   files     group -> scene -> one line per file (writeFiles above)
 *   copdef    one line per COP command (writeCopdef above)
 *   groups    group -> its keys, one line per scene:                          "dark_space": { "id": 230, ... },
 *   strings   a map of strings sorted by key, 4 spaces (notes, names, mnemonics: notes-common.ts serializeJson)
 *   nested    objects one key per line, an array of plain values on one line, other arrays one element per line,
 *             an element that holds only plain values on its line (config, byteExact, aliases, transforms, and any
 *             file not named here)
 *   keep      written by hand in a layout of its own (stringTypes: its character maps are 16 slots to a line);
 *             `json` edits it in place and `json --format` leaves it alone
 */
export type LayoutKind = 'entries' | 'blocks' | 'files' | 'copdef' | 'groups' | 'strings' | 'nested' | 'keep';

export const DATABASE_LAYOUT: Record<string, LayoutKind> = {
    overrides: 'entries', types: 'entries', labels: 'entries', rewrites: 'entries', structs: 'entries', fileTypes: 'entries', records: 'entries',
    blocks: 'blocks', files: 'files', copdef: 'copdef', groups: 'groups', mnemonics: 'strings',
    config: 'nested', byteExact: 'nested', aliases: 'nested', transforms: 'nested',
    stringTypes: 'keep',
};

/** The layout of `<name>.json` (name without `.json`); a file not in the table is `nested`. */
export function layoutOf(name: string): LayoutKind {
    return DATABASE_LAYOUT[name.replace(/\.json$/, '')] ?? 'nested';
}

/** The depth (path length) from which values sit on one line: 1 for an entry of `entries`, 3 for a scene of `groups`. */
export function inlineDepth(kind: LayoutKind): number {
    return kind === 'entries' || kind === 'copdef' ? 1 : kind === 'groups' || kind === 'files' ? 3 : kind === 'blocks' ? 4 : Infinity;
}

const isPlain = (v: unknown) => v === null || typeof v !== 'object';

/** A value on one line, with a space inside braces and brackets: `{ "types": [ "Byte", "Word" ], "delimiter": 0 }`. */
export function inline(v: unknown): string {
    if (isPlain(v)) return q(v);
    if (Array.isArray(v)) return v.length === 0 ? '[]' : `[ ${v.map(inline).join(', ')} ]`;
    const e = Object.entries(v as Record<string, unknown>);
    return e.length === 0 ? '{}' : `{ ${e.map(([k, x]) => `${q(k)}: ${inline(x)}`).join(', ')} }`;
}

/** An array of plain values on one line, as JSON writes it with a space after each comma: `[34145, 34181, "&Code"]`. */
const plainArray = (v: unknown[]) => `[${v.map(x => q(x)).join(', ')}]`;

const numericKeys = (keys: string[]) => keys.length > 0 && keys.every(k => /^(0|[1-9][0-9]*)$/.test(k));

/** The indent unit of a text (its first indented key), or `fallback`. */
export function indentOf(text: string, fallback: number): string {
    const first = (() => { const n = spans(text); return n?.kind === 'object' ? n.members![0] : undefined; })();
    if (first) { const line = /[ \t]*$/.exec(text.slice(0, first.start))![0]; if (line.length > 0 && text.lastIndexOf('\n', first.start) >= 0) return line; }
    return /\n( +)"/.exec(text)?.[1] ?? ' '.repeat(fallback);
}

/**
 * `value` laid out as `kind` says, keys in the order of `original` (the text it replaces), new keys after them; an object
 * whose keys are all decimal numbers is sorted by number. `unit` is the indent (the original's by default).
 */
export function writeLayout(kind: Exclude<LayoutKind, 'blocks' | 'files' | 'copdef' | 'strings' | 'keep'>, value: unknown, original = '', unit = indentOf(original, 2)): string {
    const depth = inlineDepth(kind);
    const order = (obj: Record<string, unknown>, node: Node | undefined): [string, unknown][] => {
        const e = ordered(obj, node);
        return numericKeys(e.map(([k]) => k)) ? e.sort((a, b) => Number(a[0]) - Number(b[0])) : e;
    };
    const write = (v: unknown, node: Node | undefined, d: number, pad: string): string => {
        if (d >= depth) return inline(v);
        if (isPlain(v)) return q(v);
        const inner = pad + unit;
        if (Array.isArray(v)) {
            if (v.length === 0) return '[]';
            if (v.every(isPlain)) return plainArray(v);
            const item = (x: unknown, i: number) => Array.isArray(x) && x.every(isPlain) ? plainArray(x)
                : x !== null && typeof x === 'object' && Object.values(x).every(isPlain) ? inline(x)
                : write(x, node?.kind === 'array' ? node.items![i] : undefined, d + 1, inner);
            return `[\n${v.map((x, i) => inner + item(x, i)).join(',\n')}\n${pad}]`;
        }
        const e = order(v as Record<string, unknown>, node);
        if (e.length === 0) return '{}';
        return `{\n${e.map(([k, x]) => `${inner}${q(k)}: ${write(x, member(node, k), d + 1, inner)}`).join(',\n')}\n${pad}}`;
    };
    return write(value, spans(original), 0, '') + '\n';
}

/** The order of a block's own keys in blocks.json, before `parts` */
export const PROP_ORDER = ['scene', 'movable', 'order', 'base', 'origin', 'direct', 'index', 'indexY', 'postProcess'];

/** `blocks.json` in the format the project keeps it: 4-space indent, one line per part, block properties before `parts`. */
export function serializeBlocks(blocks: Record<string, Record<string, any>>): string {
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


// ---------------------------------------------------------------------------- the writer of every database file

/** The text of `<name>.json` holding `value`, in the layout of its name; `original` is the text it replaces (key order,
 *  indent, line ends). A `keep` file is written nested, as JSON would, only when there is no text to keep. */
export function writeDatabase(name: string, value: unknown, original = ''): string {
    const kind = layoutOf(name);
    const base = name.replace(/\.json$/, '');
    let text: string;
    switch (kind) {
        case 'blocks': text = serializeBlocks(value as any); break;
        case 'files': text = writeFiles(value as any, original); break;
        case 'copdef': text = writeCopdef(value as any, original); break;
        case 'strings': text = serializeJson(value as Record<string, string>); break;
        case 'keep': text = JSON.stringify(value, null, indentOf(original, 2)) + '\n'; break;
        // aliases.json: the value gives the order (`unreleased` first), not the old text
        default: text = writeLayout(kind, value, base === 'aliases' ? '' : original, indentOf(original, base === 'types' || base === 'transforms' ? 4 : 2));
    }
    return original.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
}

/** The text in the layout of its file, or null when the file keeps a layout of its own (`keep`). Throws on bad JSON. */
export function canonicalText(name: string, text: string): string | null {
    if (layoutOf(name) === 'keep') return null;
    return writeDatabase(name, JSON.parse(text), text);
}

/** Deep equality of two JSON values; the order of keys does not count (it is layout). */
export function sameJson(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameJson(x, (b as unknown[])[i]));
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && sameJson((a as any)[k], (b as any)[k]));
}

