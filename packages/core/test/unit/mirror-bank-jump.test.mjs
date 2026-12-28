// A long jump to a bank past the end of the ROM reaches the bank it mirrors (mariokart: JSL $088554 in a 512 KiB ROM).
// The target gets its label in the ROM and is read as code; the operand keeps the bank it encodes with a .bXX suffix.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

// a 64 KiB LoROM (banks $00 and $01). $01:8000 JSL $038010 (bank $03 mirrors bank $01), RTL; Binary from $8005, with
// an RTL at $8010
const CODE = [0x22, 0x10, 0x80, 0x03, 0x6B];
const BINARY = [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xAA, 0xBB, 0x6B];

const extract = async () => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { lib: { parts: {
      main: { start: 0x8000, end: 0x8005, type: 'Code' },
      rest: { start: 0x8005, end: 0x8005 + BINARY.length, type: 'Binary' },
    } } } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set([...CODE, ...BINARY], 0x8000);
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'lib');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'lib'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};

test('a JSL to a bank past the ROM: the target in the ROM gets its label and is code, the rebuild is byte-exact', async () => {
  const { text, bytes } = await extract();
  assert.match(text, /JSL \$@code_008010\.b02/, 'the label of $01:8010 (location 8010) and the bits of bank $03 that it lacks');
  assert.match(text, /code_008010 \{\s*RTL/, 'the target is read as code');
  assert.deepEqual(bytes, [...CODE, ...BINARY]);
});

test('mirrorLocation: a power-of-two ROM repeats; of another size, the part above the largest power of two does', () => {
  assert.equal(Address.mirrorLocation(0x88554, 0x80000), 0x08554);
  assert.equal(Address.mirrorLocation(0x9DD13, 0x80000), 0x1DD13);
  assert.equal(Address.mirrorLocation(0x07FFF, 0x80000), 0x07FFF);
  assert.equal(Address.mirrorLocation(0x1C0000, 0x180000), 0x140000);
  assert.equal(Address.mirrorLocation(0x3C0000, 0x180000), 0x140000);
});
