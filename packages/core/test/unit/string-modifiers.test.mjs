// A modifier byte after a character makes another of it (robotrek JP: か + $82 = が): the reader joins the two, and the
// writer splits them again. A character the type cannot write is an error, never a silent drop (robotrek-R6).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { DbStringType, StringProcessor, StringReader } from '../../dist/index.mjs';

const type = () => new DbStringType({
  name: 'ConsoleString', delimiter: '~', terminator: 0xFF,
  layers: [{ map: ['か', 'き', ' '], base: 0x40 }],
  modifiers: { 0x82: { 'か': 'が', 'き': 'ぎ' }, 0x83: { 'か': 'ゕ' } },
  commands: {},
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
  const context = { root: { stringDelimiterLookup: { '~': t } }, lineBuffer: `~${text}~`, currentBlock: { objList: [], size: 0 } };
  new StringProcessor(context).consumeString('~');
  return context.currentBlock.objList.flatMap((x) => (typeof x === 'string' ? [x] : [...x]));
}

test('a modified character is written as its base character and the modifier byte', () => {
  const bytes = [0x40, 0x82, 0x42, 0x41, 0x82, 0x40, 0x83, 0xFF];
  const text = read(bytes);
  assert.equal(text, 'が ぎゕ');
  assert.deepEqual(write(text), bytes);
});

test('a character in no layer that no modifier makes is an error', () => {
  assert.throws(() => write('かx'), /'x' is in no layer of the type, and no modifier makes it/);
});
