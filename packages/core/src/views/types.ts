/**
 * View format 1: what a codec makes of the bytes of a file, so that a program can show or edit it without knowing the
 * game. Every view holds all it needs to give the same bytes back, unless its codec only reads.
 */
export type View = IndexedImageView | PaletteView | TilemapView | SampleView | SpritesView;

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
  /**
   * Where the colours come from when nothing else says it (`palette` and `row` of the view spec): the name of a palette
   * file and the row of 2^bpp colours in it. A hint for a program that shows the sheet; a scene that loads it knows better
   */
  colors?: { palette: string; row: number };
}

export interface PaletteView extends ViewBase {
  format: 'palette';
  /** The colours as stored: 0bbbbbgggggrrrrr. The highest bit has no meaning on the SNES and is kept */
  colors: Uint16Array;
  /** Red, green, blue of each colour, 0 to 255, for display. An encoder reads `colors`, not this */
  rgb: Uint8Array;
  /** Colours of one palette, when the file is a table of palettes (`colors` of the view spec) */
  perPalette?: number;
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

/** A recorded sound of one channel. */
export interface SampleView extends ViewBase {
  format: 'sample';
  /** Values of 16 bits */
  pcm: Int16Array;
  /** Values a second at which it sounds natural. A game plays a sample at many speeds, one for each note */
  rate: number;
  /** It goes on from `loopStart` when it reaches its end; else it stops there */
  repeats: boolean;
  /** Index in `pcm` where it goes on. Undefined with `repeats`: it is not known */
  loopStart?: number;
  /**
   * What the console plays, when the loop is known: play `pcm` once, then its part from `loopStart` to the end again and
   * again. It is longer than the `pcm` above when the repeated part sounds different on its first passes. Use this to play
   */
  played?: { pcm: Int16Array; loopStart: number };
  /** The sound as the file stores it. An encoder reads this, and refuses a `pcm` that does not agree with it */
  blocks?: Uint8Array;
}

/** One hardware sprite of a drawing */
export interface SpritePiece {
  /** 8 or 16 pixels, both ways. A piece of 16 takes the tiles `tile`, + 1, + 16 and + 17, all with the same palette row */
  size: number;
  /** Pixels from the top left corner of the drawing */
  x: number;
  y: number;
  /** x when the whole drawing is mirrored, and y when it is upside down, where the format has them */
  mirroredX?: number;
  mirroredY?: number;
  /** 0 to 511, from the first tile for sprites. A game may add to it when it places the drawing */
  tile: number;
  /** 0 to 7: the palette rows of the sprites, which are rows 8 to 15 of all colours */
  palette: number;
  priority: number;
  /** TILE_FLIP_X and TILE_FLIP_Y */
  flags: number;
}
/** A picture made of pieces. An earlier piece lies in front of a later one. `at`: where it starts in the file */
export interface SpriteDrawing { at: number; pieces: SpritePiece[] }

/** Which tiles make up the figures of a sheet, and with which palette rows. It holds no pixels and no colours. */
export interface SpritesView extends ViewBase {
  format: 'sprites';
  drawings: SpriteDrawing[];
  /** The steps of each animation: how long, as the game counts it, and the index of the drawing */
  animations: { time: number; drawing: number }[][];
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
