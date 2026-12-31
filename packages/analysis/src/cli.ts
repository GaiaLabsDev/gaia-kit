#!/usr/bin/env node
/** Command line of @gaialabs/analysis. The commands and their spec formats are described in AGENTS.md (`help <command>`). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ParseArgsConfig } from 'node:util';
import { CONFIG_FILES, findGameFolder, findProjectRoot, loadGameProject, loadProject } from './project.ts';
import type { Project } from './project.ts';
import { loadTiming, span } from './lib/timing.ts';
import { merge } from './notes/merge.ts';
import { mergeCheckCli, pruneNotes } from './notes/merge-check.ts';
import { applyNames, checkNames } from './notes/names.ts';
import { retiredAuditOptions, runAudit } from './audit/audit.ts';
import { runOverrideState } from './audit/override-state.ts';
import { applyBlocks } from './blocks/blocks-edit.ts';
import { runCensus } from './census/census.ts';
import { applyJson } from './json/json-edit.ts';
import { formatDatabase } from './json/json-format.ts';
import { runMetrics } from './metrics/metrics.ts';
import { sanityFacts } from './metrics/milestone.ts';
import { runReview } from './metrics/review.ts';
import { runTrace } from './metrics/trace.ts';
import { runBundles } from './metrics/bundles.ts';
import { runPort } from './port/port.ts';
import { runAudio } from './audio/audio.ts';
import { runRender } from './render/render.ts';
import { runQuery } from './query/query.ts';
import { runLabels } from './query/labels.ts';

type Values = Record<string, string | boolean | undefined>;
interface Command {
    usage: string;
    summary: string;
    options: NonNullable<ParseArgsConfig['options']>;
    /** Returns whether the command succeeded, or null when the arguments do not fit the usage. */
    run(project: Project, args: string[], values: Values): boolean | null | Promise<boolean | null>;
}

const flag = { type: 'boolean' } as const, text = { type: 'string' } as const;
const str = (v: string | boolean | undefined) => (typeof v === 'string' ? v : undefined);

const COMMANDS: Record<string, Command> = {
    audit: {
        usage: 'audit [--blocks] [--block=<name>] [--suspects] [--sanity] [--overrides [--state [--spec=<path>]]] [--unnamed [--kind=<kind>]] [--counts] [--sample=<seed> [--sheet=<path>]] [--port=<base>] [--top=N] [--json=<path>]',
        summary: 'report coverage, fan-in and cross-file references (read-only)',
        options: { blocks: flag, group: text, block: text, matrix: flag, suspects: flag, sanity: flag, overrides: flag, state: flag, spec: text, unnamed: flag, kind: text, counts: flag, sample: text, sheet: text, port: text, top: text, json: text },
        async run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (args.length > 0 || (top !== undefined && (!Number.isInteger(top) || top < 1))) return null;
            for (const w of retiredAuditOptions(v)) console.error(w);
            if ((v.state || v.spec !== undefined) && !v.overrides) return null;
            const seed = v.sample === undefined ? undefined : Number(v.sample);
            if (seed !== undefined && !Number.isInteger(seed)) return null;
            if (v.sheet !== undefined && seed === undefined) return null;
            if ([v.counts === true, seed !== undefined, v.port !== undefined].filter(Boolean).length > 1) return null;
            if (v.state || v.spec !== undefined) return runOverrideState(project, { spec: str(v.spec), json: str(v.json), top });
            const ok = runAudit(project, { group: str(v.group), block: str(v.block), blocks: v.blocks === true, matrix: v.matrix === true, suspects: v.suspects === true, sanity: v.sanity === true, overrides: v.overrides === true, unnamed: v.unnamed === true ? str(v.kind) ?? true : undefined, counts: v.counts === true, sample: seed, sheet: str(v.sheet), port: str(v.port), top, json: str(v.json) });
            return ok;
        },
    },
    names: {
        usage: 'names <spec.json> [--dry-run] [--local-only] | names --check',
        summary: 'add or rename labels everywhere they are mentioned',
        options: { check: flag, 'dry-run': flag, 'local-only': flag },
        run(project, args, v) {
            if (v.check) return args.length > 0 ? null : checkNames(project);
            return args.length !== 1 ? null : applyNames(project, args[0], { dryRun: v['dry-run'] === true, localOnly: v['local-only'] === true }).ok;
        },
    },
    merge: {
        usage: 'merge <spec.json> [--dry-run] [--add-only] | merge --check [--bank NN] | merge --prune <orphans.json> [--dry-run]',
        summary: 'write block notes, part notes and comments; check or prune the stored ones',
        options: { check: flag, bank: text, prune: flag, 'dry-run': flag, 'add-only': flag },
        run(project, args, v) {
            if (v.check) return args.length > 0 || v.prune || v['add-only'] ? null : mergeCheckCli(project, str(v.bank));
            if (args.length !== 1 || v.bank !== undefined || (v.prune && v['add-only'])) return null;
            const options = { dryRun: v['dry-run'] === true, addOnly: v['add-only'] === true };
            return (v.prune ? pruneNotes(project, args[0], options) : merge(project, args[0], options)).ok;
        },
    },
    blocks: {
        usage: 'blocks <spec.json> [--dry-run] [--errors=<file.json>]',
        summary: 'regroup, cut, retype and rename blocks, and change types, overrides and copdef, verified by a scratch rebuild',
        options: { 'dry-run': flag, errors: text },
        async run(project, args, v) {
            return args.length !== 1 ? null : (await applyBlocks(project, args[0], { dryRun: v['dry-run'] === true, errors: str(v.errors) })).ok;
        },
    },
    json: {
        usage: 'json <spec.json> [--dry-run] | json --format [<file>] [--dry-run]',
        summary: 'set or remove values in stringTypes.json, structs.json, fileTypes.json, groups.json, verified by a scratch rebuild; --format puts the database files into their layout',
        options: { 'dry-run': flag, format: flag },
        async run(project, args, v) {
            if (v.format) return args.length > 1 ? null : formatDatabase(project, { file: args[0], dryRun: v['dry-run'] === true });
            return args.length !== 1 ? null : (await applyJson(project, args[0], { dryRun: v['dry-run'] === true })).ok;
        },
    },
    census: {
        usage: 'census <file.cdl or .gmap> --out=<spec.json> [--gap=N] [--targets=<json>] [--log=<file.md>] [--keep-overrides] [--resolve [--max=N] [--no-unreached] [--unreached-max=<percent>]]',
        summary: 'turn a Mesen2 code/data log into a blocks spec: Code parts, M/X overrides, label types',
        options: { out: text, gap: text, targets: text, resolve: flag, max: text, 'no-unreached': flag, 'unreached-max': text, log: text, 'keep-overrides': flag },
        async run(project, args, v) {
            const num = (s: string | boolean | undefined) => (typeof s === 'string' ? Number(s) : undefined);
            const gap = num(v.gap), max = num(v.max);
            if (args.length !== 1 || typeof v.out !== 'string' || [gap, max].some(n => n !== undefined && (!Number.isInteger(n) || n < 0))) return null;
            return runCensus(project, args[0], { out: v.out, gap, max, targets: str(v.targets), resolve: v.resolve === true, unreached: v['no-unreached'] !== true, unreachedMax: num(v['unreached-max']), log: str(v.log), trim: v['keep-overrides'] !== true });
        },
    },
    metrics: {
        usage: 'metrics [--top=N] [--unnamed] [--json=<path>] [--test=pass|fail] [--traces=<dir>] [--sanity=<audit --sanity JSON>]',
        summary: 'measure how much is mapped, how much of it is verified, and how much is documented (read-only)',
        options: { top: text, unnamed: flag, json: text, test: text, traces: text, sanity: text },
        async run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (args.length > 0 || (top !== undefined && (!Number.isInteger(top) || top < 1)) || (v.test !== undefined && v.test !== 'pass' && v.test !== 'fail')) return null;
            const sanityFile = str(v.sanity);
            let sanity = null;
            if (sanityFile) { sanity = sanityFacts(JSON.parse(readFileSync(sanityFile, 'utf-8').replace(/^\uFEFF/, ''))); if (!sanity) { console.error(`Error: ${sanityFile} holds no counts of audit --sanity`); return false; } }
            return runMetrics(project, { top, unnamed: v.unnamed === true, json: str(v.json), test: v.test as 'pass' | 'fail' | undefined, traces: str(v.traces), sanity });
        },
    },
    review: {
        usage: 'review <part or file>... --by=<handle or role> [--person] [--checked=type,name,note] [--verified="<reason>"] [--dry-run] | review <part or file>... --remove | review --list',
        summary: 'record that somebody read a part or file and what they checked',
        options: { by: text, person: flag, checked: text, verified: text, remove: flag, list: flag, 'dry-run': flag },
        run(project, args, v) {
            if (v.list ? args.length > 0 : args.length === 0) return null;
            return runReview(project, args, { by: str(v.by), person: v.person === true, checked: str(v.checked), verified: str(v.verified), remove: v.remove === true, list: v.list === true, dryRun: v['dry-run'] === true });
        },
    },
    bundles: {
        usage: 'bundles <file.gmap or folder>... [--help-wanted] [--include-tainted] [--top=N] [--json=<path>]',
        summary: 'what GaiaMesen playthrough mapping bundles add up to; --help-wanted lists Code parts nothing ran yet (read-only)',
        options: { 'help-wanted': flag, 'include-tainted': flag, top: text, json: text },
        run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (args.length === 0 || (top !== undefined && (!Number.isInteger(top) || top < 1))) return null;
            return runBundles(project, args, { helpWanted: v['help-wanted'] === true, includeTainted: v['include-tainted'] === true, top, json: str(v.json) });
        },
    },
    trace: {
        usage: 'trace <file.cdl or .gmap> [--what="<what was played>"] [--name=<name>] [--out=<path>] [--unchecked]',
        summary: 'keep what an emulator ran as ranges, which the metrics count as evidence (a .gmap: without its tainted segments)',
        options: { what: text, name: text, out: text, unchecked: flag },
        run(project, args, v) {
            return args.length !== 1 ? null : runTrace(project, args[0], { what: str(v.what), name: str(v.name), out: str(v.out), unchecked: v.unchecked === true });
        },
    },
    port: {
        usage: 'port --region=<region> [--from=<base region>] [--out=<blocks spec>] [--names=<names spec>] [--diff=<file>] [--top=N]',
        summary: 'carry the map of the base region over to another region: what matches for certain, and what to read (read-only)',
        options: { from: text, out: text, names: text, diff: text, top: text },
        async run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (args.length > 0 || project.game === null || (top !== undefined && (!Number.isInteger(top) || top < 1))) return null;
            const regions = JSON.parse(readFileSync(join(project.game.folder, 'game.json'), 'utf-8')).regions as Record<string, { extends?: string }>;
            const from = str(v.from) ?? regions[project.region]?.extends;
            if (from === undefined) { console.error(`${project.region} extends no region: name the base with --from=<region>`); return false; }
            const base = await loadGameProject(project.game.folder, { region: from });
            return runPort({ from: base, to: project, out: str(v.out), names: str(v.names), diff: str(v.diff), top });
        },
    },
    show: {
        usage: 'show <target>... [--bare] [--lines=N] [--refs] [--json]',
        summary: 'print the part that holds a label, offset or CPU address: block, notes and lines of the extract (read-only)',
        options: { bare: flag, lines: text, refs: flag, json: flag },
        run(project, args, v) {
            const lines = v.lines === undefined ? undefined : Number(v.lines);
            if (!args.length || (lines !== undefined && (!Number.isInteger(lines) || lines < 1))) return null;
            return runQuery(project, 'show', args, { bare: v.bare === true, lines, refs: v.refs === true, json: v.json === true });
        },
    },
    refs: {
        usage: 'refs <target>... [--raw] [--top=N] [--json]',
        summary: 'who refers to a label, offset, range or RAM: linked references, RAM uses, and with --raw unlinked candidates (read-only)',
        options: { raw: flag, top: text, json: flag },
        run(project, args, v) {
            const top = v.top === undefined ? undefined : Number(v.top);
            if (!args.length || (top !== undefined && (!Number.isInteger(top) || top < 1))) return null;
            return runQuery(project, 'refs', args, { raw: v.raw === true, top, json: v.json === true });
        },
    },
    labels: {
        usage: 'labels [--notes] [--out=<path>]',
        summary: 'write the names, RAM names and comments of the region as one file for an emulator or a viewer (writes only that file)',
        options: { notes: flag, out: text },
        run(project, args, v) { return args.length ? null : runLabels(project, { out: str(v.out), notes: v.notes === true }); },
    },
    audio: {
        usage: 'audio [<file>...] [--out=<folder>]',
        summary: 'write samples as WAV, and the songs of Illusion of Gaia as MIDI with a SoundFont (writes only those files)',
        options: { out: text },
        run(project, args, v) { return runAudio(project, args, { out: str(v.out) }); },
    },
    render: {
        usage: 'render <file>... | render --range=<start>-<end> [--codec=<codec>] [--bpp=N] [--width=<tiles>] [--palette=<file> [--row=N]] [--scale=N] [--out=<folder or .png>]',
        summary: 'draw files or ROM ranges as PNG, with their view or the one given (writes only PNG files)',
        options: { range: text, codec: text, bpp: text, width: text, palette: text, row: text, scale: text, out: text },
        run(project, args, v) {
            const num = (s: string | boolean | undefined) => s === undefined ? undefined : Number(s);
            const [bpp, width, row, scale] = [v.bpp, v.width, v.row, v.scale].map(num);
            if ([bpp, width, row, scale].some(n => n !== undefined && (!Number.isInteger(n) || n < 0))) return null;
            if (!args.length && v.range === undefined) return null;
            return runRender(project, args, { range: str(v.range), codec: str(v.codec), bpp, width, palette: str(v.palette), row, scale, out: str(v.out) });
        },
    },
};

const COMMON = { project: text, game: text, region: text, help: { type: 'boolean', short: 'h' } } as const;

function printHelp(name?: string): boolean {
    if (name !== undefined) {
        const guide = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
        const section = guide.split(/^(?=## )/m).find(s => s.startsWith(`## ${name}\n`));
        if (section) { console.log(section.trim()); return true; }
        console.error(`Unknown command: ${name}`);
    }
    const lines = Object.entries(COMMANDS).map(([n, c]) => `  ${n.padEnd(8)} ${c.summary}`);
    (name === undefined ? console.log : console.error)(`Usage: gaia-analysis <command> [options]\n\n${lines.join('\n')}\n  help     help <command> prints the options and the spec format\n\nOptions of every command: --project=<dir> (default: the nearest folder with gaia.config.ts), --region=<name>\nIn a repository with games/<id>/game.json: --game=<id> --region=<name>`);
    return name === undefined;
}

async function main(argv: string[]): Promise<boolean> {
    await loadTiming();
    return span(`analysis ${argv[0] ?? ''}`.trim(), () => run(argv));
}

async function run(argv: string[]): Promise<boolean> {
    const [name, ...rest] = argv;
    if (name === undefined || name === '--help' || name === '-h') return printHelp();
    if (name === 'help') return printHelp(rest[0]);
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) return printHelp(name);

    const usage = (message?: string) => { console.error(`${message ? `${message}\n` : ''}Usage: ${command.usage}\nDetails: help ${name}`); return false; };
    let parsed;
    try { parsed = span('parse arguments', () => parseArgs({ args: rest, options: { ...COMMON, ...command.options }, allowPositionals: true })); } catch (e) { return usage((e as Error).message); }
    const values = parsed.values as Values;
    if (values.help) return printHelp(name);

    const from = str(values.project) ?? process.cwd(), id = str(values.game), region = str(values.region);
    let project: Project;
    const root = id === undefined ? str(values.project) ?? findProjectRoot(from) : null;
    const game = id !== undefined || root === null || !CONFIG_FILES.some(f => existsSync(join(root, f))) ? findGameFolder(from, id) : null;
    if (game !== null) project = await span('load project', () => loadGameProject(game, { region }));
    else if (id !== undefined) { console.error(`There is no games/${id}/game.json in this folder or above it.`); return false; }
    else if (root === null) { console.error('No gaia.config.ts in this folder or above it; use --project=<dir>, or --game=<id> in a repository with game folders.'); return false; }
    else project = await loadProject(root, region);
    const ok = await span(`run ${name}`, () => command.run(project, parsed.positionals, values));
    return ok ?? usage();
}

main(process.argv.slice(2)).then(
    ok => { if (!ok) process.exitCode = 1; },
    error => { console.error(`Error: ${error instanceof Error ? error.message : error}`); process.exitCode = 1; },
);
