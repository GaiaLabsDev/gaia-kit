// An absolute operand below $2000 under data bank $7E reads the low WRAM that bank $00 shows at the same offset: it is
// resolved as bank $00, so it takes the mnemonics.json name of that address (rs1-R29). From $2000 on, and for a jump, the
// bank stays $7E.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressingModeHandler } from '../../dist/index.mjs';

function operandOf(mnemonic, word, dataBank) {
  const h = Object.create(AddressingModeHandler.prototype);
  Object.assign(h, {
    _dataReader: { readUShort: () => word, position: 0xC0A5 },
    _blockReader: { noteType: () => 'code', _root: { config: {} }, _referenceManager: { tryAddStruct() {} } },
  });
  const operands = [];
  h.handleAbsoluteMode(mnemonic, undefined, 0, dataBank, operands, { mode: 0 }, false, false);
  assert.equal(operands.length, 1);
  return operands[0];
}

test('low WRAM under data bank $7E is resolved as bank $00', () => {
  const op = operandOf('STA', 0x10FC, 0x7E);
  assert.equal(op.bank, 0x00);
  assert.equal(op.offset, 0x10FC);
});

test('$7E:2000 and above keeps bank $7E', () => {
  const op = operandOf('LDA', 0x2000, 0x7E);
  assert.equal(op.bank, 0x7E);
  assert.equal(op.offset, 0x2000);
});

test('other data banks are unchanged', () => {
  assert.equal(operandOf('LDA', 0x100B, 0x7F).bank, 0x7F);
  assert.equal(operandOf('LDA', 0x100B, 0x80).bank, 0x80);
});
