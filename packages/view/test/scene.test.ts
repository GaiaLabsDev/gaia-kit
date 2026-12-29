// A scene of the contract on a board: loads in units of one, planes for the mix, and the sheets of a viewer (src/board.ts,
// src/scene.ts). On made-up bytes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from '@gaialabs/core';
import type { Scene, TilemapView, View } from '@gaialabs/core';
import { BG1, Board, NOTHING, compose, factsOf, mapOf, paintColors, paintMemory, paintMetatiles, LOAD_FORMATS } from '../src/index.ts';

/** 64 tiles of 4 bits: tile n has color n % 15 + 1 everywhere */
const tileBytes = Uint8Array.from({ length: 64 * 32 }, (_, i) => { const color = (i >> 5) % 15 + 1, plane = (i & 31) < 16 ? i & 1 : 2 + (i & 1); return color >> plane & 1 ? 0xFF : 0; });
/** 32 colors: color n is n in the five bits of red */
const colorBytes = Uint8Array.from({ length: 64 }, (_, i) => i & 1 ? 0 : i >> 1);
/** 16 metatiles of four cells: metatile m shows tile m in every cell, palette row 1; metatile 9 has priority, 10 is marked with bit 9 */
const blockBytes = (() => {
    const out = new Uint8Array(16 * 8);
    for (let m = 0; m < 16; m++) for (let k = 0; k < 4; k++) { const word = m | (m === 10 ? 0x200 : 0) | 1 << 10 | (m === 9 ? 0x2000 : 0); out[m * 8 + k * 2] = word & 0xFF; out[m * 8 + k * 2 + 1] = word >> 8; }
    return out;
})();
const TILES = 0x100, COLORS = 0x200, BLOCKS = 0x300, MAP1 = 0x400, MAP2 = 0x500;
const map = (width: number, height: number, tiles: number[]): TilemapView => ({ format: 'tilemap', width, height, cell: { width: 16, height: 16 }, count: tiles.length, tiles: Uint16Array.from(tiles) });
const views = () => new Map<number, { view: View }>([
    [TILES, { view: core.decodeView(tileBytes, { codec: 'snes-planar', bpp: 4 }) }],
    [COLORS, { view: core.decodeView(colorBytes, { codec: 'bgr555' }) }],
    [BLOCKS, { view: core.decodeView(blockBytes, { codec: 'snes-tilemap', width: 32, block: [2, 2] }) }],
    [MAP1, { view: map(2, 2, [8, 9, 10, 11]) }],
    [MAP2, { view: map(1, 1, [8]) }],
]);
/** Counts in ones: tiles 16 to 31 of the file land at tile 8, metatiles 8 to 15 at metatile 8 */
const scene: Scene = {
    at: 0x1234, name: 'Made up', display: { shifted: false },
    loads: [
        { kind: 'tiles', file: TILES, from: 16, to: 32, dest: 8, layers: 0 },
        { kind: 'tiles', file: TILES, from: 0, to: 4, dest: 2, layers: 0, aside: true },
        { kind: 'palette', file: COLORS, from: 0, to: 32, dest: 16, layers: 0 },
        { kind: 'blocks', file: BLOCKS, from: 8, to: 16, dest: 8, layers: 3 },
        { kind: 'map', file: MAP2, from: 0, to: 0, dest: 0, layers: 1 },
        { kind: 'map', file: MAP1, from: 0, to: 0, dest: 0, layers: 1 },
        { kind: 'map', file: MAP2, from: 0, to: 0, dest: 0, layers: 2 },
    ],
};

test('loads in units of one land where the scene says', () => {
    const board = new Board(scene, views());
    assert.deepEqual([board.tiles[7], board.tiles[8]?.tile, board.tiles[23]?.tile, board.tiles[24]], [undefined, 16, 31, undefined]);
    assert.deepEqual([board.spriteTiles[1], board.spriteTiles[2]?.tile, board.spriteTiles[5]?.tile, board.spriteTiles[6]], [undefined, 0, 3, undefined]);
    assert.deepEqual([board.filled[15], board.filled[16], board.filled[47], board.filled[48]], [0, 1, 1, 0]);
    assert.deepEqual([board.blocks.get(1)![7], board.blocks.get(1)![8][0].tile, board.blocks.get(2)![15][0].tile], [undefined, 8, 15]);
});

test('the map of a layer is the last one the scene loads for it, and a plane has the color number and priority of each pixel', () => {
    const all = views(), board = new Board(scene, all), first = mapOf(scene, all, 1)!, second = mapOf(scene, all, 2)!;
    assert.equal(first.load.file, MAP1); assert.equal(second.load.file, MAP2);
    assert.equal(mapOf({ loads: [] }, all, 1), undefined);
    assert.equal(LOAD_FORMATS.map, 'tilemap');
    const plane = board.plane(first.view, 1);
    assert.deepEqual([plane.width, plane.height], [32, 32]);
    // Metatile 8 shows tile 8, which is tile 16 of the file: its color 2, in palette row 1
    assert.equal(plane.colors[0], 16 + 2);
    // Metatile 9 is the cell at the top right: its pixels have priority
    assert.deepEqual([plane.priority![0], plane.priority![16], plane.priority![15 * 32 + 31], plane.priority![16 * 32 + 16]], [0, 1, 1, 0]);
    assert.deepEqual([...board.missing], []);
    assert.equal(board.plane(first.view, 1, true).priority![0], 1, 'forced priority');
    // The words of the colors are those of the palette file, for the mix
    assert.equal(board.words[16 + 2], 2);
    const mixed = compose([plane], board.words, {});
    assert.deepEqual([mixed.main[0], [...mixed.picture.data.subarray(0, 4)]], [BG1, [...board.rgb.subarray(18 * 3, 18 * 3 + 3), 255]]);
    // Without the tiles every pixel shows nothing, and the board says which tiles it asked for
    const bare = new Board({ ...scene, loads: scene.loads.filter(l => l.kind !== 'tiles') }, all), empty = bare.plane(first.view, 1);
    assert.ok(empty.colors.every(c => c === NOTHING));
    assert.deepEqual([...bare.missing].sort((a, b) => a - b), [8, 9, 10, 11]);
});

test('the game says which bits of a cell are the tile', () => {
    const all = views(), cell = new Board(scene, all).blocks.get(1)![10][0];
    assert.equal(new Board(scene, all).tileOf(cell, 1), 10);
    assert.equal(new Board(scene, all, { tile: 0x3FF }).tileOf(cell, 1), 0x20A);
});

test('a shifted display puts the tiles of layer 2 on the second page', () => {
    const all = views(), cell = new Board(scene, all).blocks.get(2)![8][0];
    assert.equal(new Board(scene, all).tileOf(cell, 2), 8);
    assert.equal(new Board({ ...scene, display: { shifted: true } }, all).tileOf(cell, 2), 0x108);
    assert.equal(new Board({ ...scene, display: { shifted: true } }, all).tileOf(cell, 1), 8);
});

test('what a cell of a metatile says, with the marks that the game names', () => {
    const board = new Board(scene, views()), metatile = { tile: 0x1FF, marks: [{ name: 'solid', mask: 0x200 }] };
    assert.deepEqual(factsOf(board, board.blocks.get(1)![10][0], 1, metatile), { tile: 10, shown: 10, row: 1, flipX: false, flipY: false, priority: false, marks: ['solid'] });
    assert.deepEqual(factsOf(board, board.blocks.get(1)![9][0], 1, metatile), { tile: 9, shown: 9, row: 1, flipX: false, flipY: false, priority: true, marks: [] });
    // Without a split the whole number is the tile, and no mark is shown
    assert.deepEqual(factsOf(board, board.blocks.get(1)![10][0], 1).marks, []);
    assert.equal(factsOf(board, board.blocks.get(1)![10][0], 1).tile, 0x20A);
});

test('the sheets of metatiles, tiles and colors', () => {
    const board = new Board(scene, views());
    const sheet = paintMetatiles(board, 1);
    assert.deepEqual([sheet.picture.width, sheet.picture.height, sheet.count], [256, 16, 16]);
    assert.equal(sheet.picture.data[3], 0, 'metatile 0 is not loaded');
    assert.equal(sheet.picture.data[8 * 16 * 4 + 3], 255, 'metatile 8 is');
    assert.deepEqual(paintMetatiles(board, 5).count, 0);
    const tiles = paintMemory(board, 1);
    assert.deepEqual([tiles.picture.width, tiles.picture.height, tiles.count], [128, 16, 24]);
    assert.equal(paintMemory(board, 1, true).count, 6);
    const colors = paintColors(board, 2);
    assert.deepEqual([colors.width, colors.data.length], [32, 32 * 32 * 4]);
    assert.equal(colors.data[3], 0, 'color 0 is not loaded');
    assert.equal(colors.data[2 * 32 * 4 + 3], 255, 'color 16 is');
});

