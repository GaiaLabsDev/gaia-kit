// What a scene puts together: tiles in video memory, colors, metatiles and maps, from the loads of a scene table.
import type { TilemapView, View } from '@gaialabs/core';
import { blank, putTile, type Picture, type TileOf } from './picture.ts';

/** A file that a scene loads. Units: 16 tiles, 1 color, 8 metatiles. `layers`: 1, 2 or both (3) */
export interface Load { kind: 'tiles' | 'palette' | 'blocks' | 'map'; file: number; from: number; to: number; dest: number; layers: number; /** The tiles are for sprites or a text layer, not for the background */ aside?: boolean }
/** What a scene loads, in this order. `shifted`: the game adds 256 to the tile numbers of layer 2 */
export interface Scene { loads: Load[]; shifted: boolean }

const FLIP_X = 1, FLIP_Y = 2;   // TILE_FLIP_X and TILE_FLIP_Y of core
/** Bit 9 of a metatile's tile number says that one cannot walk there. The engines clear it before the word gets to video memory */
const TILE = 0x1FF, SOLID = 0x200, SECOND_PAGE = 0x100;
export interface Cell { tile: number; palette: number; flags: number }
export const cellOf = (v: TilemapView, i: number): Cell => ({ tile: v.tiles[i], palette: v.palettes?.[i] ?? 0, flags: v.flags?.[i] ?? 0 });
/** The two things that the tile number of a metatile's cell holds */
export const partsOf = (cell: Cell): { tile: number; solid: boolean } => ({ tile: cell.tile & TILE, solid: !!(cell.tile & SOLID) });
/** The metatiles of a sheet whose blocks are 2 x 2 cells */
function blocksOf(v: TilemapView): Cell[][] {
    const across = v.width >> 1, list: Cell[][] = [];
    for (let b = 0; b < v.count >> 2; b++) { const at = Math.floor(b / across) * 2 * v.width + b % across * 2; list.push([at, at + 1, at + v.width, at + v.width + 1].map(i => cellOf(v, i))); }
    return list;
}

export class Board {
    /** 256 colors as triples; `filled` says which ones the scene loads */
    readonly rgb = new Uint8Array(768);
    readonly filled = new Uint8Array(256);
    readonly tiles: (TileOf | undefined)[] = [];
    /** Metatiles by layer: the four cells of each */
    readonly blocks = new Map<number, Cell[][]>();
    /** Tile numbers that the last picture asked for and the scene does not load */
    readonly missing = new Set<number>();
    /** Added to the tile numbers of layer 2 */
    readonly #page: number;
    /** Where the tiles of each file go: `count` of them from `from` on, to `to` in video memory */
    readonly #places: { load: Load; to: number; from: number; count: number }[] = [];

    /** @param views decoded files by their start. What is loaded later replaces what was there */
    constructor(scene: Scene, views: Map<number, { view: View }>) {
        this.#page = scene.shifted ? SECOND_PAGE : 0;
        for (const load of scene.loads) {
            const view = views.get(load.file)?.view;
            if (load.kind === 'palette' && view?.format === 'palette') for (let i = load.from; i < load.to && i < view.colors.length; i++) {
                const to = load.dest + i - load.from;
                if (to > 255) continue;
                this.filled[to] = 1; this.rgb.set(view.rgb.subarray(i * 3, i * 3 + 3), to * 3);
            }
            if (load.kind === 'tiles' && view?.format === 'indexed-image') {
                const from = load.from * 16, count = Math.min((load.to - load.from) * 16, view.tile.count - from), to = load.dest * 16;
                this.#places.push({ load, to, from, count });
                if (load.aside) continue;
                for (let i = 0; i < count; i++) this.tiles[to + i] = { image: view, tile: from + i };
            }
            if (load.kind === 'blocks' && view?.format === 'tilemap') {
                const cells = blocksOf(view);
                for (const layer of [1, 2]) if (load.layers & layer) {
                    if (!this.blocks.has(layer)) this.blocks.set(layer, []);
                    const list = this.blocks.get(layer)!;
                    for (let i = load.from * 8; i < load.to * 8 && i < cells.length; i++) list[(load.dest - load.from) * 8 + i] = cells[i];
                }
            }
        }
    }

    /** The palette row that the metatiles give each tile of a file, the most used one; undefined for a tile that none uses */
    rowsFor(file: number): (number | undefined)[] {
        const uses = new Map<number, number[]>(), rows: (number | undefined)[] = [];
        for (const [layer, list] of this.blocks) for (const c of list.flat()) if (c) { const t = this.tileOf(c, layer); if (!uses.has(t)) uses.set(t, Array(8).fill(0)); uses.get(t)![c.palette]++; }
        for (const { load, to, from, count } of this.#places) if (load.file === file && !load.aside) for (let i = 0; i < count; i++) {
            const used = uses.get(to + i);
            if (used) rows[from + i] ??= used.indexOf(Math.max(...used));
        }
        return rows;
    }

    /** Whether a scene loads the tiles of a file for sprites */
    isAside(file: number): boolean { return this.#places.some(p => p.load.file === file && p.load.aside); }

    /** The number in video memory of the tile that a cell of a metatile shows */
    tileOf(cell: Cell, layer: number): number { return cell.tile & TILE | (layer & 2 ? this.#page : 0); }
    #cell(out: Picture, x: number, y: number, cell: Cell, layer: number) {
        const tile = this.tileOf(cell, layer), from = this.tiles[tile];
        if (!from) this.missing.add(tile);
        else putTile(out, x, y, from, this, cell.palette * 16, !!(cell.flags & FLIP_X), !!(cell.flags & FLIP_Y));
    }
    /** @param layer the layer that the metatiles are for; 1 when they are for both */
    paintBlocks(view: TilemapView, layer: number): Picture {
        this.missing.clear();
        const out = blank(view.width * 8, view.height * 8);
        for (let i = 0; i < view.count; i++) this.#cell(out, i % view.width * 8, Math.floor(i / view.width) * 8, cellOf(view, i), layer & 1 ? 1 : 2);
        return out;
    }
    paintMap(view: TilemapView, layers: number): Picture {
        this.missing.clear();
        const layer = layers & 1 ? 1 : 2, out = blank(view.width * 16, view.height * 16), blocks = this.blocks.get(layer);
        for (let i = 0; i < view.count; i++) blocks?.[view.tiles[i]]?.forEach((c, k) => this.#cell(out, i % view.width * 16 + (k & 1) * 8, Math.floor(i / view.width) * 16 + (k >> 1) * 8, c, layer));
        return out;
    }
}

