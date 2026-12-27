// The timing helper (utils/timing.ts): off without GAIA_TIMINGS, a tree of spans with it, and a child's tree in the
// parent's file at its exit. Each case with GAIA_TIMINGS runs in a child process, so that this one stays without.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { span, tally, timingEnv, timingTree, timingsEnabled } from '../../dist/index.mjs';

const dist = pathToFileURL(join(import.meta.dirname, '../../dist/index.mjs')).href;
/** Runs `code` as an ES module with these variables; returns its stdout */
function child(code, env) {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `import * as t from '${dist}';\n${code}`], { encoding: 'utf-8', env: { ...process.env, GAIA_TIMINGS: '', GAIA_TIMINGS_FILE: '', GAIA_TIMINGS_PARENT: '', ...env } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

test('without GAIA_TIMINGS a span only calls its function', async () => {
  assert.equal(timingsEnabled(), false);
  assert.equal(span('a', () => 5), 5);
  assert.equal(await span('b', async () => 6), 6);
  assert.equal(tally('c').run(() => 7), 7);
  assert.throws(() => span('d', () => { throw new Error('passes through'); }), /passes through/);
  assert.equal(timingTree(), null);
  assert.deepEqual(timingEnv(), {});
});

test('spans nest, also across awaits, and a tally adds up its passes', () => {
  const out = child(`
    await t.span('outer', async () => {
      t.span('sync', () => { let x = 0; for (let i = 0; i < 1e6; i++) x += i; return x; });
      await t.span('async', async () => { await new Promise(r => setTimeout(r, 20)); t.span('inner', () => 1); });
      const w = t.tally('passes');
      for (let i = 0; i < 3; i++) await w.run(async () => {});
    });
    try { t.span('failed', () => { throw new Error('x'); }); } catch {}
    console.log(JSON.stringify(t.timingTree()));`, { GAIA_TIMINGS: '1' });
  const tree = JSON.parse(out);
  assert.match(tree.name, /^node\b/);
  assert.deepEqual(tree.children.map(s => s.name), ['outer', 'failed']);
  const [outer] = tree.children;
  assert.deepEqual(outer.children.map(s => s.name), ['sync', 'async', 'passes']);
  assert.deepEqual(outer.children[1].children.map(s => s.name), ['inner']);
  assert.equal(outer.children[2].count, 3);
  assert.ok(outer.children[1].wall >= 15, `async wall ${outer.children[1].wall}`);
  assert.ok(outer.wall >= outer.children[1].wall);
  for (const s of [outer, ...outer.children]) {
    assert.ok(s.cpu >= 0 && s.rss > 0 && s.start > 1.6e12, JSON.stringify(s));
    assert.match(s.id, /^\d+-[0-9a-z]+\.\d+$/);
  }
});

test('a child of a run appends its tree to the parts file at its exit, under the span named by GAIA_TIMINGS_PARENT', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gaia-timing-')), file = join(dir, 'run.json');
  try {
    const env = JSON.parse(child(`console.log(JSON.stringify(t.span('spawn', () => t.timingEnv())));`, { GAIA_TIMINGS: '1', GAIA_TIMINGS_FILE: file }));
    assert.equal(env.GAIA_TIMINGS_FILE, file);
    assert.match(env.GAIA_TIMINGS_PARENT, /^\d+-[0-9a-z]+\.1$/);
    // the first child appended its own tree too: it was a child of the run as well
    child(`t.span('work', () => 1); process.exitCode = 0;`, env);
    const lines = readFileSync(`${file}.parts`, 'utf-8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(lines.length, 2);
    const last = lines[1];
    assert.equal(last.v, 1);
    assert.equal(last.parent, env.GAIA_TIMINGS_PARENT);
    assert.deepEqual(last.tree.children.map(s => s.name), ['work']);
    assert.ok(!existsSync(file), 'only the owner of the run writes its file');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a second copy of the module records into the same tree', () => {
  const out = child(`
    const again = await import('${dist}?copy');
    t.span('outer', () => again.span('from the copy', () => 1));
    console.log(JSON.stringify(t.timingTree()));`, { GAIA_TIMINGS: '1' });
  assert.deepEqual(JSON.parse(out).children.map(s => [s.name, s.children.map(c => c.name)]), [['outer', ['from the copy']]]);
});
