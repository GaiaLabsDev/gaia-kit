// What a scene puts together: tiles in video memory, colors, metatiles and maps, from the loads of a scene table.
import type { SpriteDrawing, SpritesView, TilemapView, View } from '@gaialabs/core';
import { blank, putTile, type Picture, type TileOf } from './picture.ts';
import { mostUsed, tilesOf, type Seasoning } from './seasoning.ts';

/**
 * A file that a scene loads. Units: 16 tiles (a part of 16 is allowed), 1 color, 8 metatiles. `layers`: 1, 2 or both (3).
 * For `sprites`, the frames of sprites, `dest` is what the game adds to their tile numbers: 0, or 256 for the second page.
 * `rows`: the game moves all their palette rows by the way from `from` to `to`, 0 to 7. Without `from`, it is the row of the
 * first piece in the file
 */
export interface Load { kind: 'tiles' | 'palette' | 'blocks' | 'map' | 'sprites'; file: number; from: number; to: number; dest: number; layers: number; /** The tiles are for sprites, not for the background: `dest` counts from the first tile for sprites. Tiles for a text layer are aside too, from 32 on, where no sprite reaches */ aside?: boolean; rows?: { from?: number; to: number } }
/** What a scene loads, in this order. `shifted`: the game adds 256 to the tile numbers of layer 2 */
export interface Scene { loads: Load[]; shifted: boolean }

/** Sprites have tile numbers of 9 bits, and palette rows from 8 on */
const SPRITE_TILES = 512, SPRITE_ROWS = 8;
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

const count = (uses: Map<number, number[]>, tile: number, row: number) => { if (!uses.has(tile)) uses.set(tile, Array(16).fill(0)); uses.get(tile)![row]++; };

export class Board {
    /** 256 colors as triples; `filled` says which ones the scene loads */
    readonly rgb = new Uint8Array(768);
    readonly filled = new Uint8Array(256);
    readonly tiles: (TileOf | undefined)[] = [];
    /** Tiles for sprites, 0 to 511 */
    readonly spriteTiles: (TileOf | undefined)[] = [];
    /** Sprite frames, with what is added to their tile numbers and palette rows */
    readonly sprites: { file: number; view: SpritesView; add: number; turn: number }[] = [];
    /** Metatiles by layer: the four cells of each */
    readonly blocks = new Map<number, Cell[][]>();
    /** Tile numbers that the last picture asked for and the scene does not load */
    readonly missing = new Set<number>();
    /** Added to the tile numbers of layer 2 */
    readonly #page: number;
    /** Where the tiles of each file go: `count` of them from `from` on, to `to` in video memory */
    readonly #places: { load: Load; image: View; to: number; from: number; count: number }[] = [];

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
                this.#places.push({ load, image: view, to, from, count });
                const into = load.aside ? this.spriteTiles : this.tiles;
                for (let i = 0; i < count; i++) if (!load.aside || to + i < SPRITE_TILES) into[to + i] = { image: view, tile: from + i };
            }
            if (load.kind === 'sprites' && view?.format === 'sprites') {
                const first = () => view.drawings.reduce((a, b) => b.at < a.at ? b : a).pieces[0]?.palette ?? 0;
                this.sprites.push({ file: load.file, view, add: load.dest, turn: load.rows && view.drawings.length ? load.rows.to - (load.rows.from ?? first()) : 0 });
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

    /**
     * How the scene colors the tiles of a file: for each tile the palette row that its metatiles or its sprite frames give it.
     * Where several rows are in use for one tile, the most used one. A tile that nothing uses has none, nor has one whose
     * rows the scene does not load: code of the game fills them, and nobody knows them here.
     */
    seasoning(file: number): Seasoning {
        const out: Seasoning = { colors: this, rows: [], several: 0 }, loaded = Array.from({ length: 16 }, (_, row) => this.filled.subarray(row * 16, row * 16 + 16).some(Boolean)), any = loaded.some(Boolean);
        for (const aside of [false, true]) {
            const places = this.#places.filter(p => p.load.file === file && !!p.load.aside === aside);
            if (!places.length) continue;
            const uses = aside ? this.#spriteUses() : this.#blockUses(), now = aside ? this.spriteTiles : this.tiles;
            for (const { image, to, from, count } of places) for (let i = 0; i < count; i++) {
                const used = uses.get(to + i);
                // A later file may have taken the place of this one
                if (!used || out.rows[from + i] !== undefined || now[to + i]?.image !== image || now[to + i]?.tile !== from + i) continue;
                const known = any ? used.map((n, row) => loaded[row] ? n : 0) : used, kinds = known.filter(Boolean).length;
                if (kinds) out.rows[from + i] = mostUsed(known);
                if (kinds > 1) out.several++;
            }
        }
        return out;
    }
    /** The palette row that a scene gives each tile of a file; undefined for a tile that nothing uses */
    rowsFor(file: number): (number | undefined)[] { return this.seasoning(file).rows; }
    /** How often each tile is used with each palette row */
    #blockUses(): Map<number, number[]> {
        const uses = new Map<number, number[]>();
        for (const [layer, list] of this.blocks) for (const c of list.flat()) if (c) count(uses, this.tileOf(c, layer), c.palette);
        return uses;
    }
    #spriteUses(): Map<number, number[]> {
        const uses = new Map<number, number[]>();
        for (const { view, add, turn } of this.sprites) for (const { pieces } of view.drawings) for (const p of pieces) for (const t of tilesOf(p)) count(uses, t + add & SPRITE_TILES - 1, SPRITE_ROWS + (p.palette + turn & 7));
        return uses;
    }
    /**
     * All drawings of a file of sprite frames, side by side, from left to right and top to bottom.
     * @param width of the picture in pixels, @returns where each drawing stands too
     */
    paintDrawings(file: number, view: SpritesView, width = 384, gap = 4): { picture: Picture; places: { x: number; y: number; width: number; height: number }[] } {
        const { add, turn } = this.sprites.find(s => s.file === file) ?? { add: 0, turn: 0 }, missing = new Set<number>();
        const pictures = view.drawings.map(d => { const p = this.paintDrawing(d, add, turn); this.missing.forEach(t => missing.add(t)); return p; });
        let x = 0, y = 0, high = 0, wide = 1;
        const places = pictures.map(p => {
            if (x && x + p.width > width) x = 0, y += high + gap, high = 0;
            const place = { x, y, width: p.width, height: p.height };
            x += p.width + gap; high = Math.max(high, p.height); wide = Math.max(wide, place.x + p.width);
            return place;
        });
        const picture = blank(wide, Math.max(1, y + high));
        pictures.forEach((p, i) => { for (let row = 0; row < p.height; row++) picture.data.set(p.data.subarray(row * p.width * 4, (row + 1) * p.width * 4), ((places[i].y + row) * picture.width + places[i].x) * 4); });
        this.missing.clear(); missing.forEach(t => this.missing.add(t));
        return { picture, places };
    }
    /** One drawing of sprites, with the tiles and colors of the scene. `add`, `turn`: see `sprites` */
    paintDrawing({ pieces }: SpriteDrawing, add = 0, turn = 0): Picture {
        this.missing.clear();
        const out = blank(Math.max(1, ...pieces.map(p => p.x + p.size)), Math.max(1, ...pieces.map(p => p.y + p.size)));
        for (const p of pieces.toReversed()) tilesOf(p).forEach((t, k) => {
            const at = t + add & SPRITE_TILES - 1, from = this.spriteTiles[at], right = k & 1, low = k >> 1, last = p.size / 8 - 1;
            if (!from) this.missing.add(at);
            else putTile(out, p.x + (p.flags & FLIP_X ? last - right : right) * 8, p.y + (p.flags & FLIP_Y ? last - low : low) * 8, from, this, (SPRITE_ROWS + (p.palette + turn & 7)) * 16, !!(p.flags & FLIP_X), !!(p.flags & FLIP_Y));
        });
        return out;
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

