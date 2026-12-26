// A PEA whose operand has a labels.json entry pushes that address itself: the entry reads the word as it reads a 16-bit
// immediate, not as a return address - 1, and no code is noted there (rs1-R13).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressingModeHandler } from '../../dist/index.mjs';

function handler() {
  const noted = [];
  const h = Object.create(AddressingModeHandler.prototype);
  Object.assign(h, {
    _dataReader: { readUShort: () => 0xCBE2, position: 0x14C98 },
    _blockReader: { noteType: (loc) => { noted.push(loc); return 'code_014BE3'; }, _root: { config: {} }, _referenceManager: { tryAddStruct() {} } },
  });
  return { h, noted };
}

test('a labeled PEA operand is the word itself, and no code is noted', () => {
  const { h, noted } = handler();
  const operands = [];
  h.handleAbsoluteMode('PEA', undefined, 0, undefined, operands, { mode: 0 }, false, true);
  assert.equal(operands.length, 1);
  assert.equal(operands[0].value, 0xCBE2);
  assert.deepEqual(noted, []);
});
