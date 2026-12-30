/**
 * Milestones: one ladder per region, each rung with an exit check that a command measures (core guide 04, "Order of
 * work"). `metrics` computes it from the report, the traces, the counts of `audit --sanity` and what the map ran outside
 * code, and keeps it in the report as `milestone`, so that `npm start`, the site and the history can show it.
 *
 * Two rungs are not measured: M1 Boots and M2 Researched are recorded with their evidence (`npm run milestone` in
 * gaia-games), and so are P2 Differences and M9 Finished. Recorded evidence stays in every later report.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type MilestoneId = 'M0' | 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8' | 'M9' | 'P1' | 'P2';

/** What `npm run milestone <game> <region> <kind>` records, and the rung it settles */
export const RECORDED = { boots: 'M1', researched: 'M2', differences: 'P2', finished: 'M9' } as const;
export type RecordKind = keyof typeof RECORDED;

export interface MilestoneEvidence {
    /** YYYY-MM-DD */
    date: string;
    /** What was seen, with the path of a screenshot, a log or a page */
    evidence: string;
}

/** The numbers each measured rung needs. `mapped`, `accuracy`, `disputed` and `wrong` are those of the port (metrics/settings.json) */
export interface MilestoneThresholds { mapped: number; accuracy: number; disputed: number; wrong: number; named: number; documented: number }
export const DEFAULT_THRESHOLDS: MilestoneThresholds = { mapped: 95, accuracy: 90, disputed: 0, wrong: 0, named: 90, documented: 90 };

/** The thresholds of metrics/settings.json of gaia-games: `port` for M5 and M6, `milestones` for the rest and to override */
export function thresholdsOf(settings: any): MilestoneThresholds {
    const pick = (o: any) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => k in DEFAULT_THRESHOLDS && typeof v === 'number'));
    return { ...DEFAULT_THRESHOLDS, ...pick(settings?.port), ...pick(settings?.milestones) };
}

export const readThresholds = (root: string): MilestoneThresholds => {
    const path = join(root, 'metrics', 'settings.json');
    try { return thresholdsOf(existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : null); } catch { return { ...DEFAULT_THRESHOLDS }; }
};

export interface MilestoneInfo {
    name: string;
    /** The exit check in words; `{mapped}` and the like are the thresholds */
    check: string;
    /** The tools that serve this milestone: commands and GaiaMesen calls (core guide 03, "Which tool at which milestone") */
    tools: string[];
    /** What to do toward its check; `<game>` and `<region>` are filled in by `milestoneSteps` */
    steps: string[];
}

export const MILESTONES: Record<MilestoneId, MilestoneInfo> = {
    M0: { name: 'Set up', check: 'npm run new done, the ROM SHA-1 known, the byte-exact test passes',
        tools: ['npm start', 'npm run new', 'npm test'],
        steps: ['npm run gate <game> <region>: read why the byte-exact test fails, and repair the map (guide 04, "Byte-exact test")'] },
    M1: { name: 'Boots', check: 'the rebuilt ROM boots in Mesen to the title or the first input screen, recorded with npm run milestone ... boots',
        tools: ['load_rom', 'list_firmware', 'install_firmware', 'self_test', 'take_screenshot', 'compare_runs'],
        steps: [
            'On the Mesen server: get_capabilities (serverVersion 0.10.0 or later; the latest is on github.com/GaiaLabsDev/GaiaMesen/releases/latest), load_rom with the ROM of .env.local, load_gaia_db, self_test',
            'Run to the title or the first input screen; take_screenshot. A chip that needs firmware: list_firmware, install_firmware',
            'compare_runs of the original and the rebuilt ROM (local/<game>/rebuilt/<region>) from power-on',
            'npm run milestone <game> <region> boots -- --evidence="<what you saw, the screenshot path>"',
        ] },
    M2: { name: 'Researched', check: 'local/<game>/walkthrough/research.md with sources, the scenes the game boots through with ids in groups.json; recorded with npm run milestone ... researched',
        tools: ['web sources (guide 05)', 'list_recipes', 'run_recipe warp'],
        steps: [
            'Write local/<game>/walkthrough/research.md: sources with links, the scenes in the order the game reaches them (guide 05)',
            'Give the scenes the game boots through an id in groups.json',
            'npm run milestone <game> <region> researched -- --evidence="walkthrough/research.md, <n> scenes"',
        ] },
    M3: { name: 'Traced', check: 'a log kept with npm run trace that covers boot, the title and one gameplay scene: traces >= 1, executed code bytes > 0',
        tools: ['reset_cdl', 'run_recipe census_pc', 'run_recipe exec_coverage', 'save_cdl', 'mapping_session', 'npm run trace'],
        steps: [
            'Type no code by reading before this log: census types what ran, and the boot code comes with it (guide 04, "Order of work")',
            'reset_cdl, play boot, the title and one gameplay scene, save_cdl into local/<game>/mesen/raw',
            'npm run trace -- <log.cdl> --game=<game> --region=<region> --what="boot, title, first scene"',
            'Or record it as a playthrough: mapping_session start, play, mapping_session stop, then npm run trace -- local/<game>/sessions/<file>.gmap --game=<game> --region=<region> (guide 03, "Playthrough mapping")',
        ] },
    M4: { name: 'Code reached', check: '0 executed bytes outside Code, the vectors in config.json that the CPU takes are labels, audit --sanity called-hex 0',
        tools: ['npm run census', 'load_gaia_db', 'get_gaia_asm', 'trace_code', 'get_run_facts'],
        steps: [
            'npm run census -- <log.cdl> --game=<game> --region=<region> --out=local/<game>/specs/census.json --resolve, then npm run blocks -- <spec> --dry-run',
            'Settle its errors with trace_code and get_run_facts (guide 06, "First code ranges"), not a script of your own',
            'Replace the vector numbers that metrics lists in config.json with their labels; a vector that points inside a routine gets its label from a types.json entry (guide 12, "Vectors")',
        ] },
    M5: { name: 'Typed', check: 'Mapped >= {mapped} %, {disputed} bytes disputed, {wrong} wrong in audit --sanity',
        tools: ['get_addressing_stats', 'run_recipe dma_census', 'npm run render', 'npm run audit -- --sanity'],
        steps: [
            'Settle disputed bytes and wrong counts of audit --sanity first',
            'Type the largest raw blocks for what they are (npm run metrics <game> <region> lists them): get_addressing_stats for structs, run_recipe dma_census for files, npm run render to look',
        ] },
    M6: { name: 'Linked', check: 'accuracy >= {accuracy} %: the region is ready to port',
        tools: ['npm run metrics ("nothing refers to")', 'get_run_facts'],
        steps: [
            'The largest entries under "nothing refers to" (npm run metrics <game> <region>): link the table or pointer that leads there',
            'get_run_facts: the entry points and jump targets the log saw that the map does not link yet',
        ] },
    M7: { name: 'Named', check: 'named >= {named} % of the labels, with a name that is not generated',
        tools: ['npm run names', 'get_gaia_asm', 'get_naming_candidates', 'npm run audit -- --suspects'],
        steps: [
            'Name what you read, with a names spec (guide 14); the most referenced unnamed labels first',
            'After names from another region: npm run audit -- --game=<game> --region=<region> --suspects',
        ] },
    M8: { name: 'Documented', check: 'documented >= {documented} % (the units rule of guide 04, "Documented")',
        tools: ['npm run merge', 'npm run review', 'get_gaia_asm'],
        steps: [
            'Notes and comments by reading each routine, with npm run merge (guide 14); the undocumented units that npm run metrics lists first',
            'npm run review for what you read closely',
        ] },
    M9: { name: 'Finished', check: 'guide 04 "Final checklist" done, audit --sanity read places settled or noted, boot, menu, battle, save and sound spot-checked; recorded with npm run milestone ... finished',
        tools: ['everything', 'compare_runs', 'npm run audit -- --sanity'],
        steps: [
            'Guide 04, "Final checklist": each box, with its answer in the plan',
            'Spot-check boot, menus, battle, saving and sound in Mesen',
            'npm run milestone <game> <region> finished -- --evidence="<the checklist in the plan, the spot-checks>"',
        ] },
    P1: { name: 'Ported', check: 'the base region at M6 or later, port exact applied, 0 names that mean something else in the base (a routine that the Similar test of port finds counts as the same), every code twin that differs from the base with a part note of this region or its name in the plans or docs, 0 bytes disputed',
        tools: ['npm run port', 'npm run blocks', 'npm run names', 'npm run audit -- --suspects', 'npm run audit -- --port=<base>'],
        steps: [
            'npm run port -- --game=<game> --region=<region> --out=local/<game>/specs/port-blocks.json --names=local/<game>/specs/port-names.json',
            'Apply the exact specs (blocks, names; --dry-run first); read each conflict (guide 04, "Second region")',
        ] },
    P2: { name: 'Differences', check: 'a page of the differences exists, each missing and similar of port read or noted; recorded with npm run milestone ... differences',
        tools: ['npm run port', 'get_gaia_asm', 'compare_runs'],
        steps: [
            'Read each missing and similar entry of port, and write the page of the differences',
            'npm run milestone <game> <region> differences -- --evidence="<the page, what it covers>"',
        ] },
};

/** The rungs in order: a base region, and a region that extends another */
export const LADDERS = {
    base: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'] as MilestoneId[],
    port: ['M0', 'P1', 'P2', 'M7', 'M8', 'M9'] as MilestoneId[],
};

/** What the ladder is computed from. Null: not known in this report (it counts as passed, and is listed in `unknown`) */
export interface MilestoneFacts {
    test: 'pass' | 'fail' | null;
    mapped: { bytes: number; of: number };
    accuracy: { bytes: number; of: number };
    disputed: number;
    named: { labels: number; of: number };
    documented: { bytes: number; of: number } | null;
    traces: number;
    /** Bytes that the traces ran, whether or not the map has them as code. Null: not counted (an older report); then byTrace stands for it */
    executed: number | null;
    byTrace: number;
    /** Bytes that a trace ran which the map has not as code (data, Binary, nothing), the largest places first */
    outsideCode: { bytes: number; places: { name: string; at: number; bytes: number }[] } | null;
    /** Vectors of config.json that are still numbers and lead to code a trace ran */
    vectors: string[] | null;
    sanity: { wrong: number; calledHex: number } | null;
    /** The region this one extends, and the milestone of its last report */
    base: { region: string; reached: MilestoneId | null } | null;
    /** Names that mean something else in the base (the report's `agreement.conflicts`) */
    conflicts: number | null;
    /** Routines with a base routine's name and other instructions that port's Similar test finds the same; not in `conflicts` (iog-F11) */
    similar?: number;
    /** Code twins that differ from the base without a part note here or a mention in the plans or docs, and the first names. Null: not checked (no local plans); absent: an older report */
    unexplained?: { count: number; names: string[] } | null;
    evidence: Partial<Record<RecordKind, MilestoneEvidence>>;
}

export interface Rung {
    id: MilestoneId;
    /** null: not known in this report */
    ok: boolean | null;
    /** The current number or state, for "Now:" */
    now: string;
    /** Why a recorded rung counts without evidence: a later measured rung shows it */
    implied?: string;
}

export interface Milestone {
    ladder: 'base' | 'port';
    /** The highest rung whose check passes, with every rung before it; null below M0 */
    reached: MilestoneId | null;
    /** The next rung, null when the ladder is done */
    next: MilestoneId | null;
    /** YYYY-MM-DD since when `reached` holds, from the report before */
    since: string | null;
    rungs: Rung[];
    /** Rungs whose facts this report does not have */
    unknown?: MilestoneId[];
    /** What `npm run milestone` recorded; it stays in every later report */
    evidence: Partial<Record<RecordKind, MilestoneEvidence>>;
}

const pct = (part: number, of: number) => (of ? (100 * part) / of : 0);
const num = (n: number) => n.toLocaleString('en-US');
const kindOf = (id: MilestoneId) => (Object.entries(RECORDED).find(([, rung]) => rung === id)?.[0] ?? null) as RecordKind | null;

/** The exit check of a rung with the thresholds filled in */
export const milestoneCheck = (id: MilestoneId, t: MilestoneThresholds = DEFAULT_THRESHOLDS): string =>
    MILESTONES[id].check.replace(/\{(\w+)\}/g, (_, k: keyof MilestoneThresholds) => String(t[k]));

/** "M3 Traced" */
export const milestoneTitle = (id: MilestoneId | null): string => (id ? `${id} ${MILESTONES[id].name}` : 'below M0');

/** The steps of a rung for one region */
export const milestoneSteps = (id: MilestoneId, game: string, region: string): string[] =>
    MILESTONES[id].steps.map(s => s.replaceAll('<game>', game).replaceAll('<region>', region));

/** Each rung of the ladder, checked */
export function rungsOf(f: MilestoneFacts, ladder: 'base' | 'port', t: MilestoneThresholds = DEFAULT_THRESHOLDS): Rung[] {
    // mariokart-F8: what the logs ran, not what the map already types as code, which is M4's work
    const ran = f.executed ?? f.byTrace, traced = f.traces > 0 && ran > 0;
    const recorded = (id: MilestoneId): Rung => {
        const kind = kindOf(id)!, e = f.evidence[kind];
        if (e) return { id, ok: true, now: `recorded ${e.date}: ${e.evidence}` };
        if ((id === 'M1' || id === 'M2') && traced && f.test === 'pass') return { id, ok: true, now: 'not recorded', implied: 'a trace of the ROM that the byte-exact test rebuilds shows it' };
        return { id, ok: false, now: `not recorded yet (npm run milestone ... ${kind})` };
    };
    const check = (id: MilestoneId): Rung => {
        switch (id) {
            case 'M0': return { id, ok: f.test === 'pass', now: f.test === 'pass' ? 'the byte-exact test passes' : f.test === 'fail' ? 'the byte-exact test fails' : 'the byte-exact test did not run' };
            case 'M1': case 'M2': case 'P2': return recorded(id);
            case 'M9': {
                const r = recorded(id);
                return f.documented && pct(f.documented.bytes, f.documented.of) < t.documented && r.ok ? { ...r, now: `${r.now}; documented is below ${t.documented} % again` } : r;
            }
            case 'M3': return { id, ok: traced, now: `${f.traces} trace(s), ${f.executed === null ? `${num(f.byTrace)} bytes verified by a trace` : `${num(f.executed)} code bytes ran, ${num(f.byTrace)} mapped bytes verified by a trace`}` };
            case 'M4': {
                const parts: string[] = [];
                let ok: boolean | null = true;
                if (f.outsideCode === null) { ok = null; parts.push('executed bytes outside Code not counted'); }
                else if (f.outsideCode.bytes) { ok = false; parts.push(`${num(f.outsideCode.bytes)} executed bytes outside Code, in ${f.outsideCode.places.length} part(s)${f.outsideCode.places.length ? ` (${f.outsideCode.places.slice(0, 3).map(p => `${p.name} ${num(p.bytes)}`).join(', ')})` : ''}`); }
                else parts.push('0 executed bytes outside Code');
                if (f.vectors === null) { if (ok) ok = null; parts.push('vectors not checked'); }
                else if (f.vectors.length) { ok = false; parts.push(`vectors still numbers: ${f.vectors.join(', ')}`); }
                if (f.sanity === null) { if (ok) ok = null; parts.push('called-hex not counted'); }
                else if (f.sanity.calledHex) { ok = false; parts.push(`called-hex ${f.sanity.calledHex}`); }
                if (!f.traces) { ok = false; parts.unshift('no trace kept yet (npm run trace)'); }
                else if (!traced) { ok = false; parts.unshift(f.executed === null ? `${f.traces} trace(s), 0 bytes verified by a trace` : `${f.traces} trace(s), 0 code bytes ran`); }
                return { id, ok, now: parts.join('; ') };
            }
            case 'M5': {
                const m = pct(f.mapped.bytes, f.mapped.of);
                let ok: boolean | null = m >= t.mapped && f.disputed <= t.disputed;
                const parts = [`Mapped ${m.toFixed(1)} %`, `${num(f.disputed)} bytes disputed`];
                if (f.sanity === null) { if (ok) ok = null; parts.push('wrong not counted'); }
                else { if (f.sanity.wrong > t.wrong) ok = false; parts.push(`${f.sanity.wrong} wrong in audit --sanity`); }
                return { id, ok, now: parts.join(', ') };
            }
            case 'M6': { const a = pct(f.accuracy.bytes, f.accuracy.of); return { id, ok: a >= t.accuracy, now: `accuracy ${a.toFixed(1)} %` }; }
            case 'M7': { const n = pct(f.named.labels, f.named.of); return { id, ok: n >= t.named, now: `named ${n.toFixed(1)} % (${num(f.named.labels)} of ${num(f.named.of)} labels)` }; }
            case 'M8': {
                if (!f.documented) return { id, ok: false, now: 'documented is not measured by these tools' };
                const d = pct(f.documented.bytes, f.documented.of);
                return { id, ok: d >= t.documented, now: `documented ${d.toFixed(1)} %` };
            }
            case 'P1': {
                const parts: string[] = [];
                let ok: boolean | null = true;
                if (!f.base) { ok = null; parts.push('the base is not known'); }
                else {
                    const at = f.base.reached ? LADDERS.base.indexOf(f.base.reached) : -1;
                    if (at < LADDERS.base.indexOf('M6')) { ok = false; parts.push(`${f.base.region} is at ${milestoneTitle(f.base.reached)}, port waits for M6`); }
                    else parts.push(`${f.base.region} is at ${milestoneTitle(f.base.reached)}`);
                }
                if (f.conflicts === null) { if (ok) ok = null; parts.push('names shared with the base not compared'); }
                else { if (f.conflicts) ok = false; parts.push(`${f.conflicts} name(s) mean something else in the base${f.similar ? ` (${f.similar} the same through Similar)` : ''}`); }
                if (f.unexplained === null) { if (ok) ok = null; parts.push('differing code twins not checked (no local plans folder)'); }
                else if (f.unexplained) {
                    if (f.unexplained.count) ok = false;
                    const shown = f.unexplained.names.slice(0, 5);
                    parts.push(f.unexplained.count ? `${num(f.unexplained.count)} differing code twin(s) without a note of this region or a mention in the plans or docs: ${shown.join(', ')}${f.unexplained.count > shown.length ? ', ...' : ''} (npm run audit -- --port=${f.base?.region ?? '<base>'})` : 'every differing code twin explained');
                }
                if (f.disputed) ok = false;
                parts.push(`${num(f.disputed)} bytes disputed`);
                return { id, ok, now: parts.join(', ') };
            }
        }
    };
    return LADDERS[ladder].map(check);
}

/** The milestone of a region: the rungs, the highest one reached in order, and the next */
export function milestoneOf(f: MilestoneFacts, options: { ladder?: 'base' | 'port'; thresholds?: MilestoneThresholds; previous?: Pick<Milestone, 'reached' | 'since'> | null; date?: string } = {}): Milestone {
    const ladder = options.ladder ?? (f.base ? 'port' : 'base'), rungs = rungsOf(f, ladder, options.thresholds);
    return ladderOf(rungs, ladder, f.evidence, options.previous ?? null, options.date ?? new Date().toISOString().slice(0, 10));
}

/** `reached`, `next` and `since` from checked rungs: a rung that is not known counts as passed, and is listed in `unknown` */
export function ladderOf(rungs: Rung[], ladder: 'base' | 'port', evidence: Milestone['evidence'], previous: Pick<Milestone, 'reached' | 'since'> | null, date: string): Milestone {
    let reached: MilestoneId | null = null, next: MilestoneId | null = null;
    const unknown: MilestoneId[] = [];
    for (const r of rungs) {
        if (r.ok === false) { next = r.id; break; }
        if (r.ok === null) unknown.push(r.id);
        reached = r.id;
    }
    const since = previous && previous.reached === reached && previous.since ? previous.since : date;
    return { ladder, reached, next, since, rungs, ...(unknown.length ? { unknown } : {}), evidence };
}

/**
 * The milestone again after `npm run milestone` recorded (or removed) evidence: the measured rungs stay as the report
 * has them, the recorded ones and those that a recording implies are checked again
 */
export function withEvidence(m: Milestone, kind: RecordKind, e: MilestoneEvidence | null, date: string): Milestone {
    const evidence = { ...m.evidence };
    if (e) evidence[kind] = e; else delete evidence[kind];
    const id = RECORDED[kind];
    const rungs = m.rungs.map(r => {
        if (r.id !== id) return r;
        if (e) return { id, ok: true, now: `recorded ${e.date}: ${e.evidence}` };
        if (r.implied) return r;
        return { id, ok: false, now: `not recorded yet (npm run milestone ... ${kind})` };
    });
    return ladderOf(rungs, m.ladder, evidence, m, date);
}

/** "milestone M4 Code reached" when `now` is past `before` on the same ladder, else null: what `npm run commit` prints */
export function milestoneReached(before: Pick<Milestone, 'reached' | 'ladder'> | null | undefined, now: Pick<Milestone, 'reached' | 'ladder'> | null | undefined): string | null {
    if (!now?.reached) return null;
    const order = LADDERS[now.ladder], at = order.indexOf(now.reached), was = before?.reached && before.ladder === now.ladder ? order.indexOf(before.reached) : -1;
    return at > was ? `milestone ${now.reached} reached: ${MILESTONES[now.reached].name}` : null;
}

/** The counts of `audit --sanity` that the ladder reads, from its JSON report or from what gaia-games keeps of it ({ counts, levels }) */
export function sanityFacts(json: any): { wrong: number; calledHex: number } | null {
    const counts = json?.sanity?.counts ?? json?.counts;
    if (!counts || typeof counts !== 'object') return null;
    const levels: Record<string, string> = json?.levels ?? Object.fromEntries((json?.sanity?.checks ?? []).map((c: any) => [c.id, c.level]));
    const wrong = Object.entries(counts as Record<string, number>).filter(([id, n]) => n && levels[id] === 'wrong').reduce((s, [, n]) => s + n, 0);
    return { wrong, calledHex: (counts as Record<string, number>)['called-hex'] ?? 0 };
}

/** The facts a metrics report holds; what it does not hold (`outsideCode`, `vectors`, `sanity`, `base`) comes in `more` or stays unknown */
export function factsOf(r: any, more: Partial<MilestoneFacts> = {}): MilestoneFacts {
    const doc = r.documented ?? {};
    return {
        test: r.test ?? null,
        mapped: { bytes: r.mapped?.bytes ?? 0, of: r.mapped?.of ?? 0 },
        accuracy: { bytes: r.verified?.bytes ?? 0, of: (r.mapped?.bytes ?? 0) + (r.mapped?.opaque ?? 0) + (r.mapped?.arrays ?? 0) },
        disputed: r.verified?.disputed ?? 0,
        named: { labels: doc.named?.labels ?? 0, of: doc.named?.of ?? 0 },
        documented: typeof doc.of === 'number' ? { bytes: doc.bytes ?? 0, of: doc.of } : null,
        traces: r.traces?.length ?? 0,
        executed: null,
        byTrace: r.verified?.byTrace ?? 0,
        outsideCode: null, vectors: null, sanity: null, base: null,
        conflicts: r.agreement ? r.agreement.conflicts : null,
        similar: r.agreement?.similar ?? 0,
        unexplained: r.agreement?.unexplained === undefined ? undefined : r.agreement.unexplained === null ? null : { count: r.agreement.unexplained, names: (r.lists?.unexplainedTwins ?? []).map((t: { name: string }) => t.name) },
        evidence: { ...r.milestone?.evidence },
        ...more,
    };
}
