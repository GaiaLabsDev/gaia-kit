/**
 * `labels`: the names of a region in one file, for a program that shows the game and does not read the database: an
 * emulator, a debugger, a viewer. It is made from the map and holds nothing of a ROM.
 *
 *   labels [--notes] [--out=<path>]      else local/<game>/reports/labels/<region>.json
 *
 * The file (format 1):
 *   names     file offset -> name, as names/*.json and the parts of blocks.json give them
 *   ram       CPU address -> name of RAM and registers, as mnemonics.json gives them
 *   comments  file offset -> the comment on that line
 *   notes     name -> part note, with --notes
 * Keys are decimal, as in the database. A region that extends another has what it takes over already in it.
 * Read-only for the map: it writes that one file.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Project } from '../project.ts';
import { loadNotes } from '../audit/audit.ts';

export const LABELS_FORMAT = 1;

export interface LabelsFile {
    format: number;
    game: string;
    region: string;
    /** SHA-1 of the ROM the offsets are for, from game.json; null when the project has none */
    sha1: string | null;
    names: Record<string, string>;
    ram: Record<string, string>;
    comments: Record<string, string>;
    notes?: Record<string, string>;
}

const byNumber = (map: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(map).filter(([at, text]) => /^\d+$/.test(at) && typeof text === 'string' && text !== '').sort((a, b) => Number(a[0]) - Number(b[0])));

/** @param parts name -> start of each part of blocks.json: a part has a label at its start, also without a names entry */
export function labelsOf(input: { game: string; region: string; sha1: string | null; names: Record<string, string>; parts: Record<string, number>; mnemonics: Record<string, string>; comments: Record<string, string>; partNotes?: Record<string, string> }): LabelsFile {
    const names: Record<string, string> = {};
    for (const [name, at] of Object.entries(input.parts)) names[at] = name;
    Object.assign(names, byNumber(input.names));   // a name of names/*.json wins over the part's key
    const known = new Set(Object.values(names));
    return {
        format: LABELS_FORMAT, game: input.game, region: input.region, sha1: input.sha1, names: byNumber(names), ram: byNumber(input.mnemonics), comments: byNumber(input.comments),
        ...(input.partNotes ? { notes: Object.fromEntries(Object.entries(input.partNotes).filter(([name, note]) => known.has(name) && typeof note === 'string' && note !== '').sort(([a], [b]) => (a < b ? -1 : 1))) } : {}),
    };
}

export async function runLabels(project: Project, o: { out?: string; notes?: boolean }): Promise<boolean> {
    const module = await project.loadDb(), parts: Record<string, number> = {};
    for (const blocks of Object.values(module.blocks ?? {})) for (const [block, b] of Object.entries<any>(blocks)) {
        if (Array.isArray(b.parts)) continue;   // code pages: their labels are in names/*.json
        for (const [name, p] of Object.entries<any>(b.parts ?? { [block]: b })) if (Number.isInteger(p?.start)) parts[name] = p.start;
    }
    let sha1: string | null = null;
    if (project.game) sha1 = JSON.parse(readFileSync(join(project.game.folder, 'game.json'), 'utf-8')).regions?.[project.region]?.sha1 ?? null;
    const strings = (m: unknown) => Object.fromEntries(Object.entries((m ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    const file = labelsOf({
        game: project.game?.id ?? '', region: project.region, sha1, names: strings(module.names), parts, mnemonics: strings(module.mnemonics),
        comments: { ...strings(module.comments), ...loadNotes(project, 'comments') }, ...(o.notes ? { partNotes: loadNotes(project, 'partNotes') } : {}),
    });
    const path = o.out ?? join(dirname(dirname(project.extractedDir)), 'reports', 'labels', `${project.region}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(file) + '\n');
    const n = (m: Record<string, string> | undefined) => Object.keys(m ?? {}).length;
    console.log(`labels of ${file.game} ${file.region}: ${n(file.names)} names, ${n(file.ram)} RAM and register names, ${n(file.comments)} comments${o.notes ? `, ${n(file.notes)} notes` : ''} -> ${relative(process.cwd(), path) || path}`);
    return true;
}
