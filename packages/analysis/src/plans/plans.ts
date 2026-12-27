/**
 * The shared plan files of a game in gaia-games: `local/<game>/plans/requests.md` (requests for the tools),
 * `plans/messages.md` (messages for whoever works on the game next) and `plans/feedback.md` (what the mapping agent
 * says about the tools and the process, for the tools agent). Several writers share them: the mapping agent, the
 * agent who works on the tools, and User. These functions read them, change one entry at a time, and find a change that
 * went backwards, such as a status reset by an editor that wrote back an older copy of the whole file.
 *
 *   - [ ] R1 {built tools/iog-r1 a1b2c3d} `blocks`: what is wrong
 *     Case: ... (indented lines below an entry belong to it)
 *     Kit (2026-12-26, built): what the tools agent did
 *   - [ ] M1 (2026-12-25): `types.json` holds dead entries
 *     What to do, and how to see that it is done.
 *
 * gaia-games (`npm run request`, `npm run message`, `npm run commit`) and the `npm start` of gaia-kit use this module.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { writeFileAtomic } from '../lib/write-file.ts';

/** The statuses of a request, in the order a request moves through them */
export const STATUSES = ['open', 'accepted', 'needs-user', 'declined', 'built', 'released'] as const;
export type RequestStatus = (typeof STATUSES)[number];
/** How far a status is; a change to a lower rank goes backwards */
const RANK: Record<string, number> = { open: 0, accepted: 1, 'needs-user': 1, declined: 2, built: 2, released: 3 };
/** The words that follow a status in its tag */
export const STATUS_WORDS: Record<string, string[]> = { built: ['<branch>', '<commit>'], released: ['<commit>'] };

/** One entry of a plan file: its line "- [ ] ..." and the indented lines below it */
export interface PlanEntry {
    /** `R<n>` or `M<n>`, null when the entry has no id */
    short: string | null;
    done: boolean;
    /** The line without "- [ ] " */
    text: string;
    /** The lines below the entry, without their first two spaces; blank lines inside the entry included */
    body: string[];
    /** Line numbers in the file: the entry's line, and the line after its last non-blank line */
    start: number;
    end: number;
}

export interface Request extends PlanEntry {
    game?: string;
    /** `<game>-R<n>` when the game is known */
    id: string | null;
    /** The first word of the tag, "open" without a tag */
    status: string;
    /** The rest of the tag */
    words: string[];
    /** The text after the id and the tag */
    title: string;
}

/**
 * The kinds of feedback: what helped, what slowed down, a mistake and how it was found, a change to the process, and a
 * concern: something the agent thinks is wrong or risky and cannot settle itself (what it saw, what it would do)
 */
export const FEEDBACK_KINDS = ['works', 'friction', 'pitfall', 'idea', 'concern'] as const;

/**
 * The answers of the tools agent to feedback, in a `Kit (<date>, <answer>): <text>` line under the entry. `user` passes
 * the entry on to User; it stays open, as with `planned` and `request`. The others close it
 */
export const FEEDBACK_ANSWERS = ['planned', 'request', 'user', 'noted', 'no-change', 'done'] as const;
/** The answers that leave an entry open */
export const FEEDBACK_OPEN_ANSWERS = ['planned', 'request', 'user'] as const;

/** One `Kit (<date>, <answer>): <text>` line under a feedback entry */
export interface FeedbackAnswer {
    date: string;
    answer: string;
    text: string;
}

const KIT_LINE = /^Kit \((\d{4}-\d{2}-\d{2}), ([^)]+)\): ?(.*)$/;

/** The answers of the tools agent under an entry, oldest first */
export function feedbackAnswers(entry: Pick<PlanEntry, 'body'>): FeedbackAnswer[] {
    return entry.body.flatMap(line => {
        const m = KIT_LINE.exec(line);
        return m ? [{ date: m[1], answer: m[2].trim(), text: m[3] }] : [];
    });
}

/** An entry of feedback.md: - [ ] F3 (2026-12-27, jp, pitfall) `blocks --dry-run`: what it is about */
export interface Feedback extends PlanEntry {
    date: string | null;
    region: string | null;
    kind: string | null;
    /** The text after the parentheses */
    title: string;
}

export interface Message extends PlanEntry {
    /** The text after "- [ ] " */
    title: string;
}

const ENTRY = /^- \[( |x)\] (.*)$/;
const REQUEST = /^(?:(R\d+)\b\s*)?(?:\{([^}]*)\}\s*)?(.*)$/;

const splitLines = (text: string): string[] => text.split(/\r?\n/);
/** The line ending of a file: CRLF when it has one, so that an edit does not change every line */
const eolOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n');

/** Every entry of a plan file. An entry ends at a line at the margin: the next entry, a heading or a paragraph */
export function parseEntries(text: string): PlanEntry[] {
    const lines = splitLines(text), entries: PlanEntry[] = [];
    let current: PlanEntry | null = null;
    lines.forEach((line, i) => {
        const m = ENTRY.exec(line);
        if (m) {
            entries.push(current = { short: /^([RMF]\d+)\b/.exec(m[2])?.[1] ?? null, done: m[1] === 'x', text: m[2], body: [], start: i, end: i + 1 });
        } else if (current && line.startsWith('  ')) {
            current.body.push(line.slice(2));
            current.end = i + 1;
        } else if (current && line.trim() === '') {
            current.body.push('');
        } else current = null;
    });
    for (const e of entries) e.body = e.body.slice(0, e.end - e.start - 1);
    return entries;
}

/** Every entry of a requests.md; with `game`, its `id` is `<game>-R<n>` */
export function parseRequests(text: string, game?: string): Request[] {
    return parseEntries(text).map(e => {
        const [, short = null, tag = '', title = ''] = REQUEST.exec(e.text) ?? [];
        const [status = 'open', ...words] = tag.trim().split(/\s+/).filter(Boolean);
        return { ...e, ...(game === undefined ? {} : { game }), id: short && game !== undefined ? `${game}-${short}` : null, short, status, words, title };
    });
}

/** Every entry of a messages.md */
export function parseMessages(text: string): Message[] {
    return parseEntries(text).map(e => ({ ...e, title: e.text }));
}

const FEEDBACK = /^F\d+ \((\d{4}-\d{2}-\d{2}), ([^,)]+), ([^,)]+)\)\s*(.*)$/;

/** Every entry of a feedback.md */
export function parseFeedback(text: string): Feedback[] {
    return parseEntries(text).map(e => {
        const m = FEEDBACK.exec(e.text);
        return { ...e, date: m?.[1] ?? null, region: m?.[2] ?? null, kind: m?.[3] ?? null, title: m?.[4] ?? e.text };
    });
}

/** The date of today on this machine, YYYY-MM-DD */
export const today = (): string => new Date().toLocaleDateString('sv');

/** The next free id with this letter: one more than the largest */
export function nextId(entries: PlanEntry[], letter: 'R' | 'M' | 'F'): string {
    const numbers = entries.map(e => e.short).filter((s): s is string => s?.[0] === letter).map(s => Number(s.slice(1)));
    return `${letter}${Math.max(0, ...numbers) + 1}`;
}

function find<T extends PlanEntry>(entries: T[], short: string): T {
    const found = entries.filter(e => e.short === short);
    if (found.length === 0) throw new Error(`there is no entry ${short}`);
    if (found.length > 1) throw new Error(`${short} is there ${found.length} times: give the others their own id first`);
    return found[0];
}

/** Replaces lines [start, end) of a text by `insert`, keeping its line ending */
function splice(text: string, start: number, end: number, insert: string[]): string {
    const lines = splitLines(text);
    lines.splice(start, end - start, ...insert);
    return lines.join(eolOf(text));
}

/** Adds an entry with its body after the last entry of the file, or at its end */
export function appendEntry(text: string, line: string, body: string[] = []): string {
    const entries = parseEntries(text), lines = splitLines(text), block = [`- [ ] ${line}`, ...body.map(b => (b === '' ? '' : `  ${b}`))];
    if (entries.length) return splice(text, entries.at(-1)!.end, entries.at(-1)!.end, block);
    while (lines.length && lines.at(-1) === '') lines.pop();
    return [...lines, ...(lines.length ? [''] : []), ...block, ''].join(eolOf(text));
}

/** Adds lines under an entry, after its last line */
export function addLines(text: string, short: string, add: string[]): string {
    const e = find(parseEntries(text), short);
    return splice(text, e.end, e.end, add.map(a => `  ${a}`));
}

/** Sets the done mark of an entry */
export function setDone(text: string, short: string, done: boolean): string {
    const e = find(parseEntries(text), short);
    return splice(text, e.start, e.start + 1, [`- [${done ? 'x' : ' '}] ${e.text}`]);
}

/** Sets the status tag of a request, keeping its id and title */
export function setStatus(text: string, short: string, status: string, words: string[] = []): string {
    const r = find(parseRequests(text), short);
    return splice(text, r.start, r.start + 1, [`- [${r.done ? 'x' : ' '}] ${short} {${[status, ...words].join(' ')}} ${r.title}`]);
}

/** What is wrong with the status and words of a tag: null when nothing */
export function statusProblem(status: string, words: string[]): string | null {
    if (!(STATUSES as readonly string[]).includes(status)) return `"${status}" is no status: ${STATUSES.join(', ')}`;
    const want = STATUS_WORDS[status] ?? [];
    if (words.length !== want.length) return `{${status}} takes ${want.length ? want.join(' ') : 'no words'}, not "${words.join(' ')}"`;
    return null;
}

/** A line that a command or a tools agent signed with its date: never changed or removed afterwards */
export const SIGNED = /^(?:Kit|Retest|Note|Done|Withdrawn) \(\d{4}-\d{2}-\d{2}\b/;

/**
 * What went backwards from one version of a plan file to the next: an entry that is gone or has a second copy, a tick
 * taken back, a status of lower rank, a signed line (`Kit (<date>, ...)`, `Retest (<date>)`, ...) that is gone. The asker's own text may change. [] when nothing.
 * The commands of gaia-games make each change on its own and commit it; this finds a change made by writing back an
 * older copy of the file.
 */
export function planRegressions(before: string, after: string, kind: 'requests' | 'messages' | 'feedback' = 'requests'): string[] {
    const problems: string[] = [];
    const parse = kind === 'requests' ? parseRequests : kind === 'feedback' ? parseFeedback : parseMessages;
    const old = parse(before), now = parse(after);
    const count = (entries: PlanEntry[]) => { const seen = new Map<string, number>(); for (const e of entries) if (e.short) seen.set(e.short, (seen.get(e.short) ?? 0) + 1); return seen; };
    const was = count(old);
    // a second copy that was there already is a problem of its own, not of this change
    for (const [short, n] of count(now)) if (n > 1 && n > (was.get(short) ?? 0)) problems.push(`${short} is there ${n} times`);
    // the n-th entry with an id before is the n-th with that id now: an id that is there twice still pairs up
    const nth = (entries: PlanEntry[], e: PlanEntry) => entries.filter(x => x.short === e.short).indexOf(e);
    for (const o of old) {
        if (!o.short) continue;
        const n = now.filter(e => e.short === o.short)[nth(old, o)];
        if (!n) { problems.push(`${o.short} is gone`); continue; }
        if (o.done && !n.done) problems.push(`${o.short} was ticked [x], and is open again`);
        if (kind === 'requests') {
            const os = (o as Request).status, ns = (n as Request).status;
            if ((RANK[ns] ?? 0) < (RANK[os] ?? 0)) problems.push(`${o.short} went from {${os}} back to {${ns}}`);
        }
        const kept = new Set(n.body.map(l => l.trim()));
        const lost = o.body.filter(l => SIGNED.test(l.trim()) && !kept.has(l.trim()));
        if (lost.length) problems.push(`${o.short} lost ${lost.length} line(s): "${lost[0].trim().slice(0, 70)}${lost[0].trim().length > 70 ? '…' : ''}"`);
    }
    return problems;
}

/** A lock for one file, outside the repository, so that no commit picks it up. Stale after this many ms */
const STALE = 30_000, WAIT = 100, TRIES = 150;
const lockPath = (path: string): string => resolve(tmpdir(), `gaia-plan-${createHash('sha1').update(resolve(path).toLowerCase()).digest('hex').slice(0, 16)}.lock`);
const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Runs `fn` while this process alone holds the lock of `path`. Waits for another holder, up to 15 s */
export function withFileLock<T>(path: string, fn: () => T): T {
    const lock = lockPath(path);
    let fd: number | null = null;
    for (let n = 1; fd === null; n++) {
        try { fd = openSync(lock, 'wx'); } catch (error) {
            const { code } = error as NodeJS.ErrnoException;
            // Windows says EPERM while the lock of another process is being deleted
            if (code === 'EPERM' && n < TRIES) { sleep(WAIT); continue; }
            if (code !== 'EEXIST') throw error;
            try { if (Date.now() - statSync(lock).mtimeMs > STALE) { unlinkSync(lock); continue; } } catch { continue; }
            if (n >= TRIES) throw new Error(`${path} is locked by another command (${lock}); try again`);
            sleep(WAIT);
        }
    }
    try { return fn(); } finally {
        closeSync(fd);
        try { unlinkSync(lock); } catch { /* gone already */ }
    }
}

/**
 * Changes one plan file under its lock: reads it as it is now, applies `edit`, writes it in one step, then runs
 * `after` (such as a commit of the file) while still holding the lock. Returns the new text; unchanged text is not written.
 */
export function updatePlanFile(path: string, edit: (text: string) => string, after?: (changed: boolean) => void): string {
    return withFileLock(path, () => {
        const before = existsSync(path) ? readFileSync(path, 'utf-8') : '';
        const text = edit(before), changed = text !== before;
        if (changed) { mkdirSync(dirname(path), { recursive: true }); writeFileAtomic(path, text); }
        after?.(changed);
        return text;
    });
}
