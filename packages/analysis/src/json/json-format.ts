/**
 * The one way a database file of a region is written: `writeDatabase` lays a value out as the table of
 * lib/json-layout.ts says for that file. `json --format` puts the files of a region into that layout, after checking
 * that the JSON value of each stays the same.
 *
 *   json --format [<file>] [--dry-run]     every database file of the region (or one), lines before -> after
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { canonicalText, sameJson } from '../lib/json-layout.ts';
export { canonicalText, sameJson, writeDatabase } from '../lib/json-layout.ts';
import { writeFileAtomic } from '../lib/write-file.ts';
import type { Project } from '../project.ts';

export interface FormatRow { file: string; before: number; after: number; changed: boolean; skipped?: string }

const lineCount = (t: string) => t.split('\n').length - (t.endsWith('\n') ? 1 : 0);

/** The database files of a region whose text is not in the layout of its file: name -> [lines now, lines after]. */
export function layoutDifferences(dbDir: string): FormatRow[] {
    return formatRows(dbDir).filter(r => r.changed);
}

function formatRows(dbDir: string, only?: string): FormatRow[] {
    if (!existsSync(dbDir)) return [];
    const names = readdirSync(dbDir).filter(f => f.endsWith('.json') && (only === undefined || f === only || f === `${only}.json`)).sort();
    return names.map(f => {
        const text = readFileSync(join(dbDir, f), 'utf-8');
        let out: string | null;
        try { out = canonicalText(f, text); } catch (e) { return { file: f, before: lineCount(text), after: lineCount(text), changed: false, skipped: `not valid JSON: ${(e as Error).message}` }; }
        if (out === null) return { file: f, before: lineCount(text), after: lineCount(text), changed: false, skipped: 'keeps a layout of its own' };
        if (!sameJson(JSON.parse(text), JSON.parse(out))) return { file: f, before: lineCount(text), after: lineCount(out), changed: false, skipped: 'the layout would change its value: a bug of the tools, report it' };
        return { file: f, before: lineCount(text), after: lineCount(out), changed: out !== text };
    });
}

/** `json --format`: rewrites the region's database files (or one) in their layout. Nothing else changes, so there is
 *  no rebuild: the JSON value of each file is compared before it is written. */
export function formatDatabase(project: Project, options: { file?: string; dryRun?: boolean } = {}): boolean {
    const rows = formatRows(project.dbDir, options.file);
    if (options.file !== undefined && rows.length === 0) { console.error(`There is no ${options.file.replace(/\.json$/, '')}.json in ${project.db}.`); return false; }
    let before = 0, after = 0, changed = 0, bad = false;
    for (const r of rows) {
        const path = join(project.dbDir, r.file);
        if (r.skipped) { console.log(`  =format  ${r.file}: ${r.skipped}`); if (r.skipped.includes('bug')) bad = true; continue; }
        before += r.before; after += r.after;
        if (!r.changed) { console.log(`  =format  ${r.file}: ${r.before} lines, already in its layout`); continue; }
        changed++;
        console.log(`  format   ${r.file}: ${r.before} -> ${r.after} lines`);
        if (!options.dryRun) writeFileAtomic(path, canonicalText(r.file, readFileSync(path, 'utf-8'))!);
    }
    console.log(`\n${options.dryRun ? '[DRY RUN] ' : ''}${changed} file(s) ${options.dryRun ? 'would change' : 'rewritten'}: ${before} -> ${after} lines. The JSON values are the same; nothing to rebuild.`);
    if (changed > 0 && !options.dryRun) console.log(`Commit the layout alone, before other changes, so that its diff is easy to check (${relative(process.cwd(), project.dbDir) || project.dbDir}).`);
    return !bad;
}
