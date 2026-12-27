// A last member of a struct type without a delimiter runs to the next label or the end of its part. A record that
// ends where its part ends has none of it: the extraction read one item from the bytes behind the part, and the
// rebuild wrote that byte (01 80 02 rebuilt as 01 80 02 00, rs1-R24).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const structs = {
  rec: { name: 'rec', types: ['Byte', 'Byte', 'Byte?[@1 & 0x80]', 'args'] },
  args: { name: 'args', types: ['Byte'] },
};

const roundTrip = async (bytes, behind = 0x00) => {
  const module = {
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { records: { start: 0x8000, end: 0x8000 + bytes.length, type: 'rec' } } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  };
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  romData[0x8000 + bytes.length] = behind;
  const root = DbRootUtils.fromGameModule(module);
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'records');
  const text = new BlockWriter(reader).generateAsm(chunk);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'records'), { textData: text });
  const { romData: out } = await new RomWriter(root).repack([file]);
  return { text, bytes: [...out.subarray(file.location, file.location + file.size)] };
};

test('a record that ends with its part has an empty run-to-end member and writes no byte for it', async () => {
  const bytes = [0x01, 0x80, 0x02];
  const { text, bytes: out } = await roundTrip(bytes, 0x77);
  assert.doesNotMatch(text, /args/);
  assert.doesNotMatch(text, /#77/);
  assert.match(text, /rec < #01, #80, #02, \[\s*\] >/);
  assert.deepEqual(out, bytes);
});

test('a run-to-end member with items still reads them up to the end of the part', async () => {
  const bytes = [0x01, 0x00, 0x03, 0x04];
  const { text, bytes: out } = await roundTrip(bytes, 0x77);
  assert.match(text, /args < #03 >[\s\S]*args < #04 >/);
  assert.deepEqual(out, bytes);
});
