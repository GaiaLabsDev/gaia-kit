// What GitHub decides from the test reports, without npm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { changelogWith, folderId, nextVersion, raiseDependents, refusal, releaseStates } from '../scripts/release.mjs';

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
