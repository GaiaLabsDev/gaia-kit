// The table of a JMP (abs,X) that no type declares (mariokart-F4): the extractor reads code pointers up to the next
// label, also the words after the table, and warns once.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

// $8000 LDX #$0000, $8003 JMP ($8010,X) (a Code part); Binary from $8006: the table at $8010 holds $8020 and $8024, then FF7F
// (no ROM address), more data, and two routines (RTS) at $8020 and $8024
const BYTES = [
  0xA2, 0x00, 0x00, 0x7C, 0x10, 0x80,
  0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11,
  0x20, 0x80, 0x24, 0x80, 0xFF, 0x7F, 0x33, 0x44,
  0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
  0x60, 0xEA, 0xEA, 0xEA, 0x60, 0xEA, 0xEA, 0xEA,
];

const extract = async (types = {}) => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { lib: { parts: {
      main: { start: 0x8000, end: 0x8006, type: 'Code' },
      rest: { start: 0x8006, end: 0x8000 + BYTES.length, type: 'Binary' },
    } } } },
    mnemonics: {}, types, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set(BYTES, 0x8000);
  const root = DbRootUtils.fromGameModule(module);
  const warnings = [];
  const warn = console.warn;
  console.warn = (...a) => warnings.push(a.join(' '));
  let reader;
  try {
    reader = new BlockReader(romData, root);
    reader.analyzeAndResolve();
  } finally { console.warn = warn; }
  const chunk = reader._enrichedChunks.find(c => c.name === 'lib');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'lib'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, warnings, bytes: [...out.subarray(file.location, file.location + file.size)] };
};
const entries = text => (/code_list_008010 \[([^\]]*)\]/.exec(text)?.[1].match(/;[0-9A-F]{2}/g) ?? []).length;

test('an untyped table: the list runs up to the next label, with one warning', async () => {
  const { text, warnings, bytes } = await extract();
  assert.equal(entries(text), 8, 'the two pointers and six words after them');
  assert.equal(warnings.filter(w => /JMP \(abs,X\) at 008003 reads a table at 008010 that no type declares/.test(w)).length, 1);
  assert.deepEqual(bytes, BYTES);
});

test('a table that types.json types gets no warning', async () => {
  const { text, warnings } = await extract({ [0x8010]: '&Code' });
  assert.equal(warnings.filter(w => /no type declares/.test(w)).length, 0);
  assert.equal(entries(text), 8);
});
