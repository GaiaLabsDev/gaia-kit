// The first command of every session in gaia-kit: where a task belongs, whether the setup is complete, and which
// requests of the mapping agents are open. Reads only.
//
//   npm start
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dueLines, PACKAGES } from './release.mjs';
import { claimBranch, parseRequests, requestGroup } from './requests.mjs';
import { feedbackAnswers, parseFeedback } from '../packages/analysis/src/plans/plans.ts';

const git = (cwd, ...args) => { const run = spawnSync('git', args, { cwd, encoding: 'utf-8' }); return run.status === 0 ? run.stdout.trimEnd() : ''; };
const newest = dir => Math.max(0, ...readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => statSync(join(f.parentPath, f.name)).mtimeMs));

/** gaia-games next to the main checkout of this repository, also when this is a worktree */
export function gamesFolder(root, env = process.env) {
    if (env.GAIA_GAMES) return resolve(root, env.GAIA_GAMES);
    const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    return resolve(common ? join(common, '..') : root, '../gaia-games');
}

/** The releases that are due, here and in gaia-games, whose own script says which. An older one there does not know `due` */
export function releasesDue(root, games, run = spawnSync) {
    const script = join(games, 'scripts/release.mjs'), there = existsSync(script) ? run(process.execPath, [script, 'due'], { cwd: games, encoding: 'utf-8' }) : null;
    return [...dueLines(root, PACKAGES), ...(there?.status === 0 ? there.stdout.split(/\r?\n/).filter(Boolean) : [])];
}

/** The open entries ("- [ ]") of every local/<game>/plans/requests.md, parsed (scripts/requests.mjs) */
export function openRequests(games) {
    const local = join(games, 'local');
    if (!existsSync(local)) return [];
    return readdirSync(local).flatMap(id => {
        const path = join(local, id, 'plans/requests.md');
        return existsSync(path) ? parseRequests(readFileSync(path, 'utf-8'), id).filter(r => !r.done).map(r => ({ ...r, path })) : [];
    });
}

/** The open feedback of every local/<game>/plans/feedback.md, oldest first: what the mapping agents say about the tools */
export function openFeedback(games) {
    const local = join(games, 'local');
    if (!existsSync(local)) return [];
    return readdirSync(local).flatMap(id => {
        const path = join(local, id, 'plans/feedback.md');
        return existsSync(path) ? parseFeedback(readFileSync(path, 'utf-8')).filter(f => !f.done).map(f => ({ ...f, game: id, path })) : [];
    }).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
}

/** The answer of the tools agent that an entry has last, or null */
export const lastAnswer = f => feedbackAnswers(f).at(-1)?.answer ?? null;

/**
 * Open feedback split for its two readers: `tools`, what the tools agent still answers (all but those it passed on to
 * User), and `user`, what User decides: every open concern, and every entry the tools agent answered with `user`
 */
export function feedbackFor(feedback) {
    return {
        tools: feedback.filter(f => lastAnswer(f) !== 'user'),
        user: feedback.filter(f => f.kind === 'concern' || lastAnswer(f) === 'user'),
    };
}

/** One entry of feedback for the list of npm start: its id, kind, region and title, then its lines */
export function feedbackLine(f) {
    return `  ${`${f.game}-${f.short}`.padEnd(16)} ${f.kind ?? '?'}${f.region && f.region !== 'all' ? ` ${f.region}` : ''}: ${f.title}${f.body.length ? `\n${f.body.filter(Boolean).map(b => `                     ${b}`).join('\n')}` : ''}`;
}

/** What the list of open requests says for each group, in this order */
export const GROUPS = {
    open: 'Open: nobody has it. Claim one with its branch, then triage it (AGENTS.md, "Requests")',
    claimed: 'Claimed: its branch tools/<game>-r<n> exists, a tool agent works on it',
    accepted: 'Accepted: triage passed, nobody has claimed it yet',
    'needs-user': 'Needs User: the Kit line of the entry holds the question',
    built: 'Built: waiting for User to merge',
    merged: 'Merged into dev: tag it {released <commit>} in the requests.md of the game',
    released: 'Released: waiting for the asker to retest and tick [x]',
    declined: 'Declined: waiting for the asker to try what the Kit line says and tick [x]',
    unknown: 'Unknown tag: write one of open, accepted, needs-user, declined, built, released',
};

/** Open requests by group, with the branches of gaia-kit (claims) and those merged into dev */
export function groupRequests(open, branches, merged) {
    const groups = {};
    for (const r of open) (groups[requestGroup(r, branches, merged)] ??= []).push(r);
    return Object.keys(GROUPS).filter(g => groups[g]).map(g => [g, groups[g]]);
}

/** [{ ok, text, fix }] of the setup for work on the tools */
export function setupChecks(root, games) {
    const checks = [], add = (ok, text, fix) => checks.push({ ok, text, fix });
    add(Number(process.versions.node.split('.')[0]) >= 24, `Node ${process.versions.node}`, 'install Node 24 or later');
    const worktree = git(root, 'rev-parse', '--git-dir') !== git(root, 'rev-parse', '--git-common-dir'), branch = git(root, 'branch', '--show-current');
    add(worktree && branch !== '' && !['main', 'dev'].includes(branch), `${worktree ? 'A worktree of its own' : 'The main checkout, which mapping agents run'}, branch ${branch || '(none)'}`,
        'git worktree add ../gaia-kit-<topic> -b tools/<topic> dev, then work there. Reading is fine here');
    const installed = existsSync(join(root, 'node_modules/typescript'));
    add(installed, 'Packages installed', 'npm install');
    for (const id of PACKAGES) {
        const dir = join(root, 'packages', id), dist = join(dir, 'dist');
        add(existsSync(dist) && newest(dist) >= newest(join(dir, 'src')), `Build of ${id}${existsSync(dist) ? '' : ': none'}`, worktree ? 'npm run build: the source is newer than the build' : 'the source is newer than the build. Only User builds here');
    }
    const link = join(games, 'node_modules/@gaialabs/core');
    add(existsSync(link), `gaia-games at ${games}${existsSync(link) ? `, runs ${realpathSync(link)}` : ''}`, 'clone gaia-games next to gaia-kit and link the packages there, see README.md');
    return checks;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
    const root = resolve(import.meta.dirname, '..'), games = gamesFolder(root);
    console.log(`What are you here to do?
  Map a game (names, notes, blocks, types, text)   Not here. cd ${games}, then: npm start <game>
  Change or repair a tool                          Here. Do each FIX below, then follow "Change the tools" in AGENTS.md
  Find out how something works                     packages/core/docs/rom-mapping/README.md, packages/analysis/AGENTS.md
`);
    console.log('Setup for work on the tools');
    const checks = setupChecks(root, games);
    for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FIX '} ${c.text}${c.ok ? '' : `\n         -> ${c.fix}`}`);
    const open = openRequests(games), list = (...args) => new Set(git(root, 'branch', '--format=%(refname:short)', ...args, '--list', 'tools/*').split('\n').filter(Boolean));
    console.log(open.length ? '\nOpen requests of the mapping agents' : '\nNo open requests in local/<game>/plans/requests.md');
    for (const [group, rs] of groupRequests(open, list(), list('--merged', 'dev'))) {
        console.log(`  ${GROUPS[group]}`);
        for (const r of rs) console.log(`    ${(r.id ?? r.game).padEnd(16)} ${group === 'claimed' ? `[${claimBranch(r)}] ` : ''}${r.words.length ? `{${r.words.join(' ')}} ` : ''}${r.title}`);
    }
    const due = releasesDue(root, games);
    if (due.length) console.log(`\nReleases that are due: only when User asks for one, follow "Prepare a release" in AGENTS.md. Name them in your answer\n${due.map(l => `  ${l}`).join('\n')}`);
    const { tools, user } = feedbackFor(openFeedback(games));
    console.log(tools.length ? '\nFeedback of the mapping agents: answer each with npm run feedback <game> -- kit F<n> <answer> "<text>" (AGENTS.md, "Feedback")' : '\nNo open feedback for the tools agent in local/<game>/plans/feedback.md');
    for (const f of tools) console.log(feedbackLine(f));
    if (user.length) {
        console.log('\nFor User: concerns of the mapping agents, and feedback passed on with kit F<n> user. Tell User of each in your answer');
        for (const f of user) console.log(feedbackLine(f));
    }
    if (checks.some(c => !c.ok)) process.exitCode = 1;
}
