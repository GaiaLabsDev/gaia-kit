import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gamesFolder, openRequests } from '../scripts/start.mjs';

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
