// The override diagnostic: what the state was at each entry of overrides.json before the entry applied. It only records.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { OverrideProbe, ProcessorStateManager, Registers } from '../../dist/index.mjs';

const M = 0x20, X = 0x10;
const manager = (probe) => {
  const m = new ProcessorStateManager();
  m.overrideFlag(10, M, true);          // { "M": 1 }
  m.overrideFlag(20, M, false); m.overrideFlag(20, X, true);   // { "M": 0, "X": 1 }
  m.get('dataBank').set(30, 0x7E); m.bankOverrides.set(30, 0x7E);   // { "B": 126 }
  if (probe) m.probe = new OverrideProbe();
  return m;
};
const reg = (flags, bank) => { const r = new Registers('Lo'); r.value.statusFlags = flags; if (bank !== undefined) r.value.dataBank = bank; return r; };

test('a key that arrives with its value on every read changed nothing', () => {
  const m = manager(true);
  m.hydrateRegisters(10, reg(M | X));
  m.hydrateRegisters(10, reg(M));      // the same location again at once: the second hydrate of an entry's first instruction
  m.hydrateRegisters(11, reg(0));
  m.hydrateRegisters(10, reg(M));      // read again later: counts
  assert.deepEqual(m.probe.entries.get(10), { M: { reads: 2, differs: 0 } });
});

test('a key that arrives with another value, or none, is needed; keys are counted apart', () => {
  const m = manager(true);
  m.hydrateRegisters(20, reg(M | X));
  m.hydrateRegisters(21, reg(0));
  m.hydrateRegisters(20, reg(undefined));
  assert.deepEqual(m.probe.entries.get(20), { M: { reads: 2, differs: 2 }, X: { reads: 2, differs: 1 } });
});

test('B: the bank that arrives, or the one a reference would have stored there', () => {
  const m = manager(true);
  m.hydrateRegisters(30, reg(0, 0x7E));
  assert.deepEqual(m.probe.entries.get(30), { B: { reads: 1, differs: 0 } });
  m.bankBlocked.set(30, 0x81);
  m.hydrateRegisters(31, reg(0)); m.hydrateRegisters(30, reg(0, 0x7E));
  assert.deepEqual(m.probe.entries.get(30), { B: { reads: 2, differs: 1 } });
});

test('the registers come out the same with the diagnostic on and off', () => {
  for (const [at, flags, bank] of [[10, X, 0x81], [20, M, undefined], [30, 0, 0x81], [40, M | X, 0x80]]) {
    const a = reg(flags, bank), b = reg(flags, bank);
    manager(false).hydrateRegisters(at, a);
    manager(true).hydrateRegisters(at, b);
    assert.deepEqual(b.value, a.value);
  }
  assert.equal(manager(false).probe, undefined);
});
