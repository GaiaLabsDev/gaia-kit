// The first command of every session in gaia-kit: where a task belongs, whether the setup is complete, and which
// requests of the mapping agents are open. Reads only.
//
//   npm start
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PACKAGES } from './release.mjs';

const git = (cwd, ...args) => { const run = spawnSync('git', args, { cwd, encoding: 'utf-8' }); return run.status === 0 ? run.stdout.trimEnd() : ''; };
const newest = dir => Math.max(0, ...readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => statSync(join(f.parentPath, f.name)).mtimeMs));

/** gaia-games next to the main checkout of this repository, also when this is a worktree */
export function gamesFolder(root, env = process.env) {
    if (env.GAIA_GAMES) return resolve(root, env.GAIA_GAMES);
    const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    return resolve(common ? join(common, '..') : root, '../gaia-games');
}

/** The open entries ("- [ ]") of every local/<game>/plans/requests.md */
export function openRequests(games) {
    const local = join(games, 'local');
    if (!existsSync(local)) return [];
    return readdirSync(local).flatMap(id => {
        const path = join(local, id, 'plans/requests.md');
        return existsSync(path) ? readFileSync(path, 'utf-8').split(/\r?\n/).filter(l => /^- \[ \] /.test(l)).map(l => ({ game: id, text: l.slice(6), path })) : [];
    });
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
    const open = openRequests(games);
    console.log(open.length ? '\nOpen requests of the mapping agents' : '\nNo open requests in local/<game>/plans/requests.md');
    for (const r of open) console.log(`  ${r.game.padEnd(12)} ${r.text}`);
    if (checks.some(c => !c.ok)) process.exitCode = 1;
}
