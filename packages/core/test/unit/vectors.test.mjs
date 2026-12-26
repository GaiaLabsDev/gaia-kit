import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A Binary line (`#A1B1`) and an operand look a word up as a register name before they read it as hex: a name made only
// of hex digit pairs would turn those bytes into the register's address (evermore-R5).
test('no SNES register name reads as hex bytes', () => {
    const vectors = JSON.parse(readFileSync(new URL('../../snes/vectors.json', import.meta.url), 'utf-8'));
    const hexy = Object.values(vectors).filter(n => /^(?:[0-9A-Fa-f]{2})+$/.test(n));
    assert.deepEqual(hexy, []);
});
