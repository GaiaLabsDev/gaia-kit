/**
 * Audit report: `npm run audit`
 *
 * Read-only. Reads the extracted tree (`extracted/`, plain or line-tracked), `<db>/blocks.json` and `notes/`, and reports
 *
 *   - coverage per group and per block: block note, part notes (top-level labels and sub-labels), inline comments
 *     per instruction, auto-named labels still left (`code_0064F8`, `loc_006512`, ... see AUTO_LABEL)
 *   - the cross-file reference matrix: group -> group, file -> file, and the labels and files with the highest fan-in
 *   - consistency findings: blocks without a file, files without a block, labels defined twice, `block.label`
 *     references whose block does not define the label, `?INCLUDE` closure gaps, unexpected lines
 *
 * Usage:
 *   npm run audit                          summary tables (groups, fan-in, group matrix, findings)
 *   npm run audit -- --blocks              one row per block (add --group=<name> to filter)
 *   npm run audit -- --block=<name>        one block in detail (labels with note / auto-name state, include and reference counts)
 *   npm run audit -- --matrix              file -> file reference pairs (sorted by count; --top=N, default 40)
 *   npm run audit -- --suspects            every place that is likely wrong although the bytes are right (see suspects.ts)
 *   npm run audit -- --sanity              where the map contradicts itself or leaves out what it knows (see sanity.ts)
 *   npm run audit -- --counts              memory operands by kind, comments, and note shapes that 5 or more units share (counts.ts)
 *   npm run audit -- --sample=<seed>       a seeded draw of units to read, by strata (sample.ts); --sheet=<path> writes their text
 *   npm run audit -- --port=<base>         each named unit against its twin in the region <base> (port-compare.ts)
 *   npm run audit -- --top=N               rows in the fan-in and matrix tables (default 25)
 *   npm run audit -- --json=<path>         also write the full report as JSON
 *
 * It never changes notes, names, blocks or the extracted tree. Run `npm run extract:lt` (or `extract`) first: the
 * report is only as fresh as the tree.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AUTO_LABEL, loadAsmTree, listAssetNames } from '../lib/asm-index.ts';
import type { AsmFile, AsmTree, AsmUnit } from '../lib/asm-index.ts';
import { listAsmFiles, loadJsonFile } from '../lib/notes-common.ts';
import type { Project } from '../project.ts';
import { noteProblem, templateLeads } from './note-floor.ts';
import { dataAsCode, unlikeTwins } from './suspects.ts';
import type { Suspect } from './suspects.ts';
import { mapSanity, printSanity } from './sanity.ts';
import { auditOverrides, instructionStarts, printOverrides } from './overrides.ts';
import type { OverrideAudit } from './overrides.ts';
import type { FileTypeEntry } from './assets.ts';
import type { SanityPart, SanityReport } from './sanity.ts';
import { span } from '../lib/timing.ts';
import { countExtract, printCounts } from './counts.ts';
import { drawSample, printSample, sampleSheet } from './sample.ts';
import { comparePort, printPortCompare } from './port-compare.ts';
import { extractAgeWarning } from '../lib/extract-age.ts';

export interface AuditOptions {
    group?: string;
    block?: string;
    blocks?: boolean;
    matrix?: boolean;
    /** List every suspect (suspects.ts) instead of counting them in the findings */
    suspects?: boolean;
    /** Print the sanity checks (sanity.ts) alone */
    sanity?: boolean;
    /** List the entries of overrides.json that do nothing (overrides.ts) */
    overrides?: boolean;
    /** List the labels that still have an automatic name, most referenced first; a string keeps one kind (`code`) */
    unnamed?: boolean | string;
    /** Count memory operands, comments and note shapes (counts.ts) */
    counts?: boolean;
    /** Draw a sample of units with this seed (sample.ts) */
    sample?: number;
    /** With sample: write the text of the drawn units to this file */
    sheet?: string;
    /** Compare each named unit with its twin in this region (port-compare.ts) */
    port?: string;
    top?: number;
    json?: string;
}

interface BlockDef {
    group: string;
    name: string;
    movable: boolean;
    order: number | null;
    scene: string | null;
    parts: number;
    start: number;
    end: number;
}

export interface BlockStats {
    name: string;
    group: string;
    scene: string | null;
    movable: boolean;
    order: number | null;
    parts: number;
    start: number;
    bank: number;
    bytes: number;
    lines: number;
    instructions: number;
    commented: number;
    topLabels: number;
    codeLabels: number;
    subLabels: number;
    autoTop: number;
    autoSub: number;
    blockNote: boolean;
    partNotesTop: number;
    partNotesSub: number;
    refsOut: number;
    refsIn: number;
    filesOut: number;
    filesIn: number;
    includes: number;
}

interface FanInLabel { label: string; file: string; refs: number; files: number }
interface FanInFile { file: string; group: string; refs: number; files: number; labels: number }
interface Pair { from: string; to: string; refs: number; labels: number; short: number; long: number; bank: number; rel: number }

const pct = (n: number, d: number) => (d === 0 ? '   -' : `${((100 * n) / d).toFixed(1)}%`.padStart(5));
const pad = (v: string | number, n: number) => String(v).padStart(n);

function readBlockDefs(project: Project): BlockDef[] {
    const raw = JSON.parse(readFileSync(join(project.dbDir, 'blocks.json'), 'utf-8')) as Record<string, Record<string, any>>;
    const defs: BlockDef[] = [];
    for (const [group, blocks] of Object.entries(raw)) {
        for (const [name, b] of Object.entries(blocks)) {
            const parts: Array<{ start: number; end: number }> = b.parts ? Object.values(b.parts) : [b];
            defs.push({
                group,
                name,
                movable: b.movable === true,
                order: typeof b.order === 'number' ? b.order : null,
                scene: typeof b.scene === 'string' ? b.scene : null,
                parts: parts.length,
                start: Math.min(...parts.map(p => p.start)),
                end: Math.max(...parts.map(p => p.end)),
            });
        }
    }
    return defs;
}

export function loadNotes(project: Project, kind: string, shared = true): Record<string, string> {
    const dir = join(project.notesDir, kind);
    const merged: Record<string, string> = { ...(shared && (kind === 'blockNotes' || kind === 'partNotes') ? project.sharedNotes?.[kind] : undefined) };
    if (!existsSync(dir)) return merged;
    for (const f of readdirSync(dir)) if (/^bank[0-9A-Fa-f]{2}\.json$/.test(f)) Object.assign(merged, loadJsonFile(join(dir, f)));
    return merged;
}

/** overrides.json against the extract: entries at no instruction, and those the same as in the region this one extends */
function overridesOf(project: Project, tree: AsmTree): OverrideAudit {
    const read = (dir: string, file: string): Record<string, any> => existsSync(join(dir, file)) ? JSON.parse(readFileSync(join(dir, file), 'utf-8')) : {};
    const parts: Array<{ name: string; start: number; end: number; type: string }> = [];
    for (const blocks of Object.values(read(project.dbDir, 'blocks.json'))) for (const [block, b] of Object.entries<any>(blocks)) {
        for (const [name, p] of Object.entries<any>(b.parts ?? { [block]: b })) parts.push({ name, start: p.start, end: p.end, type: p.type ?? 'Code' });
    }
    const files: Array<{ name: string; start: number; end: number }> = [];
    for (const scenes of Object.values(read(project.dbDir, 'files.json'))) for (const members of Object.values<any>(scenes)) for (const [name, f] of Object.entries<any>(members)) files.push({ name, start: f.start, end: f.end });
    let base: { name: string; overrides: Record<string, any> } | undefined;
    if (project.game) {
        const ext = JSON.parse(readFileSync(join(project.game.folder, 'game.json'), 'utf-8')).regions?.[project.region]?.extends as string | undefined;
        if (ext) base = { name: ext, overrides: read(join(project.game.folder, 'regions', ext), 'overrides.json') };
    }
    return auditOverrides({ overrides: read(project.dbDir, 'overrides.json'), starts: instructionStarts(tree), parts, files, base });
}

/** The sanity checks on a region: its database files and its extract */
function sanityOf(project: Project, tree: AsmTree): SanityReport {
    const read = (file: string): Record<string, any> => existsSync(join(project.dbDir, file)) ? JSON.parse(readFileSync(join(project.dbDir, file), 'utf-8')) : {};
    const parts: SanityPart[] = [], offsets = new Map<string, number>();
    for (const blocks of Object.values(read('blocks.json'))) for (const [block, b] of Object.entries<any>(blocks)) {
        for (const [name, p] of Object.entries<any>(b.parts ?? { [block]: b })) { parts.push({ name, block, start: p.start, end: p.end, type: p.type }); offsets.set(name, p.start); }
    }
    if (existsSync(project.namesDir)) for (const file of readdirSync(project.namesDir)) if (file.endsWith('.json')) {
        for (const [at, name] of Object.entries<string>(read(join('names', file)))) offsets.set(name, Number(at));
    }
    const blockNotes = loadNotes(project, 'blockNotes'), partNotes = loadNotes(project, 'partNotes');
    const count = new Map<string, number>();
    for (const p of parts) count.set(p.block, (count.get(p.block) ?? 0) + 1);
    // a block note explains a part only when the part is the whole block
    const explained = (p: SanityPart) => partNotes[p.name] !== undefined || (count.get(p.block) === 1 && blockNotes[p.block] !== undefined);
    const over = overridesOf(project, tree);
    // the RAM names of every region: a shared note may state the address of another one (note-address, blazer-R12)
    const regionDirs = project.game && existsSync(join(project.game.folder, 'regions')) ? readdirSync(join(project.game.folder, 'regions')).map(r => join(project.game!.folder, 'regions', r)) : [project.dbDir];
    const ramNames = regionDirs.flatMap(dir => existsSync(join(dir, 'mnemonics.json')) ? Object.keys(JSON.parse(readFileSync(join(dir, 'mnemonics.json'), 'utf-8'))).map(Number) : []);
    return mapSanity({ ramNames, deadOverrides: over.instructions ? over.dead : undefined, tree, parts, types: read('types.json') as Record<string, string>, rewrites: read('rewrites.json') as Record<string, number>, structs: project.structs ?? read('structs.json'), ownStructs: Object.keys(read('structs.json')), offsets, explained, fileTypes: (project.fileTypes ?? read('fileTypes.json')) as Record<string, FileTypeEntry> });
}

export function runAudit(project: Project, options: AuditOptions): boolean {
    const extractedDir = project.extractedDir;
    const state = project.core.readExtractState(extractedDir);
    if (state === null) console.warn(`! ${project.extracted}/ has no .extract-state.json marker; run '${project.commands.extractTagged}' for a trustworthy tree.`);
    else if (state.status !== 'complete') { console.error(`${project.extracted}/ is incomplete (.extract-state.json says '${state.status}'); run ${project.commands.extractTagged}`); return false; }
    // a blocks, names or merge step since the last extract: the counts below are of the map before it (dkc-F3)
    const stale = extractAgeWarning(project, 'this audit');
    if (stale) console.warn(stale);
    const ok = options.counts || options.sample !== undefined || options.port !== undefined ? auditReading(project, options) : auditTree(project, options);
    if (stale) console.warn(stale);
    return ok;
}

/** --counts, --sample and --port: the extract as text, the way a reader meets it */
function auditReading(project: Project, options: AuditOptions): boolean {
    const root = project.extractedDir, region = project.region;
    const writeJson = (value: unknown) => {
        if (!options.json) return;
        const path = resolve(options.json);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf-8');
    };
    if (options.counts) {
        const report = countExtract(root);
        console.log(printCounts(report, region, options.top).join('\n'));
        writeJson({ extractedDir: root, counts: report });
        return true;
    }
    if (options.sample !== undefined) {
        const report = drawSample(root, options.sample);
        console.log(printSample(report, region).join('\n'));
        if (options.sheet) {
            const path = resolve(options.sheet);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, sampleSheet(report, root).join('\n'), 'utf-8');
            console.log(`\nThe text of the ${report.strata.reduce((a, s) => a + s.drawn.length, 0)} units: ${path}`);
        }
        writeJson({ extractedDir: root, sample: report });
        return true;
    }
    const base = options.port!;
    if (!project.game) { console.error('audit --port needs a game folder: it reads the extract of the other region from local/<game>/extracted/'); return false; }
    const regions = Object.keys(project.core.readGameManifest(project.game.folder).regions);
    if (!regions.includes(base) || base === region) { console.error(`audit --port=<base>: <base> is another region of ${project.game.id}: ${regions.filter(r => r !== region).join(', ') || 'it has no other'}`); return false; }
    const baseRoot = project.core.gameWorkspace(project.game.folder, base).extractedDir;
    const state = project.core.readExtractState(baseRoot);
    if (state === null || state.status !== 'complete' || listAsmFiles(baseRoot).length === 0) { console.error(`${base} has no complete extract to compare with: npm run extract ${project.game.id} ${base}`); return false; }
    const report = comparePort(root, baseRoot, region, base, loadNotes(project, 'partNotes', false));
    console.log(printPortCompare(report).join('\n'));
    writeJson({ extractedDir: root, baseExtractedDir: baseRoot, port: report });
    return true;
}

function auditTree(project: Project, options: AuditOptions): boolean {
    const state = project.core.readExtractState(project.extractedDir);
    const extractedDir = project.extractedDir;

    const tree = loadAsmTree(extractedDir);
    if (tree.files.size === 0) { console.error(`${project.extracted}/ has no .asm files; run ${project.commands.extractTagged}`); return false; }

    if (options.unnamed !== undefined && options.unnamed !== false) {
        const list = unnamedLabels(tree, typeof options.unnamed === 'string' ? options.unnamed : undefined);
        console.log(printUnnamed(list, options.top ?? 40, typeof options.unnamed === 'string' ? options.unnamed : undefined).join('\n'));
        if (options.json) {
            const path = resolve(options.json);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify({ extractedDir, unnamed: list }, null, 2) + '\n', 'utf-8');
        }
        return true;
    }

    if (options.overrides) {
        const report = overridesOf(project, tree);
        console.log(printOverrides(report, options.top).join('\n'));
        if (options.json) {
            const path = resolve(options.json);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify({ extractedDir, overrides: report }, null, 2) + '\n', 'utf-8');
        }
        return true;
    }

    const sanity = span('sanity checks', () => sanityOf(project, tree));
    if (options.sanity) {
        console.log(printSanity(sanity, options.top).join('\n'));
        if (options.json) {
            const path = resolve(options.json);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify({ extractedDir, sanity }, null, 2) + '\n', 'utf-8');
        }
        return true;
    }

    const defs = readBlockDefs(project);
    const blockNotes = loadNotes(project, 'blockNotes');
    const partNotes = loadNotes(project, 'partNotes');
    const defByName = new Map(defs.map(d => [d.name, d]));

    // ------------------------------------------------------------------ per-block statistics
    const refsOut = new Map<string, number>(), refsIn = new Map<string, number>();
    const outFiles = new Map<string, Set<string>>(), inFiles = new Map<string, Set<string>>();
    const labelFan = new Map<string, { refs: number; from: Set<string> }>();
    const fileFan = new Map<string, { refs: number; from: Set<string>; labels: Set<string> }>();
    const pairs = new Map<string, { refs: number; labels: Set<string>; short: number; long: number; bank: number; rel: number }>();
    let internalRefs = 0;
    for (const r of tree.refs) {
        if (r.fileName === r.toFile) { internalRefs++; continue; }
        refsOut.set(r.fileName, (refsOut.get(r.fileName) ?? 0) + 1);
        refsIn.set(r.toFile, (refsIn.get(r.toFile) ?? 0) + 1);
        (outFiles.get(r.fileName) ?? outFiles.set(r.fileName, new Set()).get(r.fileName)!).add(r.toFile);
        (inFiles.get(r.toFile) ?? inFiles.set(r.toFile, new Set()).get(r.toFile)!).add(r.fileName);
        const lf = labelFan.get(r.to) ?? labelFan.set(r.to, { refs: 0, from: new Set() }).get(r.to)!;
        lf.refs++; lf.from.add(r.fileName);
        const ff = fileFan.get(r.toFile) ?? fileFan.set(r.toFile, { refs: 0, from: new Set(), labels: new Set() }).get(r.toFile)!;
        ff.refs++; ff.from.add(r.fileName); ff.labels.add(r.to);
        const key = `${r.fileName}\u0000${r.toFile}`;
        const p = pairs.get(key) ?? pairs.set(key, { refs: 0, labels: new Set(), short: 0, long: 0, bank: 0, rel: 0 }).get(key)!;
        p.refs++; p.labels.add(r.to); if (r.form !== 'module') p[r.form]++;
    }

    const stats: BlockStats[] = [];
    for (const file of tree.files.values()) {
        const def = defByName.get(file.name);
        const group = def?.group ?? file.group;
        let instructions = 0, commented = 0, codeLabels = 0, subLabels = 0, autoTop = 0, autoSub = 0, pnTop = 0, pnSub = 0;
        for (const u of file.units) {
            instructions += u.instructions; commented += u.commented;
            if (u.kind === 'code') codeLabels++;
            if (AUTO_LABEL.test(u.label)) autoTop++;
            if (partNotes[u.label] !== undefined) pnTop++;
            subLabels += u.subLabels.length;
            for (const s of u.subLabels) { if (AUTO_LABEL.test(s)) autoSub++; if (partNotes[s] !== undefined) pnSub++; }
        }
        stats.push({
            name: file.name,
            group,
            scene: def?.scene ?? (file.scene || null),
            movable: def?.movable ?? false,
            order: def?.order ?? null,
            parts: def?.parts ?? 0,
            start: def?.start ?? -1,
            bank: def ? def.start >> project.bankShift : -1,
            bytes: def ? def.end - def.start : 0,
            lines: file.lines,
            instructions,
            commented,
            topLabels: file.units.length,
            codeLabels,
            subLabels,
            autoTop,
            autoSub,
            blockNote: blockNotes[file.name] !== undefined,
            partNotesTop: pnTop,
            partNotesSub: pnSub,
            refsOut: refsOut.get(file.name) ?? 0,
            refsIn: refsIn.get(file.name) ?? 0,
            filesOut: outFiles.get(file.name)?.size ?? 0,
            filesIn: inFiles.get(file.name)?.size ?? 0,
            includes: file.includes.length,
        });
    }
    stats.sort((a, b) => a.group.localeCompare(b.group) || a.start - b.start || a.name.localeCompare(b.name));

    const groupNames = [...new Set(stats.map(s => s.group))];
    const byGroup = new Map<string, BlockStats[]>(groupNames.map(g => [g, stats.filter(s => s.group === g)]));
    const total = (list: BlockStats[]) => list.reduce((a, s) => ({
        blocks: a.blocks + 1, lines: a.lines + s.lines, instructions: a.instructions + s.instructions, commented: a.commented + s.commented,
        topLabels: a.topLabels + s.topLabels, subLabels: a.subLabels + s.subLabels, autoTop: a.autoTop + s.autoTop, autoSub: a.autoSub + s.autoSub,
        blockNotes: a.blockNotes + (s.blockNote ? 1 : 0), partNotesTop: a.partNotesTop + s.partNotesTop, partNotesSub: a.partNotesSub + s.partNotesSub,
        parts: a.parts + s.parts, refsOut: a.refsOut + s.refsOut, refsIn: a.refsIn + s.refsIn, movable: a.movable + (s.movable ? 1 : 0),
    }), { blocks: 0, lines: 0, instructions: 0, commented: 0, topLabels: 0, subLabels: 0, autoTop: 0, autoSub: 0, blockNotes: 0, partNotesTop: 0, partNotesSub: 0, parts: 0, refsOut: 0, refsIn: 0, movable: 0 });
    const totals = total(stats);

    // ------------------------------------------------------------------ findings
    const findings: string[] = [];
    const filesWithoutDef = [...tree.files.values()].filter(f => !defByName.has(f.name)).map(f => f.name);
    const defsWithoutFile = defs.filter(d => !tree.files.has(d.name)).map(d => d.name);
    if (defsWithoutFile.length) findings.push(`${defsWithoutFile.length} block(s) of blocks.json have no extracted file (stale tree?): ${defsWithoutFile.slice(0, 5).join(', ')}${defsWithoutFile.length > 5 ? ', ...' : ''}`);
    if (filesWithoutDef.length) findings.push(`${filesWithoutDef.length} extracted .asm file(s) are not blocks of blocks.json: ${filesWithoutDef.slice(0, 5).join(', ')}${filesWithoutDef.length > 5 ? ', ...' : ''}`);
    for (const [label, where] of tree.duplicates) findings.push(`label '${label}' is defined in ${where.join(' and ')}`);
    const odd = [...tree.files.values()].filter(f => f.oddLines.length);
    if (odd.length) findings.push(`${odd.length} file(s) have unexpected column-0 lines, first: ${odd[0].rel}: ${odd[0].oddLines[0].slice(0, 60)}`);
    const assetNames = listAssetNames(extractedDir);
    const missingInclude = new Set<string>();
    for (const f of tree.files.values()) for (const inc of f.includes) if (!tree.files.has(inc) && !assetNames.has(inc)) missingInclude.add(`${f.name} -> ${inc}`);
    if (missingInclude.size) findings.push(`${missingInclude.size} ?INCLUDE target(s) do not exist: ${[...missingInclude].slice(0, 3).join('; ')}`);
    const qualifierBad = tree.refs.filter(r => r.qualifier !== null && r.qualifier !== r.toFile);
    if (qualifierBad.length) findings.push(`${qualifierBad.length} qualified reference(s) name the wrong block, first: ${qualifierBad[0].qualifier}.${qualifierBad[0].to} in ${qualifierBad[0].fileName} (label is in ${qualifierBad[0].toFile})`);
    const closureGaps = new Set<string>();
    for (const r of tree.refs) {
        if (r.fileName === r.toFile) continue;
        if (!tree.files.get(r.fileName)!.includes.includes(r.toFile)) closureGaps.add(`${r.fileName} -> ${r.toFile}`);
    }
    if (closureGaps.size) findings.push(`${closureGaps.size} file pair(s) reference each other without an ?INCLUDE, first: ${[...closureGaps][0]}`);

    // an address whose bank the same routine also takes from the label (`LDA #$&x` with `LDA #$^x` or `#$*x`) moves with it
    const unpinned = new Map<string, number>();
    const bankAlso = new Set(tree.refs.filter(r => r.form === 'bank').map(r => `${r.fromLabel}\u0000${r.to}`));
    for (const r of tree.refs) {
        if (r.fileName === r.toFile || (r.form !== 'short' && r.form !== 'rel') || bankAlso.has(`${r.fromLabel}\u0000${r.to}`)) continue;
        if (defByName.get(r.toFile)?.movable) unpinned.set(r.toFile, (unpinned.get(r.toFile) ?? 0) + 1);
    }
    if (unpinned.size) findings.push(`2-byte references from other files target movable block(s), whose bank is chosen by the packer (bank-base hazard R-2): ${[...unpinned].map(([b, n]) => `${b} (${n})`).join(', ')}`);

    // ------------------------------------------------------------------ suspects
    const suspects: Array<[string, Suspect[]]> = [['that look like data, or are read with the wrong M or X', dataAsCode(tree)]];
    if (project.mainExtractedDir) {
        const main = existsSync(project.mainExtractedDir) ? loadAsmTree(project.mainExtractedDir) : null;
        if (main?.files.size) suspects.push(['named like a routine of the main region, but with other instructions (rename it, or say in a part note of this region what differs)', unlikeTwins(tree, main, loadNotes(project, 'partNotes', false))]);
        else findings.push('the main region is not extracted, so routines of the same name are not compared: extract it too');
    }
    if (!options.suspects) for (const [what, list] of suspects) {
        if (list.length) findings.push(`${list.length} routine(s) ${what}: ${list.slice(0, 5).map(s => s.label).join(', ')}${list.length > 5 ? ', ... (all: audit --suspects)' : ''}`);
    }

    const wrong = sanity.checks.filter(c => c.level === 'wrong' && c.hits.length);
    if (wrong.length) findings.push(`the map contradicts itself: ${wrong.map(c => `${c.hits.length} ${c.id}`).join(', ')} (what and why: audit --sanity)`);

    // ------------------------------------------------------------------ fan-in and matrices
    const top = options.top ?? 25;
    const fanLabels: FanInLabel[] = [...labelFan.entries()]
        .map(([label, v]) => ({ label, file: tree.labels.get(label)!.file, refs: v.refs, files: v.from.size }))
        .sort((a, b) => b.refs - a.refs || a.label.localeCompare(b.label));
    const fanFiles: FanInFile[] = [...fileFan.entries()]
        .map(([file, v]) => ({ file, group: tree.files.get(file)!.group, refs: v.refs, files: v.from.size, labels: v.labels.size }))
        .sort((a, b) => b.refs - a.refs || a.file.localeCompare(b.file));
    const filePairs: Pair[] = [...pairs.entries()]
        .map(([k, v]) => { const [from, to] = k.split('\u0000'); return { from, to, refs: v.refs, labels: v.labels.size, short: v.short, long: v.long, bank: v.bank, rel: v.rel }; })
        .sort((a, b) => b.refs - a.refs || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const groupOf = (file: string) => tree.files.get(file)?.group ?? '?';
    const groupMatrix = new Map<string, Map<string, number>>();
    for (const r of tree.refs) {
        if (r.fileName === r.toFile) continue;
        const a = groupOf(r.fileName), b = groupOf(r.toFile);
        const row = groupMatrix.get(a) ?? groupMatrix.set(a, new Map()).get(a)!;
        row.set(b, (row.get(b) ?? 0) + 1);
    }
    const crossRefs = tree.refs.length - internalRefs;

    // ------------------------------------------------------------------ print
    const out: string[] = [];
    const modeText = state ? state.mode : 'unknown';
    out.push(`Audit of ${extractedDir} (${tree.files.size} .asm files, ${modeText} extraction; blocks.json: ${defs.length} blocks in ${groupNames.length} groups)`);
    out.push('');

    const header = ['group', 'blocks', 'lines', 'instr', 'top', 'sub', 'auto%', 'bnote', 'pnote%', 'comm%', 'refs out', 'refs in'];
    const rows: string[][] = [header];
    const rowOf = (name: string, list: BlockStats[]) => {
        const t = total(list);
        return [name, String(t.blocks), String(t.lines), String(t.instructions), String(t.topLabels), String(t.subLabels),
            pct(t.autoTop + t.autoSub, t.topLabels + t.subLabels).trim(), `${t.blockNotes}/${t.blocks}`,
            pct(t.partNotesTop + t.partNotesSub, t.topLabels + t.subLabels).trim(), pct(t.commented, t.instructions).trim(), String(t.refsOut), String(t.refsIn)];
    };
    for (const g of groupNames) rows.push(rowOf(g, byGroup.get(g)!));
    rows.push(rowOf('TOTAL', stats));
    out.push('Coverage by group (auto% = auto-named labels / all labels; pnote% = labels with a part note; comm% = commented instructions)');
    out.push(...formatTable(rows, [0]));
    out.push('');
    out.push(`Labels: ${totals.topLabels} top-level + ${totals.subLabels} sub = ${totals.topLabels + totals.subLabels}; auto-named ${totals.autoTop} + ${totals.autoSub} = ${totals.autoTop + totals.autoSub}; named ${totals.topLabels + totals.subLabels - totals.autoTop - totals.autoSub}`);
    out.push(`Notes: ${totals.blockNotes} block notes, ${totals.partNotesTop + totals.partNotesSub} part notes on extracted labels (${Object.keys(partNotes).length} stored), ${Object.keys(loadNotes(project, 'comments')).length} stored comments, ${totals.commented} commented instructions of ${totals.instructions}`);
    const templates = templateLeads(Object.values(partNotes).filter(n => typeof n === 'string')), thin = Object.entries(partNotes).filter(([label, n]) => typeof n === 'string' && noteProblem(n, label, templates)).length;
    out.push(`Part notes below the floor of Documented (15 words, more than the label, no template or placeholder): ${thin} of ${Object.keys(partNotes).length}; npm run metrics lists the largest`);
    out.push(`Blocks: ${totals.blocks} (${totals.movable} movable), ${totals.parts} parts in blocks.json`);
    out.push(`References: ${tree.refs.length} (${internalRefs} inside a file, ${crossRefs} across files in ${filePairs.length} file pairs)`);
    out.push('');

    out.push(`Top ${top} fan-in labels (references from other files)`);
    out.push(...formatTable([['label', 'file', 'refs', 'files'], ...fanLabels.slice(0, top).map(l => [l.label, l.file, String(l.refs), String(l.files)])], [0, 1]));
    out.push('');
    out.push(`Top ${top} fan-in files`);
    out.push(...formatTable([['file', 'group', 'refs', 'files', 'labels'], ...fanFiles.slice(0, top).map(f => [f.file, f.group, String(f.refs), String(f.files), String(f.labels)])], [0, 1]));
    out.push('');

    const mHeader = ['from \\ to', ...groupNames];
    const mRows: string[][] = [mHeader];
    for (const a of groupNames) mRows.push([a, ...groupNames.map(b => { const n = groupMatrix.get(a)?.get(b) ?? 0; return n ? String(n) : '.'; })]);
    out.push('Cross-file references, group -> group (rows reference columns; diagonal = between two files of the same group)');
    out.push(...formatTable(mRows, [0]));
    out.push('');

    if (options.matrix) {
        const n = options.top ?? 40;
        out.push(`Top ${n} file -> file reference pairs (of ${filePairs.length})`);
        out.push(...formatTable([['from', 'to', 'refs', 'labels', 'short', 'long', 'bank', 'rel'], ...filePairs.slice(0, n).map(p => [p.from, p.to, String(p.refs), String(p.labels), String(p.short), String(p.long), String(p.bank), String(p.rel)])], [0, 1]));
        out.push('');
    }

    if (options.blocks) {
        const list = stats.filter(s => !options.group || s.group === options.group);
        out.push(`Blocks${options.group ? ` of group ${options.group}` : ''} (${list.length})`);
        out.push(...formatTable([['block', 'group', 'mov', 'bank', 'lines', 'instr', 'top', 'sub', 'auto', 'bnote', 'pnote', 'comm', 'out', 'in'],
            ...list.map(s => [s.name, s.group, s.movable ? 'y' : '', s.bank >= 0 ? s.bank.toString(16).toUpperCase().padStart(2, '0') : '?', String(s.lines), String(s.instructions),
                String(s.topLabels), String(s.subLabels), String(s.autoTop + s.autoSub), s.blockNote ? 'y' : '', `${s.partNotesTop + s.partNotesSub}`, String(s.commented), String(s.refsOut), String(s.refsIn)])], [0, 1]));
        out.push('');
    }

    if (options.suspects) for (const [what, list] of suspects) {
        out.push(`${list.length} routine(s) ${what}`);
        for (const s of list) out.push(`  ${s.label} (${s.file}): ${s.reason}`);
        out.push('');
    }

    if (options.block) printBlock(out, options.block, tree, stats, partNotes, defByName, filePairs);

    out.push(findings.length ? `Findings (${findings.length})` : 'Findings: none');
    for (const f of findings) out.push(`  - ${f}`);
    console.log(out.join('\n'));

    if (options.block && !tree.files.has(options.block)) { console.error(`\nblock '${options.block}' has no extracted file`); return false; }

    if (options.json) {
        const path = resolve(options.json);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify({
            extractedDir, mode: modeText, files: tree.files.size, blocksJson: defs.length,
            totals, groups: groupNames.map(g => ({ group: g, ...total(byGroup.get(g)!) })),
            blocks: stats, fanInLabels: fanLabels, fanInFiles: fanFiles, filePairs,
            groupMatrix: Object.fromEntries([...groupMatrix.entries()].map(([k, v]) => [k, Object.fromEntries(v)])),
            internalRefs, crossFileRefs: crossRefs, findings, sanity,
        }, null, 2) + '\n', 'utf-8');
        console.log(`\nWrote ${path}`);
    }
    return true;
}

function printBlock(out: string[], name: string, tree: AsmTree, stats: BlockStats[], partNotes: Record<string, string>, defByName: Map<string, BlockDef>, pairs: Pair[]): void {
    const file: AsmFile | undefined = tree.files.get(name);
    const s = stats.find(x => x.name === name);
    if (!file || !s) { out.push(`Block '${name}': no extracted file`, ''); return; }
    const def = defByName.get(name);
    out.push(`Block ${name} (${file.rel})`);
    out.push(`  group ${s.group}${s.scene ? `, scene ${s.scene}` : ''}, ${s.movable ? 'movable' : `pinned to bank ${s.bank.toString(16).toUpperCase().padStart(2, '0')}`}${s.order !== null ? `, order ${s.order}` : ''}, ${s.parts} part(s), ${def ? `${def.end - def.start} bytes (offset ${def.start}..${def.end})` : 'not in blocks.json'}`);
    out.push(`  block note: ${s.blockNote ? 'yes' : 'no'}; ${s.lines} lines, ${s.instructions} instructions, ${s.commented} commented; includes ${s.includes}; refs out ${s.refsOut} (${s.filesOut} files), in ${s.refsIn} (${s.filesIn} files)`);
    const fan = new Map<string, number>();
    for (const r of tree.refs) if (r.toFile === name && r.fileName !== name) fan.set(r.to, (fan.get(r.to) ?? 0) + 1);
    out.push(...formatTable([['label', 'kind', 'auto', 'note', 'instr', 'comm', 'subs', 'refs in'],
        ...file.units.map(u => [u.label, u.kind, AUTO_LABEL.test(u.label) ? 'y' : '', partNotes[u.label] !== undefined ? 'y' : '', String(u.instructions), String(u.commented), String(u.subLabels.length), String((fan.get(u.label) ?? 0) + u.subLabels.reduce((a, l) => a + (fan.get(l) ?? 0), 0))])], [0, 1]).map(l => '  ' + l));
    const outPairs = pairs.filter(p => p.from === name).slice(0, 8), inPairs = pairs.filter(p => p.to === name).slice(0, 8);
    if (outPairs.length) out.push('  references out: ' + outPairs.map(p => `${p.to} (${p.refs})`).join(', '));
    if (inPairs.length) out.push('  referenced by:  ' + inPairs.map(p => `${p.from} (${p.refs})`).join(', '));
    out.push('');
}

/** Left-align the columns listed in `left`, right-align the rest; two spaces between columns. */
function formatTable(rows: string[][], left: number[]): string[] {
    const widths = rows[0].map((_, c) => Math.max(...rows.map(r => (r[c] ?? '').length)));
    const render = (r: string[]) => r.map((v, c) => (left.includes(c) ? v.padEnd(widths[c]) : pad(v, widths[c]))).join('  ').trimEnd();
    const lines = rows.map(render);
    lines.splice(1, 0, widths.map(w => '-'.repeat(w)).join('  '));
    return lines;
}

/** Options that go in the next release: a warning that names what to use instead. Nobody called them (phase 6 of the plan) */
export function retiredAuditOptions(v: { matrix?: unknown; group?: unknown }): string[] {
    const out: string[] = [];
    if (v.matrix === true) out.push('audit --matrix goes in the next release: the references of one block are in audit --block=<name> ("referenced by"), all of them in audit --json=<path> (fanIn, groupMatrix)');
    if (v.group !== undefined) out.push('audit --group goes in the next release: audit --blocks has a group column, audit --json=<path> the rows to filter');
    return out;
}

export interface UnnamedLabel { label: string; file: string; refs: number; files: number; sub: boolean; first: string }

/** Labels with an automatic name (AUTO_LABEL) that something refers to, most references first: naming these raises Named most */
export function unnamedLabels(tree: AsmTree, kind?: string): UnnamedLabel[] {
    const fan = new Map<string, { refs: number; from: Set<string> }>();
    for (const r of tree.refs) {
        if (r.fromLabel === r.to || !AUTO_LABEL.test(r.to)) continue;
        const f = fan.get(r.to) ?? fan.set(r.to, { refs: 0, from: new Set() }).get(r.to)!;
        f.refs++; f.from.add(r.fileName);
    }
    const units = new Map<string, AsmUnit>();
    for (const file of tree.files.values()) for (const u of file.units) units.set(u.label, u);
    const out: UnnamedLabel[] = [];
    for (const [label, f] of fan) {
        const info = tree.labels.get(label);
        if (!info || (kind !== undefined && label.replace(/_[0-9A-F]{6}$/, '') !== kind)) continue;
        const body = units.get(info.top)?.body ?? [];
        const at = info.sub ? body.findIndex(l => l.trimStart().startsWith(`${label}:`)) + 1 : 0;
        const first = body.slice(at, at + 6).map(l => l.replace(/;.*$/, '').trim()).filter(Boolean).join(' | ').replace(new RegExp(`^${label}\\s*`), '');
        out.push({ label, file: info.file, refs: f.refs, files: f.from.size, sub: info.sub, first });
    }
    return out.sort((a, b) => b.refs - a.refs || a.label.localeCompare(b.label));
}

export function printUnnamed(list: UnnamedLabel[], top: number, kind?: string): string[] {
    const out = [`${list.length} referenced label(s)${kind ? ` of kind ${kind}` : ''} with an automatic name, most referenced first (--top=N for more, --json=<path> for all)`];
    for (const u of list.slice(0, top)) out.push(`  ${u.label}  ${u.refs} ref(s) from ${u.files} file(s), in ${u.file}${u.sub ? ' (sub-label)' : ''}`, `      ${u.first.slice(0, 160)}`);
    out.push('', 'Name them with a names spec, a group of the same kind at once (npm run names, core guide 14).');
    return out;
}
