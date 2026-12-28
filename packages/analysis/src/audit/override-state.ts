/**
 * `audit --overrides --state [--spec=<path>]`: which entries of overrides.json change what the extractor reads.
 *
 * The extractor runs in memory with core's override diagnostic on (BlockReader.probeOverrides): for each entry and each
 * of its keys it records, on every read of the instruction, whether the state arrived there with another value (or
 * none known). The verdict of an entry:
 *
 *   needed     some arrival differs, for every key: the entry sets what nothing else sets, or keeps out the warning
 *              about a later reference that reaches it with another M/X (core counts that as an arrival that differs)
 *   partly     some keys are needed, others change nothing: trim it to the needed ones
 *   redundant  every key arrives with its value on every read: the entry changes nothing
 *   dead       no instruction is read there (or `D` in a part without direct page names): it never acts
 *
 * Removing one redundant key leaves every read the same, so removing all of them does too. The spec (`--spec`) is still
 * made in rounds, each checked against the extract of the region as it is: the asm of every block must come out the
 * same. A round that changes it is split until the entries that change it are found, and those stay. The spec's
 * `blocks` dry run then checks the bytes and the labels once more.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { DbGameRomModule } from '@gaialabs/core';
import type { Project } from '../project.ts';
import { STATE_KEYS } from './overrides.ts';

export type OverrideVerdict = 'needed' | 'partly' | 'redundant' | 'dead';
export interface KeyArrivals { reads: number; differs: number }
export interface OverrideState {
    at: number;
    entry: Record<string, unknown>;
    verdict: OverrideVerdict;
    /** The entry as it should be: null to remove it, the needed keys for `partly` */
    keep: Record<string, unknown> | null;
    keys: Record<string, KeyArrivals | null>;
}

/** The verdict of one entry from what the diagnostic recorded at its offset (undefined: never read) */
export function verdictOf(at: number, entry: Record<string, unknown>, seen: Readonly<Record<string, KeyArrivals>> | undefined): OverrideState {
    const keys: Record<string, KeyArrivals | null> = {};
    const needed: string[] = [], idle: string[] = [];
    let live = false;
    for (const k of Object.keys(entry)) {
        if (!STATE_KEYS.includes(k)) continue;
        const a = seen?.[k];
        keys[k] = a ? { reads: a.reads, differs: a.differs } : null;
        if (a && a.reads > 0) live = true;
        (a && a.differs > 0 ? needed : idle).push(k);
    }
    const others = Object.fromEntries(Object.entries(entry).filter(([k]) => !STATE_KEYS.includes(k)));
    const rest = Object.keys(others).length ? others : null;
    if (!live) return { at, entry, verdict: 'dead', keep: rest, keys };
    if (needed.length === 0) return { at, entry, verdict: 'redundant', keep: rest, keys };
    if (idle.length === 0) return { at, entry, verdict: 'needed', keep: entry, keys };
    return { at, entry, verdict: 'partly', keep: { ...Object.fromEntries(needed.map(k => [k, entry[k]])), ...others }, keys };
}

interface Run { asm: Map<string, string>; probe: Map<number, Record<string, KeyArrivals>> }

/** One extraction in memory, with the diagnostic on; the asm of every block. Console output of core is held back. */
function extract(project: Project, module: DbGameRomModule, rom: Uint8Array, withAsm = true): Run {
    const { BlockReader, BlockWriter, DbRootUtils } = project.core as any;
    const log = console.log, warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try {
        const reader = new BlockReader(rom, DbRootUtils.fromGameModule(module));
        const probe = reader.probeOverrides();
        const chunks = reader.analyzeAndResolve();
        const writer = new BlockWriter(reader);
        const asm = new Map<string, string>();
        if (withAsm) for (const c of chunks) if (c.parts?.length) asm.set(c.name, writer.generateAsm(c));
        return { asm, probe: probe.entries };
    } finally { console.log = log; console.warn = warn; }
}

const withSet = (module: DbGameRomModule, set: Map<string, Record<string, unknown> | null>): DbGameRomModule => {
    const overrides: Record<string, any> = { ...(module.overrides as any) };
    for (const [k, v] of set) { if (v === null) delete overrides[k]; else overrides[k] = v; }
    return { ...module, overrides } as DbGameRomModule;
};
const sameAsm = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/**
 * The verdicts of some entries of a module (a blocks spec's `overrides` operation): one extraction with the diagnostic.
 * A verdict holds for the map as it is: an entry that changes nothing now can become needed when a reference that
 * brings the state there goes, so the blocks command warns and does not refuse.
 */
export function statesOf(project: Project, module: DbGameRomModule, rom: Uint8Array, offsets: readonly number[]): OverrideState[] {
    const overrides = (module.overrides ?? {}) as Record<string, Record<string, unknown>>;
    const run = extract(project, module, rom, false);
    return offsets.filter(o => overrides[o] && Object.keys(overrides[o]).some(k => STATE_KEYS.includes(k)))
        .map(o => verdictOf(o, overrides[o], run.probe.get(o)));
}

export interface StateReport {
    total: number;
    counts: Record<OverrideVerdict, number>;
    states: OverrideState[];
    /** With --spec: the changes the rounds settled, and what the checks found */
    spec?: { set: Record<string, Record<string, unknown> | null>; rounds: number; kept: number[]; same: boolean };
}

/**
 * The verdicts of every entry, and with `withSpec` the rounds that remove and trim them. `only`: judge, remove and trim
 * just these entries (census: the ones its own spec adds); the others stay as they are.
 */
export function overrideStates(project: Project, module: DbGameRomModule, rom: Uint8Array, withSpec: boolean, log: (line: string) => void = () => {}, only?: ReadonlySet<number>): StateReport {
    const overrides = (module.overrides ?? {}) as Record<string, Record<string, unknown>>;
    const base = extract(project, module, rom);
    const states = Object.entries(overrides).filter(([k, e]) => (!only || only.has(Number(k))) && Object.keys(e).some(k => STATE_KEYS.includes(k)))
        .map(([k, e]) => verdictOf(Number(k), e, base.probe.get(Number(k)))).sort((a, b) => a.at - b.at);
    const counts: Record<OverrideVerdict, number> = { needed: 0, partly: 0, redundant: 0, dead: 0 };
    for (const s of states) counts[s.verdict]++;
    const report: StateReport = { total: states.length, counts, states };
    if (!withSpec) return report;

    // rounds: drop or trim what the last run calls redundant, check the asm, until nothing more goes
    const set = new Map<string, Record<string, unknown> | null>(), kept = new Set<number>();
    let current = module, run = base, rounds = 0;
    for (;;) {
        const now = (current.overrides ?? {}) as Record<string, Record<string, unknown>>;
        const changes = new Map<string, Record<string, unknown> | null>();
        for (const [k, e] of Object.entries(now)) {
            if (kept.has(Number(k)) || (only && !only.has(Number(k))) || !Object.keys(e).some(x => STATE_KEYS.includes(x))) continue;
            const v = verdictOf(Number(k), e, run.probe.get(Number(k)));
            if (v.verdict !== 'needed') changes.set(k, v.keep);
        }
        if (changes.size === 0) break;
        rounds++;
        const tryIt = (part: Map<string, Record<string, unknown> | null>): Run | null => {
            const r = extract(project, withSet(current, part), rom);
            return sameAsm(r.asm, base.asm) ? r : null;
        };
        let next = tryIt(changes);
        if (!next) {
            // split until the entries that change the asm are found; they stay as they are
            const good = new Map<string, Record<string, unknown> | null>();
            const search = (part: [string, Record<string, unknown> | null][]) => {
                const m = new Map([...good, ...part]);
                if (tryIt(m)) { for (const [k, v] of part) good.set(k, v); return; }
                if (part.length === 1) { kept.add(Number(part[0][0])); return; }
                const h = part.length >> 1;
                search(part.slice(0, h)); search(part.slice(h));
            };
            search([...changes]);
            next = good.size ? tryIt(good) : null;
            if (!next) { log(`  round ${rounds}: every change of it alters the asm; ${kept.size} entr(ies) kept`); continue; }
            for (const k of changes.keys()) if (!good.has(k)) changes.delete(k);
        }
        for (const [k, v] of changes) set.set(k, v);
        log(`  round ${rounds}: ${changes.size} entr(ies) removed or trimmed, the asm of every block the same${kept.size ? `; ${kept.size} kept since removing them alters it` : ''}`);
        current = withSet(current, changes);
        run = next;
    }
    report.spec = { set: Object.fromEntries([...set].sort((a, b) => Number(a[0]) - Number(b[0]))), rounds, kept: [...kept].sort((a, b) => a - b), same: true };
    return report;
}

const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');

export function printStates(report: StateReport, top = 10): string[] {
    const { counts, total } = report;
    const out = [`Overrides, as the extractor reads them: ${total} entr(ies) that set a register`,
        `  ${String(counts.needed).padStart(6)}  needed     the state arrives with another value (or none known) on some read`,
        `  ${String(counts.partly).padStart(6)}  partly     some keys needed, the others change nothing: trim to the needed ones`,
        `  ${String(counts.redundant).padStart(6)}  redundant  the state arrives with the entry's values on every read: it changes nothing`,
        `  ${String(counts.dead).padStart(6)}  dead       no instruction is read there: it never acts`];
    for (const v of ['partly', 'redundant', 'dead'] as const) {
        const list = report.states.filter(s => s.verdict === v);
        if (!list.length) continue;
        out.push(`  ${v}:`);
        for (const s of list.slice(0, top)) out.push(`    ${s.at} (${hex(s.at)}) ${JSON.stringify(s.entry)}${s.keep ? ` -> ${JSON.stringify(s.keep)}` : ''}  ${Object.entries(s.keys).map(([k, a]) => `${k} ${a ? `${a.differs}/${a.reads} differ` : 'never read'}`).join(', ')}`);
        if (list.length > top) out.push(`    ... ${list.length - top} more (--top=N, --json=<path> for all)`);
    }
    if (report.spec) {
        const n = Object.keys(report.spec.set).length;
        out.push(`  Spec: ${n} entr(ies) removed or trimmed in ${report.spec.rounds} round(s), the asm of every block the same after each${report.spec.kept.length ? `; ${report.spec.kept.length} kept since removing them alters the asm: ${report.spec.kept.slice(0, 5).join(', ')}` : ''}`);
    } else if (counts.partly + counts.redundant + counts.dead) out.push('  --spec=<path> writes a blocks spec that removes and trims them, checked in rounds.');
    return out;
}

/** The command: verdicts, and with `spec` a blocks spec of one `overrides` operation */
export async function runOverrideState(project: Project, options: { spec?: string; json?: string; top?: number }): Promise<boolean> {
    const module = await project.loadDb();
    const rom = new Uint8Array(readFileSync(project.romPath()));
    const report = overrideStates(project, module, rom, options.spec !== undefined, l => console.log(l));
    console.log(printStates(report, options.top).join('\n'));
    if (options.spec !== undefined && report.spec && Object.keys(report.spec.set).length === 0) console.log('\nNo spec written: nothing to remove or trim.');
    else if (options.spec !== undefined && report.spec) {
        const path = resolve(options.spec);
        mkdirSync(dirname(path), { recursive: true });
        const set = report.spec.set;
        // one entry per line, as overrides.json has them
        const lines = Object.entries(set).map(([k, v]) => `      ${JSON.stringify(k)}: ${v === null ? 'null' : JSON.stringify(v)}`);
        writeFileSync(path, `[\n  { "op": "overrides", "set": {\n${lines.join(',\n')}\n  } }\n]\n`, 'utf-8');
        console.log(`\nWrote ${path}: ${lines.length} change(s). Next: npm run blocks -- ${options.spec} --dry-run${project.regionFlag}; it must pass the byte-exact test with no label read differently.`);
    }
    if (options.json) {
        const path = resolve(options.json);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify({ overrides: report }, undefined, 2) + '\n', 'utf-8');   // a report, not a database file
    }
    return true;
}
