// The requests of the mapping agents (local/<game>/plans/requests.md of gaia-games) and the changes for them
// (packages/analysis/CHANGES.md). The format is in AGENTS.md of gaia-games ("A request") and of gaia-kit.
//
//   - [ ] R1 {built tools/iog-r1 a1b2c3d} `blocks`: what is wrong
//
// Change a request with `npm run request` in gaia-games, never by hand: it locks the file and commits each change.

// The entries are read by @gaialabs/analysis (src/plans/plans.ts), which gaia-games uses too: one parser for both.
export { parseRequests, STATUSES } from '../packages/analysis/src/plans/plans.ts';
import { STATUSES } from '../packages/analysis/src/plans/plans.ts';

/** The branch a tool agent creates to claim a request: tools/<game>-r<n> */
export const claimBranch = r => r.short ? `tools/${r.game}-${r.short.toLowerCase()}` : null;

/**
 * The group of an open request for the list of gaia-kit, from its tag and the branches of gaia-kit:
 * open, claimed, accepted, needs-user, built, merged (built, and its branch is in dev), released, declined, unknown
 */
export function requestGroup(r, branches = new Set(), merged = new Set()) {
    if (!STATUSES.includes(r.status)) return 'unknown';
    if (r.status === 'built' && r.words[0] && merged.has(r.words[0])) return 'merged';
    if (['open', 'accepted'].includes(r.status) && branches.has(claimBranch(r))) return 'claimed';
    return r.status;
}

/**
 * The entries of CHANGES.md, newest first: { heading, date, ids, body }.
 * A heading is "## <YYYY-MM-DD> · [<game>-R<n>, ...] · <command or topic>".
 */
export function parseChanges(text) {
    return text.split(/^(?=## )/m).filter(s => s.startsWith('## ')).map(s => {
        const [first, ...rest] = s.split(/\r?\n/), heading = first.slice(3).trim();
        return { heading, date: /^\d{4}-\d{2}-\d{2}\b/.exec(heading)?.[0] ?? null, ids: heading.match(/\b[a-z0-9]+-R\d+\b/g) ?? [], body: rest.join('\n').trim() };
    });
}

/** What is wrong with the format of CHANGES.md: [] when nothing */
export function changesProblems(text) {
    const problems = [], entries = parseChanges(text);
    for (const e of entries) {
        if (!/^\d{4}-\d{2}-\d{2} · .+/.test(e.heading)) problems.push(`"${e.heading}": a heading is "<YYYY-MM-DD> · [<game>-R<n> · ]<command>"`);
        if (!/^Run: .+/m.test(e.body)) problems.push(`"${e.heading}": no "Run:" line that says what an agent runs and what it sees`);
    }
    for (let i = 1; i < entries.length; i++) if (entries[i - 1].date && entries[i].date && entries[i - 1].date < entries[i].date) problems.push(`"${entries[i].heading}": newer than the entry above it, newest first`);
    return problems;
}
