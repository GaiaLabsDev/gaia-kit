// A string that runs on into the next one without its end byte ends in [>]: reading and writing back.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { DbStringCommand, DbStringType, StringProcessor, StringReader } from '../../dist/index.mjs';

const type = (terminator = 0) => new DbStringType({
  name: 'Text', delimiter: '`', terminator: terminator ?? undefined, layers: [{ map: [null, 'a', 'b', 'c'] }],
  commands: { FIN: new DbStringCommand({ name: 'FIN', id: 0x11, types: [] }), END: new DbStringCommand({ name: 'END', id: 0x0C, types: [], halt: true }) },
});

// `stop` is where the next referenced string starts
function read(bytes, stringType, stop = bytes.length) {
  const romDataReader = { position: 0, romData: Uint8Array.from(bytes), readByte() { return this.romData[this.position++]; } };
  const blockReader = {
    _romDataReader: romDataReader, _partEnd: bytes.length, _referenceManager: { containsStruct: () => false },
    partCanContinue: () => romDataReader.position < stop,
  };
  return new StringReader(blockReader).parseString(stringType, 0, false).string;
}

function write(text, stringType) {
  const context = { root: { stringDelimiterLookup: { '`': stringType } }, lineBuffer: `\`${text}\``, currentBlock: { objList: [], size: 0 } };
  new StringProcessor(context).consumeString('`');
  return context.currentBlock.objList.flatMap((x) => [...x]);
}

test('a string that stops at the next string without its end byte ends in [>]', () => {
  assert.equal(read([1, 0x11, 2, 3, 0], type(), 2), 'a[FIN][>]');
  assert.equal(read([1, 2, 0, 3], type()), 'ab');
  assert.equal(read([1, 0x0C, 3], type(), 2), 'a[END]');
});

test('[>] writes no end byte', () => {
  assert.deepEqual(write('a[FIN][>]', type()), [1, 0x11]);
  assert.deepEqual(write('a[FIN]', type()), [1, 0x11, 0]);
});

test('a type without an end byte never needs [>]', () => {
  assert.equal(read([1, 2, 3], type(null), 2), 'ab');
});

test('[>] is only the last token', () => {
  assert.throws(() => write('a[>]b', type()), /must be the last token/);
});
