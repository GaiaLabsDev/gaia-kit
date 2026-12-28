/**
 * Whether the extract of a region is older than its map (dkc-F3). `blocks`, `names` and `merge` write the map and the
 * notes without extracting again; a command that reads the extract afterwards (audit, census) then reports on the map
 * as it was. The extractor writes `.extract-state.json` with the time it began: a map or notes file changed after that
 * time is not in the extract.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Project } from '../project.ts';

export interface ExtractAge {
    /** The newest file of the map or the notes, relative to the project root, with `/` */
    file: string;
    changed: Date;
    extracted: Date;
}

/** The newest file under the folders, with its time, or null when there is none */
function newest(dirs: readonly string[]): { path: string; ms: number } | null {
    let best: { path: string; ms: number } | null = null;
    const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, e.name);
            if (e.isDirectory()) { walk(full); continue; }
            if (!e.isFile() || !e.name.endsWith('.json')) continue;
            const ms = statSync(full).mtimeMs;
            if (!best || ms > best.ms) best = { path: full, ms };
        }
    };
    for (const d of dirs) if (existsSync(d)) walk(d);
    return best;
}

/**
 * The newest map or notes file of the region that changed after its extract began, or null when the extract is as new
 * as the map (or has no marker with a time: the commands warn about that on their own).
 */
export function extractAge(project: Pick<Project, 'root' | 'dbDir' | 'notesDir' | 'extractedDir' | 'core'>): ExtractAge | null {
    const state = project.core.readExtractState(project.extractedDir);
    const began = Date.parse(state?.startedAt ?? '');
    if (!state || !Number.isFinite(began)) return null;
    const n = newest([project.dbDir, project.notesDir]);
    if (!n || n.ms <= began) return null;
    return { file: relative(project.root, n.path).split('\\').join('/'), changed: new Date(n.ms), extracted: new Date(began) };
}

/** The warning for an extract older than its map, with the command that makes it new, or null */
export function extractAgeWarning(project: Pick<Project, 'root' | 'dbDir' | 'notesDir' | 'extractedDir' | 'core' | 'extracted' | 'commands'>, what = 'what follows'): string | null {
    const age = extractAge(project);
    if (!age) return null;
    const t = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);
    return `! ${project.extracted}/ is older than the map: ${age.file} changed at ${t(age.changed)}, the extract was made at ${t(age.extracted)} (UTC). ${what[0].toUpperCase()}${what.slice(1)} reads the old extract, not the map as it is now. Run ${project.commands.extractTagged} first.`;
}
