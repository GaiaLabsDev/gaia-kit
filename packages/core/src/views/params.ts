import type { ViewParams } from './types';

/** Reads the parameters of a codec, and refuses what the codec does not know: a typing mistake must not pass unseen. */
export function readParams<T extends Record<string, unknown>>(codec: string, params: ViewParams, defaults: T): T {
  const unknown = Object.keys(params).filter(key => !Object.hasOwn(defaults, key));
  if (unknown.length) throw new Error(`${codec}: unknown parameter ${unknown.join(', ')} (known: ${Object.keys(defaults).join(', ') || 'none'})`);
  return { ...defaults, ...params } as T;
}

export function whole(codec: string, name: string, value: unknown, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new Error(`${codec}: ${name} must be a whole number from ${min} to ${max}, not ${JSON.stringify(value)}`);
  return value as number;
}

/**
 * Where the items of a file stand in a sheet that is `columns` items wide. With a block of [2, 2], four items in a row
 * make a square: top left, top right, bottom left, bottom right. The squares fill the sheet from left to right.
 */
export class SheetOrder {
  public readonly rows: number;
  private readonly blockWidth: number;
  private readonly blockHeight: number;

  constructor(codec: string, public readonly columns: number, block: unknown, public readonly count: number) {
    if (!Array.isArray(block) || block.length !== 2) throw new Error(`${codec}: block must be [width, height], not ${JSON.stringify(block)}`);
    this.blockWidth = whole(codec, 'block width', block[0], 1, 64);
    this.blockHeight = whole(codec, 'block height', block[1], 1, 64);
    if (columns % this.blockWidth) throw new Error(`${codec}: a width of ${columns} does not hold whole blocks of ${this.blockWidth}`);
    this.rows = Math.ceil(count / (columns * this.blockHeight)) * this.blockHeight;
  }

  /** Position in the sheet, row by row, of item `n` of the file */
  public at(n: number): number {
    const size = this.blockWidth * this.blockHeight, inBlock = n % size, block = (n - inBlock) / size, perRow = this.columns / this.blockWidth;
    const x = (block % perRow) * this.blockWidth + inBlock % this.blockWidth;
    const y = Math.floor(block / perRow) * this.blockHeight + Math.floor(inBlock / this.blockWidth);
    return y * this.columns + x;
  }
}

/** Bytes after the last whole item, or undefined */
export const restOf = (data: Uint8Array, used: number): Uint8Array | undefined => used < data.length ? data.slice(used) : undefined;
