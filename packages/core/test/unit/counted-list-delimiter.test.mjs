// A list of plain values inside a record (`Byte[@0]`, `Byte[2]`) must not take away the delimiter that the untyped
// list of those records closes with: 02 07 08 09 FF rebuilt as 02 07 08 09 before.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const structs = {
  counted: { name: 'counted', delimiter: 0xFF, types: ['Byte', 'Byte[@0]', 'Byte'] },
  fixed: { name: 'fixed', delimiter: 0xFF, types: ['Byte', 'Byte[2]', 'Byte'] },
};

const roundTrip = async (bytes, type) => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { records: { start: 0x8000, end: 0x8000 + bytes.length, type } } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'records');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'records'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};

test('a counted list of plain values in the last record keeps the delimiter of the list', async () => {
  const one = [0x02, 0x07, 0x08, 0x09, 0xFF];
  assert.deepEqual((await roundTrip(one, 'counted')).bytes, one);
  const two = [0x01, 0x05, 0x06, 0x00, 0x0A, 0x02, 0x07, 0x08, 0x09, 0xFF];
  assert.deepEqual((await roundTrip(two, 'counted')).bytes, two);
});

test('a fixed list of plain values in the last record keeps it too, and adds no delimiter of its own', async () => {
  const bytes = [0x01, 0x07, 0x08, 0x09, 0x02, 0x03, 0x04, 0x05, 0xFF];
  const { text, bytes: out } = await roundTrip(bytes, 'fixed');
  assert.match(text, /fixed < #02, \[\s*#03\s.*\s*#04\s.*\s*\], #05 >/);
  assert.deepEqual(out, bytes);
});
