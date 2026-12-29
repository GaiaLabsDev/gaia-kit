// What GitHub decides from the test reports, without npm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { changelogWith, changeNotes, dueLines, folderId, nextVersion, notesFor, notesSince, raiseDependents, refusal, releaseStates, send, showNotes, tag, WORDS } from '../scripts/release.mjs';

test('a report counts only for the folder and version it was made with, and core needs its games', t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-kit-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof data === 'string' ? data : JSON.stringify(data)); };
    execFileSync('git', ['init', '-q'], { cwd: root });
    for (const id of ['core', 'view', 'library', 'analysis']) write(`packages/${id}/package.json`, { name: `@x/${id}`, version: '1.1.0' });
    const states = (versions = ['1.0.0']) => Object.fromEntries(releaseStates(root, { versionsOf: () => versions }).map(s => [s.id, s]));
    const report = (id, more) => write(`releases/${id}.json`, { format: 1, package: id, version: '1.1.0', folder: folderId(root, id), ...more });
    assert.deepEqual(Object.values(states()).map(s => s.state), ['waiting', 'waiting', 'waiting', 'waiting']);
    assert.deepEqual(Object.values(states(['1.1.0'])).map(s => s.state), ['published', 'published', 'published', 'published']);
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
    assert.match(text, /^npm refused it: code ENEEDAUTH need auth This command.* npm trust github @x\/demo --file publish\.yml --repo GaiaLabsDev\/gaia-kit --env npm --allow-publish --allow-stage-publish \(first npm trust list @x\/demo/);
    assert.equal(refusal('npm error code E409\n', '@x/demo'), 'npm refused it: code E409');
    const staging = refusal('npm error code E403\n', '@x/demo', 'stage');
    assert.match(staging, /to stage publish yet: npm trust github @x\/demo .*--env npm --allow-stage-publish \(/);
    assert.doesNotMatch(staging, /--allow-publish/);
});

test('publish sends the ready packages in order, and holds back those after a refusal', () => {
    const fresh = () => [
        { id: 'core', name: '@x/core', version: '1.1.0', state: 'ready', notes: [] },
        { id: 'view', name: '@x/view', version: '1.0.0', state: 'published', notes: [] },
        { id: 'analysis', name: '@x/analysis', version: '1.1.0', state: 'ready', notes: [] },
    ];
    const calls = [], ok = (args, options) => { calls.push([args.join(' '), options.cwd.replace(/\\/g, '/')]); return { status: 0, stdout: '', stderr: '' }; };
    assert.deepEqual(send('/r', fresh(), 'publish', { run: ok, say: () => {} }).map(s => s.state), ['sent', 'published', 'sent']);
    assert.deepEqual(calls, [['publish --access public --provenance --ignore-scripts', '/r/packages/core'], ['publish --access public --provenance --ignore-scripts', '/r/packages/analysis']]);
    assert.equal(WORDS.sent, 'PUBLISHED');
    calls.length = 0;
    assert.deepEqual(send('/r', fresh(), 'stage', { run: ok, say: () => {} }).map(s => s.state), ['staged', 'published', 'staged']);
    assert.equal(calls[0][0], 'stage publish --access public --ignore-scripts');

    const said = [], refused = send('/r', fresh(), 'publish', { run: () => ({ status: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found - PUT https://registry.npmjs.org/@x%2fcore\n' }), say: text => said.push(text) });
    assert.deepEqual(refused.map(s => s.state), ['failed', 'published', 'held']);
    assert.match(refused[0].notes[0], /--allow-publish/);
    assert.deepEqual(refused[2].notes, ['not sent: @x/core was refused first']);
    assert.ok(said.some(line => line.startsWith('::error title=@x/core::npm refused it: code E404')));
});

test('versions and changelog', () => {
    assert.deepEqual(['patch', 'minor', 'major', '2.5.0', undefined].map(s => nextVersion('1.2.3', s)), ['1.2.4', '1.3.0', '2.0.0', '2.5.0', '1.2.3']);
    assert.throws(() => nextVersion('1.2.3', 'big'), /not patch/);
    const first = changelogWith(undefined, '1.0.0', '2026-12-24', ['Start']);
    assert.match(changelogWith(first, '1.1.0', '2027-01-02', ['Faster']), /^# Changelog\n\n## 1\.1\.0 \(2027-01-02\)\n\n- Faster\n\n## 1\.0\.0/);
    assert.match(changelogWith('# Changelog\n\n## Unreleased\n\n- By hand\n', '1.2.0', '2027-02-01', ['x']), /## 1\.2\.0 \(2027-02-01\)\n\n- By hand\n$/);
    // Released again before npm had it: what is new goes to the end of its section, and nothing is lost
    const twice = changelogWith('# Changelog\n\n## 1.1.0 (2027-01-02)\n\n- A\n\n## 1.0.0 (2026-12-24)\n\n- Start\n', '1.1.0', '2027-01-03', ['B']);
    assert.equal(twice, '# Changelog\n\n## 1.1.0 (2027-01-02)\n\n- A\n- B\n\n## 1.0.0 (2026-12-24)\n\n- Start\n');
    assert.equal(changelogWith(twice, '1.1.0', '2027-01-04', []), twice);
    assert.equal(changelogWith('# Changelog\r\n\r\n## Unreleased\r\n\r\n- C\r\n\r\n## 1.0.0 (2026-12-24)\r\n\r\n- Start\r\n', '1.1.0', '2027-01-02', []), '# Changelog\n\n## 1.1.0 (2027-01-02)\n\n- C\n\n## 1.0.0 (2026-12-24)\n\n- Start\n');
});

test('change notes come from the commits since the last release of the package', t => {
    assert.deepEqual(changeNotes('port: x\n\nWhy.\nChange-core: One\n  goes on\nChange-view: Two\nChange-core:\n\nCo-Authored-By: A <a@x>', 'core'), ['One goes on']);
    const root = mkdtempSync(join(tmpdir(), 'gaia-notes-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf-8' }).trim();
    let n = 0;
    const commit = (id, message, path = `packages/${id}/a.ts`) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), `${++n}`); git('add', '.'); git('commit', '-qm', message); };
    git('init', '-q');
    commit('core', 'old\n\nChange-core: Old');
    assert.equal(notesSince(root, 'core').first, true);
    git('checkout', '-qb', 'side');
    commit('core', 'side\n\nChange-core: From a branch\nCo-Authored-By: A <a@x>');
    git('checkout', '-q', '-');
    commit('core', 'Release core 1.0.0', 'releases/core.json');
    git('merge', '-q', '--no-ff', '-m', 'Merge side', '-X', 'ours', 'side');   // made before the release, merged after it
    commit('core', 'quiet repair');
    commit('core', 'Release view 1.0.0');
    commit('core', 'for view\n\nChange-view: Seen in view');
    const since = notesSince(root, 'core');
    assert.deepEqual(since.notes, ['From a branch']);
    assert.deepEqual(since.silent.map(s => s.slice(8)), ['quiet repair']);
    // One note waits 14 days, five do not
    const day = 86_400_000;
    assert.deepEqual(dueLines(root, ['core', 'view']), []);
    writeFileSync(join(root, 'packages/core/package.json'), '{ "name": "@x/core", "version": "1.0.0" }');
    assert.match(dueLines(root, ['core', 'view'], Date.now() + 15 * day).join(), /^core 1\.0\.0 → 1\.1\.0: release due \(a change note from \d{4}-\d\d-\d\d\); minor: 1 note without fix:$/);
    for (const x of ['1', '2', '3', '4']) commit('core', 'more\n\nChange-core: ' + x, 'packages/core/b.ts');
    assert.match(dueLines(root, ['core', 'view']).join(), /release due \(5 change notes\); minor: 5 notes without fix:$/);
    git('reset', '-q', '--hard', 'HEAD~4');
    writeFileSync(join(root, 'packages/core/package.json'), '{ "name": "@x/core", "version": "1.0.0" }');
    const said = [];
    showNotes(root, ['core'], text => said.push(text));
    assert.match(said.join('\n'), /core\n- From a branch\n\n {2}Version: 1\.0\.0 → 1\.1\.0 \(minor: 1 note without fix:\)\n\n {2}Commits without a note:\n {4}\w{7} quiet repair$/);
});

test('a release needs to say what changes', () => {
    const none = { first: false, notes: [], silent: ['abc1234 quiet'] }, log = '# Changelog\n\n## 1.0.0 (2026-12-24)\n\n- Start\n';
    assert.throws(() => notesFor('core', '1.1.0', log, none), /Commits without a note:\n {4}abc1234 quiet[\s\S]*--internal/);
    assert.deepEqual(notesFor('core', '1.1.0', log, none, true), ['Maintenance: nothing changes for users']);
    assert.deepEqual(notesFor('core', '1.1.0', log, { ...none, notes: ['A'] }, true), ['A']);
    assert.deepEqual(notesFor('core', '1.0.0', log, none), []);   // the same version again
    assert.deepEqual(notesFor('core', '1.1.0', log.replace('## 1', '## Unreleased\n\n- By hand\n\n## 1'), none), []);
    assert.deepEqual(notesFor('view', '0.1.0', undefined, { first: true, notes: [], silent: [] }), ['First release from gaia-kit']);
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
    assert.match(said[2], /^Waiting up to 5 minutes for npm to show: @x\/core 1\.3\.0/);

    // What Publish has just published counts as on npm, before npm shows it: no waiting
    done.length = 0; done.push('core-v1.0.0', 'core-v1.1.0', 'core-v1.2.0'); calls.length = 0; said.length = 0;
    assert.equal(await tag(root, { published: ['@x/other@1.3.0', '@x/core@1.3.0'], versionsOf: () => ['1.0.0', '1.1.0', '1.2.0'], github, pause: 1e9, log: text => said.push(text) }), true);
    assert.deepEqual(calls, [['core-v1.3.0', '--target', commits[3], '--title', '@x/core 1.3.0', '--notes', '- Notes of 1.3.0']]);
    assert.deepEqual(said, ['Released core-v1.3.0']);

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
    write('packages/library/package.json', { name: '@x/library', version: '0.1.0', peerDependencies: { '@x/core': '^1.0.1' } });
    write('packages/analysis/package.json', { name: '@x/analysis', version: '0.2.0', peerDependencies: { '@x/core': '^1.0.1' }, dependencies: { '@x/view': '^0.1.0' } });
    const report = id => write(`releases/${id}.json`, { format: 1, package: id, version: '0', folder: folderId(root, id) });
    report('view'); report('library'); report('analysis');
    assert.deepEqual(raiseDependents(root, 'core', '1.0.6'), [], 'nothing changed since their releases');
    write('packages/analysis/src.ts', 'new');
    assert.deepEqual(raiseDependents(root, 'core', '1.0.6'), [{ id: 'analysis', field: 'peerDependencies', from: '^1.0.1', to: '^1.0.6' }]);
    const pkg = id => JSON.parse(readFileSync(join(root, `packages/${id}/package.json`), 'utf-8'));
    assert.deepEqual([pkg('analysis').peerDependencies['@x/core'], pkg('analysis').dependencies['@x/view'], pkg('view').peerDependencies['@x/core']], ['^1.0.6', '^0.1.0', '^1.0.1']);
    assert.deepEqual(raiseDependents(root, 'view', '0.1.1').map(r => r.to), ['^0.1.1']);
    assert.deepEqual(raiseDependents(root, 'view', '0.1.1'), [], 'already raised');
});
