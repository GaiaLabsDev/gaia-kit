// Struct members present by flag bits of an earlier member: `Type?[@N & mask]` (rs1-R20).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes, parseOptionalMember } from '../../dist/index.mjs';

// A record: a count, flags, then a colour if bit 7, a word if bit 6, `count` bytes if bit 5, and a last byte
const structs = {
  record: { name: 'record', delimiter: 0xFF, types: ['Byte', 'Byte', 'colour[1]?[@1 & 0x80]', 'Word?[@1 & 64]', 'Byte[@0]?[@1 & 0x20]', 'Byte'] },
  colour: { name: 'colour', types: ['Byte', 'Byte', 'Byte'] },
  last: { name: 'last', delimiter: 0xFF, types: ['Byte', 'Word?[@0 & 0x01]'] },
  bad: { name: 'bad', types: ['Byte', 'Byte?[@2 & 1]', 'Byte'] },
};

const module = (bytes, type) => ({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
  files: {}, groups: {}, structs, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  blocks: { g: { records: { start: 0x8000, end: 0x8000 + bytes.length, type } } },
  mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
  fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
});

const extract = (bytes, type = 'record') => {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module(bytes, type));
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'records');
  return { root, text: new BlockWriter(reader).generateAsm(chunk) };
};

const rebuild = async (root, text) => {
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'records'), { textData: text });
  const { romData } = await new RomWriter(root).repack([file]);
  return [...romData.subarray(file.location, file.location + file.size)];
};

// (the last record has no counted list of plain values: such a list clears the delimiter an untyped list closes with)
const BYTES = [
  0x02, 0xE0, 0x01, 0x02, 0x03, 0x34, 0x12, 0x07, 0x08, 0x09, // all three present
  0x03, 0x20, 0x01, 0x02, 0x03, 0x0B,                         // only the counted bytes
  0x00, 0x00, 0x05,                                           // none
  0x01, 0x40, 0x78, 0x56, 0x0A,                               // only the word
  0xFF,
];

test('the form names a type, a member and a mask in hex or decimal', () => {
  assert.deepEqual(parseOptionalMember('map_colour[1]?[@8 & 0x80]'), { type: 'map_colour[1]', member: 8, mask: 0x80 });
  assert.deepEqual(parseOptionalMember('Word?[@3&64]'), { type: 'Word', member: 3, mask: 64 });
  assert.equal(parseOptionalMember('Byte[@0]'), undefined);
  assert.equal(parseOptionalMember('Byte[3]'), undefined);
});

test('an absent member takes no bytes and is not written; the records rebuild byte-exact', async () => {
  const { root, text } = extract(BYTES);
  assert.match(text, /record < #02, #E0, \[\s*colour < #01, #02, #03 >\s*\], #\$1234, \[ #07, #08 \], #09 >/);
  assert.match(text, /record < #00, #00, #05 >/);
  assert.match(text, /record < #01, #40, #\$5678, #0A >/);
  assert.match(text, /record < #03, #20, \[ #01, #02, #03 \], #0B >/);
  assert.deepEqual(await rebuild(root, text), BYTES);
});

test('the rebuild follows the flags as written in the text', async () => {
  const { root, text } = extract(BYTES);
  // the second record gets the word: bit 6 set and the value added
  const edited = text.replace('record < #00, #00, #05 >', 'record < #00, #40, #$BEEF, #05 >');
  assert.deepEqual(await rebuild(root, edited), [...BYTES.slice(0, 16), 0x00, 0x40, 0xEF, 0xBE, 0x05, ...BYTES.slice(19)]);
});

test('the flag member must come before the optional member', () => {
  assert.throws(() => extract([0x01, 0x02, 0x03], 'bad'), /Member 1 of bad: Byte\?\[@2 & 1\] must name an earlier Byte or Word member/);
});

test('a last member that is absent ends the record', async () => {
  const bytes = [0x01, 0x34, 0x12, 0x00, 0x02, 0xFF];
  const { root, text } = extract(bytes, 'last');
  assert.match(text, /last < #01, #\$1234 >/);
  assert.match(text, /last < #00 >/);
  assert.match(text, /last < #02 >/);
  assert.deepEqual(await rebuild(root, text), bytes);
});
