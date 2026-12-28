// structs.json `delimiterSize: 2`: a delimiter below 256 that is a word, for lists of byte pairs that end at 0000 (iog-F8).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const roundTrip = async (bytes, struct) => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs: { step: { name: 'step', types: ['Byte', 'Byte'], ...struct } }, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { steps: { start: 0x8000, end: 0x8000 + bytes.length, type: 'step' } } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'steps');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'steps'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};
const records = text => text.match(/step </g)?.length ?? 0;

test('a word delimiter ends the list only at 0000, also after a record with a 00 byte', async () => {
  const bytes = [0x00, 0x05, 0x06, 0x00, 0x03, 0x01, 0x00, 0x00];
  const { text, bytes: out } = await roundTrip(bytes, { delimiter: 0, delimiterSize: 2 });
  assert.equal(records(text), 3);
  assert.deepEqual(out, bytes);
});

test('without delimiterSize the delimiter 0 is one byte, as before', async () => {
  const bytes = [0x03, 0x01, 0x00];
  const { text, bytes: out } = await roundTrip(bytes, { delimiter: 0 });
  assert.equal(records(text), 1);
  assert.deepEqual(out, bytes);
});

test('an empty list that is an entry of its own spells the word', async () => {
  // a second list right after the first one's delimiter, empty: its delimiter is written as a value
  const bytes = [0x03, 0x01, 0x00, 0x00, 0x00, 0x00];
  const { text, bytes: out } = await roundTrip(bytes, { delimiter: 0, delimiterSize: 2 });
  assert.deepEqual(out, bytes);
  assert.doesNotMatch(text, /#10000/);
});

test('delimiterSize must be 1 or 2', async () => {
  await assert.rejects(roundTrip([0x00, 0x00], { delimiter: 0, delimiterSize: 3 }), /delimiterSize must be 1 or 2/);
});
