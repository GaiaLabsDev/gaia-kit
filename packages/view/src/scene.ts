// What a viewer of scenes shows beside the map: the metatiles, the tiles in video memory, the colors, and what a cell says.
import type { Load, Metatile, Scene, TilemapView, View } from '@gaialabs/core';
import type { Board, Cell } from './board.ts';
import { blank, putTile, type Picture } from './picture.ts';

const FLIP_X = 1, FLIP_Y = 2, PRIORITY = 4;   // TILE_FLIP_X, TILE_FLIP_Y and TILE_PRIORITY of core

/** The view format that a load needs */
export const LOAD_FORMATS: Record<Load['kind'], View['format']> = { tiles: 'indexed-image', palette: 'palette', blocks: 'tilemap', map: 'tilemap', sprites: 'sprites' };

/** The map of a layer: the last one that the scene loads for it. @param views decoded files by their start */
export function mapOf(scene: Pick<Scene, 'loads'>, views: Map<number, { view: View }>, layer: number): { load: Load; view: TilemapView } | undefined {
    for (const load of scene.loads.toReversed()) {
        const view = load.kind === 'map' && load.layers & layer ? views.get(load.file)?.view : undefined;
        if (view?.format === 'tilemap') return { load, view };
    }
}

/** All metatiles of a layer side by side, `across` in a row. @returns how many there are too */
export function paintMetatiles(board: Board, layer: number, across = 16): { picture: Picture; count: number } {
    const blocks = board.blocks.get(layer) ?? [], count = blocks.length, picture = blank(across * 16, Math.max(1, Math.ceil(count / across)) * 16), missing = new Set<number>();
    const one: TilemapView = { format: 'tilemap', width: 2, height: 2, cell: { width: 8, height: 8 }, count: 4, tiles: new Uint16Array(4), palettes: new Uint8Array(4), flags: new Uint8Array(4) };
    // A place without a metatile stays empty
    blocks.forEach((cells, b) => {
        if (!cells) return;
        cells.forEach((c, k) => { one.tiles[k] = c.tile; one.palettes![k] = c.palette; one.flags![k] = c.flags; });
        const small = board.paintBlocks(one, layer);
        board.missing.forEach(t => missing.add(t));
        for (let row = 0; row < 16; row++) picture.data.set(small.data.subarray(row * 64, row * 64 + 64), ((Math.floor(b / across) * 16 + row) * picture.width + b % across * 16) * 4);
    });
    board.missing.clear(); missing.forEach(t => board.missing.add(t));
    return { picture, count };
}

/** The tiles in video memory, `across` in a row, colored with one palette row. @param aside the tiles for sprites */
export function paintMemory(board: Board, row: number, aside = false, across = 16): { picture: Picture; count: number } {
    const tiles = aside ? board.spriteTiles : board.tiles, count = tiles.length, picture = blank(across * 8, Math.max(1, Math.ceil(count / across)) * 8);
    tiles.forEach((tile, i) => { if (tile) putTile(picture, i % across * 8, Math.floor(i / across) * 8, tile, board, row * 16, false, false); });
    return { picture, count };
}

/** The 256 colors, 16 in a row; a color that the scene does not load stays empty */
export function paintColors(board: Board, size = 8): Picture {
    const picture = blank(16 * size, 16 * size);
    for (let c = 0; c < 256; c++) if (board.filled[c]) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) picture.data.set([board.rgb[c * 3], board.rgb[c * 3 + 1], board.rgb[c * 3 + 2], 255], ((Math.floor(c / 16) * size + y) * picture.width + c % 16 * size + x) * 4);
    return picture;
}

/** What one cell of a metatile says, with the marks of the game */
export interface CellFacts { tile: number; shown: number; row: number; flipX: boolean; flipY: boolean; priority: boolean; marks: string[] }
/**
 * @param metatile how the game splits the tile number; without it the whole number is the tile
 * @returns `shown`: the tile in video memory that the layer shows for it
 */
export function factsOf(board: Board, cell: Cell, layer: number, metatile?: Metatile): CellFacts {
    return {
        tile: metatile ? cell.tile & metatile.tile : cell.tile, shown: board.tileOf(cell, layer), row: cell.palette,
        flipX: !!(cell.flags & FLIP_X), flipY: !!(cell.flags & FLIP_Y), priority: !!(cell.flags & PRIORITY),
        marks: (metatile?.marks ?? []).filter(m => cell.tile & m.mask).map(m => m.name),
    };
}
