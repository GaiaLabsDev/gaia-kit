// Module member types that count from a named label (context.locationOf, evermore-R14, R12) and size words of a
// blocks.json part (target.size of a part, evermore-R13), read and written.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const word = (value) => [value & 0xFF, (value >> 8) & 0xFF];
const memberTypes = {
  /** byte length of the part that follows the word */
  SizeOfNext: {
    size: 2, target: 'Binary',
    read: (rom, p) => ({ target: p + 2 }),
    write: (target, p) => {
      if (target.size === undefined) throw new Error(`size word at ${p.toString(16)}: no size`);
      return word(target.size);
    },
  },
  /** byte offset into the table `texts`, which does not hold the value */
  TextId: {
    size: 2,
    read: (rom, p, { locationOf }) => ({ target: locationOf('texts') + (rom[p] | (rom[p + 1] << 8)) }),
    write: (target, p, { locationOf }) => word(target.location - locationOf('texts')),
  },
  /** asks for a label no map has */
  Lost: { size: 1, read: (rom, p, { locationOf }) => locationOf('nowhere'), write: (target, p, { locationOf }) => [locationOf('nowhere')] },
};
const structs = {
  head: { name: 'head', types: ['TextId', 'TextId', 'SizeOfNext'] },
  pair: { name: 'pair', types: ['Byte', 'Byte'] },
  text: { name: 'text', types: ['Word'] },
  lost: { name: 'lost', types: ['Lost'] },
};

const module = (parts) => ({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' }, memberTypes,
  files: {}, groups: {}, structs, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  blocks: parts ? { grp: { g: { parts } } } : {}, mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
  fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
});

const roundTrip = async (bytes, parts, edit = (text) => text) => {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module(parts));
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'g');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'g'), { textData: edit(text) });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};

// head: text ids 0 and 2 into `texts`, then the size of `list` (4); list: two pairs; texts: two words
const BYTES = [0x00, 0x00, 0x02, 0x00, 0x04, 0x00, 1, 2, 3, 4, 0x11, 0x11, 0x22, 0x22];
const PARTS = {
  head: { start: 0x8000, end: 0x8006, type: 'head' },
  list: { start: 0x8006, end: 0x800A, type: 'pair' },
  texts: { start: 0x800A, end: 0x800E, type: 'text' },
};

test('locationOf reads an offset into a named table as !label, and writes it back from the label', async () => {
  const { text, bytes } = await roundTrip(BYTES, PARTS);
  assert.match(text, /head < !texts, !texts\+2, !list >/);
  assert.deepEqual(bytes, BYTES);
});

test('a size word before a part gets the part\'s size as built', async () => {
  // one more pair in the list: the size word follows it, and the text ids move with the table
  const { bytes } = await roundTrip(BYTES, PARTS, (text) => text.replace(/(pair < #01, #02 >)/, '$1\n  pair < #05, #06 >'));
  assert.deepEqual(bytes, [0x00, 0x00, 0x02, 0x00, 0x06, 0x00, 1, 2, 5, 6, 3, 4, 0x11, 0x11, 0x22, 0x22]);
});

test('a place inside a part (!list+2) has no size', async () => {
  await assert.rejects(roundTrip(BYTES, PARTS, (text) => text.replace('!list', '!list+2')), /size word at 8004: no size/);
});

test('locationOf names the label and the member type it does not know', async () => {
  await assert.rejects(roundTrip([0x00], { l: { start: 0x8000, end: 0x8001, type: 'lost' } }),
    /Member type Lost at 008000: locationOf\('nowhere'\): no name of names\/\*\.json, block or part of blocks\.json or file of files\.json/);
  const root = DbRootUtils.fromGameModule(module());
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'g'), { textData: 'g [\n  lost < !g >\n]\n' });
  await assert.rejects(new RomWriter(root).repack([file]), /Member type Lost for '!g' in g: locationOf\('nowhere'\): no label of that name in the build/);
});

test('a member type\'s target before its pointer, inside Binary read before, gets its label and type (evermore-R16)', async () => {
  const types = {
    ...memberTypes,
    /** a byte that counts back from itself to a `text` */
    Back: { size: 1, target: 'text', read: (rom, p) => ({ target: p - rom[p] }), write: (target, p) => [p - target.location] },
  };
  // raw: 4 bytes of Binary, a text word at $8002 inside them; call: one Back byte at $8004 that reaches back 2
  const bytes = [0xAA, 0xBB, 0x11, 0x22, 0x02];
  const parts = { raw: { start: 0x8000, end: 0x8004, type: 'Binary' }, call: { start: 0x8004, end: 0x8005, type: 'back' } };
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule({ ...module(parts), memberTypes: types, structs: { ...structs, back: { name: 'back', types: ['Back'] } } });
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'g');
  const text = new BlockWriter(reader).generateAsm(chunk);
  assert.match(text, /text_008002 \[\s*text < #\$2211 >/);
  assert.match(text, /back < !text_008002 >/);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'g'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  assert.deepEqual([...out.subarray(file.location, file.location + file.size)], bytes);
});
