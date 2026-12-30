/**
 * What `audit --counts`, `--sample` and `--port` share: the extract read as plain text, the way a reader meets it. Unit
 * heads, their kind and the `!name address` lines of a file. These three reports read the `.asm` text on their own,
 * not through asm-index, so that what they count is what the page shows (blazer-R13: they began as the auditor's scripts).
 */
import { relative, sep } from 'node:path';
import { listAsmFiles } from '../lib/notes-common.ts';

export type ReadingKind = 'code' | 'data' | 'text';

/** The head of a unit: its label and the character that opens it */
export const UNIT_HEAD = /^([A-Za-z_][A-Za-z0-9_]*) (\{|\[|`|\||~|#|<|&|@|\^)(.*)$/;

/** Code for `{`, text for a string opener, data for the rest */
export function readingKind(opener: string): ReadingKind {
    return opener === '{' ? 'code' : (opener === '`' || opener === '|' || opener === '~') ? 'text' : 'data';
}

/** The `.asm` files of an extract, sorted, with their path relative to it (`/` separators) */
export function extractFiles(root: string): Array<{ path: string; rel: string }> {
    return listAsmFiles(root).map(path => ({ path, rel: relative(root, path).split(sep).join('/') }));
}

/** `!name address` lines of a file: name -> address in upper case */
export function memoryNames(lines: readonly string[]): Map<string, string> {
    const defs = new Map<string, string>();
    for (const l of lines) { const m = /^!([A-Za-z_][A-Za-z0-9_]*)\s+([0-9A-Fa-f]+)/.exec(l); if (m) defs.set(m[1], m[2].toUpperCase()); }
    return defs;
}

export const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)} %` : '-');
