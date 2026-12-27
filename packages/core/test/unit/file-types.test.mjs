// The type of a file type (Bitmap, Tilemap, ..., Binary) says what the data is, for programs that show it.
// Extraction and rebuild do not read it: a change of type changes no byte. All bytes here are made up.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILT_IN_FILE_TYPES, BinType, DbRootUtils, combineHeader, fileTypeWarnings, loadGameFolder, readRomFile, snes } from '../../dist/index.mjs';

const noise = (length, seed = 7) => Uint8Array.from({ length }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 16);
const rle = () => ({ expand: (d, at, n) => Uint8Array.from({ length: n / 2 * 4 }, (_, i) => d[at + (i >> 2) * 2 + 1]), compact: () => new Uint8Array() });

/** A module whose three file types all take the base type `type` */
const module = type => ({
  config: { memoryMode: 'Hi', cpuMode: 'Slow', compression: '' }, compression: { rle },
  files: { g: { '': {
    plain: { start: 0, end: 100, type: 'Plain' },
    headed: { start: 100, end: 160, type: 'Headed' },
    packed: { start: 200, end: 262, type: 'Packed' },
  } } },
  groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {}, blocks: {},
  mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
  fileTypes: {
    Plain: { extension: 'bin', type },
    Headed: { extension: 'hdr', type, header: 4 },
    Packed: { extension: 'lz', type, header: 2, compressed: true, compression: 'rle' },
  },
});

const read = (rom, type) => {
  const root = DbRootUtils.fromGameModule(module(type));
  return Object.fromEntries(root.files.map(file => [file.name, readRomFile(rom, file, root.fileTypes[file.type], { compression: root.compression, codecs: root.codecs ?? { rle } })]));
};

test('the new built-in types are there', () => {
  assert.equal(BinType.Filler, 'Filler');
  assert.equal(BinType.SoundProgram, 'SoundProgram');
  assert.equal(BinType.Input, 'Input');
  for (const type of ['Bitmap', 'Tileset', 'Tilemap', 'Spritemap', 'Palette', 'Music', 'Sound', 'SoundProgram', 'Input', 'Filler', 'Binary']) assert.ok(BUILT_IN_FILE_TYPES.includes(type), type);
});

test('extraction reads the same bytes whatever the type of a file type', () => {
  const rom = noise(0x10000);
  const base = read(rom, 'Binary');
  assert.deepEqual(Object.values(base).map(d => d.length), [100, 64, 126]);
  for (const type of [...BUILT_IN_FILE_TYPES, 'Unknown', 'NotAType']) assert.deepEqual(read(rom, type), base, type);
});

test('combineHeader ignores the type', () => {
  const data = noise(50), header = Uint8Array.of(1, 2, 3);
  const want = combineHeader(data, 5, 30, header, 'Binary');
  for (const type of BUILT_IN_FILE_TYPES) assert.deepEqual(combineHeader(data, 5, 30, header, type), want);
});

test('rebuild takes each extracted file to its entry by file type, not by base type', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'file-types-'));
  try {
    writeFileSync(join(dir, 'plain.bin'), Uint8Array.of(1, 2, 3));
    writeFileSync(join(dir, 'headed.hdr'), Uint8Array.of(4, 5, 6, 7, 8));
    const chunks = async (types) => {
      const m = module('Binary');
      for (const [name, type] of Object.entries(types)) m.fileTypes[name].type = type;
      const root = DbRootUtils.fromGameModule(m);
      const sources = root.files.map(file => ({ name: file.name, type: root.fileTypes[file.type] }));
      const got = await DbRootUtils.applyFolder(root, dir, sources.map(s => Object.assign(Object.create(null), s)));
      return got.map(c => [c.name, c.type.name, [...c.rawData ?? []]]);
    };
    const base = await chunks({});
    assert.deepEqual(base.filter(c => c[2].length), [['plain', 'Plain', [1, 2, 3]], ['headed', 'Headed', [4, 5, 6, 7, 8]]]);
    assert.deepEqual(await chunks({ Plain: 'Filler', Headed: 'Bitmap' }), base);
    assert.deepEqual(await chunks({ Plain: 'Bitmap', Headed: 'Bitmap', Packed: 'Bitmap' }), base);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a type that is not built in is a warning, once per type', () => {
  assert.deepEqual(fileTypeWarnings({ A: { type: 'Bitmap' }, B: { type: 'Filler' }, C: { type: 'Input' } }), []);
  const lines = fileTypeWarnings({ A: { type: 'Unknown' }, B: { type: 'Unknown' }, C: { type: 'Gfx' }, D: { type: 'Binary' } });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^type "Unknown" of A, B is not a built-in file type \(Bitmap, .*Binary\)/);
  assert.match(lines[1], /^type "Gfx" of C /);
});

test('loading a game folder warns about such a type, and still loads it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'file-types-'));
  const warned = [], warn = console.warn;
  console.warn = line => warned.push(String(line));
  try {
    const write = (path, value) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), JSON.stringify(value)); };
    write('game.json', { format: 1, id: 'mini', title: 'Mini', version: '0.1.0', credits: [], regions: { us: { sha1: 'a'.repeat(40) } } });
    write('regions/us/config.json', { memoryMode: 'Hi' });
    write('regions/us/fileTypes.json', { Fill: { extension: 'fil', type: 'Unknown' }, Gfx: { extension: 'chr', type: 'Bitmap' } });
    const game = await loadGameFolder(dir, 'us');
    await loadGameFolder(dir, 'us');
    assert.equal(game.module.fileTypes.Fill.type, 'Unknown');
    assert.equal(warned.length, 1);
    assert.match(warned[0], /^Warning: fileTypes\.json of us: type "Unknown" of Fill is not a built-in file type/);
  } finally {
    console.warn = warn;
    rmSync(dir, { recursive: true, force: true });
  }
});
