// processClosestMatch: a pointer that points past a label prints '+<hex>', or the string marker '+M' only when
// a string type covers the label's own file or part (evermore-R15).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { ReferenceManager } from '../../dist/index.mjs';

// A string table part at $27F00-$28000, then a binary file at $28000-$30000 with no struct of its own.
const root = () => ({
  stringTypes: { Text: {} },
  files: [{ name: 'binary_028000', type: 'Binary', start: 0x28000, end: 0x30000 }],
  blocks: [{ name: 'texts', parts: [{ start: 0x27F00, end: 0x28000 }] }],
});

test('a struct before the start of the file is not its type', () => {
  const refs = new ReferenceManager(root());
  refs.tryAddStruct(0x27F00, 'Text');
  assert.equal(refs.processClosestMatch(0x282FB, 0x28000), '+2FB');
  assert.equal(refs.markerTable.size, 0);
});

test('a string struct that covers the part still gives the marker', () => {
  const refs = new ReferenceManager(root());
  refs.tryAddStruct(0x27F00, 'Text');
  assert.equal(refs.processClosestMatch(0x27F48, 0x27F40), '+M');
  assert.equal(refs.markerTable.get(0x27F48), 8);
});

test('outside every file and part the nearest struct counts as before', () => {
  const refs = new ReferenceManager({ ...root(), files: [], blocks: [] });
  refs.tryAddStruct(0x27F00, 'Text');
  assert.equal(refs.processClosestMatch(0x282FB, 0x28000), '+M');
});
