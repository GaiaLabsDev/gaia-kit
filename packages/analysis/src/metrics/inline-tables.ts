/**
 * Routines that take an inline table (robotrek-R8): a routine that reads its return address from the stack and uses the
 * list that follows its JSR or JSL, a jump table of `&Code` mostly, and never returns there. Listed by hand in
 * `notes/<region>/inlineTables.json`, `{ "<routine label>": "<how it reads the table>" }`. Core does not read the file:
 * the extract and the build do not change. `metrics` and `census` do:
 *
 *   - a typed data unit that starts at the byte right after a call to a listed routine counts as referred to by that call,
 *     and as reached when the call is (metrics); the code its pointers lead to is reached with it
 *   - such a call does not go on into the next byte (metrics, and census when it follows code and decides what is reached)
 *
 * A routine is named by its label, as `review` names a part: `names` and `blocks` take an entry along when they rename it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../project.ts';

export type InlineTables = Record<string, string>;

export const inlineTablesPath = (project: Project) => join(project.notesDir, 'inlineTables.json');

/** The list of a region, checked: an object of labels, each with a reason. Empty without the file */
export function readInlineTables(project: Project): InlineTables {
    const path = inlineTablesPath(project);
    if (!existsSync(path)) return {};
    let list: unknown;
    try { list = JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')); } catch (error) { throw new Error(`${path}: ${(error as Error).message}`); }
    if (list === null || typeof list !== 'object' || Array.isArray(list)) throw new Error(`${path} must hold an object: { "<routine label>": "<how it reads the table>" }`);
    for (const [label, why] of Object.entries(list)) {
        if (!/^[A-Za-z_]\w*$/.test(label)) throw new Error(`${path}: '${label}' is not a label`);
        if (typeof why !== 'string' || !why.trim()) throw new Error(`${path}: ${label} needs a reason, a string that says how the routine reads the table`);
    }
    return list as InlineTables;
}

const serialize = (list: InlineTables): string => `${JSON.stringify(Object.fromEntries(Object.entries(list).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;

/** For `names` and `blocks`: the list with the routines under their new names, or null when none of them was renamed */
export function renamedInlineTables(project: Project, renames: ReadonlyMap<string, string>): { path: string; text: string; count: number } | null {
    const list = readInlineTables(project), moved = Object.keys(list).filter(label => renames.has(label));
    if (!moved.length) return null;
    const kept = Object.entries(list).filter(([label]) => !renames.has(label));
    return { path: inlineTablesPath(project), count: moved.length, text: serialize(Object.fromEntries([...kept, ...moved.map(label => [renames.get(label)!, list[label]] as const)])) };
}

/**
 * File offsets of the listed routines, for readers without an extract (`census`): a generated label carries its offset,
 * a given name is looked up in the names of the region (offset -> name). Labels found nowhere are returned apart.
 */
export function inlineTableOffsets(list: InlineTables, names: Readonly<Record<string, string>>): { offsets: Set<number>; unknown: string[] } {
    const byName = new Map<string, number>();
    for (const [at, name] of Object.entries(names)) if (/^\d+$/.test(at)) byName.set(name, Number(at));
    const offsets = new Set<number>(), unknown: string[] = [];
    for (const label of Object.keys(list)) {
        const generated = /_([0-9A-F]{6})$/.exec(label), at = byName.get(label) ?? (generated ? parseInt(generated[1], 16) : undefined);
        if (at === undefined) unknown.push(label); else offsets.add(at);
    }
    return { offsets, unknown };
}
