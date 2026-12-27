// "Seasoning": the colors that each tile of a sheet has in the game. The sheet itself does not know them.
import type { SpritePiece } from '@gaialabs/core';
import type { Colors, TilePalette } from './picture.ts';

/** The palette rows that one scene gives the tiles of a sheet. `several`: how many of the tiles it uses with more than one row */
export interface Seasoning { colors: Colors; rows: (number | undefined)[]; several: number }

/** The tiles of a sprite piece, from left to right and top to bottom. The right half never leaves its row of 16 tiles, as on the console */
export function tilesOf({ tile, size }: Pick<SpritePiece, 'tile' | 'size'>): number[] {
    if (size <= 8) return [tile];
    const n = size / 8, page = tile & 0x100;
    return Array.from({ length: n * n }, (_, i) => page | (tile + (i / n | 0) * 16 & 0xF0) | (tile + i % n & 0x0F));
}
export const mostUsed = (counts: number[]): number => counts.indexOf(Math.max(...counts));

/**
 * One rule from several scenes: a tile has the palette of the first scene that uses it. A tile that none uses gets the
 * palette of the nearest one in the sheet that has one, which is a guess: figures are drawn in one place of a sheet.
 * Undefined when no scene says anything about the sheet.
 * @param across tiles in a row of the sheet, `count` tiles in all
 * @returns the palette of each tile, how many are known, and whether one is
 */
export function seasoned(scenes: Seasoning[], across: number, count: number): { palette: TilePalette; known: number; isKnown: (tile: number) => boolean } | undefined {
    const found: ({ colors: Colors; row: number } | undefined)[] = Array.from({ length: count });
    for (const { colors, rows } of scenes) rows.forEach((row, tile) => { if (row !== undefined && tile < count) found[tile] ??= { colors, row }; });
    const known = found.flatMap((f, tile) => f ? [tile] : []);
    if (!known.length) return;
    const far = (a: number, b: number) => (a % across - b % across) ** 2 + (Math.floor(a / across) - Math.floor(b / across)) ** 2;
    const all = found.map((f, tile) => f ?? found[known.reduce((best, k) => far(k, tile) < far(best, tile) ? k : best)]!);
    return { palette: tile => all[tile], known: known.length, isKnown: tile => !!found[tile] };
}
