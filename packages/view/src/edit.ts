// What an editor of scenes needs beyond the pictures: which file a thing on the screen comes from, and changes to maps and
// to the sheets of metatiles. All of it works on the views of core; `encodeView` of core writes them back to bytes.
import type { Load, Scene, TilemapView, View } from '@gaialabs/core';
import { cellOf, type Cell } from './board.ts';

/** A thing of a scene, and where in a file it comes from */
export interface Source<V extends View = View> { load: Load; view: V; /** Its number in the file: `from + (place - dest)` */ at: number }

/**
 * The file that put a tile, a color or a metatile at a place of a scene: the last load that reaches it, as on a `Board`.
 * A change of what is seen there belongs to that file. A map has no places: see `mapOf`.
 * @param views decoded files by their start
 * @param place the tile number in video memory, the number of the color, or the number of the metatile
 * @param layer for metatiles: 1 or 2. @param aside for tiles: those for sprites
 */
export function sourceOf(scene: Pick<Scene, 'loads'>, views: Map<number, { view: View }>, kind: 'tiles' | 'palette' | 'blocks', place: number, { layer = 1, aside = false }: { layer?: number; aside?: boolean } = {}): Source | undefined {
    for (const load of scene.loads.toReversed()) {
        if (load.kind !== kind || kind === 'blocks' && !(load.layers & layer) || kind === 'tiles' && !!load.aside !== aside) continue;
        const view = views.get(load.file)?.view, at = load.from + place - load.dest;
        const size = view?.format === 'indexed-image' && kind === 'tiles' ? view.tile.count : view?.format === 'palette' && kind === 'palette' ? view.colors.length : view?.format === 'tilemap' && kind === 'blocks' ? view.count >> 2 : -1;
        if (view && place >= load.dest && at < load.to && at < size) return { load, view, at };
    }
}

/** Where a cell of a metatile is in its sheet, whose metatiles are 2 x 2 cells. @param part 0 top left, 1 top right, 2 bottom left, 3 bottom right */
export const blockCell = (sheet: TilemapView, block: number, part: number): number => Math.floor(block / (sheet.width >> 1)) * 2 * sheet.width + block % (sheet.width >> 1) * 2 + (part & 1) + (part >> 1) * sheet.width;

/**
 * Changes one cell of a map or of a sheet of metatiles, in place. @returns the cell as it was, for an undo.
 * It fails for a palette row or flags in a view whose format has none, and for a cell that is not there.
 */
export function setCell(view: TilemapView, at: number, cell: Partial<Cell>): Cell {
    if (!Number.isInteger(at) || at < 0 || at >= view.count) throw new Error(`This map has no cell ${at}; it has ${view.count}`);
    const before = cellOf(view, at);
    if (cell.palette !== undefined && cell.palette !== before.palette) { if (!view.palettes) throw new Error('The cells of this map have no palette row'); view.palettes[at] = cell.palette; }
    if (cell.flags !== undefined && cell.flags !== before.flags) { if (!view.flags) throw new Error('The cells of this map have no flips or priority'); view.flags[at] = cell.flags; }
    if (cell.tile !== undefined) view.tiles[at] = cell.tile;
    return before;
}

/** Where what is there stays when a map gets another size: 0 at the start, 0.5 in the middle, 1 at the end */
export interface Anchor { x: 0 | 0.5 | 1; y: 0 | 0.5 | 1 }
/**
 * A map with another size, as a new view. What does not fit is cut off; new cells get `fill`.
 * @param width, height in cells. Whether the format of the file can hold that size, `encodeView` of core says
 * @param snap what is there moves by whole steps of this many cells, for maps that are made of pages
 */
export function resized(view: TilemapView, width: number, height: number, anchor: Anchor = { x: 0, y: 0 }, { fill = 0, snap = 1 }: { fill?: number; snap?: number } = {}): TilemapView {
    if (![width, height].every(n => Number.isInteger(n) && n > 0)) throw new Error(`A map cannot be ${width} by ${height} cells`);
    if (view.count !== view.width * view.height) throw new Error('This map does not fill its grid, so it cannot get another size');
    const dx = Math.trunc((width - view.width) * anchor.x / snap) * snap, dy = Math.trunc((height - view.height) * anchor.y / snap) * snap, count = width * height;
    const out: TilemapView = { ...view, width, height, count, tiles: new Uint16Array(count).fill(fill), ...view.palettes && { palettes: new Uint8Array(count) }, ...view.flags && { flags: new Uint8Array(count) } };
    for (let y = Math.max(0, dy); y < Math.min(height, view.height + dy); y++) for (let x = Math.max(0, dx); x < Math.min(width, view.width + dx); x++) {
        const from = (y - dy) * view.width + x - dx, to = y * width + x;
        out.tiles[to] = view.tiles[from];
        if (view.palettes) out.palettes![to] = view.palettes[from];
        if (view.flags) out.flags![to] = view.flags[from];
    }
    return out;
}
