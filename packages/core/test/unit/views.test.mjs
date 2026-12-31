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
  assert.throws(() => decodeView(noise(32), { codec: 'snes-planar', bbp: 2 }), /unknown parameter bbp \(known: bpp, width, block, palette, row\)/);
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

/** BRR blocks: a header (range, filter, repeat, end), then 16 values of 4 bits, all the same */
const brr = (...blocks) => Uint8Array.from(blocks.flatMap(([header, value]) => [header, ...Array(8).fill(value * 17)]));

test('snes-brr: the values, whether it repeats, and the same bytes back', () => {
  const data = brr([0x40, 1], [0x43, 2]), view = decodeView(data, { codec: 'snes-brr' });
  assert.deepEqual([view.format, view.pcm.length, view.pcm[0], view.pcm[31], view.rate, view.repeats, view.loopStart, view.played], ['sample', 32, 16, 32, 32000, true, undefined, undefined]);
  roundTrip(Uint8Array.from([18, 0, ...data, 7]), { codec: 'snes-brr', skip: 2 });
  const any = Uint8Array.from([...noise(90), 1, 2, 3]);                              // also blocks whose bytes the sound does not tell
  for (let at = 0; at < 90; at += 9) any[at] = any[at] & 0xFE | Number(at === 81);
  roundTrip(any, { codec: 'snes-brr' });
  assert.equal(decodeView(brr([0x41, 1]), { codec: 'snes-brr' }).repeats, false);
  assert.equal(decodeView(data, { codec: 'snes-brr', rate: 16000 }).rate, 16000);
});
test('snes-brr: a repeated part that goes on from other values is written out until it comes again', () => {
  const steady = decodeView(brr([0x40, 1], [0x43, 2]), { codec: 'snes-brr', loop: 9 });
  assert.deepEqual([steady.loopStart, steady.played.loopStart, steady.played.pcm.length - steady.played.loopStart], [16, 16, 16]);
  // filter 1 in the loop block: it falls slowly from what came before
  const view = decodeView(brr([0x90, 7], [0x07, 0]), { codec: 'snes-brr', loop: 9 }), { pcm, loopStart } = view.played;
  assert.deepEqual([...pcm.subarray(0, 32)], [...view.pcm]);
  assert.ok(pcm.length > 32 && loopStart > 16);
  assert.notDeepEqual(pcm.subarray(16, 32), pcm.subarray(32, 48));
  const again = decodeView(brr([0x90, 7], ...Array(pcm.length / 16 - 2 + (pcm.length - loopStart) / 16).fill([0x06, 0]), [0x07, 0]), { codec: 'snes-brr' }).pcm;
  assert.deepEqual(again.subarray(pcm.length), pcm.subarray(loopStart), 'and then the same as the chip');
});
test('snes-brr: what cannot be right is refused, and a changed sound too', () => {
  const data = brr([0x40, 1], [0x43, 2]), view = decodeView(data, { codec: 'snes-brr' });
  for (const spec of [{ loop: 5 }, { loop: 18 }, { rate: 0 }, { start: 1 }]) assert.throws(() => decodeView(data, { codec: 'snes-brr', ...spec }), /snes-brr/);
  assert.throws(() => decodeView(brr([0x41, 1]), { codec: 'snes-brr', loop: 0 }), /does not repeat/);
  for (const wrong of [Uint8Array.from([18, 0, ...brr([0x40, 2], [0x43, 2])]), brr([0x40, 1], [0x40, 2]), brr([0x41, 1], [0x43, 2]), new Uint8Array(4)]) assert.throws(() => decodeView(wrong, { codec: 'snes-brr' }), /not one sample/);
  const pcm = view.pcm.slice(); pcm[3] = 99;
  assert.throws(() => encodeView({ ...view, pcm }, { codec: 'snes-brr' }), /was changed/);
  assert.throws(() => encodeView({ ...view, blocks: undefined }, { codec: 'snes-brr' }), /no blocks/);
});

// Two animations: the first shows both frames, the second only frame B. A third table entry marks the end: the first frame
const spriteFile = (base, { step = 4, count = 1, piece = 7 } = {}) => {
  const words = (...v) => v.flatMap(w => [w & 255, w >> 8]), pad = Array(step - 4).fill(9), head = Array(12).fill(0xEE), n = c => count === 2 ? words(c) : [c];
  const a = 6 + 2 * step + 2 + step + 2, pieces = (...list) => list.flatMap(([size, x, mx, y, my, word]) => piece === 7 ? [size, x, mx, y, my, ...words(word)] : [x, mx, y, ...words(word)]);
  const frameA = [...head, ...n(2), ...pieces([1, 0, 8, 4, 0, 0x7B2A], [0, 16, 0, 0, 16, 0x0005])], b = a + frameA.length;
  const frameB = [...head, ...n(1), ...pieces([0, 3, 0, 2, 0, 0x8000])];
  return Uint8Array.from([...words(base + 6, base + 6 + 2 * step + 2, base + a), ...words(7), ...pad, ...words(base + a), ...words(8), ...pad, ...words(base + b), 255, 255, ...words(9), ...pad, ...words(base + b), 255, 255, ...frameA, ...frameB]);
};
test('sprite-frames: animations, pieces and their tile words', () => {
  const view = decodeView(spriteFile(0x4000), { codec: 'sprite-frames', base: 0x4000 });
  assert.equal(view.format, 'sprites');
  assert.deepEqual(view.animations, [[{ time: 7, drawing: 0 }, { time: 8, drawing: 1 }], [{ time: 9, drawing: 1 }]]);
  assert.deepEqual(view.drawings[0].pieces, [
    { size: 16, x: 0, mirroredX: 8, y: 4, mirroredY: 0, tile: 0x12A, palette: 5, priority: 3, flags: TILE_FLIP_X },
    { size: 8, x: 16, mirroredX: 0, y: 0, mirroredY: 16, tile: 5, palette: 0, priority: 0, flags: 0 }]);
  assert.equal(view.drawings[1].pieces[0].flags, TILE_FLIP_Y);
});
test('sprite-frames: longer steps, a count of 2 bytes and pieces without a size', () => {
  const { drawings, animations } = decodeView(spriteFile(0x3800, { step: 8, count: 2 }), { codec: 'sprite-frames', base: 0x3800, step: 8, count: 2 });
  assert.deepEqual([drawings.length, animations.length, drawings[0].pieces[0].tile], [2, 2, 0x12A]);
  assert.deepEqual(decodeView(spriteFile(0, { piece: 5 }), { codec: 'sprite-frames', piece: 5 }).drawings[1].pieces, [{ size: 8, x: 3, mirroredX: 0, y: 2, tile: 0, palette: 0, priority: 0, flags: TILE_FLIP_Y }]);
});
test('sprite-frames: the last words of the table may lead to frames that no step shows', () => {
  // As in Terranigma: the table ends with a word that leads to frame C, which stands in front of the frames the steps show
  const words = (...v) => v.flatMap(w => [w & 255, w >> 8]), head = Array(12).fill(0xEE), piece = (x, word) => [0, x, 0, 0, 0, ...words(word)];
  const frame = (...pieces) => [...head, pieces.length, ...pieces.flat()];
  const data = Uint8Array.from([...words(6, 16, 22), ...words(7, 42, 8, 69), 255, 255, ...words(9, 69), 255, 255,
    ...frame(piece(1, 0x0107)), ...frame(piece(2, 0x0001), piece(3, 0x0002)), ...frame(piece(4, 0x0003))]);
  assert.throws(() => decodeView(data, { codec: 'sprite-frames' }), /Are "base" and "step" right/, 'read as an animation, the frame gets it lost');
  const view = decodeView(data, { codec: 'sprite-frames', frames: 1 });
  assert.deepEqual(view.animations, [[{ time: 7, drawing: 0 }, { time: 8, drawing: 1 }], [{ time: 9, drawing: 1 }]]);
  assert.deepEqual(view.drawings.map(d => [d.at, d.pieces[0].x]), [[42, 2], [69, 4], [22, 1]], 'frame C comes after the frames of the animations');
  assert.deepEqual(decodeView(spriteFile(0x4000), { codec: 'sprite-frames', base: 0x4000, frames: 1 }), decodeView(spriteFile(0x4000), { codec: 'sprite-frames', base: 0x4000 }), 'a last word that is the first frame: as before');
  assert.throws(() => decodeView(data, { codec: 'sprite-frames', frames: 3 }), /cannot lead to frames/);
});
test('sprite-frames: wrong parameters and broken files are refused, and it only reads', () => {
  const spec = { codec: 'sprite-frames', base: 0x4000 }, data = spriteFile(0x4000);
  assert.throws(() => decodeView(data, { codec: 'sprite-frames' }), /Are "base" and "step" right/);
  assert.throws(() => decodeView(data.subarray(0, data.length - 3), spec), /has 1 pieces/);
  assert.throws(() => decodeView(new Uint8Array(1), spec), /inside of a word/);
  assert.throws(() => decodeView(data, { ...spec, piece: 6 }), /5 or 7/);
  assert.throws(() => encodeView(decodeView(data, spec), spec), /only reads/);
});

test('bgr555 colors: a table of palettes says how many colours one palette has', () => {
  const data = noise(64);
  assert.equal(decodeView(data, { codec: 'bgr555' }).perPalette, undefined);
  assert.equal(decodeView(data, { codec: 'bgr555', colors: 16 }).perPalette, 16);
  roundTrip(data, { codec: 'bgr555', colors: 16 });
  assert.throws(() => decodeView(data, { codec: 'bgr555', colors: 300 }), /colors must be a whole number from 1 to 256/);
});

test('snes-planar palette and row: a hint in the view, the pixels stay as they are', () => {
  const data = noise(64), plain = decodeView(data, { codec: 'snes-planar' }), hinted = decodeView(data, { codec: 'snes-planar', palette: 'pal_player', row: 3 });
  assert.equal(plain.colors, undefined);
  assert.deepEqual(hinted.colors, { palette: 'pal_player', row: 3 });
  assert.deepEqual(hinted.pixels, plain.pixels);
  roundTrip(data, { codec: 'snes-planar', palette: 'pal_player', row: 3 });
  assert.throws(() => decodeView(data, { codec: 'snes-planar', row: 3 }), /row needs a palette/);
  assert.throws(() => decodeView(data, { codec: 'snes-planar', palette: 7 }), /palette must be the name of a palette file/);
});