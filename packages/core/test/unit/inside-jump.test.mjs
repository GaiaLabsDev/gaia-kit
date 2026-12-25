// A branch or jump to a place inside the part being read: the reader reads the part again when that place turns out to be
// a routine. Whether the place has a name of the project must not change that.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressingModeHandler } from '../../dist/index.mjs';

function handler(names) {
  const nameTable = new Map(), structTable = new Map();
  const refs = {
    nameTable, structTable,
    tryGetName: loc => names.has(loc) ? { found: true, isSoft: false, referenceName: names.get(loc) }
      : nameTable.has(loc) ? { found: true, isSoft: nameTable.get(loc).startsWith('~'), referenceName: nameTable.get(loc).replace(/^~/, '') } : { found: false },
    tryGetStruct: loc => structTable.has(loc) ? { found: true, isSoft: structTable.get(loc).startsWith('~'), chunkType: structTable.get(loc).replace(/^~/, '') } : { found: false },
    createCodeLabel: loc => `code_${loc.toString(16).toUpperCase().padStart(6, '0')}`,
  };
  const blockReader = { _currentAsmBlock: { location: 0x1000, size: 0x100 }, _referenceManager: refs, _insideJumps: new Set(), updateRegisterState() {} };
  const h = Object.create(AddressingModeHandler.prototype);
  Object.assign(h, { _blockReader: blockReader });
  return h;
}

test('an unnamed target inside the part is recorded as a jump inside it', () => {
  const h = handler(new Map());
  assert.equal(h.markInsideJump(0x1040, {}), true);
  assert.ok(h._blockReader._insideJumps.has(0x1040));
});

test('a named target inside the part is recorded too, so the part is read again the same way', () => {
  const h = handler(new Map([[0x1040, 'FollowChaseApplyESE']]));
  assert.equal(h.markInsideJump(0x1040, {}), false, 'a named target keeps the old handling');
  assert.ok(h._blockReader._insideJumps.has(0x1040));
});

test('a target outside the part is not', () => {
  const h = handler(new Map([[0x2000, 'Elsewhere']]));
  assert.equal(h.markInsideJump(0x2000, {}), false);
  assert.equal(h._blockReader._insideJumps.size, 0);
});
