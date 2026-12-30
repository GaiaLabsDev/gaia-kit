// What an editor needs (src/edit.ts, Board.repaint, a part of the picture in compose). On made-up bytes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from '@gaialabs/core';
import type { Scene, TilemapView, View } from '@gaialabs/core';
import { Board, blockCell, compose, mapOf, resized, setCell, sourceOf, type Plane } from '../src/index.ts';

/** 64 tiles of 4 bits: tile n has color n % 15 + 1 everywhere */
const tileBytes = Uint8Array.from({ length: 64 * 32 }, (_, i) => { const color = (i >> 5) % 15 + 1, plane = (i & 31) < 16 ? i & 1 : 2 + (i & 1); return color >> plane & 1 ? 0xFF : 0; });
const colorBytes = Uint8Array.from({ length: 64 }, (_, i) => i & 1 ? 0 : i >> 1);
/** 16 metatiles of four cells: metatile m shows tile m in every cell, palette row 1 */
const blockBytes = (() => { const out = new Uint8Array(16 * 8); for (let m = 0; m < 16; m++) for (let k = 0; k < 4; k++) { out[m * 8 + k * 2] = m; out[m * 8 + k * 2 + 1] = 4; } return out; })();
const TILES = 0x100, COLORS = 0x200, BLOCKS = 0x300, MAP = 0x400, MORE = 0x500;
const map = (width: number, height: number, tiles: number[]): TilemapView => ({ format: 'tilemap', width, height, cell: { width: 16, height: 16 }, count: tiles.length, tiles: Uint16Array.from(tiles) });
const views = () => new Map<number, { view: View }>([
    [TILES, { view: core.decodeView(tileBytes, { codec: 'snes-planar', bpp: 4 }) }],
    [COLORS, { view: core.decodeView(colorBytes, { codec: 'bgr555' }) }],
    [BLOCKS, { view: core.decodeView(blockBytes, { codec: 'snes-tilemap', width: 32, block: [2, 2] }) }],
    [MORE, { view: core.decodeView(blockBytes, { codec: 'snes-tilemap', width: 32, block: [2, 2] }) }],
    [MAP, { view: map(3, 2, [8, 9, 10, 11, 12, 13]) }],
]);
const scene: Scene = {
    at: 0x1234, name: 'Made up', display: { shifted: false },
    loads: [
        { kind: 'tiles', file: TILES, from: 16, to: 32, dest: 8, layers: 0 },
        { kind: 'tiles', file: TILES, from: 0, to: 4, dest: 2, layers: 0, aside: true },
        { kind: 'palette', file: COLORS, from: 0, to: 32, dest: 16, layers: 0 },
        { kind: 'blocks', file: BLOCKS, from: 8, to: 16, dest: 8, layers: 3 },
        // Metatiles 12 and 13 of layer 1 come from another file after that
        { kind: 'blocks', file: MORE, from: 0, to: 2, dest: 12, layers: 1 },
        { kind: 'map', file: MAP, from: 0, to: 0, dest: 0, layers: 1 },
    ],
};

test('the file behind a thing of a scene: the last load that reaches the place, at from + (place - dest)', () => {
    const all = views(), of = (...a: Parameters<typeof sourceOf> extends [any, any, ...infer R] ? R : never) => { const s = sourceOf(scene, all, ...a); return s && [s.load.file, s.at]; };
    assert.deepEqual([of('tiles', 10), of('tiles', 7), of('tiles', 24), of('tiles', 3, { aside: true }), of('tiles', 10, { aside: true })], [[TILES, 18], undefined, undefined, [TILES, 1], undefined]);
    assert.deepEqual([of('palette', 20), of('palette', 15), of('palette', 48)], [[COLORS, 4], undefined, undefined]);
    assert.deepEqual([of('blocks', 9), of('blocks', 12), of('blocks', 12, { layer: 2 }), of('blocks', 14), of('blocks', 2)], [[BLOCKS, 9], [MORE, 0], [BLOCKS, 12], [BLOCKS, 14], undefined]);
    // A file that was not decoded is passed over, as on a board
    all.delete(MORE);
    assert.deepEqual(of('blocks', 12), [BLOCKS, 12]);
});

test('a changed cell of a metatile: the board reads the sheets again, and the cells of the plane are painted again', () => {
    const all = views(), board = new Board(scene, all), view = mapOf(scene, all, 1)!.view, plane = board.plane(view, 1);
    const sheet = sourceOf(scene, all, 'blocks', 9)!, at = blockCell(sheet.view as TilemapView, sheet.at, 3);
    assert.equal(at, 32 * 1 + 9 * 2 + 1);
    const before = setCell(sheet.view as TilemapView, at, { tile: 14, palette: 2, flags: 4 });
    assert.deepEqual(before, { tile: 9, palette: 1, flags: 0 });
    board.reloadBlocks();
    assert.deepEqual(board.blocks.get(1)![9][3], { tile: 14, palette: 2, flags: 4 });
    board.repaint(plane, view, 1, { x: 1, y: 0, width: 1, height: 1 });
    const fresh = board.plane(view, 1);
    assert.deepEqual(plane, fresh);
    // Bottom right of cell 1, 0: color (14 + 8) % 15 + 1 of row 2, with priority
    assert.deepEqual([plane.colors[8 * 48 + 24], plane.priority![8 * 48 + 24], plane.colors[8 * 48 + 16]], [2 * 16 + 8, 1, 1 * 16 + (17 % 15) + 1]);

    // A changed cell of the map: only that cell is painted again, and one outside the map is not there
    setCell(view, 4, { tile: 8 });
    board.repaint(plane, view, 1, { x: 0, y: 1, width: 5, height: 5 });
    assert.deepEqual(plane, board.plane(view, 1));
    assert.throws(() => setCell(view, 6, { tile: 1 }), /no cell 6/);
    assert.throws(() => setCell(view, 0, { palette: 3 }), /no palette row/);
    assert.throws(() => setCell(view, 0, { flags: 1 }), /no flips/);
    assert.deepEqual(setCell(view, 0, { palette: 0, flags: 0 }), { tile: 8, palette: 0, flags: 0 });
    assert.throws(() => board.repaint({ ...plane, width: 32 }, view, 1, { x: 0, y: 0, width: 1, height: 1 }), /not one that plane\(\) made/);
});

test('a part of the picture is the same as that part of the whole, with windows and changes from line to line', () => {
    const colors = Uint16Array.from({ length: 64 * 48 }, (_, i) => (i * 7) % 5 ? i % 200 + 1 : 0xFFFF), second = Uint16Array.from({ length: 16 * 16 }, (_, i) => i % 97 + 3);
    const planes: Plane[] = [{ width: 64, height: 48, colors, priority: Uint8Array.from(colors, (_, i) => i & 1) }, { width: 16, height: 16, colors: second }];
    const cgram = Uint16Array.from({ length: 256 }, (_, i) => i * 131 & 0x7FFF);
    const registers = { tm: 1, ts: 2, cgwsel: 0x22, cgadsub: 0x61, wobjsel: 0x20, wh0: 10, wh1: 40 }, line = (y: number) => y > 20 ? { cgadsub: 0xA1 } : undefined;
    const whole = compose(planes, cgram, registers, { width: 64, height: 48, line }), part = compose(planes, cgram, registers, { width: 20, height: 16, left: 30, top: 12, line });
    for (let y = 0; y < 16; y++) for (let x = 0; x < 20; x++) {
        const a = (y + 12) * 64 + x + 30, b = y * 20 + x;
        assert.deepEqual([part.words[b], part.main[b], part.sub[b], part.did[b], ...part.picture.data.subarray(b * 4, b * 4 + 4)], [whole.words[a], whole.main[a], whole.sub[a], whole.did[a], ...whole.picture.data.subarray(a * 4, a * 4 + 4)], `${x}, ${y}`);
    }
});

test('a map with another size: what is there stays at the anchor, the rest is cut off or filled', () => {
    const from = map(2, 2, [1, 2, 3, 4]), tiles = (v: TilemapView) => [v.width, v.height, v.count, ...v.tiles];
    assert.deepEqual(tiles(resized(from, 3, 3)), [3, 3, 9, 1, 2, 0, 3, 4, 0, 0, 0, 0]);
    assert.deepEqual(tiles(resized(from, 3, 3, { x: 1, y: 1 }, { fill: 7 })), [3, 3, 9, 7, 7, 7, 7, 1, 2, 7, 3, 4]);
    assert.deepEqual(tiles(resized(from, 4, 2, { x: 0.5, y: 0 })), [4, 2, 8, 0, 1, 2, 0, 0, 3, 4, 0]);
    assert.deepEqual(tiles(resized(from, 1, 1, { x: 1, y: 0 })), [1, 1, 1, 2]);
    assert.deepEqual(tiles(resized(from, 1, 2, { x: 0, y: 1 })), [1, 2, 2, 1, 3]);
    // Maps of pages: what is there moves by whole pages only
    assert.deepEqual(tiles(resized(from, 6, 2, { x: 0.5, y: 0 }, { snap: 2 })), [6, 2, 12, 0, 0, 1, 2, 0, 0, 0, 0, 3, 4, 0, 0]);
    assert.deepEqual(tiles(resized(from, 5, 2, { x: 0.5, y: 0 }, { snap: 2 })), [5, 2, 10, 1, 2, 0, 0, 0, 3, 4, 0, 0, 0]);
    assert.equal(from.tiles.length, 4);
    // Palette rows and flags go along
    const sheet = core.decodeView(blockBytes, { codec: 'snes-tilemap', width: 32, block: [2, 2] }) as TilemapView, wide = resized(sheet, 34, 2, { x: 1, y: 0 });
    assert.deepEqual([wide.palettes![2], wide.palettes![0], wide.tiles[2 + 2], wide.cell], [1, 0, 1, sheet.cell]);
    assert.throws(() => resized(from, 0, 2), /cannot be 0 by 2/);
    assert.throws(() => resized({ ...from, count: 3 }, 2, 2), /does not fill its grid/);
});
