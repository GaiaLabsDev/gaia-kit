// Progress lines print only with GAIA_VERBOSE; a warning repeated inside quietRepeats (the second read of the byte-exact test) prints once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVerbose, progress, quietRepeats, warn } from '../../dist/index.mjs';

function capture(fn) {
  const { log, warn: w } = console, lines = [];
  console.log = (...a) => lines.push(`log ${a.join(' ')}`);
  console.warn = (...a) => lines.push(`warn ${a.join(' ')}`);
  try { fn(); } finally { Object.assign(console, { log, warn: w }); }
  return lines;
}

test('progress lines print only with GAIA_VERBOSE set and not 0', () => {
  const before = process.env.GAIA_VERBOSE;
  try {
    delete process.env.GAIA_VERBOSE;
    assert.equal(isVerbose(), false);
    assert.deepEqual(capture(() => progress('analyzeAndResolve started')), []);
    process.env.GAIA_VERBOSE = '0';
    assert.deepEqual(capture(() => progress('analyzeAndResolve started')), []);
    process.env.GAIA_VERBOSE = '1';
    assert.deepEqual(capture(() => progress('analyzeAndResolve started')), ['log analyzeAndResolve started']);
  } finally {
    if (before === undefined) delete process.env.GAIA_VERBOSE; else process.env.GAIA_VERBOSE = before;
  }
});

test('a warning prints every time outside quietRepeats, and once inside it', () => {
  const text = `Warning: JMP (abs,X) at 008482 reads a table at 008485 that no type declares (${Math.random()})`;
  const lines = capture(() => {
    warn(text);
    warn(text);                               // a second extraction in the same process: printed again
    quietRepeats(() => { warn(text); warn('Warning: only in the second read'); });
  });
  assert.deepEqual(lines, [`warn ${text}`, `warn ${text}`, 'warn Warning: only in the second read']);
});
