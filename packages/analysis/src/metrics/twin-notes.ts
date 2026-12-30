/**
 * P1 Ported asks that every code twin that differs from the base is explained (blazer-R13, User decision 2026-12-30):
 * by a part note of this region, or by its name (or the name of its twin in the base) in the plans of the game
 * (`local/<game>/plans/**\/*.md`, without `audit/` and `archive/`) or in its docs (`games/<game>/docs/`). The twins are
 * those of `audit --port=<base>`: paired by name, or by the name without its address suffix.
 *
 * `local/` is not in the repository. Without a plans folder (a CI run, a fresh clone, GAIA_LOCAL elsewhere) the check is
 * not made: `count` is null and the rung counts as not known, never as failed, so the same map does not fall a rung on
 * a machine that cannot see its plans.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { comparePort } from '../audit/port-compare.ts';

export interface UnexplainedTwins {
    /** Null: the plans folder is not there, so the check was not made */
    count: number | null;
    list: { name: string; why: string }[];
}

/** Folders of the plans that hold no plan: the auditor's reports and old pages */
const SKIPPED = new Set(['audit', 'archive']);

function markdownFiles(dir: string, skip: ReadonlySet<string> = new Set()): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (skip.has(e.name) ? [] : markdownFiles(join(dir, e.name), skip)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []);
}

/** Every word that could be a label, in the plans and the docs */
export function mentionedNames(plansDir: string, docsDirs: readonly string[]): Set<string> {
    const words = new Set<string>();
    for (const file of [...markdownFiles(plansDir, SKIPPED), ...docsDirs.flatMap(d => markdownFiles(d))]) {
        for (const m of readFileSync(file, 'utf-8').matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) words.add(m[0]);
    }
    return words;
}

/**
 * The differing code twins of `root` against `baseRoot` that have neither a part note in `ownNotes` nor a mention in
 * the plans or docs. `plansDir` null or missing: not checked.
 */
export function unexplainedTwins(root: string, baseRoot: string, region: string, base: string, ownNotes: Readonly<Record<string, string>>, plansDir: string | null, docsDirs: readonly string[]): UnexplainedTwins {
    if (!plansDir || !existsSync(plansDir)) return { count: null, list: [] };
    const words = mentionedNames(plansDir, docsDirs);
    const list = comparePort(root, baseRoot, region, base, ownNotes).differs
        .filter(d => d.kind === 'code' && !d.ownNote && !words.has(d.name) && !words.has(d.twin))
        .map(d => ({ name: d.name, why: `differs from ${d.twin} of ${base} at ${d.first}` }));
    return { count: list.length, list };
}
