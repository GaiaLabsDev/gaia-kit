// Prepares a release of a package on a computer with ROMs, and checks and stages it on GitHub, which has none.
//
//   npm run release <core|view|analysis> [patch|minor|major|x.y.z]   test, write the report, commit (-- --dry-run: change nothing)
//   npm run release:check                                       what would be published, and what keeps it from it
//
// A release raises the range of the kit packages that depend on it and changed since their own last release (raiseDependents)
//
// On GitHub: `release.mjs stage` also sends what is ready to npm's staging area, where User approves it.
// `release.mjs tag [--wait=<minutes>]` adds the Git tag and GitHub release of versions that are on npm.
//
// releases/<package>.json is the report: what was tested, and Git's ID of the tested folder. If a file of the package
// changes later, the ID is another one and the report no longer counts. gaia-games has the same for its games.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const PACKAGES = ['core', 'view', 'analysis'];
const readJson = path => JSON.parse(readFileSync(path, 'utf-8'));
const git = (root, args, env = {}) => execFileSync('git', args, { cwd: root, encoding: 'utf-8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim();
/** npm is a script on Windows and needs a shell there, so nothing with spaces or quotes may go in */
const npm = (args, options = {}) => {
    if (args.some(a => !/^[\w@/.:=^-]+$/.test(a))) throw new Error(`unexpected argument for npm: ${args.join(' ')}`);
    return spawnSync(`npm ${args.join(' ')}`, { encoding: 'utf-8', shell: true, ...options });
};
const reportPath = id => `releases/${id}.json`;

/** Git's ID of a package folder as it is on disk. The index of the user stays as it is. */
export function folderId(root, id) {
    const temp = mkdtempSync(join(tmpdir(), 'gaia-index-'));
    try {
        const index = resolve(root, git(root, ['rev-parse', '--git-path', 'index'])), env = { GIT_INDEX_FILE: join(temp, 'index') };
        if (existsSync(index)) {
            copyFileSync(index, env.GIT_INDEX_FILE);
            // Git trusts size and time of a file that is older than the index: a copy with a new time would hide what changed
            // right after the index was written (seen on Linux)
            const time = Math.floor(statSync(index).mtimeMs / 1000);
            utimesSync(env.GIT_INDEX_FILE, time, time);
        }
        git(root, ['add', '--all', '--', `packages/${id}`], env);
        return git(root, ['write-tree', `--prefix=packages/${id}/`], env);
    } finally { rmSync(temp, { recursive: true, force: true }); }
}

export function nextVersion(version, step) {
    if (step === undefined) return version;
    if (/^\d+\.\d+\.\d+$/.test(step)) return step;
    const [major, minor, patch] = version.split('.').map(Number);
    const next = { major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1] }[step];
    if (!next) throw new Error(`'${step}' is not patch, minor, major or a version`);
    return next.join('.');
}

/** The versions on npm, or [] for a package that npm does not know */
function npmVersions(name) {
    const run = npm(['view', name, 'versions', '--json', '--prefer-online']);
    if (run.status === 0) { const versions = JSON.parse(run.stdout); return Array.isArray(versions) ? versions : [versions]; }
    if (/E404/.test(run.stdout + run.stderr)) return [];
    throw new Error(`npm view ${name} failed: ${run.stderr.trim()}`);
}

/** What is wrong with the report of a package that is about to be published */
export function reportProblems(root, id) {
    const { version } = readJson(join(root, 'packages', id, 'package.json')), again = `run: npm run release ${id}`;
    if (!existsSync(join(root, reportPath(id)))) return [`has no test report; ${again}`];
    const report = readJson(join(root, reportPath(id))), problems = [];
    if (report.format !== 1 || report.package !== id) return [`${reportPath(id)} is not a report of ${id}`];
    if (report.version !== version) problems.push(`was tested as ${report.version}, but is ${version} now; ${again}`);
    if (report.folder !== folderId(root, id)) problems.push(`has changed since it was tested; ${again}`);
    if (id === 'core') {
        const regions = Object.entries(report.games ?? {}).flatMap(([game, states]) => Object.entries(states).map(([region, state]) => [`${game} ${region}`, state]));
        // "may fail": never passed so far. gaia-games said "unfinished" until 2026-12
        if (!regions.some(([, state]) => state === 'pass')) problems.push(`was not tested with any game; ${again}`);
        for (const [region, state] of regions) if (!['pass', 'may fail', 'unfinished'].includes(state)) problems.push(`${region}: ${state}`);
    }
    return problems;
}

/** state: `published`, `ready`, `blocked` (a report that no longer fits), `waiting` (no report: nobody asked for a release) */
export function releaseStates(root, { versionsOf = npmVersions, base } = {}) {
    return PACKAGES.map(id => {
        const { name, version } = readJson(join(root, 'packages', id, 'package.json'));
        if (versionsOf(name).includes(version)) {
            const changed = base && spawnSync('git', ['diff', '--quiet', `${base}...HEAD`, '--', `packages/${id}`], { cwd: root }).status === 1;
            return { id, name, version, state: 'published', notes: changed ? ['changed, but has no new version: not publishing'] : [] };
        }
        const notes = reportProblems(root, id);
        return { id, name, version, notes, state: !notes.length ? 'ready' : existsSync(join(root, reportPath(id))) ? 'blocked' : 'waiting' };
    });
}

/** npm's own reason, for people who cannot see the log, and what to do about the usual one */
export function refusal(output, name) {
    const reason = output.split('\n').filter(l => /^npm (error|ERR!)/.test(l) && !/complete log|^npm (error|ERR!)\s*$/.test(l)).slice(0, 4).map(l => l.replace(/^npm (error|ERR!) /, '').trim()).join(' ');
    const login = /ENEEDAUTH|E401|E403|E404|OIDC|trusted/i.test(output) ? `. If npm does not trust this repository yet: npm trust github ${name} --file publish.yml --repo GaiaLabsDev/gaia-kit --allow-stage-publish` : '';
    return `npm refused it: ${reason || 'see the log'}${login}`;
}

function check(root, stage) {
    const states = releaseStates(root, { base: process.env.RELEASE_BASE || undefined });
    for (const state of states) {   // core comes first: the others may need the new one
        if (!stage || state.state !== 'ready') continue;
        const run = npm(['stage', 'publish', '--access', 'public', '--ignore-scripts'], { cwd: join(root, 'packages', state.id) });
        console.log(run.stdout + run.stderr);
        if (run.status === 0) state.state = 'staged';
        else { state.state = 'failed'; state.notes.push(refusal(run.stdout + run.stderr, state.name)); console.log(`::error title=${state.name}::${state.notes.at(-1)}`); }
    }
    const words = { published: 'on npm', ready: 'READY', staged: 'STAGED', blocked: 'NOT READY', waiting: 'no release', failed: 'FAILED' };
    for (const s of states) console.log(`${words[s.state].padEnd(10)} ${s.name}@${s.version}${s.notes.map(n => `\n             ${n}`).join('')}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        `| Package | Version | | |\n|---|---|---|---|\n${states.map(s => `| ${s.name} | ${s.version} | ${words[s.state]} | ${s.notes.join('<br>').replaceAll('|', '\\|')} |`).join('\n')}\n`);
    return !states.some(s => ['blocked', 'failed'].includes(s.state));
}

/**
 * The kit packages that depend on `id` and changed since their own last release get `^<version>` as their range of it:
 * their new code may use what this release adds, and an older install must not satisfy them. One that did not change
 * keeps its range, and its version: what is on npm still works with the old one. Returns what was raised.
 */
export function raiseDependents(root, id, version) {
    const { name } = readJson(join(root, 'packages', id, 'package.json')), raised = [];
    for (const other of PACKAGES.filter(p => p !== id)) {
        const path = join(root, 'packages', other, 'package.json'), text = readFileSync(path, 'utf-8'), pkg = JSON.parse(text);
        const field = ['dependencies', 'peerDependencies'].find(f => pkg[f]?.[name] !== undefined);
        if (!field || pkg[field][name] === `^${version}`) continue;
        const report = existsSync(join(root, reportPath(other))) ? readJson(join(root, reportPath(other))) : null;
        if (report?.folder === folderId(root, other)) continue;
        const from = pkg[field][name], key = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        writeFileSync(path, text.replace(new RegExp(`("${key}":\\s*")[^"]*"`), (_, start) => `${start}^${version}"`));
        raised.push({ id: other, field, from, to: `^${version}` });
    }
    return raised;
}

/** `## Unreleased` of CHANGELOG.md gets the version. Without that section, the commits since the last report are listed. */
export function changelogWith(text, version, date, commits) {
    const heading = `## ${version} (${date})`, old = text ?? '# Changelog\n';
    if (old.includes(`\n## ${version} (`)) return old;   // the same version again, after a change
    if (/^## Unreleased[ \t]*$/m.test(old)) return old.replace(/^## Unreleased[ \t]*$/m, () => heading);
    const entry = `${heading}\n\n${commits.length ? commits.map(c => `- ${c}`).join('\n') : '- First release from gaia-kit'}\n`;
    const at = old.search(/^## /m);
    return at < 0 ? `${old.trimEnd()}\n\n${entry}` : `${old.slice(0, at)}${entry}\n${old.slice(at)}`;
}

/** The byte-exact test of every region in gaia-games, with the core of this folder */
function testGames(root, temp) {
    const games = resolve(root, process.env.GAIA_GAMES ?? '../gaia-games'), linked = join(games, 'node_modules/@gaialabs/core');
    if (!existsSync(join(games, 'scripts/game.mjs'))) throw new Error(`gaia-games is not at ${games}: clone it there or set GAIA_GAMES`);
    if (!existsSync(linked) || realpathSync(linked) !== realpathSync(join(root, 'packages/core')))
        throw new Error(`gaia-games does not use the core of this folder. In ${games} run: npm install --no-save --no-package-lock ${join(root, 'packages/core')} ${join(root, 'packages/analysis')}`);
    const file = join(temp, 'results.json');
    spawnSync(process.execPath, [join(games, 'scripts/game.mjs'), 'test', `--results=${file}`], { cwd: games, stdio: ['ignore', 'inherit', 'inherit'] });
    if (!existsSync(file)) throw new Error('the tests of gaia-games did not finish');
    const states = {};
    for (const { game, region, state } of readJson(file)) (states[game] ??= {})[region] = state.toLowerCase();
    return { commit: git(games, ['rev-parse', 'HEAD']) + (git(games, ['status', '--porcelain', '--', 'games']) ? ' with changes' : ''), states };
}

function release(root, id, step, dryRun) {
    if (!PACKAGES.includes(id)) throw new Error(`there is no package '${id ?? ''}' (there is ${PACKAGES.join(', ')})`);
    if (git(root, ['status', '--porcelain'])) throw new Error('there are uncommitted changes: commit them first');
    const folder = join(root, 'packages', id), { name, version: current } = readJson(join(folder, 'package.json')), version = nextVersion(current, step);
    const parts = v => v.split('.').map(Number), older = parts(version).map((n, i) => n - parts(current)[i]).find(Boolean) < 0;
    if (older) throw new Error(`${version} is older than ${current}`);
    if (npmVersions(name).includes(version)) throw new Error(`${name} ${version} is on npm already: npm run release ${id} patch (or minor, major)`);

    const temp = mkdtempSync(join(tmpdir(), 'gaia-release-'));
    const files = [join(folder, 'package.json'), join(folder, 'CHANGELOG.md'), ...(id === 'core' ? [join(folder, 'src/version.ts')] : []), join(root, reportPath(id)), ...PACKAGES.filter(p => p !== id).map(p => join(root, 'packages', p, 'package.json'))];
    const before = new Map(files.map(f => [f, existsSync(f) ? readFileSync(f) : null]));
    const run = (...args) => { if (npm(args, { cwd: root, stdio: 'inherit' }).status !== 0) throw new Error(`no release: npm ${args.join(' ')} failed`); };
    let done = false;
    try {
        const date = new Date().toISOString().slice(0, 10), log = join(folder, 'CHANGELOG.md');
        writeFileSync(join(folder, 'package.json'), readFileSync(join(folder, 'package.json'), 'utf-8').replace(/^(\s*"version":\s*")[^"]+"/m, (_, start) => `${start}${version}"`));
        const last = git(root, ['log', '-1', '--format=%H', '--', reportPath(id)]);
        const commits = last ? git(root, ['log', '--format=%s', '--no-merges', `${last}..HEAD`, '--', `packages/${id}`]).split('\n').filter(Boolean) : [];
        writeFileSync(log, changelogWith(existsSync(log) ? readFileSync(log, 'utf-8') : undefined, version, date, commits));
        const raised = raiseDependents(root, id, version);
        for (const r of raised) console.log(`${r.id} changed since its last release: its ${r.field} on ${name} goes from ${r.from} to ${r.to}`);
        run('run', 'build');   // also writes src/version.ts
        run('run', 'type-check');
        run('test');
        const games = id === 'core' ? testGames(root, temp) : null;

        const report = { format: 1, package: id, version, date, folder: folderId(root, id), ...(games ? { gamesCommit: games.commit, games: games.states } : {}) };
        mkdirSync(join(root, 'releases'), { recursive: true });
        writeFileSync(join(root, reportPath(id)), JSON.stringify(report, null, 2) + '\n');
        const problems = reportProblems(root, id);
        if (problems.length) throw new Error(`no release: ${problems.join('; ')}`);
        console.log(`\n${readFileSync(join(root, reportPath(id)), 'utf-8')}`);
        if (dryRun) { console.log(`Dry run: ${name} ${version} could be released. Nothing was changed.`); return true; }
        git(root, ['add', '--', `packages/${id}`, reportPath(id), ...raised.map(r => `packages/${r.id}/package.json`)]);
        git(root, ['commit', '-m', `Release ${id} ${version}`]);
        done = true;
        if (raised.length) console.log(`Raised in the same commit: ${raised.map(r => `${r.id} (${r.to})`).join(', ')}. Release ${raised.map(r => r.id).join(', ')} after this one, so that npm has the range too`);
        console.log(`Committed: Release ${id} ${version}\nNext: push dev, then open a pull request from dev to main. Merging it stages the package on npm.`);
        return true;
    } finally {
        if (!done) {
            git(root, ['reset', '-q']);
            for (const [file, data] of before) data ? writeFileSync(file, data) : rmSync(file, { force: true });
            if (id === 'core') npm(['run', 'build'], { cwd: root });   // the build knows its version
        }
        rmSync(temp, { recursive: true, force: true });
    }
}

/** Each version of a package that a commit of this branch released: [{ version, commit }], the oldest first */
function releasedVersions(root, id) {
    const found = new Map();
    for (const commit of git(root, ['log', '--format=%H', '--', reportPath(id)]).split('\n').filter(Boolean)) {
        let version;
        try { ({ version } = JSON.parse(git(root, ['show', `${commit}:${reportPath(id)}`]))); } catch { continue; }   // the commit that removed it
        if (version && !found.has(version)) found.set(version, commit);   // tested twice: the later one was published
    }
    return [...found].map(([version, commit]) => ({ version, commit })).reverse();
}

const gh = (root, args) => execFileSync('gh', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Tag and GitHub release for every version that is on npm and has none, not only the newest: two versions can be released
 * before this runs. npm shows a version only once User approved it, and tells nobody, so `wait` looks again every minute
 * for that many minutes while the newest one is missing. GitHub refuses a new tag on a commit whose workflow files differ
 * from those of main; then the error says how to push the tag by hand, and the next run adds the release to it.
 */
export async function tag(root, { wait = 0, versionsOf = npmVersions, github = gh, pause = 60_000, log: say = console.log } = {}) {
    const ids = PACKAGES.filter(id => existsSync(join(root, reportPath(id)))), refused = new Set();
    for (let minute = 0; ; minute++) {
        const tags = new Set(git(root, ['tag', '--list']).split('\n')), releases = new Set(JSON.parse(github(root, ['release', 'list', '--limit', '1000', '--json', 'tagName'])).map(r => r.tagName)), missing = [];
        for (const id of ids) {
            const { name } = readJson(join(root, 'packages', id, 'package.json')), onNpm = versionsOf(name), all = releasedVersions(root, id), newest = all.at(-1)?.version;
            if (newest && !onNpm.includes(newest)) missing.push(`${name} ${newest}`);
            for (const { version, commit } of all) {
                const label = `${id}-v${version}`;
                if (releases.has(label) || refused.has(label) || !onNpm.includes(version)) continue;
                const log = git(root, ['show', `${commit}:packages/${id}/CHANGELOG.md`]), start = log.indexOf(`## ${version} (`), end = log.indexOf('\n## ', start + 1);
                const notes = start < 0 ? '' : log.slice(log.indexOf('\n', start), end < 0 ? undefined : end).trim();
                try {
                    github(root, ['release', 'create', label, ...(tags.has(label) ? ['--verify-tag'] : ['--target', commit]), ...(version === newest ? [] : ['--latest=false']), '--title', `${name} ${version}`, '--notes', notes]);
                    say(`Released ${label}`);
                } catch (error) {
                    refused.add(label);
                    say(`GitHub refused ${label}: ${`${error.stderr ?? ''}`.trim() || error.message}\n  To add the tag by hand: git push origin ${commit}:refs/tags/${label}`);
                }
            }
        }
        if (!missing.length || minute >= wait) {
            if (missing.length) say(`Not on npm yet: ${missing.join(', ')}`);
            return !refused.size;
        }
        if (!minute) say(`Waiting up to ${wait} minutes for the approval on npmjs.com: ${missing.join(', ')}`);
        await sleep(pause);
    }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
    const root = resolve(import.meta.dirname, '..'), [command, id, step] = process.argv.slice(2).filter(a => !a.startsWith('--'));
    try {
        const run = { prepare: () => release(root, id, step, process.argv.includes('--dry-run')), check: () => check(root, false), stage: () => check(root, true), tag: () => tag(root, { wait: Number(process.argv.find(a => a.startsWith('--wait='))?.slice(7) ?? 0) }) }[command];
        if (!run) throw new Error('usage: npm run release <core|view|analysis> [patch|minor|major|x.y.z], npm run release:check');
        if (!await run()) process.exitCode = 1;
    } catch (error) {
        console.error(`Error: ${error.message}${error.stderr ? `\n${error.stderr}` : ''}`);
        process.exitCode = 1;
    }
}
