import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { feedbackFor, gamesFolder, openFeedback, openRequests, releasesDue } from '../scripts/start.mjs';

test('openRequests lists what is not done, with its game', () => {
    const games = mkdtempSync(join(tmpdir(), 'gaia-start-'));
    try {
        assert.deepEqual(openRequests(games), []);
        for (const id of ['a', 'b']) mkdirSync(join(games, 'local', id, 'plans'), { recursive: true });
        writeFileSync(join(games, 'local/a/plans/requests.md'), '# Requests\r\n- [ ] R1 first\r\n  Case: x\r\n- [x] R2 done\r\n');
        assert.deepEqual(openRequests(games).map(r => [r.game, r.text]), [['a', 'R1 first']]);
    } finally { rmSync(games, { recursive: true, force: true }); }
});

test('gamesFolder follows GAIA_GAMES', () => assert.equal(gamesFolder('/x/gaia-kit', { GAIA_GAMES: '../g' }), resolve('/x/g')));

test('openFeedback lists what is not answered, oldest first, with its game', () => {
    const games = mkdtempSync(join(tmpdir(), 'gaia-start-'));
    try {
        assert.deepEqual(openFeedback(games), []);
        for (const id of ['a', 'b']) mkdirSync(join(games, 'local', id, 'plans'), { recursive: true });
        writeFileSync(join(games, 'local/a/plans/feedback.md'), '- [ ] F1 (2026-12-28, us, idea) later\n- [x] F2 (2026-12-20, us, works) closed\n');
        writeFileSync(join(games, 'local/b/plans/feedback.md'), '- [ ] F1 (2026-12-27, jp, pitfall) `blocks`: earlier\n  What happened.\n');
        assert.deepEqual(openFeedback(games).map(f => [f.game, f.short, f.kind, f.title, f.body]), [['b', 'F1', 'pitfall', '`blocks`: earlier', ['What happened.']], ['a', 'F1', 'idea', 'later', []]]);
    } finally { rmSync(games, { recursive: true, force: true }); }
});

test('concerns, and feedback passed on with the answer user, are listed for User', () => {
    const entries = [
        { short: 'F1', kind: 'pitfall', body: ['Kit (2026-12-27, planned): later.'] },
        { short: 'F2', kind: 'concern', body: ['What I saw.'] },
        { short: 'F3', kind: 'idea', body: ['Kit (2026-12-27, planned): x', 'Kit (2026-12-28, user): a choice for User.'] },
    ];
    const { tools, user } = feedbackFor(entries);
    assert.deepEqual(tools.map(f => f.short), ['F1', 'F2']);
    assert.deepEqual(user.map(f => f.short), ['F2', 'F3']);
});

test('releasesDue adds what the script of gaia-games says, and does without one that does not know the question', () => {
    const games = mkdtempSync(join(tmpdir(), 'gaia-start-'));
    try {
        for (const args of [['init', '-q'], ['commit', '-q', '--allow-empty', '-m', 'start']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: games });
        assert.deepEqual(releasesDue(games, games), []);   // nothing was ever released there
        mkdirSync(join(games, 'scripts'));
        writeFileSync(join(games, 'scripts/release.mjs'), 'console.log(process.argv[2] + " a 1.0.0: release due");');
        assert.deepEqual(releasesDue(games, games), ['due a 1.0.0: release due']);
        writeFileSync(join(games, 'scripts/release.mjs'), 'console.log("usage"); process.exitCode = 1;');
        assert.deepEqual(releasesDue(games, games), []);
    } finally { rmSync(games, { recursive: true, force: true }); }
});
