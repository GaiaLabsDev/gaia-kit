// A pointer member of value 0 (`@Type` 000000, `&Type$03` 0000 in LoROM) is a null pointer: it is written as the number
// of its width ($000000, $0000), not as the RAM name that mnemonics.json gives address 0 (brainlord-F12). Code operands
// keep their RAM names, and a pointer to any other RAM address keeps its name too.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const structs = {
  ptrs: { name: 'ptrs', types: ['@Binary', '&Binary$03', '@Binary'] },
};

const module = (parts) => ({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
  files: {}, groups: {}, structs, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  blocks: { grp: { g: { parts } } }, mnemonics: { 0x000000: 'body_box_left', 0x000010: 'other_var' }, types: {}, headers: [],
  addrModes: snes.addressingModes, copdef: {}, strings: {},
  fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
});

const roundTrip = async (bytes, parts) => {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module(parts));
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'g');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'g'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};

test('a long or word pointer of value 0 is written as a number and rebuilds byte-exact', async () => {
  // 000000, 03:0000, then 000010 (a real RAM address)
  const BYTES = [0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00];
  const { text, bytes } = await roundTrip(BYTES, { list: { start: 0x8000, end: 0x8008, type: 'ptrs' } });
  assert.match(text, /ptrs < \$000000, \$0000, \$L_other_var >/);
  assert.doesNotMatch(text, /body_box_left/);
  assert.deepEqual(bytes, BYTES);
});

test('code that reads address 0 keeps the RAM name', async () => {
  // LDA $000000 (AF 00 00 00), RTL
  const BYTES = [0xAF, 0x00, 0x00, 0x00, 0x6B];
  const { text, bytes } = await roundTrip(BYTES, { code: { start: 0x8000, end: 0x8005, type: 'Code' } });
  assert.match(text, /LDA \$L_body_box_left/);
  assert.deepEqual(bytes, BYTES);
});
