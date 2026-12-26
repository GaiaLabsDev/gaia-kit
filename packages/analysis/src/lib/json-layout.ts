/**
 * The layout of copdef.json and files.json, as iog us keeps them: one line per COP command, one line per file.
 *
 *   copdef.json   2 spaces, `"Name": {"id":0,"parts":["Byte"]},`; `conditions` one per line under the command (robotrek us)
 *   files.json    4 spaces, group -> scene -> `"name": {"start":1,"end":2,"type":"Bitmap"},`
 *
 * Keys keep the order of the text they come from (JSON.parse puts keys such as "13" first); new keys follow.
 */
import { parseSpans, type Node } from '../json/json-edit.ts';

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
