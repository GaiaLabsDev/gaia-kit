// Pictures, scenes, text and sound, on made-up tiles, colors, tables and texts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeView, type IndexedImageView, type SampleView, type TilemapView, type View } from '@gaialabs/core';
import { Board, dictionaryOf, greys, numberColor, paintNumbers, paintSample, paintTiles, extended, tileRows, toFloats, tokens, waveform, type Scene } from '../src/index.ts';

const decoded = (bytes: Uint8Array, spec: any): { view: View } => ({ view: decodeView(bytes, spec) });
/** Two 4bpp tiles: the first is all color 1, but for its top left pixel, which is 3; the second is all color 2 */
const tiles = new Uint8Array(64);
for (let y = 0; y < 8; y++) { tiles[y * 2] = 0xFF; tiles[32 + y * 2 + 1] = 0xFF; }
tiles[1] = 0x80;
const image = decoded(tiles, { codec: 'snes-planar', bpp: 4 });
/** 32 colors; color 17 is red, color 18 green */
const colors = new Uint8Array(64); colors.set([0x1F, 0], 34); colors.set([0xE0, 3], 36);
const pixel = (p: { width: number; data: Uint8ClampedArray }, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];

test('a tile as text: its pixels and the bytes of its planes', () => {
    const { at, size, rows } = tileRows(image.view as IndexedImageView, tiles, 0, true);
    assert.deepEqual([at, size, rows.length], [0, 32, 8]);
    assert.deepEqual(rows[0], { pixels: [3, 1, 1, 1, 1, 1, 1, 1], planes: [0xFF, 0x80, 0, 0] });
    assert.equal(tileRows(image.view as IndexedImageView, tiles, 1, true).at, 32);
});

test('a tile of 3 bits: its last plane comes after the pairs', () => {
    const bytes = new Uint8Array(24); bytes[16] = 0xF0;
    const { view } = decoded(bytes, { codec: 'snes-planar', bpp: 3 });
    assert.deepEqual(tileRows(view as IndexedImageView, bytes, 0, true).rows[0], { pixels: [4, 4, 4, 4, 0, 0, 0, 0], planes: [0, 0, 0xF0] });
});

test('painting: grey shows color 0, a palette leaves it see-through', () => {
    const view = image.view as IndexedImageView, grey = paintTiles(view, greys(4), () => 0);
    assert.deepEqual(pixel(grey, 1, 0), [17, 17, 17, 255]);
    const empty = decoded(new Uint8Array(32), { codec: 'snes-planar', bpp: 4 }).view as IndexedImageView;
    assert.equal(pixel(paintTiles(empty, { rgb: new Uint8Array(48) }, () => 0), 0, 0)[3], 0);
    assert.equal(pixel(paintTiles(empty, greys(4), () => 0), 0, 0)[3], 255);
});

test('a scene: metatiles and maps get their tiles, flips and palette rows', () => {
    // Metatile 0: tile 0, tile 0 flipped sideways, tile 1, tile 1, all with palette row 1
    const words = [0x0400, 0x4400, 0x0401, 0x0401], set = new Uint8Array(2048);
    words.forEach((w, i) => set.set([w & 255, w >> 8], i * 2));
    const views = new Map([[100, image], [200, decoded(colors, { codec: 'bgr555' })], [300, decoded(set, { codec: 'snes-tilemap', width: 32, block: [2, 2] })]]);
    const scene: Scene = { shifted: true, loads: [
        { kind: 'tiles', file: 100, from: 0, to: 16, dest: 0, layers: 0 }, { kind: 'palette', file: 200, from: 0, to: 32, dest: 0, layers: 0 },
        { kind: 'blocks', file: 300, from: 0, to: 32, dest: 0, layers: 1 }, { kind: 'map', file: 400, from: 0, to: 0, dest: 0, layers: 1 }] };
    const board = new Board(scene, views), map: TilemapView = { format: 'tilemap', width: 2, height: 1, cell: { width: 16, height: 16 }, count: 2, tiles: Uint16Array.of(0, 9) };
    const out = board.paintMap(map, 1);
    assert.deepEqual([out.width, out.height], [32, 16]);
    assert.deepEqual(pixel(out, 1, 0), [255, 0, 0, 255]);
    assert.deepEqual(pixel(out, 0, 8), [0, 255, 0, 255]);
    assert.deepEqual(pixel(out, 0, 0), pixel(out, 15, 0));       // color 3 of tile 0, and of its mirror image
    assert.notDeepEqual(pixel(out, 0, 0), pixel(out, 1, 0));
    assert.equal(board.rowsFor(100)[1], 1);
    assert.equal(board.filled[31], 1);
    assert.equal(board.filled[32], 0);
});

test('a board: the solid flag is no tile, layer 2 has its own page, and tiles for sprites stay out', () => {
    const set = new Uint8Array(2048); set.set([0x01, 0x02], 0);
    const views = new Map([[1, image], [2, decoded(set, { codec: 'snes-tilemap', width: 32, block: [2, 2] })]]), load = { kind: 'tiles', file: 1, from: 0, to: 16, layers: 0 } as const;
    const blocks = { kind: 'blocks', file: 2, from: 0, to: 32, dest: 0, layers: 3 } as const, view = views.get(2)!.view as TilemapView;
    const board = new Board({ shifted: true, loads: [{ ...load, dest: 16, aside: true }, { ...load, dest: 0 }, blocks] }, views);
    assert.deepEqual([board.tiles[1]?.tile, board.tiles[256], board.isAside(1)], [1, undefined, true]);
    const cell = board.blocks.get(2)![0][0];
    assert.deepEqual([board.tileOf(cell, 1), board.tileOf(cell, 2)], [1, 257]);
    assert.deepEqual([board.paintBlocks(view, 1).data[3], board.paintBlocks(view, 2).data[3]], [255, 0]);
    assert.equal(board.rowsFor(1)[1], 0);
});

test('numbers: equal cells look equal, others differ', () => {
    assert.deepEqual(numberColor(5), numberColor(5));
    assert.equal(new Set(Array.from({ length: 200 }, (_, n) => numberColor(n).join())).size > 190, true);
    const map: TilemapView = { format: 'tilemap', width: 2, height: 2, cell: { width: 8, height: 8 }, count: 3, tiles: Uint16Array.of(1, 2, 1, 0) }, out = paintNumbers(map, 4);
    assert.deepEqual([out.width, pixel(out, 0, 0), pixel(out, 0, 4)], [8, pixel(out, 3, 3), pixel(out, 0, 0)]);
    assert.equal(pixel(out, 4, 4)[3], 0);   // room after the last cell
});

test('text: codes, line breaks, and dictionary words in place', () => {
    const word = dictionaryOf({ dictionaries: { d: { base: 0x80, entries: ['{D:1F}cat'] }, e: { entries: [...Array(0x1F).fill(null), 'the '] } }, commandLookup: { 1: { name: 'D', dictionary: 'e' } } });
    assert.deepEqual(tokens('[NAM:0]See {D:1F}dog[N]\\\r\n{80} {77}\\x', word), [{ code: 'NAM:0' }, 'See the dog', { code: 'N' }, { line: true }, 'the cat ', { code: '77' }, '\\x']);
});

test('sound: samples for Web Audio, and an outline', () => {
    const pcm = Int16Array.of(0, 16384, -32768, 0, 8192, 8192);
    assert.deepEqual([...toFloats(pcm)], [0, .5, -1, 0, .25, .25]);
    assert.deepEqual(waveform(pcm, 2), [{ low: -1, high: .5 }, { low: 0, high: .25 }]);
});

test('the built package is where package.json says, and needs nothing at run time', async () => {
    const root = new URL('../', import.meta.url), { exports } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    assert.ok(existsSync(new URL(exports['.'].types, root)));
    const code = readFileSync(new URL(exports['.'].import, root), 'utf8');
    assert.doesNotMatch(code, /^\s*import\b|\bfrom\s*["']/m);
    assert.equal(typeof (await import(new URL(exports['.'].import, root).href)).Board, 'function');
});

test('a picture becomes a PNG that zlib reads back, scaled when asked', async () => {
    const { encodePng, scaled, blank } = await import('../src/index.ts');
    const { inflateSync } = await import('node:zlib');
    const picture = blank(3, 2); picture.data.set([255, 0, 0, 255], 4);
    const big = scaled(picture, 2);
    assert.deepEqual([big.width, big.height, [...big.data.subarray(8, 12)], [...big.data.subarray(0, 4)]], [6, 4, [255, 0, 0, 255], [0, 0, 0, 0]]);
    const png = await encodePng(picture), v = new DataView(png.buffer);
    assert.deepEqual([...png.subarray(1, 4)].map(c => String.fromCharCode(c)).join(''), 'PNG');
    assert.deepEqual([v.getUint32(16), v.getUint32(20)], [3, 2]);
    const length = v.getUint32(33), raw = inflateSync(png.subarray(41, 41 + length));
    assert.deepEqual([raw.length, raw[0], ...raw.subarray(5, 9)], [2 * 13, 0, 255, 0, 0, 255]);
    await assert.rejects(encodePng(blank(0, 1)), /at least one pixel/);
});
test('a sample that repeats is made longer from its loop, one that stops ends in silence', () => {
    const view: SampleView = { format: 'sample', pcm: Int16Array.of(1, 2, 3), rate: 32000, repeats: true, loopStart: 1 };
    assert.deepEqual([...extended(view, 8)], [1, 2, 3, 2, 3, 2, 3, 2]);
    assert.deepEqual([...extended({ ...view, played: { pcm: Int16Array.of(1, 2, 3, 4), loopStart: 3 } }, 7)], [1, 2, 3, 4, 4, 4, 4]);
    assert.deepEqual([...extended({ ...view, repeats: false }, 5)], [1, 2, 3, 0, 0]);
    assert.deepEqual([...extended({ ...view, loopStart: undefined }, 5)], [1, 2, 3, 0, 0]);
    assert.deepEqual([...extended(view, 2)], [1, 2]);
});
test('a sample as a picture: its outline, and a line where it repeats', () => {
    const view: SampleView = { format: 'sample', pcm: Int16Array.of(32767, 0, 0, -32768), rate: 32000, repeats: true, loopStart: 2 }, out = paintSample(view, 4, 8);
    const lit = (x: number, y: number) => pixel(out, x, y)[0] === 122;
    assert.deepEqual([out.width, out.height, lit(0, 0), lit(1, 0), lit(3, 7), lit(0, 7)], [4, 8, true, false, true, false]);
    assert.deepEqual(pixel(out, 2, 0), [240, 180, 80, 255]);
});
