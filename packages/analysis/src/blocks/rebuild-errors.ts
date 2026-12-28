/**
 * The errors of a failed scratch rebuild (`npm run blocks`, `npm run json`), each with the place of the reference that
 * produced it (mariokart-F3). Core names the label and the unit it was written in; the scratch extract, whose lines
 * carry their ROM offset (`; {address}`), gives the line and its offset, and the ROM the bytes at the target.
 *
 *   npm run blocks -- <spec.json> --dry-run --errors=<file.json>    every error, as JSON
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { AsmTree } from '../lib/asm-index.ts';

export interface RebuildErrorDetail {
    message: string;
    /** The label the error names, without its prefix (`&`, `$`, `!`, ...), block qualifier or `+N` */
    label?: string;
    /** Where the reference is: the file (block) and unit of the extract, the line as written, and its ROM offset when the line carries one */
    from?: { file: string; unit: string; line?: string; offset?: number };
    /** The place the label stands for, when its name ends in its offset (`code_list_01A1C8`), and the first bytes there */
    target?: { offset: number; bytes: string };
}

/** At most this many errors go into the text of a report; `--errors=<file>` writes them all */
export const SHOWN_ERRORS = 200;

const QUOTED = /'([^']+)'/;
const IN_UNIT = / in ([A-Za-z_][A-Za-z0-9_.]*)(?=[:\s]|$)/g;
const TAG = /;\s*\{(\d+)\}/;
const TARGET = /_([0-9A-F]{6})$/;

const hex6 = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

/** The label of an error message: the first quoted word that is a label once its prefixes, qualifier and offset are gone */
export function labelOf(message: string): string | undefined {
    const m = QUOTED.exec(message);
    if (!m) return undefined;
    let label = m[1].replace(/^[!#$&@^*]+/, '').replace(/[+-][0-9A-Fa-f]+$/, '').replace(/\.b(00|40|80|C0)$/i, '');
    const dot = label.lastIndexOf('.');
    if (dot > 0) label = label.slice(dot + 1);
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(label) ? label : undefined;
}

/** Each message with what the extract and the ROM say about it */
export function rebuildErrorDetails(messages: readonly string[], tree: AsmTree, rom?: Uint8Array): RebuildErrorDetail[] {
    return messages.map(message => {
        const out: RebuildErrorDetail = { message };
        const label = labelOf(message);
        if (label) out.label = label;
        // the unit core names (` in <label>`); the last one, since a message may quote another ` in ` first
        const units = [...message.matchAll(IN_UNIT)].map(m => m[1].split('.').pop()!);
        for (const unit of units.reverse()) {
            const info = tree.labels.get(unit);
            const file = info ? tree.files.get(info.file) : tree.files.get(unit);
            if (!file) continue;
            const top = info?.top ?? file.units[0]?.label;
            const u = file.units.find(x => x.label === top);
            out.from = { file: file.name, unit: top ?? unit };
            if (u && label) {
                const word = new RegExp(`(?<![A-Za-z0-9_])(?:[A-Za-z0-9_]+\\.)?${label}(?![A-Za-z0-9_])`);
                // inside a sub-label's unit, its lines first
                const start = info?.sub ? Math.max(0, u.body.findIndex(l => l.trim() === `${unit}:`)) : 0;
                const lines = [...u.body.slice(start), ...u.body.slice(0, start)];
                const line = lines.find(l => word.test(l.replace(/;.*$/, '')));
                if (line) {
                    out.from.line = line.replace(TAG, '').trim();
                    const tag = TAG.exec(line);
                    if (tag) out.from.offset = Number(tag[1]);
                }
            }
            break;
        }
        const t = label ? TARGET.exec(label) : null;
        if (t) {
            const offset = parseInt(t[1], 16);
            const bytes = rom && offset < rom.length ? [...rom.subarray(offset, Math.min(rom.length, offset + 8))].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') : '';
            out.target = { offset, bytes };
        }
        return out;
    });
}

/** One line of a report: the message, and where its reference is */
export function describeError(d: RebuildErrorDetail): string {
    const where = d.from ? `${d.from.file}.${d.from.unit}${d.from.offset !== undefined ? ` at ${hex6(d.from.offset)}` : ''}` : '';
    const target = d.target ? `target ${hex6(d.target.offset)}${d.target.bytes ? `: ${d.target.bytes}` : ''}` : '';
    const extra = [where && `reference in ${where}`, target].filter(Boolean).join('; ');
    return extra ? `${d.message} [${extra}]` : d.message;
}

/** The text of a failed rebuild with every error (up to SHOWN_ERRORS) on a line of its own */
export function failureText(details: readonly RebuildErrorDetail[], tail = ''): string {
    const shown = details.slice(0, SHOWN_ERRORS).map(describeError);
    const more = details.length > shown.length ? `\n      ... and ${details.length - shown.length} more: --errors=<file.json> writes them all` : '';
    return `${details.length} error(s):\n      ${shown.join('\n      ')}${more}${tail}`;
}

/**
 * Writes the errors of a run to `path` as JSON: `errors`, every error of the report as text, and `rebuild`, every error of
 * a failed rebuild with `label`, `from` (file, unit, line, offset) and `target` (offset, bytes) where known. An empty list
 * when the run had none, so that an older file is never read for a newer run.
 */
export function writeErrors(path: string, result: { errors: string[]; rebuildErrors?: RebuildErrorDetail[] }): void {
    const out = resolve(path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ errors: result.errors, rebuild: result.rebuildErrors ?? [] }, null, 2) + '\n');
    console.log(`  errors   ${result.errors.length} error(s)${result.rebuildErrors?.length ? `, ${result.rebuildErrors.length} of the rebuild with the places of their references` : ''}, written to ${out}`);
}
