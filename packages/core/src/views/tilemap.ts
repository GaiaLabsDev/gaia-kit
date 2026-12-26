import type { TilemapView, View, ViewCodec } from './types';
import { SheetOrder, readParams, restOf, whole } from './params';

const TILE = { width: 8, height: 8 };

/** The grid of a map of `count` cells, checked against a view that is written back */
function gridOf(codec: string, view: View, order: SheetOrder): TilemapView {
  if (view.format !== 'tilemap') throw new Error(`${codec} writes a tilemap, but the view is: ${view.format}`);
  if (view.width !== order.columns || view.tiles.length < order.columns * order.rows) throw new Error(`${codec}: ${order.count} cells need a grid of ${order.columns} x ${order.rows}, not ${view.width} x ${view.height}`);
  return view;
}
const countOf = (view: View) => view.format === 'tilemap' ? view.count : 0;

/**
 * Tile map entries of the PPU, 2 bytes each: vhopppcc cccccccc (flips, priority, palette row, tile number).
 * Parameters: `width` in cells (32), and `block` (see SheetOrder): [2, 2] for a table of 16 x 16 blocks of four entries,
 * [32, 32] for screens that follow each other.
 */
const ENTRIES = { width: 32, block: [1, 1] as unknown };
export const snesTilemap: ViewCodec = {
  decode(data, params) {
    const p = readParams('snes-tilemap', params, ENTRIES), count = data.length >> 1;
    const order = new SheetOrder('snes-tilemap', whole('snes-tilemap', 'width', p.width, 1, 1024), p.block, count), cells = order.columns * order.rows;
    const tiles = new Uint16Array(cells), palettes = new Uint8Array(cells), flags = new Uint8Array(cells);
    for (let n = 0; n < count; n++) {
      const entry = data[n * 2] | data[n * 2 + 1] << 8, at = order.at(n);
      tiles[at] = entry & 0x3FF;
      palettes[at] = entry >> 10 & 7;
      flags[at] = entry >> 14 | (entry >> 13 & 1) << 2;
    }
    return { format: 'tilemap', width: order.columns, height: order.rows, cell: TILE, count, tiles, palettes, flags, rest: restOf(data, count * 2) };
  },
  encode(view, params) {
    const p = readParams('snes-tilemap', params, ENTRIES), order = new SheetOrder('snes-tilemap', whole('snes-tilemap', 'width', p.width, 1, 1024), p.block, countOf(view));
    const { tiles, palettes, flags, rest } = gridOf('snes-tilemap', view, order), out = new Uint8Array(order.count * 2 + (rest?.length ?? 0));
    for (let n = 0; n < order.count; n++) {
      const at = order.at(n), palette = palettes?.[at] ?? 0, flag = flags?.[at] ?? 0;
      if (tiles[at] > 0x3FF || palette > 7) throw new Error(`snes-tilemap: cell ${n} has tile ${tiles[at]} and palette ${palette}; they reach to 1023 and 7`);
      const entry = tiles[at] | palette << 10 | (flag & 4) << 11 | (flag & 3) << 14;
      out[n * 2] = entry & 0xFF; out[n * 2 + 1] = entry >> 8;
    }
    if (rest) out.set(rest, order.count * 2);
    return out;
  },
};

/** The map of Mode 7: one byte per cell, the tile number. Parameters: `width` in cells (128), `block` */
const MODE7 = { width: 128, block: [1, 1] as unknown };
export const mode7Map: ViewCodec = {
  decode(data, params) {
    const p = readParams('mode7-map', params, MODE7), order = new SheetOrder('mode7-map', whole('mode7-map', 'width', p.width, 1, 1024), p.block, data.length);
    const tiles = new Uint16Array(order.columns * order.rows);
    for (let n = 0; n < data.length; n++) tiles[order.at(n)] = data[n];
    return { format: 'tilemap', width: order.columns, height: order.rows, cell: TILE, count: data.length, tiles };
  },
  encode(view, params) {
    const p = readParams('mode7-map', params, MODE7), order = new SheetOrder('mode7-map', whole('mode7-map', 'width', p.width, 1, 1024), p.block, countOf(view));
    const { tiles } = gridOf('mode7-map', view, order);
    return Uint8Array.from({ length: order.count }, (_, n) => {
      const tile = tiles[order.at(n)];
      if (tile > 0xFF) throw new Error(`mode7-map: cell ${n} has tile ${tile}; they reach to 255`);
      return tile;
    });
  },
};
