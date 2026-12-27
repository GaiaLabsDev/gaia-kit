// What render draws for each view format, and that it refuses a format of a game's own codec.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeView } from '@gaialabs/core';
import { paintPalette, pictureOf } from '../src/render/render.ts';

test('a palette is drawn 16 colors to a row, tiles in greys or the colors given, a tile map as numbers', () => {
    const rgb = new Uint8Array(17 * 3); rgb.set([255, 0, 0], 16 * 3);
    const swatches = paintPalette(rgb, 2);
    assert.deepEqual([swatches.width, swatches.height, [...swatches.data.subarray(2 * 32 * 4, 2 * 32 * 4 + 4)]], [32, 4, [255, 0, 0, 255]]);
    const tile = new Uint8Array(16); tile[0] = 0x80;
    const view = decodeView(tile, { codec: 'snes-planar', bpp: 2, width: 1 });
    const grey = pictureOf(view, null, 0)!;
    assert.deepEqual([grey.width, grey.height, [...grey.data.subarray(0, 4)], [...grey.data.subarray(4, 8)]], [8, 8, [85, 85, 85, 255], [0, 0, 0, 255]]);
    const colors = new Uint8Array(8 * 3); colors.set([0, 0, 255], 5 * 3);
    assert.deepEqual([...pictureOf(view, { rgb: colors }, 1)!.data.subarray(0, 4)], [0, 0, 255, 255]);
    const map = decodeView(new Uint8Array(8), { codec: 'snes-tilemap', width: 2 });
    assert.deepEqual([pictureOf(map, null, 0)!.width, pictureOf(map, null, 0)!.height], [8, 8]);
    const sound = decodeView(Uint8Array.of(0x41, 1, 1, 1, 1, 1, 1, 1, 1), { codec: 'snes-brr' });
    assert.deepEqual([pictureOf(sound, null, 0)!.width, pictureOf(sound, null, 0)!.height], [512, 128]);
    assert.equal(pictureOf({ format: 'metatiles' } as never, null, 0), null);
});
