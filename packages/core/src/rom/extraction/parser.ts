import { warn } from '../../utils/log';
import { Op } from '../../types/assembly';
import { Registers } from '../../assembly';
import { RomDataReader } from './reader';
import { StringReader } from './strings';
import { ReferenceManager } from './references';
import {
  Address,
  AddressSpace,
  AddressType,
  ChunkFileUtils,
  LocationWrapper,
  MemberType,
  StructDef,
  Byte,
  Word, 
  Long,
  TypedNumber,
  markListCut,
  markCountedValues,
  parseOptionalMember,
  markListDelimiter,
  BlockReaderConstants,
} from '../../types';
import type { DbMemberType, DbStringType } from '../../database';
import { declaredLocation } from '../../database/modules';
import type { BlockReader } from './blocks';
import { CodecResultError, resolveCompression } from '../../compression';

/**
 * Handles parsing of different data types from ROM
 * Converted from GaiaLib/Rom/Extraction/TypeParser.cs
 */
export class TypeParser {
  private readonly _blockReader: BlockReader;
  private readonly _romDataReader: RomDataReader;
  private readonly _stringReader: StringReader;
  private readonly _stringTypes: Record<string, DbStringType>;
  private readonly _referenceManager: ReferenceManager;
  /** The members of the struct being read, for module member types */
  private _structParts?: unknown[];

  constructor(blockReader: BlockReader) {
    this._blockReader = blockReader;
    this._referenceManager = blockReader._referenceManager;
    this._romDataReader = blockReader._romDataReader;
    this._stringReader = blockReader._stringReader;
    this._stringTypes = blockReader._root.stringTypes;
  }

  /**
   * Parses one type from the ROM at the current position.
   *
   * `maxItems` bounds the number of objects the item loop produces. It is set by the struct member
   * notation `name[@N]`, where N is the (decimal) index of an earlier Byte or Word member of the same struct
   * that holds the item count (the sprite-group header's 13th byte is the sub-sprite count).
   * `maxItems === 0` returns an empty list.
   */
  public parseType(typeName: string, reg: Registers | null, depth: number, bank?: number, single?: boolean, maxItems?: number): unknown {
    
    const objects: unknown[] = [];
    const arrayIx = typeName.indexOf('[');
    const arrayCount = arrayIx !== -1 ? parseInt(typeName.substring(arrayIx + 1, typeName.length - 1), 16) : 0;
    const arrayTypeName = arrayIx !== -1 ? typeName.substring(0, arrayIx) : typeName;
    
    if(arrayCount > 0) {
      for(let i = 0; i < arrayCount; i++) {
        objects.push(this.parseType(arrayTypeName, reg, depth + 1, bank, true));
      }
      return objects;
    }
    
    const isSoft = arrayTypeName[0] === '~';
    let realTypeName = isSoft ? arrayTypeName.substring(1) : arrayTypeName;
    
    const isRaw = realTypeName[realTypeName.length - 1] === '!';
    if(isRaw) realTypeName = realTypeName.substring(0, realTypeName.length - 1);

    const fixedIx = realTypeName.indexOf('(');
    const fixedSize = fixedIx !== -1 ? parseInt(realTypeName.substring(fixedIx + 1, realTypeName.length - 1), 16) : 0;
    let fixedTypeName = fixedIx !== -1 ? realTypeName.substring(0, fixedIx) : realTypeName;

    const stringType = this._stringTypes[fixedTypeName];
    
    if (stringType) return stringType.compression ? this.parsePackedString(stringType, isRaw)
      : this._stringReader.parseString(stringType, fixedSize, isRaw);

    const memberType = this._blockReader._root.memberTypes[fixedTypeName];
    if (memberType) return this.parseModuleMember(memberType, isSoft, fixedTypeName);

    const addrType = Address.typeFromCode(fixedTypeName[0]);
    if (addrType === AddressType.Module) throw new Error(`Type ${fixedTypeName}: a reference written with ! needs a module member type (memberTypes)`);
    const isPtr = addrType !== AddressType.Unknown;

    // Parse raw values
    let mType = isPtr ? addrType : TypeParser.tryParseMemberType(fixedTypeName);
    if (mType !== null) {
      // a raw pointer type (`&DialogString!`) points at raw strings: the marker goes with the target type
      fixedTypeName = isPtr ? fixedTypeName.substring(1) + (isRaw ? '!' : '') : '';
      const transform = this._blockReader._transformProcessor.getTransform();
      let result: any;
      if (mType === MemberType.Offset && transform !== undefined) mType = MemberType.Word;

      switch (mType) {
        case MemberType.Byte: result = new Byte(this._romDataReader.readByte()); break;
        case MemberType.Word: result = new Word(this.parseWordSafe()); break;
        case MemberType.Offset:
          const bankIx = fixedTypeName.indexOf('$');
          if(bankIx !== -1) {
            if(fixedTypeName[bankIx + 1] === '$') bank = reg?.value['dataBank'];
            else bank = parseInt(fixedTypeName.substring(bankIx + 1).replace('*', ''), 16);
            fixedTypeName = fixedTypeName.substring(0, bankIx);
          }
          return this.parseLocation(this._romDataReader.readUShort(), bank, AddressType.Offset, fixedTypeName, isSoft);
        case MemberType.Address:
        case MemberType.Location:
          return this.parseLocation(this._romDataReader.readUShort(), this._romDataReader.readByte(), mType as unknown as AddressType, fixedTypeName, isSoft);
        case MemberType.Binary:
          return this.parseBinary(fixedSize);
        case MemberType.Code:
        case MemberType.Branch:
          return this.parseCode(reg!);
        default:
          throw new Error('Invalid member type');
      }
      return this._blockReader._transformProcessor.applyTransform(transform, result);
    }

    const parentType = this._blockReader._root.structs[fixedTypeName.replaceAll('-', '_').replaceAll(' ', '_').toLowerCase()];
    if (!parentType) {
      throw new Error(`Unknown type: ${fixedTypeName}`);
    }

    if (maxItems === 0) return objects;

    const delimiter = parentType.delimiter;
    const discOffset = parentType.discriminator;
    const discLogic = parentType.discriminatorLogic ?? '=';
    const discSize = parentType.discriminatorSize ?? 1;
    const nullValue = parentType.null;

    // A member list without a delimiter runs to the next label or the end of its part: one that starts where its part
    // ends is empty, not a record read from the bytes behind the part (`map_args` of a record that has none)
    if (delimiter === undefined && depth > 0 && !single && maxItems === undefined
      && this._romDataReader.position >= this._blockReader._partEnd) {
      return objects;
    }

    if(delimiter === undefined && this._blockReader.delimiterReached(nullValue)) {
      objects.push({ name: parentType.name, parts: [ "null" ]})
      return objects;
    }

    // Continue to iterate until end or delimiter is reached
    let delReached: boolean;
    while (!(delReached = this._blockReader.delimiterReached(delimiter))) {
      const startPosition = this._romDataReader.position;
      let targetType = parentType;

      if(this._blockReader.delimiterReached(nullValue)) {
        objects.push({ name: parentType.name, parts: [ "null" ]})
      } else {        
        // If a discriminator offset is present, use it to identify the type
        if (discOffset !== undefined) {
          // Get discriminator position in ROM
          const discPosition = this._romDataReader.position + discOffset;

          // Get discriminator value
          const disc = this._romDataReader.romData[discPosition];
          const disc16 = this._romDataReader.romData[discPosition + 1] << 8 | disc;

          // Match discriminator to type
          const matchedStruct = Object.values(this._blockReader._root.structs).find(x => {
            if (x.parent !== fixedTypeName || x.discriminator === undefined) return false;
            const size = x.discriminatorSize ?? discSize;
            const value = size > 1 || x.discriminator > 255 ? disc16 : disc;
            const logic = x.discriminatorLogic ?? discLogic;
            if(logic === '&') return (x.discriminator & value) !== 0;
            return x.discriminator === value;
          });
          targetType = matchedStruct || parentType; // Default to parent if no match is found
          
          const logic = targetType.discriminatorLogic ?? discLogic;

          // Advance position (hide value) if discriminator is first
          if (discOffset === 0 && parentType != targetType && logic === '=') {
            this._romDataReader.position++;
            if((targetType.discriminatorSize ?? discSize) > 1 || targetType.discriminator! >= 256) this._romDataReader.position++;
          }
        }

        const types = targetType.types;
        if (types) {
          const memberCount = types.length;
          const prevPosition = this._romDataReader.position;
          const parts = new Array(memberCount); // Create new member collection
          const def: StructDef = { name: targetType.name, parts, location: prevPosition };

          let partLocation = prevPosition;

          // Parse each member of the struct; module member types see the members before them
          const outerParts = this._structParts;
          this._structParts = parts;
          // members left out by their flags (`Type?[@N & mask]`): they take no bytes and are not written
          const absent = new Set<number>();
          for (let i = 0; i < memberCount; i++) {
            //const transform = this._blockReader._transformProcessor.getTransform();
            //if(transform !== null) debugger;
            let memberType = types[i];
            const optional = parseOptionalMember(memberType);
            if (optional) {
              // Type?[@N & mask]: present when the value of the earlier member N AND mask is non-zero
              const flagPart = optional.member < i ? parts[optional.member] : undefined;
              if (!(flagPart instanceof Byte || flagPart instanceof Word) || absent.has(optional.member)) {
                throw new Error(`Member ${i} of ${targetType.name}: ${memberType} must name an earlier Byte or Word member`);
              }
              if ((flagPart.value & optional.mask) === 0) { absent.add(i); continue; }
              memberType = optional.type;
            }
            const countedMember = /^(.+)\[@(\d+)\]$/.exec(memberType);
            if (countedMember) {
              // name[@N]: the item count is the value of the earlier member N of this struct
              const countIx = parseInt(countedMember[2], 10);
              const countPart = countIx < i ? parts[countIx] : undefined;
              if (!(countPart instanceof Byte || countPart instanceof Word)) {
                throw new Error(`Member ${i} of ${targetType.name}: ${memberType} must name an earlier Byte or Word member`);
              }
              const itemType = countedMember[1];
              const isStruct = !!this._blockReader._root.structs[itemType.replaceAll('-', '_').replaceAll(' ', '_').toLowerCase()];
              // a struct list ends at the count; a list of plain values (`Byte[@1]`) is that many values
              parts[i] = isStruct ? this.parseType(itemType, reg, depth + 1, bank, false, countPart.value)
                : Array.from({ length: countPart.value }, () => this.parseType(itemType, reg, depth + 1, bank, true));
              if (!isStruct) markCountedValues(parts[i] as unknown[]);
            } else {
              parts[i] = this.parseType(memberType, reg, depth + 1, bank, false);
            }
            //this._blockReader._transformProcessor.applyTransform(transform, i, parts);
          }
          this._structParts = outerParts;
          if (absent.size) def.parts = parts.filter((_, i) => !absent.has(i));

          // Advance (hide) discriminator if it is the last member
          if (discOffset !== undefined 
            && discOffset === this._romDataReader.position - prevPosition
            && targetType.discriminator !== undefined
            && discLogic === '='
            && types?.length > 0) {
            this._romDataReader.position++;
            if((targetType.discriminatorSize ?? discSize) > 1 || targetType.discriminator >= 256) this._romDataReader.position++;
          }

          if(targetType.tail !== undefined) {
            this._romDataReader.position += targetType.tail;
          }

          objects.push(def);
        } else {
          this._romDataReader.position++;
        }
      }
      
      // Roll back work if struct overflows a chunk boundary
      // SHOULD only happen for the inventory sprite map
      let checkPosition = startPosition;
      while (++checkPosition < this._romDataReader.position) {
        const struct = this._referenceManager.tryGetStruct(checkPosition)
        if (struct.found && struct.chunkType !== "Code" && struct.chunkType !== "Branch") {
          this._romDataReader.position = checkPosition;
          break;
        }
      }

      // Stop if the reader should not continue
      if (!this._blockReader.partCanContinue()) break;
      if (nullValue !== undefined) break;
      if(single) break;
      if (maxItems !== undefined && objects.length >= maxItems) break;
    }

    // A list stopped before its delimiter, where the ROM has none: inside its part at a location another reference
    // points at, or at the end of its part when the next byte is not the delimiter either (a part that ends just
    // before its list's delimiter keeps `]`, so the rebuild still writes that byte).
    const at = this._romDataReader.position;
    const data = this._romDataReader.romData;
    const delimiterFollows = delimiter !== undefined && (delimiter >= BlockReaderConstants.BYTE_DELIMITER_THRESHOLD
      ? (data[at] | (data[at + 1] << 8)) === (delimiter & 0xFFFF)
      : data[at] === delimiter);
    if (delimiter !== undefined && !single && !delReached
      && (at >= this._blockReader._partEnd ? !delimiterFollows : this._referenceManager.containsStruct(at))) {
      markListCut(objects);
    }
    if (delimiter !== undefined && !single && delReached) {
      markListDelimiter(objects, this._romDataReader.position - (delimiter >= BlockReaderConstants.BYTE_DELIMITER_THRESHOLD ? 2 : 1), parentType.name);
    }

    // If we have reached delimiter and at depth 0, note the struct
    if (delReached && depth === 0) {
      this._referenceManager.tryAddStruct(this._romDataReader.position, typeName);
    }

    if(single) return objects[0];
    else return objects;
  }

  public static tryParseMemberType(memberTypeName: string): MemberType | null {
    // Check if the string matches any MemberType enum value (case-insensitive)
    const upperName = memberTypeName.toUpperCase();
    for (const [key, value] of Object.entries(MemberType)) {
      if (key.toUpperCase() === upperName) {
        return value;
      }
    }
    return null;
  }

  private parseWordSafe(): number {
    return this._referenceManager.containsStruct(this._romDataReader.position + 1)
      ? this._romDataReader.readByte()
      : this._romDataReader.readUShort();
  }

  private parseBinary(size: number): Uint8Array {
    // Store old position for length calculation
    const startPosition = this._romDataReader.position;

    //Calculate length if it is not provided
    let len = 0;

    // Advance the reader until we reach the end of the section
    do {
      this._romDataReader.position++;
      len++;
    } while (len !== size && this._blockReader.partCanContinue());

    // Create buffer for the raw bytes
    const outBuffer = new Uint8Array(len);

    // Copy raw bytes from ROM to buffer
    for (let i = 0; i < len; i++) {
      outBuffer[i] = this._romDataReader.romData[startPosition + i];
    }

    return outBuffer;
  }

  private parseLocation(offset: number, bank: number | undefined, addrType: AddressType, typeName?: string, isSoft?: boolean): unknown {
    // If bank is not provided and offset is 0, it should resolve to #$0000
    if ((bank === undefined || bank === null) && (offset === 0 || offset === 0xFFFF)) {
      return new Word(offset);
    }

    const hasOffset = this._romDataReader.offset !== undefined;

    if(hasOffset) offset -= this._romDataReader.offset!;

    let adrs: Address | undefined;
    let loc: number;
    if(addrType === AddressType.Location || hasOffset) {
      loc = offset | (bank! << 16);
      if(hasOffset && !this._blockReader._currentChunk!.compressed) loc += this._blockReader._currentChunk!.location;
      //adrs = Address.fromInt(loc, this._blockReader._root.config.memoryMode);
    } else {
      // Bank cannot be null, instead use bank from current position
      const resolvedBank = bank ?? Address.resolveBank(this._romDataReader.position, this._blockReader._root.config.memoryMode);
  
      // Create the address with resolved bank
      adrs = new Address(resolvedBank, offset, this._blockReader._root.config.memoryMode, addrType === AddressType.Offset);
  
      // A pointer of value 0 into system memory is a null pointer, not a reference to the RAM variable at 000000
      // (or at 0000 of its bank): the writer prints it as its number, $000000 or $0000
      if (!adrs.isROM && offset === 0 && (addrType === AddressType.Offset || bank === 0)) adrs.isNull = true;

      // If we have a system address, keep it as is
      if (!adrs.isROM) return adrs;
  
      // Convert address to ROM location
      loc = adrs.toLocation();
    }

    // keep the encoded SNES address of 3-byte pointers so the bank mirror survives the rebuild
    return this.referenceTo(loc, addrType, typeName, isSoft, hasOffset, addrType === AddressType.Address && adrs ? adrs.toInt() : undefined);
  }

  /** A reference to a ROM location: names the location and notes the type of the data there */
  private referenceTo(loc: number, addrType: AddressType, typeName: string | undefined, isSoft: boolean | undefined, hasOffset: boolean, snes?: number): LocationWrapper {
    // If the location is inside the current block and there is no rewrite for it...
    if (
      //this._blockReader._currentChunk &&
      //ChunkFileUtils.isInside(this._blockReader._currentChunk, loc) &&
      typeName && 
      (hasOffset || !this._blockReader._root.rewrites[loc])
    ) {
      // Normalize the type name to default to current part definition
      //const resolvedTypeName = typeName ?? this._blockReader._currentAsmBlock!.structName ?? 'Binary';

      // Add the struct type to our chunk table if it is not already present
      this._referenceManager.tryAddStruct(loc, isSoft ? "~" + typeName : typeName);
      //if(!oldStruct || oldStruct === 'Branch') this._referenceManager.structTable.set(loc, typeName);

      //const resolvedTypeName = typeName[0] === '~' ? typeName.substring(1) : typeName;
      // If the location is not already in the reference table, add it
      //const referenceName = `${resolvedTypeName.toLowerCase()}_${adrs.toString()}`;
      const referenceName = this._referenceManager.prefixName(`${typeName.replaceAll('-', '_').replace(/!$/, '').toLowerCase()}_${loc.toString(16).toUpperCase().padStart(6, '0')}`);
      this._referenceManager.tryAddName(loc, isSoft ? "~" + referenceName : referenceName);
    }

    return new LocationWrapper(loc, addrType, snes);
  }

  /** String types whose codec did not give back the original bytes of a string, warned once each */
  private static readonly _packedMismatch = new Set<string>();

  /**
   * A string of a type with `compression`: the codec expands it from where it starts, and the plain bytes are read as a
   * string of the same type. It is a string only if the codec packs it back to exactly the bytes it has in the ROM;
   * otherwise, and for a string whose commands point somewhere, it stays raw bytes up to the next label.
   */
  private parsePackedString(stringType: DbStringType, isRaw: boolean): unknown {
    const br = this._blockReader;
    const rom = this._romDataReader.romData;
    const start = this._romDataReader.position;
    const codec = resolveCompression(stringType.compression, undefined, br._root.codecs)!;
    let plain: Uint8Array | undefined, packed: Uint8Array | undefined;
    try {
      plain = codec.expand(rom, start);
      packed = codec.compact(plain);
    } catch (error) {
      // a codec that returns no bytes is a mistake in the codec, not a string it cannot read
      if (error instanceof CodecResultError) throw error;
      /* not a string this codec reads: raw bytes */
    }
    const same = !!plain && !!packed && packed.length > 0 && start + packed.length <= br._partEnd
      && packed.every((b, i) => rom[start + i] === b);

    let string: ReturnType<StringReader['parseString']> | undefined;
    if (same) {
      const saved = { reader: br._romDataReader, references: br._referenceManager, end: br._partEnd };
      br._romDataReader = new RomDataReader(plain!);
      br._referenceManager = new ReferenceManager(br._root, '');
      br._partEnd = plain!.length;
      try {
        string = new StringReader(br).parseString(stringType, 0, isRaw);
        // bytes the codec gave after the string's end would be lost on rebuild
        if (br._romDataReader.position !== plain!.length) string = undefined;
      } finally {
        br._romDataReader = saved.reader;
        br._referenceManager = saved.references;
        br._partEnd = saved.end;
      }
      if (string && /[~^][0-9A-F]{6}/.test(string.string)) string = undefined;
    }
    if (!string) {
      if (!TypeParser._packedMismatch.has(stringType.name)) {
        TypeParser._packedMismatch.add(stringType.name);
        warn(`Warning: ${stringType.name} at ${start.toString(16).toUpperCase().padStart(6, '0')}: its codec ${stringType.compression} does not pack the string back to its bytes (or it points somewhere); kept as raw bytes. Further ones of this type are not reported`);
      }
      return this.parseBinary(0);
    }
    this._romDataReader.position = start + packed!.length;
    string.location = start;
    return string;
  }

  /**
   * A member of a module member type: the module reads the value, a reference becomes `!label`. The members of the
   * struct read before it are passed as numbers, or `{ target }` for references.
   */
  private parseModuleMember(type: DbMemberType, isSoft: boolean, typeName: string): unknown {
    const root = this._blockReader._root;
    const position = this._romDataReader.position;
    const members = (this._structParts ?? []).map(part => part instanceof TypedNumber ? part.value
      : part instanceof LocationWrapper ? { target: part.location } : undefined);
    const value = type.read(this._romDataReader.romData, position, {
      part: { location: this._blockReader._currentAsmBlock?.location ?? position },
      members,
      pinned: root.config.pinnedLayout === true,
      memoryMode: root.config.memoryMode,
      address: at => Address.fromLocation(at, root.config.memoryMode, root.config.cpuMode, root.config.bankMirror).toInt(),
      locationOf: label => {
        const at = declaredLocation(root, label);
        if (at === undefined) throw new Error(`Member type ${typeName} at ${position.toString(16).toUpperCase().padStart(6, '0')}: locationOf('${label}'): no name of names/*.json, block or part of blocks.json or file of files.json is called so`);
        return at;
      },
    });
    this._romDataReader.position = position + type.size;
    if (typeof value !== 'number' && type.target) this._blockReader._memberTargets.add(value.target);
    if (typeof value !== 'number') return this.referenceTo(value.target, AddressType.Module, type.target, isSoft, false);
    switch (type.size) {
      case 1: return new Byte(value);
      case 2: return new Word(value);
      case 3: return new Long(value);
      default: return Uint8Array.from({ length: type.size }, (_, i) => Math.floor(value / 2 ** (8 * i)) & 0xFF);
    }
  }

  private parseCode(reg: Registers): Op[] {
    // Output list
    const opList: Op[] = [];

    let first = true;
    this._blockReader.resetDirect();
    this._blockReader.resetRecords();
    while (this._romDataReader.position < this._blockReader._partEnd) {
      // Check the chunk table for a new type block, but not on the first iteration
      if (first) {
        first = false;
      } else {
        const struct = this._referenceManager.tryGetStruct(this._romDataReader.position);
        if (struct.found && struct.chunkType !== "Branch") break;
      }

      // Process register adjustments before parse
      if (reg) {
        this._blockReader.hydrateRegisters(reg);
      }

      // Parse instruction
      const op = this._blockReader._asmReader.parseAsm(reg);

      // Add instruction to list
      opList.push(op);
    }

    return opList;
  }
} 