/**
 * `review`: records that somebody read a part or file and what they checked, in `notes/<region>/reviews.json`. A record
 * holds a hash of the range and type it is about, with the entries of types.json inside it: when one of them changes, the
 * record counts no more. A rename takes the record along.
 */
import { shellDamage, shellDamageHelp } from '../lib/notes-common.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { relPath } from '../project.ts';
import type { Project } from '../project.ts';
import type { MapEntry } from './map.ts';
import { mapOf } from './metrics.ts';

export const CHECKS = ['type', 'name', 'note'] as const;
export interface ReviewRecord {
    /** Who read it: a handle or a role, never a person's name */
    by: string;
    kind: 'person' | 'agent';
    /** YYYY-MM-DD */
    date: string;
    checked: (typeof CHECKS)[number][];
    /** Why the type is right although nothing leads to the part: it then counts as verified by review */
    verified?: string;
    /** Of the start, end and type, and of the types.json entries inside a part */
    hash: string;
}
export type Reviews = Record<string, ReviewRecord>;

export function reviewHash(e: MapEntry, entries: readonly MapEntry[]): string {
    const inside = e.source === 'part' ? entries.filter(t => t.source === 'types' && e.start <= t.start && t.start < e.end) : [];
    return createHash('sha1').update([e, ...inside].map(x => `${x.start}-${x.end}:${x.type}`).join('\n')).digest('hex').slice(0, 12);
}
const reviewsPath = (project: Project) => join(project.notesDir, 'reviews.json');

export function readReviews(project: Project): Reviews {
    return existsSync(reviewsPath(project)) ? JSON.parse(readFileSync(reviewsPath(project), 'utf-8')) : {};
}

const serialize = (reviews: Reviews): string => `${JSON.stringify(Object.fromEntries(Object.entries(reviews).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;

/** For `names` and `blocks`: reviews.json with the records under the new names, or null when none of them was renamed */
export function renamedReviews(project: Project, renames: ReadonlyMap<string, string>): { path: string; text: string; count: number } | null {
    const reviews = readReviews(project), moved = Object.keys(reviews).filter(name => renames.has(name));
    if (!moved.length) return null;
    const kept = Object.entries(reviews).filter(([name]) => !renames.has(name));
    return { path: reviewsPath(project), count: moved.length, text: serialize(Object.fromEntries([...kept, ...moved.map(name => [renames.get(name)!, reviews[name]] as const)])) };
}

/** The records whose part still has the range and type it was reviewed with */
export function currentReviews(reviews: Reviews, entries: readonly MapEntry[]): Map<string, ReviewRecord> {
    const current = new Map<string, ReviewRecord>();
    for (const e of entries) if ((e.source === 'part' || e.source === 'file') && Object.hasOwn(reviews, e.name) && reviews[e.name].hash === reviewHash(e, entries)) current.set(e.name, reviews[e.name]);
    return current;
}

export interface ReviewOptions { by?: string; person?: boolean; checked?: string; verified?: string; date?: string; dryRun?: boolean; remove?: boolean; list?: boolean }

export function runReview(project: Project, names: string[], options: ReviewOptions): boolean {
    const path = reviewsPath(project), reviews = readReviews(project), { entries } = mapOf(project, null);
    const known = new Map(entries.filter(e => e.source === 'part' || e.source === 'file').map(e => [e.name, e]));
    if (options.list) {
        const current = currentReviews(reviews, entries);
        for (const [name, r] of Object.entries(reviews)) console.log(`  ${name.padEnd(32)} ${r.date} ${r.kind} ${r.by}: ${r.checked.join(', ')}${r.verified ? `; verified: ${r.verified}` : ''}${current.has(name) ? '' : known.has(name) ? '   VOID: its range or type changed since' : '   VOID: there is no such part or file'}`);
        console.log(`${Object.keys(reviews).length} record(s), ${current.size} current`);
        return true;
    }
    const checked = (options.checked ?? CHECKS.join(',')).split(',').map(s => s.trim()).filter(Boolean) as ReviewRecord['checked'];
    const problems: string[] = [];
    for (const name of names) {
        if (options.remove ? !Object.hasOwn(reviews, name) : !known.has(name)) problems.push(options.remove ? `there is no record for '${name}'` : `'${name}' is not a part of blocks.json or a file of files.json`);
    }
    if (!options.remove) {
        if (!options.by?.trim()) problems.push('say who read it: --by=<handle or role>');
        for (const c of checked) if (!CHECKS.includes(c)) problems.push(`--checked knows ${CHECKS.join(', ')}, not '${c}'`);
        if (!checked.length) problems.push('--checked is empty');
        if (options.verified !== undefined) {
            if (options.verified.trim().length < 20) problems.push('--verified needs the reason, in a sentence: what shows that the type is right');
            if (!checked.includes('type')) problems.push('--verified is about the type: --checked must have it');
            const damage = shellDamage(options.verified);
            if (damage) problems.push(`--verified ${shellDamageHelp(damage)}`);
        }
    }
    if (problems.length) { for (const p of problems) console.error(`Error: ${p}`); return false; }
    const date = options.date ?? new Date().toISOString().slice(0, 10);
    for (const name of names) {
        if (options.remove) delete reviews[name];
        else reviews[name] = { by: options.by!.trim(), kind: options.person ? 'person' : 'agent', date, checked, ...(options.verified !== undefined ? { verified: options.verified.trim() } : {}), hash: reviewHash(known.get(name)!, entries) };
        console.log(`  ${options.remove ? 'removed' : 'reviewed'} ${name}`);
        if (!options.remove && options.verified !== undefined) console.log(`    verified: "${options.verified.trim()}" (stored as you see it here: a shell eats $ and \` inside double quotes; use single quotes)`);
    }
    if (options.dryRun) { console.log('Dry run: nothing was written.'); return true; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, serialize(reviews), 'utf-8');
    console.log(`Wrote ${relPath(project, path)}`);
    return true;
}
