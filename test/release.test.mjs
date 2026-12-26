// What GitHub decides from the test reports, without npm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { changelogWith, folderId, nextVersion, raiseDependents, refusal, releaseStates, tag } from '../scripts/release.mjs';

test('a report counts only for the folder and version it was made with, and core needs its games', t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-kit-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof data === 'string' ? data : JSON.stringify(data)); };
    execFileSync('git', ['init', '-q'], { cwd: root });
    for (const id of ['core', 'view', 'analysis']) write(`packages/${id}/package.json`, { name: `@x/${id}`, version: '1.1.0' });
    const states = (versions = ['1.0.0']) => Object.fromEntries(releaseStates(root, { versionsOf: () => versions }).map(s => [s.id, s]));
    const report = (id, more) => write(`releases/${id}.json`, { format: 1, package: id, version: '1.1.0', folder: folderId(root, id), ...more });
    assert.deepEqual(Object.values(states()).map(s => s.state), ['waiting', 'waiting', 'waiting']);
    assert.deepEqual(Object.values(states(['1.1.0'])).map(s => s.state), ['published', 'published', 'published']);
    report('analysis');
    report('core');
    assert.equal(states().analysis.state, 'ready');
    assert.match(states().core.notes.join(), /not tested with any game/);
    report('core', { games: { demo: { us: 'pass', jp: 'may fail', eu: 'unfinished' } } });
    assert.equal(states().core.state, 'ready');
    report('core', { games: { demo: { us: 'pass' }, other: { us: 'not tested' } } });
    assert.deepEqual([states().core.state, states().core.notes], ['blocked', ['other us: not tested']]);
    write('packages/analysis/new.ts', '');
    assert.match(states().analysis.notes.join(), /has changed since it was tested/);
});

test('a refusal of npm says why', () => {
    const text = refusal('npm notice x\nnpm error code ENEEDAUTH\nnpm error need auth This command requires you to be logged in\nnpm error A complete log of this run can be found in: /x\n', '@x/demo');
    assert.match(text, /^npm refused it: code ENEEDAUTH need auth This command.* npm trust github @x\/demo --file publish\.yml/);
    assert.equal(refusal('npm error code E409\n', '@x/demo'), 'npm refused it: code E409');
});

test('versions and changelog', () => {
    assert.deepEqual(['patch', 'minor', 'major', '2.5.0', undefined].map(s => nextVersion('1.2.3', s)), ['1.2.4', '1.3.0', '2.0.0', '2.5.0', '1.2.3']);
    assert.throws(() => nextVersion('1.2.3', 'big'), /not patch/);
    const first = changelogWith(undefined, '1.0.0', '2026-12-24', []);
    assert.match(changelogWith(first, '1.1.0', '2027-01-02', ['Faster']), /^# Changelog\n\n## 1\.1\.0 \(2027-01-02\)\n\n- Faster\n\n## 1\.0\.0/);
    assert.match(changelogWith('# Changelog\n\n## Unreleased\n\n- By hand\n', '1.2.0', '2027-02-01', ['x']), /## 1\.2\.0 \(2027-02-01\)\n\n- By hand\n$/);
});

test('every version on npm gets a tag and a release, also one that was replaced before this ran', async t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-tag-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf-8' }).trim();
    const write = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), data); };
    git('init', '-q');
    write('packages/core/package.json', '{ "name": "@x/core" }');
    let log = '';
    const commits = ['1.0.0', '1.1.0', '1.2.0', '1.3.0'].map(version => {
        log = `## ${version} (2026-12-26)\n\n- Notes of ${version}\n\n${log}`;
        write('packages/core/CHANGELOG.md', `# Changelog\n\n${log}`); write('releases/core.json', JSON.stringify({ version }));
        git('add', '.'); git('commit', '-qm', version);
        return git('rev-parse', 'HEAD');
    });
    git('tag', 'core-v1.1.0', commits[1]);   // pushed by hand, still without a release
    const calls = [], said = [], done = ['core-v1.0.0'], npm = ['1.0.0', '1.1.0', '1.2.0'];
    const github = (_root, args) => {
        if (args[1] === 'list') return JSON.stringify(done.map(tagName => ({ tagName })));
        calls.push(args.slice(2)); done.push(args[2]);
    };
    let looked = 0;
    const versionsOf = () => { if (++looked === 3) npm.push('1.3.0'); return npm; };
    assert.equal(await tag(root, { wait: 5, pause: 1, versionsOf, github, log: text => said.push(text) }), true);
    assert.deepEqual(calls, [
        ['core-v1.1.0', '--verify-tag', '--latest=false', '--title', '@x/core 1.1.0', '--notes', '- Notes of 1.1.0'],
        ['core-v1.2.0', '--target', commits[2], '--latest=false', '--title', '@x/core 1.2.0', '--notes', '- Notes of 1.2.0'],
        ['core-v1.3.0', '--target', commits[3], '--title', '@x/core 1.3.0', '--notes', '- Notes of 1.3.0'],
    ]);
    assert.equal(looked, 3, 'it stops waiting once npm has the newest');
    assert.match(said[2], /^Waiting up to 5 minutes.*@x\/core 1\.3\.0/);

    // One that GitHub refuses does not keep the others from it
    done.length = 0; said.length = 0;
    const refusing = (at, args) => { if (args[2] === 'core-v1.0.0') throw Object.assign(new Error('failed'), { stderr: 'HTTP 403' }); return github(at, args); };
    assert.equal(await tag(root, { versionsOf: () => npm, github: refusing, log: text => said.push(text) }), false);
    assert.deepEqual(done, ['core-v1.1.0', 'core-v1.2.0', 'core-v1.3.0']);
    assert.ok(said[0].includes(`HTTP 403\n  To add the tag by hand: git push origin ${commits[0]}:refs/tags/core-v1.0.0`));
});

test('a release raises the range of the kit packages that depend on it and changed since their own release', t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-kit-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof data === 'string' ? data : JSON.stringify(data, null, 2)); };
    execFileSync('git', ['init', '-q'], { cwd: root });
    write('packages/core/package.json', { name: '@x/core', version: '1.0.5' });
    write('packages/view/package.json', { name: '@x/view', version: '0.1.0', peerDependencies: { '@x/core': '^1.0.1' } });
    write('packages/analysis/package.json', { name: '@x/analysis', version: '0.2.0', peerDependencies: { '@x/core': '^1.0.1' }, dependencies: { '@x/view': '^0.1.0' } });
    const report = id => write(`releases/${id}.json`, { format: 1, package: id, version: '0', folder: folderId(root, id) });
    report('view'); report('analysis');
    assert.deepEqual(raiseDependents(root, 'core', '1.0.6'), [], 'nothing changed since their releases');
    write('packages/analysis/src.ts', 'new');
    assert.deepEqual(raiseDependents(root, 'core', '1.0.6'), [{ id: 'analysis', field: 'peerDependencies', from: '^1.0.1', to: '^1.0.6' }]);
    const pkg = id => JSON.parse(readFileSync(join(root, `packages/${id}/package.json`), 'utf-8'));
    assert.deepEqual([pkg('analysis').peerDependencies['@x/core'], pkg('analysis').dependencies['@x/view'], pkg('view').peerDependencies['@x/core']], ['^1.0.6', '^0.1.0', '^1.0.1']);
    assert.deepEqual(raiseDependents(root, 'view', '0.1.1').map(r => r.to), ['^0.1.1']);
    assert.deepEqual(raiseDependents(root, 'view', '0.1.1'), [], 'already raised');
});
