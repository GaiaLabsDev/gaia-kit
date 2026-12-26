/**
 * View format 1: what a codec makes of the bytes of a file, so that a program can show or edit it without knowing the
 * game. Every view holds all it needs to give the same bytes back, unless its codec only reads.
 */
export type View = IndexedImageView | PaletteView | TilemapView;

interface ViewBase {
  /** Bytes in front of the data (`skip` in the view spec), unchanged */
  head?: Uint8Array;
  /** Bytes after the last whole tile, colour or cell, unchanged */
  rest?: Uint8Array;
}

/** Pixels that are palette indexes, laid out as a sheet of tiles. */
export interface IndexedImageView extends ViewBase {
  format: 'indexed-image';
  width: number;
  height: number;
  /** Bits per pixel: a pixel is 0 to 2^bpp - 1 */
  bpp: number;
  /** One byte per pixel, row by row */
  pixels: Uint8Array;
  /** The sheet may end with room for more tiles than there are: `count` is how many are real */
  tile: { width: number; height: number; count: number };
}

export interface PaletteView extends ViewBase {
  format: 'palette';
  /** The colours as stored: 0bbbbbgggggrrrrr. The highest bit has no meaning on the SNES and is kept */
  colors: Uint16Array;
  /** Red, green, blue of each colour, 0 to 255, for display. An encoder reads `colors`, not this */
  rgb: Uint8Array;
}

/** Bits of `TilemapView.flags` */
export const TILE_FLIP_X = 1, TILE_FLIP_Y = 2, TILE_PRIORITY = 4;

/** A grid of cells that each name a tile, or a block of tiles. */
export interface TilemapView extends ViewBase {
  format: 'tilemap';
  /** In cells */
  width: number;
  height: number;
  /** Size of a cell on the screen in pixels: 8 for a tile, 16 for a block of 2 x 2 tiles */
  cell: { width: number; height: number };
  /** The grid may end with room for more cells than there are: `count` is how many are real */
  count: number;
  /** Number of the tile or block, row by row */
  tiles: Uint16Array;
  /** Palette row of each cell, where the format has one */
  palettes?: Uint8Array;
  /** TILE_FLIP_X, TILE_FLIP_Y and TILE_PRIORITY of each cell, where the format has them */
  flags?: Uint8Array;
}

/** `view` of a file type or a file: the codec that reads it, and the codec's own parameters. */
export interface ViewSpec {
  codec: string;
  /** Bytes in front of the data that the codec does not read, such as a size */
  skip?: number;
  [param: string]: unknown;
}

/** The parameters of a view spec, without `codec` and `skip` */
export type ViewParams = Record<string, unknown>;

/**
 * Turns the unpacked bytes of a file into a view and back. It works on `Uint8Array`s only, so that it runs in Node, a
 * browser and a worker. `encode(decode(x))` must equal x; a codec without `encode` only reads, and an editor must not
 * offer to save what it shows.
 */
export interface ViewCodec {
  decode(data: Uint8Array, params: ViewParams): View;
  encode?(view: View, params: ViewParams): Uint8Array;
}
