// View codecs: the bytes of a file as pixels, colours or map cells, and back. All bytes here are made up.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TILE_FLIP_X, TILE_FLIP_Y, TILE_PRIORITY, checkViews, decodeView, encodeView, loadGameFolder, snes } from '../../dist/index.mjs';

const noise = (length, seed = 1) => Uint8Array.from({ length }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 16);
const roundTrip = (data, spec, own) => assert.deepEqual(encodeView(decodeView(data, spec, own), spec, own), data);

test('snes-planar: planes in pairs, a last odd plane alone', () => {
  // the top left pixel takes bit 7 of the first byte of each plane
  const at = { 1: [0], 2: [0, 1], 3: [0, 1, 16], 4: [0, 1, 16, 17], 8: [0, 1, 16, 17, 32, 33, 48, 49] };
  for (const [bpp, places] of Object.entries(at)) places.forEach((place, plane) => {
    const tile = new Uint8Array(bpp * 8);
    tile[place] = 0x80;
    const { pixels } = decodeView(tile, { codec: 'snes-planar', bpp: Number(bpp) });
    assert.equal(pixels[0], 1 << plane, `${bpp} bpp, plane ${plane}`);
    assert.equal(pixels.filter(Boolean).length, 1);
  });
});

test('snes-planar: a sheet of 16 tiles per row, with room after the last tile', () => {
  const data = new Uint8Array(17 * 32);
  data[16 * 32] = 0x01;                                    // tile 16, top right pixel
  const view = decodeView(data, { codec: 'snes-planar' });
  assert.deepEqual([view.width, view.height, view.bpp, view.tile], [128, 16, 4, { width: 8, height: 8, count: 17 }]);
  assert.equal(view.pixels[8 * 128 + 7], 1);
});

test('block: four tiles in a row make a square', () => {
  const data = new Uint8Array(8 * 8);                      // 8 tiles of 1 bpp
  for (let n = 0; n < 8; n++) data[n * 8] = 0x80;
  data[2 * 8 + 1] = 0xFF;                                  // tile 2 is the bottom left one of the first square
  const view = decodeView(data, { codec: 'snes-planar', bpp: 1, width: 4, block: [2, 2] });
  assert.deepEqual([view.width, view.height], [32, 16]);
  assert.deepEqual([...view.pixels.subarray(9 * 32, 9 * 32 + 9)], [1, 1, 1, 1, 1, 1, 1, 1, 0]);
});

test('mode7: a byte per pixel, a byte per cell', () => {
  const tiles = decodeView(noise(128), { codec: 'mode7-tiles' }), map = decodeView(noise(256), { codec: 'mode7-map' });
  assert.deepEqual([tiles.bpp, tiles.width, tiles.pixels[8]], [8, 128, noise(128)[64]]);
  assert.deepEqual([map.width, map.height, map.tiles[128], map.palettes], [128, 2, noise(256)[128], undefined]);
});

test('bgr555: colours for display, and the stored value with its unused bit', () => {
  const view = decodeView(Uint8Array.of(0x1F, 0x80, 0xE0, 0x03, 0x00, 0x7C), { codec: 'bgr555' });
  assert.deepEqual([...view.rgb], [255, 0, 0, 0, 255, 0, 0, 0, 255]);
  assert.equal(view.colors[0], 0x801F);
});

test('snes-tilemap: tile, palette, flips and priority of an entry', () => {
  const view = decodeView(Uint8Array.of(0x34, 0x56, 0x01, 0xA0), { codec: 'snes-tilemap', width: 2 });
  assert.deepEqual([[...view.tiles], [...view.palettes], [...view.flags]], [[0x234, 1], [5, 0], [TILE_FLIP_X, TILE_PRIORITY | TILE_FLIP_Y]]);
});

test('every built-in codec gives back the bytes, also of a file with a head and an odd end', () => {
  for (const length of [0, 1, 70, 2050, 4099]) for (const skip of [0, 2]) {
    if (length < skip) continue;
    for (let bpp = 1; bpp <= 8; bpp++) roundTrip(noise(length), { codec: 'snes-planar', bpp, skip });
    for (const spec of [{ codec: 'snes-planar', block: [2, 2] }, { codec: 'mode7-tiles', width: 8 }, { codec: 'mode7-map' }, { codec: 'bgr555' },
      { codec: 'snes-tilemap' }, { codec: 'snes-tilemap', width: 32, block: [2, 2] }, { codec: 'snes-tilemap', width: 64, block: [32, 32] }]) roundTrip(noise(length), { ...spec, skip });
  }
});

test('what a codec cannot do is an error that says why', () => {
  assert.throws(() => decodeView(noise(32), { codec: 'snes-planar', bbp: 2 }), /unknown parameter bbp \(known: bpp, width, block\)/);
  assert.throws(() => decodeView(noise(32), { codec: 'snes-planar', bpp: 9 }), /bpp must be a whole number from 1 to 8/);
  assert.throws(() => decodeView(noise(32), { codec: 'snes-planar', width: 5, block: [2, 2] }), /does not hold whole blocks/);
  assert.throws(() => decodeView(noise(32), { codec: 'nope' }), /Unknown view codec: nope \(known: snes-planar, /);
  assert.throws(() => decodeView(noise(1), { codec: 'bgr555', skip: 2 }), /1 bytes are fewer than the 2 to skip/);
  const view = decodeView(noise(32), { codec: 'snes-planar', bpp: 2 });
  view.pixels[0] = 4;
  assert.throws(() => encodeView(view, { codec: 'snes-planar', bpp: 2 }), /uses colour 4, and 2 bits per pixel reach to 3/);
  assert.throws(() => encodeView(view, { codec: 'bgr555' }), /writes a palette, but the view is: indexed-image/);
  assert.throws(() => encodeView(view, { codec: 'reader' }, { reader: { decode: () => view } }), /only reads/);
});

test('a codec of the game wins over a built-in one of the same name', () => {
  const own = { bgr555: { decode: () => ({ format: 'palette', colors: new Uint16Array(1), rgb: new Uint8Array(3) }) } };
  assert.equal(decodeView(noise(64), { codec: 'bgr555' }, own).colors.length, 1);
});

const rle = () => ({ expand: (d, at, n) => Uint8Array.from({ length: n / 2 * 4 }, (_, i) => d[at + (i >> 2) * 2 + 1]), compact: () => new Uint8Array() });
const module = (files, codecs) => ({
  config: { memoryMode: 'Hi', cpuMode: 'Slow', compression: '' }, compression: { rle }, codecs,
  files: { g: { '': files } }, groups: {}, structs: {}, labels: {}, names: {}, rewrites: {}, transforms: {}, overrides: {}, blocks: {},
  mnemonics: {}, types: {}, headers: [], addrModes: snes.addressingModes, copdef: {}, strings: {},
  fileTypes: {
    Tiles: { extension: 'chr', type: 'Bitmap', view: { codec: 'snes-planar', bpp: 2 } },
    Packed: { extension: 'lz', type: 'Tilemap', header: 2, compressed: true, compression: 'rle', view: { codec: 'snes-tilemap', skip: 2 } },
    Plain: { extension: 'bin', type: 'Binary' },
  },
});

test('checkViews reads each file as extraction does, and names those that do not come back', () => {
  const rom = noise(0x10000);
  const files = { a: { start: 0, end: 100, type: 'Tiles' }, b: { start: 100, end: 202, type: 'Packed' }, c: { start: 300, end: 400, type: 'Plain' }, d: { start: 400, end: 500, type: 'Tiles', view: false } };
  assert.deepEqual(checkViews(module(files), rom), { checked: 2, readOnly: {}, errors: [] });
  const bad = { decode: () => ({ format: 'palette', colors: new Uint16Array(), rgb: new Uint8Array() }), encode: () => new Uint8Array(100) };
  const read = { decode: bad.decode };
  const own = { e: { start: 0, end: 100, type: 'Tiles', view: { codec: 'bad' } }, f: { start: 0, end: 100, type: 'Tiles', view: { codec: 'read' } }, g: { start: 0, end: 9, type: 'Tiles', view: { codec: 'gone' } } };
  const result = checkViews(module({ ...files, ...own }, { bad, read }), rom);
  assert.deepEqual([result.checked, result.readOnly, result.errors.length], [5, { read: 1 }, 2]);
  assert.match(result.errors[0], /^e: bad gives back 100 bytes of 100, the first other one at \d/);
  assert.match(result.errors[1], /^g: Unknown view codec: gone/);
});

test('a game folder brings its codecs in the module of its code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'views-'));
  try {
    const write = (path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
    write('game.json', JSON.stringify({ format: 1, id: 'mini', title: 'Mini', version: '0.1.0', credits: [], code: 'types/index.mjs', regions: { us: { sha1: 'a'.repeat(40) } } }));
    write('regions/us/config.json', JSON.stringify({ memoryMode: 'Hi' }));
    write('types/index.mjs', 'export const codecs = { rooms: { decode: () => ({}) } };');
    assert.equal(typeof (await loadGameFolder(dir, 'us', { allowCode: true })).module.codecs.rooms.decode, 'function');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
