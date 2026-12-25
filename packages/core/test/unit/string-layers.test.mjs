// Layer switches (`on` bytes): the reader leaves out the ones the writer makes again before the next character, and
// keeps the others as [--:n], so the bytes come back as they were.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { DbStringCommand, DbStringType, StringProcessor, StringReader } from '../../dist/index.mjs';

// layer 0 (on $D5): a b c and a space; layer 1 (on $D4): A B and a space at $02
const type = () => new DbStringType({
  name: 'Dialog', delimiter: '`', terminator: 0xCC,
  layers: [{ on: 0xD5, map: ['a', 'b', 'c', ' '] }, { on: 0xD4, map: ['A', 'B', ' '] }],
  commands: Object.fromEntries(Object.entries({ END: { id: 0xC0, types: [], halt: true }, PAU: { id: 0xC9, types: ['Byte'] } })
    .map(([name, c]) => [name, new DbStringCommand({ ...c, name })])),
});

function read(bytes, t = type()) {
  const romDataReader = {
    position: 0, romData: Uint8Array.from(bytes),
    readByte() { return this.romData[this.position++]; },
    peekByte() { return this.romData[this.position]; },
    readUShort() { return this.readByte() | (this.readByte() << 8); },
    readAddress() { return this.readUShort() | (this.readByte() << 16); },
  };
  const blockReader = {
    _romDataReader: romDataReader, _partEnd: bytes.length, _referenceManager: { containsStruct: () => false },
    partCanContinue: () => romDataReader.position < bytes.length,
  };
  return new StringReader(blockReader).parseString(t, 0, false).string;
}

function write(text, t = type()) {
  const context = { root: { stringDelimiterLookup: { '`': t } }, lineBuffer: `\`${text}\``, currentBlock: { objList: [], size: 0 } };
  new StringProcessor(context).consumeString('`');
  return context.currentBlock.objList.flatMap((x) => (typeof x === 'string' ? [x] : [...x]));
}

const roundTrip = (bytes) => {
  const text = read(bytes);
  // the asm writer drops [--] from the text; the bytes must come back without it
  assert.deepEqual(write(text.replace(/\[--\]/g, '')), bytes, `${bytes.map((b) => b.toString(16)).join(' ')} -> ${text}`);
  return text;
};

test('a switch back before a command or the end is kept', () => {
  assert.equal(roundTrip([0xD4, 0, 1, 0xD5, 0xC0]), '[--]AB[--:0][END]');
  assert.equal(roundTrip([0xD4, 0, 0xD5, 0xC9, 0x28, 0xC0]), '[--]A[--:0][PAU:28][END]');
  assert.equal(roundTrip([0xD4, 1, 0xD5, 0xCC]), '[--]B[--:0]');
});

test('a switch before a character of the new layer is left to the writer', () => {
  assert.equal(roundTrip([0, 0xD4, 0, 0xD5, 1, 0xCC]), 'a[--]A[--]b');
});

test('a switch the writer would not make before a character is kept', () => {
  // the space is in both layers: on layer 1 the writer keeps layer 1, so a switch to layer 0 before it is kept
  assert.equal(roundTrip([0xD4, 0, 0xD5, 3, 0xCC]), '[--]A[--:0] ');
  // and a space on layer 1 stays on layer 1
  assert.equal(roundTrip([0xD4, 0, 2, 1, 0xCC]), '[--]A B');
  // a switch to the layer already on
  assert.equal(roundTrip([0xD5, 0, 0xCC]), '[--:0]a');
});

test('[--:n] needs a layer with on', () => {
  assert.throws(() => write('[--:5]a'), /has no layer 5 with 'on'/);
});
