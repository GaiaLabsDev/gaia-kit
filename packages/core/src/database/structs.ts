import { BlockReaderConstants, WORD_DELIMITER } from '../types/constants';
/**
 * Database structure definition
 * Converted from GaiaLib/Database/DbStruct.cs
 */
export class DbStruct {
  public name: string;
  public types?: string[];
  public parent?: string;
  public delimiter?: number;
  public discriminator?: number;
  public discriminatorLogic?: string;
  public discriminatorSize?: number;
  public null?: number;
  public tail?: number;
  /**
   * Opt-in: 2 makes a delimiter below 256 a word (`"delimiter": 0, "delimiterSize": 2`: a list of byte pairs that ends at
   * 0000). Such a delimiter is kept as its value plus WORD_DELIMITER, so that every reader takes it as two bytes.
   */
  public delimiterSize?: number;

  constructor(data: Partial<DbStruct>) {
    this.name = data.name ?? '';
    this.types = data.types ?? undefined;
    this.parent = data.parent ?? undefined;
    this.delimiter = data.delimiter ?? undefined;
    this.discriminator = data.discriminator ?? undefined;
    this.discriminatorLogic = data.discriminatorLogic ?? undefined;
    this.discriminatorSize = data.discriminatorSize ?? undefined;
    this.null = data.null ?? undefined;
    this.tail = data.tail ?? undefined;
    this.delimiterSize = data.delimiterSize ?? undefined;
    if (this.delimiterSize !== undefined && this.delimiterSize !== 1 && this.delimiterSize !== 2) throw new Error(`structs.json ${this.name}: delimiterSize must be 1 or 2, not ${this.delimiterSize}`);
    if (this.delimiterSize === 2 && this.delimiter !== undefined && this.delimiter < BlockReaderConstants.BYTE_DELIMITER_THRESHOLD) this.delimiter |= WORD_DELIMITER;
    
    if(!this.name) throw new Error('Name is required');
  }
} 