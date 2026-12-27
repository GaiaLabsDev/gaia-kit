// Names for direct page operands: following D, choosing the address, and the per-chunk define.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressingModeHandler, BlockReader, Byte, DirectByte, Word, Address, LocationWrapper } from '../../dist/index.mjs';

const track = BlockReader.prototype.trackDirect;
const reset = BlockReader.prototype.resetDirect;
const resolve = BlockReader.prototype.resolveDirect;

function reader(part) {
  const r = Object.assign(Object.create(BlockReader.prototype), { _currentAsmBlock: part, _romDataReader: { position: 0 } });
  reset.call(r);
  return r;
}
// ops: [mnem, mode, operands, position of the next instruction]; a number alone enters the instruction at that position
const run = (r, ops) => {
  for (const op of ops) {
    if (typeof op === 'number') { r.enterInstruction(op); continue; }
    const [mnem, mode, operands = [], next] = op;
    if (next !== undefined) r._romDataReader.position = next;
    track.call(r, mnem, mode, operands);
  }
  return r._direct;
};

test('D starts at the value set for the part', () => {
  assert.equal(reader({ direct: 0 })._direct, 0);
  assert.equal(reader({ direct: 0x1000 })._direct, 0x1000);
  assert.equal(reader({})._direct, undefined);
});

test('TCD takes a constant loaded just before it', () => {
  assert.equal(run(reader({ direct: 0 }), [['LDA', 'Immediate', [new Word(0x1000)]], ['TCD', 'Implied']]), 0x1000);
  // anything between the load and TCD makes D unknown
  assert.equal(run(reader({ direct: 0 }), [['LDA', 'Immediate', [new Word(0x1000)]], ['TXA', 'Implied'], ['TCD', 'Implied']]), undefined);
  // an 8-bit load does not give the high byte
  assert.equal(run(reader({ direct: 0 }), [['LDA', 'Immediate', [new Byte(0x10)]], ['TCD', 'Implied']]), undefined);
});

test('PHD and PLD restore D', () => {
  assert.equal(run(reader({ direct: 0 }), [['PHD', 'Stack'], ['TXA', 'Implied'], ['TCD', 'Implied'], ['PLD', 'Stack']]), 0);
  assert.equal(run(reader({ direct: 0 }), [['PLD', 'Stack']]), undefined);
});

test('PLD takes a constant pushed just before it', () => {
  assert.equal(run(reader({ direct: 0x1000 }), [['PEA', 'Absolute', [new Address(0x81, 0, 'Hi', true)]], ['PLD', 'Stack']]), 0);
  assert.equal(run(reader({ direct: 0 }), [['LDA', 'Immediate', [new Word(0x300)]], ['PHA', 'Stack'], ['PLD', 'Stack']]), 0x300);
});

test('a part without a value is not followed', () => {
  const r = reader({});
  assert.equal(run(r, [['LDA', 'Immediate', [new Word(0x1000)]], ['TCD', 'Implied']]), undefined);
});

test('the address of an operand: D + nn, indexed only with a slot base', () => {
  const operand = (mode, part, direct, value = 0x21) => {
    const blockReader = { _currentAsmBlock: part, _direct: direct, _romDataReader: { readByte: () => value }, indexBase: () => ({ slot: 0 }) };
    const handler = Object.create(AddressingModeHandler.prototype);
    Object.assign(handler, { _blockReader: blockReader, _dataReader: blockReader._romDataReader });
    const operands = [];
    handler.handleDirectPageMode(mode, operands);
    return operands[0];
  };
  const plain = operand('DirectPage', { direct: 0x1000 }, 0x1000);
  assert.ok(plain instanceof DirectByte);
  assert.equal(plain.value, 0x21);
  assert.equal(plain.address, 0x1021);
  assert.equal(operand('DirectPageIndirectLongIndexedY', { direct: 0 }, 0).address, 0x21);
  assert.ok(!(operand('DirectPageIndexedX', { direct: 0 }, 0) instanceof DirectByte));
  assert.equal(operand('DirectPageIndexedX', { direct: 0, index: 0x0F00 }, 0).address, 0x0F21);
  assert.equal(operand('DirectPageIndexedY', { direct: 0, index: 0x0880, indexY: 0x0F00 }, 0).address, 0x0F21);
  assert.equal(operand('DirectPageIndexedX', { direct: 0, index: 0x0880, indexY: 0x0F00 }, 0).address, 0x08A1);
  // D not known, or no value for the part: a plain byte
  assert.ok(!(operand('DirectPage', { direct: 0 }, undefined) instanceof DirectByte));
  assert.ok(!(operand('DirectPage', {}, 0) instanceof DirectByte));
});

test('the name and its define; a second byte for the same name keeps the number', () => {
  const r = Object.assign(Object.create(BlockReader.prototype), { _root: { mnemonics: { 0x1021: 'actor_x', 0x22: 'pair+1' } }, _currentChunk: { mnemonics: {} } });
  const a = new DirectByte(0x21, 0x1021);
  resolve.call(r, a);
  assert.equal(a.label, 'D_actor_x');
  assert.equal(r._currentChunk.mnemonics.D_actor_x, '21');
  const b = new DirectByte(0x21, 0x1021);
  resolve.call(r, b);
  assert.equal(b.label, 'D_actor_x');
  const c = new DirectByte(0x41, 0x1021);
  resolve.call(r, c);
  assert.equal(c.label, undefined);
  const d = new DirectByte(0x22, 0x22);
  resolve.call(r, d);
  assert.equal(d.label, 'D_pair+1');
  assert.equal(r._currentChunk.mnemonics.D_pair, '21');
  const e = new DirectByte(0x30, 0x30);
  resolve.call(r, e);
  assert.equal(e.label, undefined);
});

test('indexed absolute and long operands below $100 are fields of the slot', async () => {
  const { FieldAddress } = await import('../../dist/index.mjs');
  const mark = (part, addr) => {
    const handler = Object.create(AddressingModeHandler.prototype);
    Object.assign(handler, { _blockReader: { _currentAsmBlock: part, indexBase: () => ({ slot: 0 }) } });
    const operands = [addr];
    handler.markField(operands, byY);
    return operands[0];
  };
  let byY = false;
  const abs = mark({ direct: 0, index: 0x0F00 }, new Address(0x81, 0x24, 'Hi', true));
  assert.ok(abs instanceof FieldAddress);
  assert.equal(abs.field, 0x0F24);
  assert.equal(mark({ direct: 0, index: 0x0F00 }, new Address(0x7E, 0x60, 'Hi', false)).field, 0x0F60);
  // without index: a field all the same (kept as a number), without direct page names: unchanged
  const plain = mark({ direct: 0 }, new Address(0x81, 0x24, 'Hi', true));
  assert.ok(plain instanceof FieldAddress);
  assert.equal(plain.field, undefined);
  assert.ok(!(mark({}, new Address(0x81, 0x24, 'Hi', true)) instanceof FieldAddress));
  assert.ok(!(mark({ direct: 0, index: 0x0F00 }, new Address(0x81, 0x124, 'Hi', true)) instanceof FieldAddress));
  byY = true;
  assert.equal(mark({ direct: 0, index: 0x0880, indexY: 0x0F00 }, new Address(0x81, 0x24, 'Hi', true)).field, 0x0F24);
  byY = false;
  assert.equal(mark({ direct: 0, index: 0x0880, indexY: 0x0F00 }, new Address(0x81, 0x24, 'Hi', true)).field, 0x08A4);

  const r = Object.assign(Object.create(BlockReader.prototype), { _root: { mnemonics: { 0x0F24: 'obj_y', 0x0F60: 'obj_z' } }, _currentChunk: { mnemonics: {} } });
  BlockReader.prototype.resolveField.call(r, abs);
  assert.equal(abs.label, 'F_obj_y');
  assert.equal(r._currentChunk.mnemonics.F_obj_y, '0024');
  const long = new FieldAddress(0x7E, 0x60, 'Hi', false, 0x0F60);
  BlockReader.prototype.resolveField.call(r, long);
  assert.equal(long.label, 'FL_obj_z');
  assert.equal(r._currentChunk.mnemonics.FL_obj_z, '7E0060');
});

test('PLD takes a constant pushed from X or Y', () => {
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Word(0x1800)]], ['PHX', 'Stack'], ['PLD', 'Stack']]), 0x1800);
  assert.equal(run(reader({ direct: 0 }), [['LDY', 'Immediate', [new Word(0x1700)]], ['PHY', 'Stack'], ['PLD', 'Stack']]), 0x1700);
  // a transfer keeps the constant
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Word(0x1f00)]], ['TXA', 'Implied'], ['TCD', 'Implied']]), 0x1f00);
  // the old D comes back after the routine's own PHD ... PLD
  assert.equal(run(reader({ direct: 0x1200 }), [['PHD', 'Stack'], ['LDX', 'Immediate', [new Word(0x1700)]], ['PHX', 'Stack'], ['PLD', 'Stack'], ['PLD', 'Stack']]), 0x1200);
});

test('a one-byte push or a changed register is not taken for D', () => {
  // 8-bit X pushes one byte
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Byte(0x18)]], ['PHX', 'Stack'], ['PLD', 'Stack']]), undefined);
  assert.equal(run(reader({ direct: 0 }), [['PHB', 'Stack'], ['PLD', 'Stack']]), undefined);
  // INX on a constant gives the next constant
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Word(0x1800)]], ['INX', 'Implied'], ['PHX', 'Stack'], ['PLD', 'Stack']]), 0x1801);
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Absolute', [new Address(0x81, 0x1c, 'Hi', true)]], ['PHX', 'Stack'], ['PLD', 'Stack']]), undefined);
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Word(0x1800)]], ['JSL', 'AbsoluteLong'], ['PHX', 'Stack'], ['PLD', 'Stack']]), undefined);
  // pushes in between are pulled first
  assert.equal(run(reader({ direct: 0 }), [['LDX', 'Immediate', [new Word(0x1800)]], ['PHX', 'Stack'], ['PHB', 'Stack'], ['PLB', 'Stack'], ['PLD', 'Stack']]), 0x1800);
});

test('X and Y: a constant, or the offset in a slot', () => {
  const r = reader({ direct: 0, index: 0 });
  assert.deepEqual(r.indexBase(false), { slot: 0 });
  run(r, [['INY', 'Implied'], ['INY', 'Implied']]);
  assert.deepEqual(r.indexBase(true), { slot: 2 });
  run(r, [['LDX', 'Immediate', [new Word(0x300)]], ['INX', 'Implied']]);
  assert.deepEqual(r.indexBase(false), { exact: 0x301 });
  // an unknown value loaded is the base of a slot; a label (a table) is not
  run(r, [['LDX', 'DirectPage', [new Byte(0x1c)]]]);
  assert.deepEqual(r.indexBase(false), { slot: 0 });
  run(r, [['LDY', 'Immediate', [new LocationWrapper(0x43e9, 0)]]]);
  assert.equal(r.indexBase(true), undefined);
  // PHY ... PLY gives the offset back
  const s = reader({ direct: 0 });
  run(s, [['PHY', 'Stack'], ['INY', 'Implied'], ['PLY', 'Stack']]);
  assert.deepEqual(s.indexBase(true), { slot: 0 });
});

test('a loop makes the registers unknown; a forward branch carries its state to the target', () => {
  const r = reader({ direct: 0x1200 });
  // loop: INY at 0x10, BNE back to 0x10 from 0x12
  run(r, [0x10, ['INY', 'Implied', [], 0x11], 0x11, ['BNE', 'PCRelative', [new LocationWrapper(0x10, 0)], 0x13]]);
  assert.equal(r.indexBase(true), undefined);
  assert.equal(r._direct, 0x1200);
  // BEQ over a PLD that changes D: the two ways in disagree, so D is not known after
  const s = reader({ direct: 0x1200 });
  run(s, [['LDX', 'Immediate', [new Word(0x1800)], 0x03], ['PHX', 'Stack', [], 0x04],
    ['BEQ', 'PCRelative', [new LocationWrapper(0x07, 0)], 0x06], 0x06, ['PLD', 'Stack', [], 0x07], 0x07]);
  assert.equal(s._direct, undefined);
  // after BRA only the branches reach the next instruction
  const t = reader({ direct: 0x1200 });
  run(t, [['LDX', 'Immediate', [new Word(0x40)], 0x03], ['BEQ', 'PCRelative', [new LocationWrapper(0x08, 0)], 0x05],
    ['LDX', 'Immediate', [new Word(0x80)], 0x08], ['BRA', 'PCRelative', [new LocationWrapper(0x20, 0)], 0x08], 0x08]);
  assert.deepEqual(t.indexBase(false), { exact: 0x40 });
  // after RTS with no branch to it: a new entry, D of the part, X at the base of a slot
  run(t, [['PLD', 'Stack', [], 0x09], ['RTS', 'Stack', [], 0x0a], 0x0a]);
  assert.equal(t._direct, 0x1200);
  assert.deepEqual(t.indexBase(false), { slot: 0 });
});

test('a D override sets D where it stands, over the state that reaches it (rs1-R1)', () => {
  // LDX #$1F00, PHX, PLD, BRA forward: the loop head after the BRA is reached only by a later branch back
  const r = reader({ direct: 0x1700 });
  r._directOverrides = new Map([[20, 0x1F00]]);
  run(r, [10, ['LDX', 'Immediate', [new Word(0x1F00)]], ['PHX', 'Stack'], ['PLD', 'Stack'], ['BRA', 'PCRelative', [], 20]]);
  assert.equal(run(r, [20]), 0x1F00);
  // without the override the head keeps the D from before the BRA (rs1-R30)
  const plain = reader({ direct: 0x1700 });
  run(plain, [10, ['LDX', 'Immediate', [new Word(0x1F00)]], ['PHX', 'Stack'], ['PLD', 'Stack'], ['BRA', 'PCRelative', [], 20]]);
  assert.equal(run(plain, [20]), 0x1F00);
  // it also wins over a known D that falls through
  const known = reader({ direct: 0 });
  known._directOverrides = new Map([[5, 0x0300]]);
  assert.equal(run(known, [5]), 0x0300);
});

test('a labels.json bank of work RAM makes an immediate the RAM address, printed by its name (rs1-R6)', async () => {
  const { TransformProcessor } = await import('../../dist/index.mjs');
  const tp = Object.assign(Object.create(TransformProcessor.prototype), { _blockReader: { _root: { config: { memoryMode: 'Lo' } } }, _romDataReader: { position: 0x4C809 } });
  const ram = tp.applyTransform('$7F', new Word(0x8188));
  assert.ok(ram instanceof Address);
  assert.deepEqual([ram.bank, ram.offset, ram.isShort, ram.isWram], [0x7F, 0x8188, true, true]);
  // a ROM bank stays a reference to a ROM location
  assert.ok(tp.applyTransform('$02', new Word(0x8188)) instanceof LocationWrapper);
});

test('after BRA a loop head keeps D; a routine entry or a label after RTS or JMP starts with D of the part (rs1-R30)', () => {
  const head = [10, ['LDX', 'Immediate', [new Word(0x1F00)]], ['PHX', 'Stack'], ['PLD', 'Stack']];
  // BRA to a test below; the label after it is reached only by the branch back
  const r = reader({ direct: 0x1700 });
  run(r, [...head, ['BRA', 'PCRelative', [new LocationWrapper(40, 0)], 20]]);
  assert.equal(run(r, [20]), 0x1F00);
  // a hard Code entry there is a routine of its own: D of the part
  const e = reader({ direct: 0x1700 });
  e._referenceManager = { tryGetStruct: (at) => at === 20 ? { found: true, chunkType: 'Code', isSoft: false } : { found: false } };
  run(e, [...head, ['BRA', 'PCRelative', [new LocationWrapper(40, 0)], 20]]);
  assert.equal(run(e, [20]), 0x1700);
  // a soft or branch struct is no entry
  const b = reader({ direct: 0x1700 });
  b._referenceManager = { tryGetStruct: () => ({ found: true, chunkType: 'Branch', isSoft: false }) };
  run(b, [...head, ['BRA', 'PCRelative', [new LocationWrapper(40, 0)], 20]]);
  assert.equal(run(b, [20]), 0x1F00);
  // after JMP or RTS: D of the part, as before
  for (const end of [['JMP', 'Absolute', [new LocationWrapper(40, 0)], 20], ['RTS', 'Stack', [], 20]]) {
    const j = reader({ direct: 0x1700 });
    run(j, [...head, end]);
    assert.equal(run(j, [20]), 0x1700);
  }
});

test('a branch back to a kept loop head with another D warns (rs1-R30)', (t) => {
  const warned = [];
  t.mock.method(console, 'warn', (m) => warned.push(m));
  const head = [10, ['LDX', 'Immediate', [new Word(0x1F00)]], ['PHX', 'Stack'], ['PLD', 'Stack'], ['BRA', 'PCRelative', [new LocationWrapper(40, 0)], 20], 20];
  const same = reader({ direct: 0x1700 });
  run(same, [...head, ['INY', 'Implied', [], 21], 21, ['BNE', 'PCRelative', [new LocationWrapper(20, 0)], 23]]);
  assert.deepEqual(warned, []);
  const other = reader({ direct: 0x1700 });
  run(other, [...head, ['LDA', 'Immediate', [new Word(0x0300)], 23], ['TCD', 'Implied', [], 24], 24,
    ['BNE', 'PCRelative', [new LocationWrapper(20, 0)], 26]]);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /20 keeps D \$1F00 .* arrives with D \$0300/);
});
