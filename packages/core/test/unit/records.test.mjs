// Records in RAM (records.json): which record X and Y point at, and the field an indexed operand reads (rs1-R5).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, DbRootUtils, RecordTracking } from '../../dist/index.mjs';

const cell = { fields: { state: 0, posX: 4, posY: 6, next: 16 }, pointers: ['formationGrid'] };
const pointers = new Map([[0x7F81E4, 'formationCell']]);
const ram = (offset) => new Address(0x7F, offset, 'Lo', true);

test('a load of a pointer makes the register point at its record; transfers copy it, other writes forget it', () => {
  let r = RecordTracking.step({}, 'LDX', 'Absolute', ram(0x81E4), pointers);
  assert.deepEqual(r, { X: 'formationCell' });
  r = RecordTracking.step(r, 'TXY', 'Implied', undefined, pointers);
  assert.equal(r.Y, 'formationCell');
  assert.equal(RecordTracking.step(r, 'INX', 'Implied', undefined, pointers).X, undefined);
  assert.equal(RecordTracking.step(r, 'LDX', 'Absolute', ram(0x81E6), pointers).X, undefined);
  assert.deepEqual(RecordTracking.step(r, 'JSR', 'Absolute', undefined, pointers), {});
  // an immediate is never a pointer
  assert.equal(RecordTracking.step({}, 'LDX', 'Immediate', ram(0x81E4), pointers).X, undefined);
});

test('branches merge: a register keeps its record only where both ways agree', () => {
  assert.deepEqual(RecordTracking.merge({ X: 'formationCell', Y: 'a' }, { X: 'formationCell', Y: 'b' }), { X: 'formationCell' });
});

test('the field an offset reads: its start, or past it up to the next field', () => {
  assert.deepEqual(RecordTracking.fieldAt(cell.fields, 4), { field: 'posX', extra: 0 });
  assert.deepEqual(RecordTracking.fieldAt(cell.fields, 5), { field: 'posX', extra: 1 });
  assert.deepEqual(RecordTracking.fieldAt(cell.fields, 16), { field: 'next', extra: 0 });
  assert.equal(RecordTracking.fieldAt(cell.fields, 17), undefined);
});

test('records.json is checked: identifiers, offsets, pointers that are RAM names', () => {
  assert.doesNotThrow(() => DbRootUtils.checkRecords({ formationCell: cell }, { 8356324: 'formationGrid' }));
  assert.throws(() => DbRootUtils.checkRecords({ formationCell: cell }, {}), /pointer 'formationGrid' of 'formationCell' is not a name of mnemonics.json/);
  assert.throws(() => DbRootUtils.checkRecords({ c: { fields: { x: -1 } } }, {}), /must be a byte offset/);
});
