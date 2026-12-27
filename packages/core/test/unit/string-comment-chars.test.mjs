// A text that holds a comment sequence (;, --, //) of the asm builds back, also with the index comment
// that the writer puts after each string of a list.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, snes } from '../../dist/index.mjs';

const ascii = Array.from({ length: 0x7F }, (_, i) => (i >= 0x20 ? String.fromCharCode(i) : null));
const strings = { Text: { delimiter: '`', terminator: 0, layers: [{ map: ascii }] } };

async function roundTrip(bytes, edit = t => t) {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule({
    config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' },
    files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
    blocks: { g: { texts: { start: 0x8000, end: 0x8000 + bytes.length, type: 'Text' } } },
    mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings,
    fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
  });
  const { log, warn } = console; console.log = console.warn = () => {};
  try {
    const reader = new BlockReader(romData, root);
    const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'texts');
    const text = edit(new BlockWriter(reader).generateAsm(chunk));
    const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'texts'), { textData: text });
    const { romData: out } = await new RomWriter(root).repack([file]);
    return { text, built: [...out.subarray(file.location, file.location + file.size)] };
  } finally { Object.assign(console, { log, warn }); }
}

for (const seq of [';', '--', '//']) {
  test(`a text with ${seq} in a list builds back`, async () => {
    const bytes = [...Buffer.from(`a${seq}b`), 0, ...Buffer.from(`c${seq}`), 0, ...Buffer.from('d'), 0];
    const { text, built } = await roundTrip(bytes);
    assert.deepEqual(built, bytes, text);
  });
}

for (const seq of [';', '--', '//']) {
  test(`a text with ${seq} and an index comment after it builds back`, async () => {
    const bytes = [...Buffer.from(`a${seq}b`), 0, ...Buffer.from(`c${seq}`), 0];
    const { text, built } = await roundTrip(bytes, t => t.replace(/(`[^`\n]*`)/g, '$1   ;0A'));
    assert.match(text, /;0A/);
    assert.deepEqual(built, bytes, text);
  });
}
