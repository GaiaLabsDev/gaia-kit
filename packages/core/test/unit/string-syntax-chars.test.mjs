// Map characters that the asm would read as syntax are written as their byte, and build back to it (evermore-F3);
// codecs that return no Uint8Array fail with their name.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, resolveCompression, snes, stringByteValue, stringNeedsEscape } from '../../dist/index.mjs';

const ascii = Array.from({ length: 0x7F }, (_, i) => (i >= 0x20 ? String.fromCharCode(i) : null));

const module = (bytes, strings, compression) => ({
  config: { memoryMode: 'Lo', cpuMode: 'Slow', compression: '' }, compression,
  files: {}, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {},
  blocks: { g: { texts: { start: 0x8000, end: 0x8000 + bytes.length, type: Object.keys(strings)[0] } } },
  mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings,
  fileTypes: { Block: { extension: 'asm', type: 'Block', isBlock: true } },
});

const extract = (bytes, strings, compression) => {
  const romData = new Uint8Array(0x10000);
  romData.set(bytes, 0x8000);
  const root = DbRootUtils.fromGameModule(module(bytes, strings, compression));
  const reader = new BlockReader(romData, root);
  const [chunk] = reader.analyzeAndResolve().filter(c => c.name === 'texts');
  return { root, text: new BlockWriter(reader).generateAsm(chunk) };
};

/** Runs fn with console.warn and console.log captured; the warnings */
const warnings = (fn) => {
  const { warn, log } = console;
  const out = [];
  console.warn = (...a) => out.push(a.join(' '));
  console.log = () => {};
  try { fn(); } finally { Object.assign(console, { warn, log }); }
  return out;
};

/** Extracts the bytes as one part of strings, builds the asm again: the text and the bytes the rebuild writes */
const roundTrip = async (bytes, strings, compression) => {
  let root, text;
  const lines = warnings(() => ({ root, text } = extract(bytes, strings, compression)));
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'texts'), { textData: text });
  const { romData } = await new RomWriter(root).repack([file]);
  return { text, lines, built: [...romData.subarray(file.location, file.location + file.size)] };
};

const asciiType = (name, delimiter, extra = {}) => ({ [name]: { delimiter, terminator: 0, layers: [{ map: ascii }], ...extra } });

for (const ch of ['[', '{', '~', '^', ']', '}', '\\']) {
  test(`a map character ${ch} in a text builds back to its byte`, async () => {
    const bytes = [...Buffer.from(`a${ch}b${ch}${ch}c${ch}123456`), 0];
    const { text, built, lines } = await roundTrip(bytes, asciiType('Text', '`'));
    assert.deepEqual(built, bytes, text);
    assert.deepEqual(lines.filter(l => l.includes('Text')), []);
    const hex = ch.charCodeAt(0).toString(16).toUpperCase();
    if (/[[{~^]/.test(ch)) assert.match(text, new RegExp(`\`a\\[${hex}\\]b\\[${hex}\\]\\[${hex}\\]c\\[${hex}\\]123456\``));
    else assert.ok(text.includes(`\`a${ch}b${ch}${ch}c${ch}123456\``), text);   // ] } \\ alone stay as they are
  });
}

test('a [b]c and x{y} build back, not as the value 0B or a dictionary entry', async () => {
  const bytes = [...Buffer.from('a[b]c'), 0, ...Buffer.from('x{y}'), 0, ...Buffer.from('lone } and ]'), 0];
  const { text, built } = await roundTrip(bytes, asciiType('BraceText', '`'));
  assert.deepEqual(built, bytes, text);
  assert.match(text, /`a\[5B\]b]c`/);
  assert.match(text, /`x\[7B\]y}`/);
  assert.match(text, /`lone } and ]`/);
});

test('an unclosed { is a character: no endless loop, and it builds back', async () => {
  const bytes = [...Buffer.from('x{y'), 0, ...Buffer.from('{'), 0];
  const { text, built } = await roundTrip(bytes, asciiType('OpenBrace', '`'));
  assert.deepEqual(built, bytes, text);
  assert.match(text, /`x\[7B\]y`/);
});

test('a string type whose delimiter is a character of its map builds back', async () => {
  const bytes = [0x61, 0x7E, 0x62, 0, 0x7E, 0, 0x5E, 0x7E, 0x7E, 0x7E, 0x7E, 0x7E, 0x7E, 0];
  const { text, built, lines } = await roundTrip(bytes, asciiType('TildeText', '~'));
  assert.deepEqual(built, bytes, text);
  assert.match(text, /~a\[7E\]b~/);
  assert.deepEqual(lines.filter(l => l.includes('TildeText')), []);
});

test('the value is longer when a command has the two-digit name', async () => {
  const strings = asciiType('Cmd', '`', { commands: { '7B': { id: 0x0B, types: [] } } });
  const bytes = [...Buffer.from('a{b'), 0x0B, 0];
  const { text, built } = await roundTrip(bytes, strings);
  assert.deepEqual(built, bytes, text);
  assert.match(text, /`a\[07B\]b\[7B\]`/);
  assert.equal(stringByteValue({ resolveCommand: () => undefined }, 0x7E), '[7E]');
  assert.equal(stringNeedsEscape({ delimiter: '|' }, 'a|'), true);
  assert.equal(stringNeedsEscape({ delimiter: '|' }, ']}\\'), false);
});

test('a layer switch before an escaped character is kept', async () => {
  // layer 1 (switched on by 0x01) has [ at byte 0x20: the rebuild writes the value as it is, so it does not switch itself
  const strings = { Layered: { delimiter: '`', terminator: 0, layers: [{ map: [null, null, ...ascii.slice(2)] }, { on: 0x01, map: Array.from({ length: 0x21 }, (_, i) => (i === 0x20 ? '[' : i === 0x1F ? 'Q' : null)) }] } };
  const bytes = [0x61, 0x01, 0x20, 0x01, 0x1F, 0];
  const { text, built } = await roundTrip(bytes, strings);
  assert.deepEqual(built, bytes, text);
});

test('a dictionary entry that holds the delimiter stays a value', async () => {
  const strings = asciiType('DictText', '|', { dictionaries: { d: { base: 0x80, entries: ['a|b', 'ok'] } } });
  const bytes = [0x41, 0x80, 0x81, 0];
  const { text, built } = await roundTrip(bytes, strings);
  assert.deepEqual(built, bytes, text);
  assert.match(text, /\|A\[80\]ok\|/);
});

/** A toy codec: `$80 | c` is the character c twice; `arrays` names the functions that return a plain Array */
const pairs = (...arrays) => () => ({
  expand(data, at = 0) {
    const out = [];
    for (let b; (b = data[at++]) !== undefined;) {
      if (b & 0x80) out.push(b & 0x7F, b & 0x7F); else out.push(b);
      if (b === 0) break;
    }
    return arrays.includes('expand') ? out : Uint8Array.from(out);
  },
  compact(data) {
    const out = [];
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== 0 && data[i + 1] === data[i]) { out.push(0x80 | data[i]); i++; } else out.push(data[i]);
    }
    return arrays.includes('compact') ? out : Uint8Array.from(out);
  },
});

const packed = (codec) => ({ Packed: { delimiter: '`', terminator: 0, compression: 'SpriteBundle16', layers: [{ map: ascii }] } });

test('a codec whose expand returns an Array fails with its name, not later', () => {
  assert.throws(() => warnings(() => extract([0xE1, 0x62, 0x00], packed(), { SpriteBundle16: pairs('expand') })),
    /expand of SpriteBundle16 returned an Array; a codec returns a Uint8Array/);
});

test('a codec whose compact returns an Array fails with its name', () => {
  const codec = resolveCompression('SpriteBundle16', undefined, { SpriteBundle16: pairs('compact') });
  assert.throws(() => codec.compact(Uint8Array.of(1, 1)), /compact of SpriteBundle16 returned an Array; a codec returns a Uint8Array/);
  assert.throws(() => warnings(() => extract([0xE1, 0x62, 0x00], packed(), { SpriteBundle16: pairs('compact') })),
    /compact of SpriteBundle16 returned an Array/);
});

test('a correct codec reads and builds as before', async () => {
  const bytes = [0xE1, 0x62, 0x00, 0x48, 0xE9, 0x00];
  let root, text;
  warnings(() => ({ root, text } = extract(bytes, packed(), { SpriteBundle16: pairs() })));
  assert.match(text, /`aab`/);
  const file = Object.assign(new ChunkFile(root.fileExtLookup.asm, 'texts'), { textData: text });
  const { romData } = await new RomWriter(root).repack([file]);
  assert.deepEqual([...romData.subarray(file.location, file.location + file.size)], bytes);
  // the checked codec keeps the codec's own properties
  const codec = resolveCompression('SpriteBundle16', undefined, { SpriteBundle16: () => ({ ...pairs()(), alwaysPacked: true }) });
  assert.equal(codec.alwaysPacked, true);
});
