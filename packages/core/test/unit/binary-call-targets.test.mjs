// config.binaryCallTargets: how far a call target inside a Binary part is read as code (mariokart-F1, demonscrest-F4).
// Without it the target is code up to the end of the part, and data after the routine becomes instructions (COP 05).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

// $8000: JSR $8010, RTS (a Code part); $8004-$801F Binary: at $8010 LDA #$0001, BNE +1, RTS, RTS, then data 02 05 ...
const CODE = [0x20, 0x10, 0x80, 0x60];
const BINARY = [
  0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xAA, 0xBB, 0xCC,   // $8004
  0xA9, 0x01, 0x00, 0xD0, 0x01, 0x60, 0x60,                                 // $8010 LDA #$0001; BNE $8016; RTS; RTS
  0x02, 0x05, 0x02, 0x07, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,                     // $8017 data
];

const extract = async (binaryCallTargets, types = {}, rebuild = true) => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '', ...(binaryCallTargets ? { binaryCallTargets } : {}) },
    files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { lib: { parts: {
      main: { start: 0x8000, end: 0x8004, type: 'Code' },
      rest: { start: 0x8004, end: 0x8004 + BINARY.length, type: 'Binary' },
    } } } },
    mnemonics: {}, types, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set([...CODE, ...BINARY], 0x8000);
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'lib');
  const text = new BlockWriter(reader).generateAsm(chunk);
  if (!rebuild) return { text };   // COP 05 has no copdef entry: the rebuild of data read as code fails
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'lib'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};
const original = [...CODE, ...BINARY];

test('absent: the call target is code up to the end of its Binary part', async () => {
  const { text } = await extract(undefined, {}, false);
  assert.match(text, /code_008010/);
  assert.match(text, /COP #\$05/, 'the data after the routine is read as instructions');
});

test('"label": the call target gets its label and stays Binary', async () => {
  const { text, bytes } = await extract('label');
  assert.match(text, /code_008010/);
  assert.doesNotMatch(text, /LDA/);
  assert.equal(text.match(/RTS/g)?.length, 1, 'only main is code');
  assert.deepEqual(bytes, original);
});

test('a target that types.json types is read as before', async () => {
  const { text } = await extract('label', { [0x8010]: 'Code' }, false);
  assert.match(text, /LDA #\$0001/);
  assert.match(text, /COP #\$05/);
});
