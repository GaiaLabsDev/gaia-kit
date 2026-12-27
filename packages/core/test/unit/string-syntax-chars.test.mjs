// Characters a string's text cannot hold, and codecs that return no Uint8Array (evermore-F3). Warnings and errors only:
// what is extracted and built does not change.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockReader, BlockWriter, ChunkFile, DbRootUtils, RomWriter, resolveCompression, snes, stringMapWarnings } from '../../dist/index.mjs';

const ascii = Array.from({ length: 0x7F }, (_, i) => (i >= 0x20 ? String.fromCharCode(i) : null));

test('a delimiter that is a character of its map is named with its byte', () => {
  const lines = stringMapWarnings({
    PackedText: { delimiter: '~', layers: [{ map: ascii }] },
    Text: { delimiter: '§', layers: [{ map: ascii }] },
    Shifted: { delimiter: '`', layers: [{ base: 0x10, map: ['A'] }, { base: 0x80, map: ['x', '`'] }] },
  });
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.match(lines[0], /^PackedText: its delimiter ~ is a character of its map, byte 7E;/);
  assert.match(lines[1], /^Shifted: its delimiter ` is a character of its map \(layer 1\), byte 81;/);
});

test('[ { ~ ^ in a map are not warned at load: only a text that uses one', () => {
  assert.deepEqual(stringMapWarnings({ Text: { delimiter: '§', layers: [{ map: ascii }], dictionaries: { d: { entries: ['[82] ', '{1}'] } } } }), []);
  assert.match(stringMapWarnings({ Text: { delimiter: '`', layers: [{ map: ['A'] }], dictionaries: { d: { entries: ['a`b'] } } } })[0],
    /its delimiter ` is in entry 00 of dictionary d, 'a`b'/);
});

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

test('a text that uses a map character the asm cannot hold is warned once, with type, character and byte', () => {
  const bytes = [...Buffer.from('a{b}c'), 0, ...Buffer.from('x{y}'), 0, ...Buffer.from('lone } and ]'), 0];
  let text;
  const lines = warnings(() => ({ text } = extract(bytes, { BraceText: { delimiter: '`', terminator: 0, layers: [{ map: ascii }] } })));
  assert.match(text, /`a\[b\]c`/);   // what the writer makes of it: the rebuild reads [b] as the value 0B
  assert.match(text, /`lone \} and \]`/);   // a } or ] alone is written and read back as it is: no warning
  const ours = lines.filter(l => l.includes('BraceText'));
  assert.equal(ours.length, 1, ours.join('\n'));
  assert.match(ours[0], /^Warning: BraceText byte 7B in a string at 008000 is '\{' in its map; the writer reads it and what follows up to the next \} as a dictionary entry/);
});

test('an unclosed { is warned before the writer fails on it', () => {
  // the writer's dictionary loop does not end on a { without a } after it (a core bug, reported to User); the warning
  // printed before the failure names the byte
  const { warn, log } = console;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(' '));
  console.log = () => {};
  try {
    assert.throws(() => extract([...Buffer.from('x{y'), 0], { OpenBrace: { delimiter: '`', terminator: 0, layers: [{ map: ascii }] } }), /Invalid string length/);
  } finally { Object.assign(console, { warn, log }); }
  assert.ok(lines.some(l => /^Warning: OpenBrace byte 7B .* is '\{'/.test(l)), lines.join('\n'));
});

test('a text that holds its own delimiter is warned', () => {
  const lines = warnings(() => extract([0x61, 0x7E, 0x62, 0], { TildeText: { delimiter: '~', terminator: 0, layers: [{ map: ascii }] } }));
  assert.ok(lines.some(l => /^Warning: TildeText byte 7E .* is '~' in its map; it is the delimiter of TildeText, so the rebuild ends the string there/.test(l)), lines.join('\n'));
});

test('a text without such characters is not warned', () => {
  const lines = warnings(() => extract([...Buffer.from('plain text.'), 0], { CleanText: { delimiter: '`', terminator: 0, layers: [{ map: ascii }] } }));
  assert.deepEqual(lines.filter(l => l.includes('CleanText')), []);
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
