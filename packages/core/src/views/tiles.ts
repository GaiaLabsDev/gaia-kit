import type { IndexedImageView, View, ViewCodec } from './types';
import { SheetOrder, readParams, restOf, whole } from './params';

const SIZE = 8;

/** A tile format: how the 64 pixels of a tile are stored */
interface TileFormat { bytes: number; bpp: number; read(data: Uint8Array, at: number, put: (pixel: number, value: number) => void): void; write(out: Uint8Array, at: number, get: (pixel: number) => number): void }

function decodeTiles(codec: string, format: TileFormat, data: Uint8Array, width: unknown, block: unknown): IndexedImageView {
  const columns = whole(codec, 'width', width, 1, 256), count = Math.floor(data.length / format.bytes);
  const order = new SheetOrder(codec, columns, block, count), stride = columns * SIZE;
  const pixels = new Uint8Array(stride * order.rows * SIZE);
  for (let n = 0; n < count; n++) {
    const at = order.at(n), left = (at % columns) * SIZE, top = Math.floor(at / columns) * SIZE;
    format.read(data, n * format.bytes, (pixel, value) => { pixels[(top + (pixel >> 3)) * stride + left + (pixel & 7)] = value; });
  }
  return { format: 'indexed-image', width: stride, height: order.rows * SIZE, bpp: format.bpp, pixels, tile: { width: SIZE, height: SIZE, count }, rest: restOf(data, count * format.bytes) };
}

function encodeTiles(codec: string, format: TileFormat, view: View, width: unknown, block: unknown): Uint8Array {
  if (view.format !== 'indexed-image') throw new Error(`${codec} writes an image (indexed-image), but the view is: ${view.format}`);
  const columns = whole(codec, 'width', width, 1, 256), { count } = view.tile, order = new SheetOrder(codec, columns, block, count), stride = columns * SIZE;
  if (view.width !== stride || view.pixels.length < stride * order.rows * SIZE) throw new Error(`${codec}: ${count} tiles need a sheet of ${stride} x ${order.rows * SIZE} pixels, not ${view.width} x ${view.height}`);
  const out = new Uint8Array(count * format.bytes + (view.rest?.length ?? 0)), limit = 2 ** format.bpp;
  for (let n = 0; n < count; n++) {
    const at = order.at(n), left = (at % columns) * SIZE, top = Math.floor(at / columns) * SIZE;
    format.write(out, n * format.bytes, pixel => {
      const value = view.pixels[(top + (pixel >> 3)) * stride + left + (pixel & 7)];
      if (value >= limit) throw new Error(`${codec}: tile ${n} uses colour ${value}, and ${format.bpp} bits per pixel reach to ${limit - 1}`);
      return value;
    });
  }
  if (view.rest) out.set(view.rest, count * format.bytes);
  return out;
}

/**
 * Bit planes, 8 bytes per plane and tile. Two planes share 16 bytes, row by row; the last plane of an odd number stands
 * alone. So 2, 4 and 8 bits are what the PPU reads, 3 bits are 16 + 8 bytes that a game widens to 4, and 1 bit is a font.
 */
function planar(bpp: number): TileFormat {
  const place = (plane: number, row: number) => {
    const pair = plane & ~1, alone = pair === bpp - 1;
    return pair * SIZE + (alone ? row : row * 2 + (plane & 1));
  };
  return {
    bytes: bpp * SIZE, bpp,
    read(data, at, put) {
      for (let row = 0; row < SIZE; row++) for (let x = 0; x < SIZE; x++) {
        let value = 0;
        for (let plane = 0; plane < bpp; plane++) value |= (data[at + place(plane, row)] >> (7 - x) & 1) << plane;
        put(row * SIZE + x, value);
      }
    },
    write(out, at, get) {
      for (let row = 0; row < SIZE; row++) for (let x = 0; x < SIZE; x++) {
        const value = get(row * SIZE + x);
        for (let plane = 0; plane < bpp; plane++) out[at + place(plane, row)] |= (value >> plane & 1) << (7 - x);
      }
    },
  };
}

/** One byte per pixel, row by row */
const mode7Format: TileFormat = {
  bytes: SIZE * SIZE, bpp: 8,
  read(data, at, put) { for (let i = 0; i < SIZE * SIZE; i++) put(i, data[at + i]); },
  write(out, at, get) { for (let i = 0; i < SIZE * SIZE; i++) out[at + i] = get(i); },
};

const PLANAR = { bpp: 4, width: 16, block: [1, 1] as unknown, palette: '', row: 0 }, MODE7 = { width: 16, block: [1, 1] as unknown };

/** The hint of `palette` and `row`: undefined without a palette */
function colorsOf(p: typeof PLANAR): { palette: string; row: number } | undefined {
  if (typeof p.palette !== 'string') throw new Error(`snes-planar: palette must be the name of a palette file, not ${JSON.stringify(p.palette)}`);
  const row = whole('snes-planar', 'row', p.row, 0, 127);
  if (!p.palette && row) throw new Error('snes-planar: row needs a palette');
  return p.palette ? { palette: p.palette, row } : undefined;
}

/**
 * Parameters: `bpp` 1 to 8 (4), `width` of the sheet in tiles (16), `block` (see SheetOrder). `palette` and `row`: the
 * palette file and the row in it that colour the sheet when no scene loads it with colours (code sends the tiles to VRAM).
 * They change no pixel: the view carries them as `colors`.
 */
export const snesPlanar: ViewCodec = {
  decode(data, params) {
    const p = readParams('snes-planar', params, PLANAR), colors = colorsOf(p), view = decodeTiles('snes-planar', planar(whole('snes-planar', 'bpp', p.bpp, 1, 8)), data, p.width, p.block);
    return colors ? { ...view, colors } : view;
  },
  encode(view, params) { const p = readParams('snes-planar', params, PLANAR); return encodeTiles('snes-planar', planar(whole('snes-planar', 'bpp', p.bpp, 1, 8)), view, p.width, p.block); },
};

/** Tiles of Mode 7. Parameters: `width` of the sheet in tiles (16), `block` */
export const mode7Tiles: ViewCodec = {
  decode(data, params) { const p = readParams('mode7-tiles', params, MODE7); return decodeTiles('mode7-tiles', mode7Format, data, p.width, p.block); },
  encode(view, params) { const p = readParams('mode7-tiles', params, MODE7); return encodeTiles('mode7-tiles', mode7Format, view, p.width, p.block); },
};
