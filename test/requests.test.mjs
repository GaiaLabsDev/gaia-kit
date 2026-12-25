import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { changesProblems, claimBranch, parseChanges, parseRequests, requestGroup } from '../scripts/requests.mjs';
import { groupRequests } from '../scripts/start.mjs';

const root = resolve(import.meta.dirname, '..');

test('parseRequests reads the id, the done mark and the status tag', () => {
    const rs = parseRequests('# R\n- [ ] R1 {built tools/iog-r1 a1b2c3d} `blocks`: a\n  Case: x\n  Kit (2026-12-26, built): y\n- [x] R2 {declined} b\n- [ ] R3 c\n- [ ] no id\n', 'iog');
    assert.deepEqual(rs.map(r => [r.id, r.done, r.status, r.words, r.title]), [
        ['iog-R1', false, 'built', ['tools/iog-r1', 'a1b2c3d'], '`blocks`: a'],
        ['iog-R2', true, 'declined', [], 'b'],
        ['iog-R3', false, 'open', [], 'c'],
        [null, false, 'open', [], 'no id'],
    ]);
    assert.equal(claimBranch(rs[2]), 'tools/iog-r3');
});

test('requestGroup: a branch claims an open request, a merged branch makes a built one merged', () => {
    const [open, built, odd] = parseRequests('- [ ] R1 a\n- [ ] R2 {built tools/x 1234567} b\n- [ ] R3 {fixed} c', 'rs1');
    assert.equal(requestGroup(open), 'open');
    assert.equal(requestGroup(open, new Set(['tools/rs1-r1'])), 'claimed');
    assert.equal(requestGroup(built), 'built');
    assert.equal(requestGroup(built, new Set(), new Set(['tools/x'])), 'merged');
    assert.equal(requestGroup(odd), 'unknown');
    assert.deepEqual(groupRequests([built, open, odd], new Set(), new Set()).map(([g, rs]) => [g, rs.length]), [['open', 1], ['built', 1], ['unknown', 1]]);
});

test('parseChanges reads the date and the request ids of each entry, newest first', () => {
    const text = '# Changes\n\n## 2026-12-26 · iog-R1, terranigma-R2 · blocks\nWhat.\nRun: x.\n\n## 2026-12-25 · census\nOther.\nRun: y.\n';
    assert.deepEqual(parseChanges(text).map(e => [e.date, e.ids]), [['2026-12-26', ['iog-R1', 'terranigma-R2']], ['2026-12-25', []]]);
    assert.deepEqual(changesProblems(text), []);
    assert.equal(changesProblems('## 2026-12-25 · a\nRun: x\n## 2026-12-26 · b\nRun: y\n').length, 1);
    assert.equal(changesProblems('## census\nno run line\n').length, 2);
});

test('CHANGES.md of analysis has the format agents read', () => {
    assert.deepEqual(changesProblems(readFileSync(join(root, 'packages/analysis/CHANGES.md'), 'utf-8')), []);
    assert.ok(JSON.parse(readFileSync(join(root, 'packages/analysis/package.json'), 'utf-8')).files.includes('CHANGES.md'), 'CHANGES.md ships in the package');
});

test('a commit with a Request: trailer that changes packages/*/src also changes CHANGES.md', t => {
    const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf-8' });
    if (git('rev-parse', '--verify', '--quiet', 'dev').status !== 0) return t.skip('no dev branch here (a shallow clone)');
    const missing = git('log', '--format=%H%x00%B%x01', 'dev..HEAD').stdout.split('\x01').map(s => s.trim()).filter(Boolean).flatMap(entry => {
        const [hash, body] = entry.split('\x00');
        if (!/^Request: /m.test(body)) return [];
        const files = git('show', '--name-only', '--format=', hash).stdout.split('\n');
        return files.some(f => /^packages\/[^/]+\/src\//.test(f)) && !files.includes('packages/analysis/CHANGES.md') ? [`${hash.slice(0, 7)} ${body.split('\n')[0]}`] : [];
    });
    assert.deepEqual(missing, [], 'add an entry to packages/analysis/CHANGES.md in the same commit');
});
