// Prepares a release of a package on a computer with ROMs, and checks and publishes it on GitHub, which has none.
//
//   npm run release <core|view|library|analysis> [patch|minor|major|x.y.z]   test, write the report, commit (-- --dry-run: change nothing)
//                                                               without a step: the version that the change notes give (versions.mjs)
//   npm run release:versions [core|view|library|analysis]               which version each package would get now, and why (changes nothing)
//   npm run release:notes [core|view|library|analysis]                  what the changelog of the next release would say, and which commits have no note
//   npm run release:check                                       what would be published, and what keeps it from it
//
// The changelog is for people who use the package. It comes from the `Change-<package>:` lines of the commit messages since
// the last release, or from `## Unreleased` when that is written by hand. Without either, a release stops, unless
// `-- --internal` says that nothing changes for them. The website shows these texts as news.
//
// A release raises the range of the kit packages that depend on it and changed since their own last release (raiseDependents)
//
// On GitHub: `release.mjs publish` publishes what is ready on npm, after User approved the run in the environment `npm`.
// `release.mjs stage` is the fallback: it sends what is ready to npm's staging area, where User approves it on npmjs.com.
// `release.mjs tag [--wait=<minutes>] [--published=<name>@<version>,...]` adds the Git tag and GitHub release of versions
// that are on npm; `--published` names those that this run just published, which npm may not show for a moment.
//
// releases/<package>.json is the report: what was tested, and Git's ID of the tested folder. If a file of the package
// changes later, the ID is another one and the report no longer counts. gaia-games has the same for its games.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { bump, kitVersion, overruled, publicNote } from './versions.mjs';

export const PACKAGES = ['core', 'view', 'library', 'analysis'];
const REPO = 'GaiaLabsDev/gaia-kit';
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

/**
 * npm's own reason, for people who cannot see the log, and what to do about the usual one. A package has one trusted
 * publisher on npm: one that allows only `npm stage publish` must be replaced (npm trust list, npm trust revoke).
 */
export function refusal(output, name, command = 'publish') {
    const reason = output.split('\n').filter(l => /^npm (error|ERR!)/.test(l) && !/complete log|^npm (error|ERR!)\s*$/.test(l)).slice(0, 4).map(l => l.replace(/^npm (error|ERR!) /, '').trim()).join(' ');
    const allow = command === 'stage' ? 'stage publish' : 'publish', flags = command === 'stage' ? '--allow-stage-publish' : '--allow-publish --allow-stage-publish';
    const login = /ENEEDAUTH|E401|E403|E404|OIDC|trusted/i.test(output) ? `. If npm does not trust this repository to ${allow} yet: npm trust github ${name} --file publish.yml --repo ${REPO} --env npm ${flags} (first npm trust list ${name}, and npm trust revoke ${name} --id=<id> for the one it has)` : '';
    return `npm refused it: ${reason || 'see the log'}${login}`;
}

export const WORDS = { published: 'on npm', ready: 'READY', sent: 'PUBLISHED', staged: 'STAGED', blocked: 'NOT READY', waiting: 'no release', failed: 'FAILED', held: 'NOT SENT' };

/**
 * Sends each ready package to npm, in the order of PACKAGES: core first, the others may need the new one. So after a
 * refusal the ones that follow are held back. `publish` makes it public at once (with provenance: npm shows that this
 * workflow built it), `stage` puts it into npm's staging area, where User approves it on npmjs.com.
 */
export function send(root, states, command, { run = npm, say = console.log } = {}) {
    const args = command === 'stage' ? ['stage', 'publish', '--access', 'public', '--ignore-scripts'] : ['publish', '--access', 'public', '--provenance', '--ignore-scripts'];
    let refused;
    for (const state of states) {
        if (state.state !== 'ready') continue;
        if (refused) { state.state = 'held'; state.notes.push(`not sent: ${refused} was refused first`); continue; }
        const out = run(args, { cwd: join(root, 'packages', state.id) });
        say(out.stdout + out.stderr);
        if (out.status === 0) state.state = command === 'stage' ? 'staged' : 'sent';
        else { state.state = 'failed'; refused = state.name; state.notes.push(refusal(out.stdout + out.stderr, state.name, command)); say(`::error title=${state.name}::${state.notes.at(-1)}`); }
    }
    return states;
}

/** `check` lists, `publish` or `stage` also sends. On GitHub it tells the workflow what is ready and what was published */
function check(root, command) {
    const states = releaseStates(root, { base: process.env.RELEASE_BASE || undefined });
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ready=${states.filter(s => s.state === 'ready').map(s => s.id).join(' ')}\n`);
    if (command !== 'check') send(root, states, command);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `published=${states.filter(s => s.state === 'sent').map(s => `${s.name}@${s.version}`).join(',')}\n`);
    for (const s of states) console.log(`${WORDS[s.state].padEnd(10)} ${s.name}@${s.version}${s.notes.map(n => `\n             ${n}`).join('')}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        `| Package | Version | | |\n|---|---|---|---|\n${states.map(s => `| ${s.name} | ${s.version} | ${WORDS[s.state]} | ${s.notes.join('<br>').replaceAll('|', '\\|')} |`).join('\n')}\n`);
    return !states.some(s => ['blocked', 'failed', 'held'].includes(s.state));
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

/** The notes for a package in a commit message: `Change-core: <text>`, and indented lines that go on with it. They count anywhere
 * in the message, not only where Git looks for trailers: one in the wrong paragraph would get lost without a word */
export function changeNotes(message, id) {
    return [...message.replace(/\r\n/g, '\n').matchAll(/^Change-(\w+):[ \t]*(.*(?:\n[ \t]+\S.*)*)/gm)]
        .filter(([, name]) => name === id).map(([, , text]) => text.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
}

/** What the commits since the last release of a package say about it: { first, notes, silent }. `silent` are those that change
 * its folder and have a note for no package, the newest first; `first` is true when it was never released from here; `oldest` is the date of the oldest note */
export function notesSince(root, id) {
    const last = git(root, ['log', '-1', '--format=%H', '--', reportPath(id)]), notes = new Set(), silent = [];
    let oldest = null;
    if (!last) return { first: true, notes: [], silent };
    const touching = new Set(git(root, ['log', '--format=%H', '--no-merges', `${last}..HEAD`, '--', `packages/${id}`]).split('\n'));
    for (const entry of git(root, ['log', '--format=%H%x00%cI%x00%B%x01', `${last}..HEAD`]).split('\x01')) {
        const [hash, date, message] = entry.trim().split('\x00');
        if (!message) continue;
        for (const note of changeNotes(message, id)) { notes.add(note); if (!oldest || Date.parse(date) < Date.parse(oldest)) oldest = date; }
        const subject = message.split('\n')[0];
        if (touching.has(hash) && !/^Release \w+ \d/.test(subject) && !PACKAGES.some(p => changeNotes(message, p).length)) silent.push(`${hash.slice(0, 7)} ${subject}`);
    }
    return { first: false, notes: [...notes], silent, oldest };
}

const UNRELEASED = /^## Unreleased[ \t]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m;
/** The text under `## Unreleased`, or '' */
export const unreleased = text => UNRELEASED.exec((text ?? '').replace(/\r\n/g, '\n'))?.[1].trim() ?? '';

/** The changelog with the section of a version: the text of `## Unreleased` as it is, or else the notes. When the version is
 * there already (released again after a change, before npm had it), they are added to its section. */
export function changelogWith(text, version, date, notes) {
    const old = (text ?? '# Changelog\n').replace(/\r\n/g, '\n'), body = unreleased(old) || notes.map(n => `- ${n}`).join('\n');
    const rest = old.replace(UNRELEASED, ''), start = rest.indexOf(`\n## ${version} (`);
    if (start >= 0) {
        if (!body) return rest;
        const next = rest.indexOf('\n## ', start + 1), end = next < 0 ? rest.length : next;
        return `${rest.slice(0, end).trimEnd()}\n${body}\n${rest.slice(end)}`;
    }
    const entry = `## ${version} (${date})\n\n${body}\n`, at = rest.search(/^## /m);
    return at < 0 ? `${rest.trimEnd()}\n\n${entry}` : `${rest.slice(0, at)}${entry}\n${rest.slice(at)}`;
}

/** The notes of a release, or an error that says what to do when there are none */
export function notesFor(id, version, text, { first, notes, silent }, internal) {
    if (notes.length || unreleased(text) || (text ?? '').includes(`\n## ${version} (`)) return notes;
    if (first) return ['First release from gaia-kit'];
    if (internal) return ['Maintenance: nothing changes for users'];
    throw new Error(`no release: nothing says what changes in ${id} for the people who use it.${silent.length ? `\n  Commits without a note:\n    ${silent.join('\n    ')}` : ''}
  Write it under "## Unreleased" in packages/${id}/CHANGELOG.md and commit that. If nothing changes for them: npm run release ${id} ... -- --internal`);
}

/** When a release is due: this many change notes, or one that has waited this many days */
const DUE = { notes: 5, days: 14 };

/** Why the next release of a package is due, or null: [reasons]. A script says when, so that no agent has to judge it. A release that
 * was never made from here is not proposed: the first one is by hand. @param now milliseconds, for tests */
export function releaseDue(root, id, now = Date.now()) {
    const path = join(root, 'packages', id, 'CHANGELOG.md'), { first, notes, oldest } = notesSince(root, id), reasons = [];
    if (first) return null;
    if (unreleased(existsSync(path) ? readFileSync(path, 'utf-8') : '')) reasons.push('its text is ready');
    if (notes.length >= DUE.notes) reasons.push(`${notes.length} change notes`);
    else if (notes.length && now - Date.parse(oldest) > DUE.days * 86_400_000) reasons.push(`a change note from ${oldest.slice(0, 10)}`);
    return reasons.length ? reasons : null;
}

/** "core 1.2.0 → 1.2.1: release due (5 change notes); patch: 5 fix notes" for each that is due */
export const dueLines = (root, ids, now) => ids.flatMap(id => {
    const reasons = releaseDue(root, id, now);
    if (!reasons) return [];
    const v = versionFor(root, id);
    return [`${id} ${v.current} → ${v.version}: release due (${reasons.join('; ')})${v.step ? `; ${v.step}: ${v.why}` : ''}`];
});

/** The version the next release of a package gets by the rule, from its notes since the last release: { current, version, step, why } */
export function versionFor(root, id) {
    const path = join(root, 'packages', id, 'CHANGELOG.md'), { version: current } = readJson(join(root, 'packages', id, 'package.json'));
    return { current, ...kitVersion(current, notesSince(root, id).notes, unreleased(existsSync(path) ? readFileSync(path, 'utf-8') : '')) };
}

/** The version a release takes: the rule without a step, else the step, with a warning when it differs from the rule */
export function chooseVersion(root, id, step, { internal = false, warn = console.log } = {}) {
    const computed = versionFor(root, id);
    if (step === undefined) {
        if (computed.step) warn(`Version ${computed.version}: ${computed.step}, ${computed.why}`);
        return computed.step ? computed.version : internal ? bump(computed.current, 'patch') : computed.current;
    }
    const version = nextVersion(computed.current, step), warning = overruled(computed.current, computed, version);
    if (warning) warn(`Warning: ${warning}`);
    return version;
}

/** `npm run release:versions`: what each package would get now. Reads only */
export const versionLines = (root, ids) => ids.map(id => {
    const v = versionFor(root, id);
    return v.step ? `${id} ${v.current} → ${v.version}: ${v.step}, ${v.why}` : `${id} ${v.current}: ${v.why}, no release`;
});

/** `npm run release:notes`: the section of the next release of each package as it stands, to read before a release */
export function showNotes(root, ids, say = console.log) {
    for (const id of ids) {
        const path = join(root, 'packages', id, 'CHANGELOG.md'), hand = unreleased(existsSync(path) ? readFileSync(path, 'utf-8') : ''), { first, notes, silent } = notesSince(root, id);
        const list = notes.map(n => `- ${publicNote(n)}`).join('\n'), v = versionFor(root, id);
        say(`\n${id}${hand ? ', from ## Unreleased' : ''}\n${hand || list || (first ? '- First release from gaia-kit' : silent.length ? '(no notes)' : '(nothing new)')}`);
        if (v.step) say(`\n  Version: ${v.current} → ${v.version} (${v.step}: ${v.why})`);
        if (hand && list) say(`\n  Not used, because ## Unreleased is there. Notes of the commits:\n${list.replace(/^/gm, '    ')}`);
        if (silent.length) say(`\n  Commits without a note:\n    ${silent.join('\n    ')}`);
    }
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

function release(root, id, step, dryRun, internal) {
    if (!PACKAGES.includes(id)) throw new Error(`there is no package '${id ?? ''}' (there is ${PACKAGES.join(', ')})`);
    if (git(root, ['status', '--porcelain'])) throw new Error('there are uncommitted changes: commit them first');
    const folder = join(root, 'packages', id), { name, version: current } = readJson(join(folder, 'package.json')), version = chooseVersion(root, id, step, { internal });
    const parts = v => v.split('.').map(Number), older = parts(version).map((n, i) => n - parts(current)[i]).find(Boolean) < 0;
    if (older) throw new Error(`${version} is older than ${current}`);
    if (npmVersions(name).includes(version)) throw new Error(`${name} ${version} is on npm already: npm run release ${id} patch (or minor, major)`);
    // Before the tests, which take minutes
    const log = join(folder, 'CHANGELOG.md'), changelog = existsSync(log) ? readFileSync(log, 'utf-8') : undefined, notes = notesFor(id, version, changelog, notesSince(root, id), internal);

    const temp = mkdtempSync(join(tmpdir(), 'gaia-release-'));
    const files = [join(folder, 'package.json'), join(folder, 'CHANGELOG.md'), ...(id === 'core' ? [join(folder, 'src/version.ts')] : []), join(root, reportPath(id)), ...PACKAGES.filter(p => p !== id).map(p => join(root, 'packages', p, 'package.json'))];
    const before = new Map(files.map(f => [f, existsSync(f) ? readFileSync(f) : null]));
    const run = (...args) => { if (npm(args, { cwd: root, stdio: 'inherit' }).status !== 0) throw new Error(`no release: npm ${args.join(' ')} failed`); };
    let done = false;
    try {
        const date = new Date().toISOString().slice(0, 10);
        writeFileSync(join(folder, 'package.json'), readFileSync(join(folder, 'package.json'), 'utf-8').replace(/^(\s*"version":\s*")[^"]+"/m, (_, start) => `${start}${version}"`));
        writeFileSync(log, changelogWith(changelog, version, date, notes.map(publicNote)));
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
        console.log(`Committed: Release ${id} ${version}\nNext: push dev, then open a pull request from dev to main. Merging it publishes the package on npm, once User approves the run.`);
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
 * before this runs. `published` lists the `<name>@<version>` that this workflow has just published: they count as on npm
 * even when npm does not show them yet. A staged version appears only once User approved it on npmjs.com, and npm tells
 * nobody, so `wait` looks again every minute for that many minutes while the newest one is missing. GitHub refuses a new tag on a commit whose workflow files differ
 * from those of main; then the error says how to push the tag by hand, and the next run adds the release to it.
 */
export async function tag(root, { wait = 0, published = [], versionsOf: npmHas = npmVersions, github = gh, pause = 60_000, log: say = console.log } = {}) {
    const versionsOf = name => [...npmHas(name), ...published.filter(p => p.startsWith(`${name}@`)).map(p => p.slice(name.length + 1))];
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
        if (!minute) say(`Waiting up to ${wait} minutes for npm to show: ${missing.join(', ')}`);
        await sleep(pause);
    }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) {
    const root = resolve(import.meta.dirname, '..'), [command, id, step] = process.argv.slice(2).filter(a => !a.startsWith('--'));
    const option = key => process.argv.find(a => a.startsWith(`--${key}=`))?.slice(key.length + 3);
    try {
        const run = { prepare: () => release(root, id, step, process.argv.includes('--dry-run'), process.argv.includes('--internal')), versions: () => { if (id && !PACKAGES.includes(id)) throw new Error(`there is no package '${id}' (there is ${PACKAGES.join(', ')})`); for (const line of versionLines(root, id ? [id] : PACKAGES)) console.log(line); return true; }, notes: () => { if (id && !PACKAGES.includes(id)) throw new Error(`there is no package '${id}' (there is ${PACKAGES.join(', ')})`); showNotes(root, id ? [id] : PACKAGES); return true; }, check: () => check(root, 'check'), publish: () => check(root, 'publish'), stage: () => check(root, 'stage'), tag: () => tag(root, { wait: Number(option('wait') ?? 0), published: (option('published') ?? '').split(',').filter(Boolean) }) }[command];
        if (!run) throw new Error('usage: npm run release <core|view|library|analysis> [patch|minor|major|x.y.z], npm run release:notes, npm run release:check');
        if (!await run()) process.exitCode = 1;
    } catch (error) {
        console.error(`Error: ${error.message}${error.stderr ? `\n${error.stderr}` : ''}`);
        process.exitCode = 1;
    }
}
