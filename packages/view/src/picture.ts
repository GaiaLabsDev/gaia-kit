// Turns views into pixels. Pure functions on arrays, so that they run in tests too.
import type { IndexedImageView, TilemapView } from '@gaialabs/core';

export interface Picture { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }
/** Colors as red, green, blue triples. `solid`: the first color of a row is drawn too; on the SNES it is see-through */
export interface Colors { rgb: Uint8Array; solid?: boolean }
export const blank = (width: number, height: number): Picture => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

export function greys(bpp: number): Colors {
    const n = 1 << bpp, rgb = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) rgb.fill(Math.round(i * 255 / (n - 1)), i * 3, i * 3 + 3);
    return { rgb, solid: true };
}
/** @param from number of the color that stands for pixel 0 */
function put(out: Picture, x: number, y: number, pixel: number, from: number, { rgb, solid }: Colors) {
    if (!pixel && !solid) return;
    const to = (y * out.width + x) * 4, c = (from + pixel) * 3;
    if (c + 2 >= rgb.length) return;
    out.data[to] = rgb[c]; out.data[to + 1] = rgb[c + 1]; out.data[to + 2] = rgb[c + 2]; out.data[to + 3] = 255;
}
/**
 * Gives a tile its colors: a palette row, or a row of other colors than those of the sheet. `seasoned` makes one from
 * what the scenes of a game do with a sheet; any other rule will do too.
 */
export type TilePalette = (tile: number) => number | { colors: Colors; row: number };
/** Draws a sheet. @param palette the palette of each tile */
export function paintTiles(image: IndexedImageView, colors: Colors, palette: TilePalette): Picture {
    const out = blank(image.width, image.height), { width: w, height: h, count } = image.tile, across = image.width / w, size = 1 << image.bpp;
    for (let tile = 0; tile < count; tile++) {
        const left = tile % across * w, top = Math.floor(tile / across) * h, own = palette(tile), use = typeof own === 'number' ? { colors, row: own } : own, from = use.row * size;
        for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) put(out, x, y, image.pixels[y * image.width + x], from, use.colors);
    }
    return out;
}

/** A tile of a sheet, as a tile map names it */
export interface TileOf { image: IndexedImageView; tile: number }
/** Draws one tile, flipped as a tile map cell asks for */
export function putTile(out: Picture, left: number, top: number, { image, tile }: TileOf, colors: Colors, from: number, flipX: boolean, flipY: boolean) {
    const { width: w, height: h } = image.tile, across = image.width / w, sx = tile % across * w, sy = Math.floor(tile / across) * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) put(out, left + x, top + y, image.pixels[(sy + (flipY ? h - 1 - y : y)) * image.width + sx + (flipX ? w - 1 - x : x)], from, colors);
}

/** A color for a number, so that equal cells look equal and neighbours differ */
export function numberColor(n: number): [number, number, number] {
    if (!n) return [16, 40, 66];
    const h = n * 0.61803398875 % 1 * 12, light = .45 + n * 7 % 5 * .09, part = (k: number) => { const a = (k + h) % 12; return Math.round(255 * (light - .32 * Math.max(-1, Math.min(a - 3, 9 - a, 1)))); };
    return [part(0), part(8), part(4)];
}
/** A map whose tiles are not known: a colored square for each number */
export function paintNumbers(map: TilemapView, size = 4): Picture {
    const out = blank(map.width * size, map.height * size);
    for (let i = 0; i < map.count; i++) {
        const color = [...numberColor(map.tiles[i]), 255], left = i % map.width * size, top = Math.floor(i / map.width) * size;
        for (let y = top; y < top + size; y++) for (let x = left; x < left + size; x++) out.data.set(color, (y * out.width + x) * 4);
    }
    return out;
}

/** One row of a tile: its pixels, and the byte of each bit plane they come from (none in Mode 7) */
export interface TileRow { pixels: number[]; planes: number[] }
export function tileRows(image: IndexedImageView, bytes: Uint8Array, tile: number, planar: boolean): { at: number; size: number; rows: TileRow[] } {
    const { width: w, height: h } = image.tile, across = image.width / w, left = tile % across * w, top = Math.floor(tile / across) * h, pairs = image.bpp & ~1;
    const size = planar ? image.bpp * 8 : 64, at = (image.head?.length ?? 0) + tile * size;
    return {
        at, size, rows: Array.from({ length: h }, (_, y) => ({
            pixels: [...image.pixels.subarray((top + y) * image.width + left, (top + y) * image.width + left + w)],
            planes: planar ? Array.from({ length: image.bpp }, (_, p) => bytes[at + (p < pairs ? (p >> 1) * 16 + y * 2 + (p & 1) : pairs * 8 + y)]) : [],
        })),
    };
}
