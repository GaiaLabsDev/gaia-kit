import { BinType } from '../types/resources';
import { splitSize } from '../rom/halves';
import type { ViewSpec } from '../views/types';

export class DbFile {
  //public id?: string;
  public name: string;
  public type: string;
  public start: number;
  public end: number;
  public compressed?: boolean;
  /** Algorithm of this file, in place of the one of its type. */
  public compression?: string;
  /** HiROM: the half of a bank the file is placed in, upper ($8000-$FFFF) or lower ($0000-$7FFF); undefined: either */
  public upper?: boolean;
  public group?: string;
  public scene?: string;
  public base?: number;
  public struct?: string;
  /** Opt-in: the file may span a 32 KB page boundary when it is placed at its original location (pinnedLayout). */
  public crossPage?: boolean;
  /** Opt-in: the file keeps to one half of a HiROM bank and goes on in the same half of the next bank. */
  public split?: boolean;
  /**
   * Files with the same chain name are placed back to back, in the order of their original place, as a loader that walks size-prefixed
   * records reads them. In HiROM the chain keeps to the half of a bank it starts in and goes on in the same half of the
   * next bank; in LoROM it runs straight on. The loader takes the chain's start from the label of its first file.
   */
  public chain?: string;
  /**
   * Opt-in: the file is placed in the bank of this file or block, which must have a fixed bank (a block with `?BANK`,
   * or that is not movable). For data that code reads with a 2-byte address through a data bank it shares.
   */
  public sameBank?: string;
  /** How a program can show the file, in place of the view of its type; false: not at all. Extraction and rebuild do not use it. */
  public view?: ViewSpec | false;

  constructor(data: Partial<DbFile>) {
    if(!data.name) throw new Error('Name is required');
    if(!data.type) throw new Error('Type is required');
    if(typeof data.start !== 'number') throw new Error('Start is required');
    if(typeof data.end !== 'number') throw new Error('End is required');

    this.name = data.name;
    this.type = data.type;
    this.start = data.start;
    this.end = data.end;
    this.compressed = data.compressed ?? undefined;
    this.compression = data.compression ?? undefined;
    this.upper = data.upper ?? undefined;
    this.group = data.group || undefined;
    this.scene = data.scene || undefined;
    this.base = data.base ?? undefined;
    this.struct = data.struct ?? undefined;
    this.crossPage = data.crossPage ?? undefined;
    this.split = data.split ?? undefined;
    this.chain = data.chain ?? undefined;
    this.sameBank = data.sameBank ?? undefined;
    this.view = data.view;
  }

  /** Size in the ROM. */
  public get size(): number {
    return this.split ? splitSize(this.start, this.end) : this.end - this.start;
  }

  public contains(location: number): boolean {
    return this.start <= location && location < this.end && (!this.split || ((location ^ this.start) & 0x8000) === 0);
  }
} 

export class DbFileType {
  public name: string;
  public extension: string;
  public type: string;
  public isPatch: boolean;
  public isBlock: boolean;
  public header: number;
  public compressed?: boolean;
  /** Algorithm of this file type, in place of config.compression. */
  public compression?: string;
  public struct?: string;
  public base?: number;
  public upper?: boolean;
  /** Opt-in: files of this type are rebuilt only with pinnedLayout and left out of other rebuilds, such as filler that holds unused space at its original location. */
  public pinnedOnly?: boolean;
  /** How a program can show files of this type: a codec and its parameters. Extraction and rebuild do not use it. */
  public view?: ViewSpec;

  constructor(data: Partial<DbFileType>) {
    if(!data.name) throw new Error('Name is required');
    if(!data.extension) throw new Error('Extension is required');
    if(!data.type) throw new Error('Type is required');

    this.name = data.name;
    this.extension = data.extension;
    this.type = data.type;
    this.isPatch = data.isPatch ?? false;
    this.isBlock = data.isBlock ?? false;
    this.header = data.header ?? 0;
    this.compressed = data.compressed ?? undefined;
    this.compression = data.compression ?? undefined;
    this.struct = data.struct ?? undefined;
    this.base = data.base ?? undefined;
    this.upper = data.upper ?? undefined;
    this.pinnedOnly = data.pinnedOnly ?? undefined;
    this.view = data.view ?? undefined;
  }
}