// The version of the next release of a kit package, from its change notes (scripts/versions.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chooseVersion, versionFor, versionLines } from '../scripts/release.mjs';
import { kitVersion, noteKind, overruled, publicNote, stepBetween } from '../scripts/versions.mjs';

test('each note says its step: **Changed:** major, fix: patch, anything else minor', () => {
    assert.deepEqual(['**Changed:** `load` takes a path', 'fix: no crash on an empty bank', 'FIX: case does not matter', 'A new `port` option'].map(noteKind), ['changed', 'fix', 'fix', 'other']);
    assert.deepEqual(kitVersion('1.2.0', ['fix: a', 'fix: b']), { version: '1.2.1', step: 'patch', why: '2 fix notes' });
    assert.deepEqual(kitVersion('1.2.0', ['fix: a', 'New b']), { version: '1.3.0', step: 'minor', why: '1 note without fix:' });
    assert.deepEqual(kitVersion('1.2.3', ['fix: a', 'New b', '**Changed:** c']), { version: '2.0.0', step: 'major', why: '1 **Changed:** note' });
    assert.deepEqual(kitVersion('0.4.1', ['**Changed:** c', '**Changed:** d']), { version: '0.5.0', step: 'minor', why: '2 **Changed:** notes (minor below 1.0.0)' });
    assert.deepEqual(kitVersion('0.4.1', ['fix: a']), { version: '0.4.2', step: 'patch', why: '1 fix note' });
    assert.deepEqual(kitVersion('1.0.0', []), { version: '1.0.0', step: null, why: 'no change notes' });
    // Without notes, the lines under ## Unreleased count the same way
    assert.equal(kitVersion('1.0.0', [], '- fix: a\n- fix: b\n\nA paragraph').step, 'patch');
    assert.equal(kitVersion('1.0.0', [], '- **Changed:** x').step, 'major');
});

test('the changelog drops fix:, and keeps **Changed:**', () => {
    assert.equal(publicNote('fix: `port` no longer lists a part twice'), '`port` no longer lists a part twice');
    assert.equal(publicNote('fix: no crash'), 'No crash');
    assert.equal(publicNote('**Changed:** x'), '**Changed:** x');
    assert.equal(publicNote('Fixes nothing'), 'Fixes nothing');
});

test('an explicit step still works, and warns when it differs from the rule', () => {
    assert.deepEqual(['1.2.4', '1.3.0', '2.0.0', '1.2.3', '1.1.0'].map(v => stepBetween('1.2.3', v)), ['patch', 'minor', 'major', null, null]);
    const rule = kitVersion('1.2.3', ['fix: a']);
    assert.equal(overruled('1.2.3', rule, '1.2.4'), null);
    assert.equal(overruled('1.2.3', rule, '1.3.0'), 'the rule says 1.2.4 (patch: 1 fix note), you asked for 1.3.0 (minor): going on with 1.3.0');
    assert.equal(overruled('1.2.3', kitVersion('1.2.3', []), '1.2.4'), null, 'no rule, nothing to differ from');
});

test('a package gets its version from the notes since its last release', t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-versions-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf-8' }).trim();
    const write = (path, data) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), data); };
    let n = 0;
    const commit = (message, path = 'packages/core/a.ts') => { write(path, `${++n}`); git('add', '.'); git('commit', '-qm', message); };
    git('init', '-q');
    write('packages/core/package.json', '{ "name": "@x/core", "version": "1.2.0" }');
    commit('Release core 1.2.0', 'releases/core.json');
    assert.deepEqual(versionLines(root, ['core']), ['core 1.2.0: no change notes, no release']);
    commit('a\n\nChange-core: fix: no crash on an empty bank');
    commit('b\n\nChange-core: fix: the right bank in the error');
    assert.deepEqual(versionLines(root, ['core']), ['core 1.2.0 → 1.2.1: patch, 2 fix notes']);
    const said = [];
    assert.equal(chooseVersion(root, 'core', undefined, { warn: l => said.push(l) }), '1.2.1');
    assert.equal(chooseVersion(root, 'core', 'minor', { warn: l => said.push(l) }), '1.3.0');
    assert.deepEqual(said, ['Version 1.2.1: patch, 2 fix notes', 'Warning: the rule says 1.2.1 (patch: 2 fix notes), you asked for 1.3.0 (minor): going on with 1.3.0']);
    commit('c\n\nChange-core: **Changed:** `load` takes a path');
    assert.deepEqual(versionFor(root, 'core'), { current: '1.2.0', version: '2.0.0', step: 'major', why: '1 **Changed:** note' });
});

test('without notes, a release keeps its version, or takes a patch when it is internal', t => {
    const root = mkdtempSync(join(tmpdir(), 'gaia-versions-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf-8' }).trim();
    git('init', '-q');
    mkdirSync(join(root, 'packages/view'), { recursive: true }); mkdirSync(join(root, 'releases'));
    writeFileSync(join(root, 'packages/view/package.json'), '{ "name": "@x/view", "version": "0.3.0" }'); writeFileSync(join(root, 'releases/view.json'), '{}');
    git('add', '.'); git('commit', '-qm', 'Release view 0.3.0');
    assert.equal(chooseVersion(root, 'view', undefined, { warn: () => {} }), '0.3.0');
    assert.equal(chooseVersion(root, 'view', undefined, { internal: true, warn: () => {} }), '0.3.1');
});
