// String types with `compression`: each string packed on its own by a codec (evermore-R2).
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

/** A toy codec: `$80 | c` is the character c twice, any other byte itself; a string ends after its 0 */
const pairs = () => ({
  expand(data, at = 0) {
    const out = [];
    for (let b; (b = data[at++]) !== undefined;) {
      if (b & 0x80) out.push(b & 0x7F, b & 0x7F); else out.push(b);
      if (b === 0) break;
    }
    return Uint8Array.from(out);
  },
  compact(data) {
    const out = [];
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== 0 && data[i + 1] === data[i]) { out.push(0x80 | data[i]); i++; } else out.push(data[i]);
    }
    return Uint8Array.from(out);
  },
});

const map = Array.from({ length: 0x7F }, (_, i) => (i >= 0x20 ? String.fromCharCode(i) : null));
const module = (rom) => ({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' }, compression: { pairs },
  files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  blocks: { g: { texts: { start: 0x8000, end: 0x8000 + rom.length, type: 'Packed' } } },
  mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {},
  strings: { Packed: { delimiter: '`', terminator: 0, compression: 'pairs', layers: [{ map }] } },
  fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
});

const extract = (bytes) => {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module(bytes));
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'texts');
  return { root, text: new BlockWriter(reader).generateAsm(chunk) };
};

const rebuild = async (root, text) => {
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'texts'), { textData: text });
  const { romData } = await new RomWriter(root).repack([file]);
  return [...romData.subarray(file.location, file.location + file.size)];
};

test('a packed string reads as plain text and packs back to its bytes', async () => {
  const bytes = [0xE1, 0x62, 0x00, 0x48, 0xE9, 0x00];          // "aab", "Hii"
  const { root, text } = extract(bytes);
  assert.match(text, /`aab`/);
  assert.match(text, /`Hii`/);
  assert.deepEqual(await rebuild(root, text), bytes);
  // an edited text is packed again
  assert.deepEqual(await rebuild(root, text.replace('`aab`', '`bbbb`')), [0xE2, 0xE2, 0x00, 0x48, 0xE9, 0x00]);
});

test('a string the codec does not pack back to its bytes stays raw', async () => {
  const bytes = [0x61, 0x61, 0x00, 0xE1, 0x00];                // "aa" stored unpacked, then "aa" packed
  const { root, text } = extract(bytes);
  assert.match(text, /#616100/);
  assert.deepEqual(await rebuild(root, text), bytes);
});
