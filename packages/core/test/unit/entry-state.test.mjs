// The warning about a label that is reached with another M or X than it is read with: only where the size matters.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, DbRootUtils, OverrideProbe, ProcessorStateManager, snes } from '../../dist/index.mjs';

const M = 0x20, X = 0x10;
const root = DbRootUtils.fromGameModule({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' }, files: {}, blocks: {}, groups: {}, structs: {}, labels: {}, names: {},
  rewrites: {}, transforms: {}, overrides: {}, mnemonics: {}, strings: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, fileTypes: {},
});
/** Whether `bytes`, read with `flags`, read differently when the flags `differ` change */
const matters = (bytes, flags, differ) => {
  const reader = Object.create(BlockReader.prototype);
  Object.assign(reader, { _root: root, _romDataReader: { romData: Uint8Array.from(bytes) } });
  return reader.sizeMatters(0, flags, differ);
};

test('an immediate operand of the size matters', () => {
  assert.equal(matters([0xA9, 0x01, 0x60], M, M), true);        // LDA #$01, RTS
  assert.equal(matters([0xA2, 0x01, 0x60], X, X), true);        // LDX #$01
  assert.equal(matters([0xA2, 0x01, 0x60], X, M), false);       // LDX does not depend on M
  assert.equal(matters([0xA2, 0x01, 0x00, 0xA9, 0x01, 0x60], M, M), true);   // past a 16-bit LDX
});

test('it does not when the code sets the size itself or ends first', () => {
  assert.equal(matters([0x08, 0xE2, 0x20, 0xA9, 0x01, 0x60], 0, M), false);  // PHP, SEP #$20, LDA #$01
  assert.equal(matters([0xE2, 0x10, 0xA9, 0x01, 0x60], M, M), true);         // SEP #$10 leaves M
  assert.equal(matters([0xAD, 0x00, 0x21, 0x60, 0xA9, 0x01], M, M), false);  // LDA $2100, RTS
});

test('an override that keeps the warning out counts as needed for the diagnostic (rs1-R27)', () => {
  // at 0: LDA #$01, RTS, read with M=1 X=0; a later reference arrives with M=0 X=0; the override { "M": 1, "X": 0 } is there
  const sm = new ProcessorStateManager();
  sm.overrideFlag(0, M, true); sm.overrideFlag(0, X, false);
  sm.probe = new OverrideProbe();
  const reader = Object.create(BlockReader.prototype);
  Object.assign(reader, { _root: root, _romDataReader: { romData: Uint8Array.from([0xA9, 0x01, 0x60]), position: 5 }, _stateManager: sm });
  const warn = console.warn, warned = [];
  console.warn = (s) => warned.push(s);
  try { reader.reportEntryDisagreement(0, M, 0); } finally { console.warn = warn; }
  assert.deepEqual(warned, []);                                  // the override settles it: no warning
  assert.deepEqual(sm.probe.entries.get(0), { M: { reads: 1, differs: 1 } });   // M is needed; X does not differ there
  // where the size does not matter (LDX #imm with M differing), it records nothing
  const sm2 = new ProcessorStateManager(); sm2.overrideFlag(0, M, true); sm2.probe = new OverrideProbe();
  Object.assign(reader, { _romDataReader: { romData: Uint8Array.from([0xA2, 0x01, 0x60]), position: 5 }, _stateManager: sm2 });
  reader.reportEntryDisagreement(0, M, 0);
  assert.equal(sm2.probe.entries.get(0), undefined);
});
