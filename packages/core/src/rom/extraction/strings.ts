import { RomDataReader } from './reader';
import { 
  Address, 
  AddressSpace, 
  AddressType, 
  MemberType, 
  RomProcessingConstants,
  ChunkFileUtils, 
  TableEntry 
} from '../../types';
import type { DbStringType, DbStringCommand, DbStringLayer } from '../../database';
import { layerFor, stringSyntaxReason } from '../../database/strings';
import type { StringWrapper } from '../../types';
import type { BlockReader } from './blocks';
import { indexOfAny } from '../../utils';

/**
 * Reads and processes strings from ROM data
 * Converted from GaiaLib/Rom/Extraction/StringReader.cs
 */
export class StringReader {
  /** Ends a string that has no terminator and runs on into the next one (06-code.md, Strings). */
  static readonly OPEN_END = '[>]';
  public static readonly STRING_REFERENCE_CHARACTERS = ['~', '^'];

  /** `type:byte` of the null map slots that a text used, warned once each (the text keeps them as `[XX]` values). */
  private static readonly _nullSlots = new Set<string>();

  /**
   * A byte whose map slot is null: the map has a gap where the text has a character. Written as a value, so the
   * rebuild stays exact, and warned once per string type and byte: give the slot its character, or move the map
   * with `base` (or a second layer) so that it has no null where text occurs.
   */
  public static reportNullSlot(type: string, byte: number, location: number): void {
    const key = `${type}:${byte}`;
    if (StringReader._nullSlots.has(key)) return;
    StringReader._nullSlots.add(key);
    console.warn(`Warning: ${type} byte ${byte.toString(16).toUpperCase().padStart(2, '0')} at ${location.toString(16).toUpperCase().padStart(6, '0')} has a null slot in its map; written as [${byte.toString(16).toUpperCase().padStart(2, '0')}]`);
  }

  /** `type:character` of the syntax characters that a text used, warned once each */
  private static readonly _syntaxChars = new Set<string>();

  /**
   * A map character that the asm cannot hold as it is (STRING_SYNTAX, or the type's delimiter): the text is written as
   * it is, and the rebuild does not give back this byte. Warned once per string type and character (evermore-F3).
   */
  public static reportSyntaxChar(type: DbStringType, text: string, byte: number, location: number): void {
    for (const ch of new Set(text)) {
      const reason = stringSyntaxReason(type, ch);
      const key = `${type.name}:${ch}`;
      if (!reason || StringReader._syntaxChars.has(key)) continue;
      StringReader._syntaxChars.add(key);
      console.warn(`Warning: ${type.name} byte ${byte.toString(16).toUpperCase().padStart(2, '0')} in a string at ${location.toString(16).toUpperCase().padStart(6, '0')} is '${ch}' in its map; ${reason}: the text does not build back to this byte. Give the byte another character in the map (guide 09, "Characters a text cannot hold")`);
    }
  }

  /** A character of a map, added to the text; warned if the asm cannot hold it */
  private static pushMapChar(builder: string[], type: DbStringType, text: string, byte: number, location: number): void {
    if (/[[{~^]/.test(text) || text.includes(type.delimiter)) StringReader.reportSyntaxChar(type, text, byte, location);
    builder.push(text);
  }

  private readonly _blockReader: BlockReader;
  private readonly _romDataReader: RomDataReader;

  constructor(blockReader: BlockReader) {
    this._blockReader = blockReader;
    this._romDataReader = blockReader._romDataReader;
  }

  private resolveCommand(cmd: DbStringCommand, builder: string[]): void {

    builder.push(cmd.dictionary ? "{" : "[");
    builder.push(cmd.name);

    let first = true;
    const start = this._romDataReader.position;
    const types = cmd.operandTypes((_, offset) => this._romDataReader.romData[start + offset]);
    for (let ti = 0; ti < types.length; ti++) {
      const t = types[ti];
      builder.push(first ? ":" : ",");
      first = false;

      switch (t) {
        case MemberType.Byte: {
          const value = this._romDataReader.readByte();
          if (ti === 0) {
            const subName = cmd.subNames?.[value.toString()];
            if (subName) {
              // the name stands for the command and this operand: it takes the place of the command name and the separator
              builder.splice(-2, 2, subName);
              first = true;
              break;
            }
          }
          builder.push(value.toString(16).toUpperCase());
          break;
        }
        case MemberType.Word:
          builder.push(this._romDataReader.readUShort().toString(16).toUpperCase());
          break;
        case MemberType.Offset:
          const loc = this._romDataReader.readUShort() | 
            (Address.resolveBank(this._romDataReader.position, this._blockReader._root.config.memoryMode) << 16);
          builder.push(`^${loc.toString(16).toUpperCase().padStart(6, '0')}`);
          break;
        case MemberType.Address:
          builder.push(`~${this._romDataReader.readAddress().toString(16).toUpperCase().padStart(6, '0')}`);
          break;
        case MemberType.Binary:
          let sfirst = true;
          do {
            const r = this._romDataReader.readByte();
            if (cmd.delimiter !== undefined && r === cmd.delimiter) {
              break;
            }
            if (sfirst) {
              sfirst = false;
            } else {
              builder.push(',');
            }
            builder.push(r.toString(16).toUpperCase());
          } while (this._blockReader.partCanContinue());
          break;
        default:
          throw new Error('Unsupported member type');
      }
    }
      
    builder.push(cmd.dictionary ? "}" : "]");
    if(cmd.newline) builder.push(`\\${RomProcessingConstants.NEWLINE}`);
  }

  /** Whether the operands of a command just read would run past the part end or over a referenced location */
  private operandsCrossEntry(cmd: DbStringCommand): boolean {
    const at = this._romDataReader.position;
    const size = cmd.operandSize((_, offset) => this._romDataReader.romData[at + offset]);
    if (size === undefined) return false; // Binary runs to its own delimiter
    if (at + size > this._blockReader._partEnd) return true;
    for (let i = 0; i < size; i++) if (this._blockReader._referenceManager.containsStruct(at + i)) return true;
    return false;
  }

  /**
   * Whether the layer switch just read is the one the writer makes again by itself: the next byte is a character of
   * the new layer, and the writer, still on the old layer, would take the new one for it (StringProcessor.layerFor).
   */
  private switchIsImplicit(stringType: DbStringType, from: DbStringLayer, to: DbStringLayer): boolean {
    if (from === to || !this._blockReader.partCanContinue()) return false;
    const n = this._romDataReader.romData[this._romDataReader.position];
    if (n === undefined || n === stringType.terminator || stringType.commandLookup[n] || stringType.modifiers?.[n]) return false;
    if (stringType.layers.some(l => l.on === n)) return false;
    if (Object.values(stringType.dictionaries).some(d => d.command === undefined && d.base !== undefined && n >= d.base && n < d.base + d.entries.length)) return false;
    if (typeof to.shiftBit === 'number') return false;
    const ch = to.map[n - (to.base ?? 0)];
    if (ch == null) return false;
    return layerFor(stringType, from, ch) === to;
  }

  public parseString(stringType: DbStringType, fixedSize: number, isRaw: boolean): StringWrapper {
    const commands = stringType.commandLookup;
    const dictionaries = stringType.dictionaries;
    const builder: string[] = [];
    const strLoc = this._romDataReader.position;
    const terminator = stringType.terminator;
    const modifiers = stringType.modifiers;
    let currentLayer = stringType.layers[0];
    // false while the string has not ended by itself: it stopped at the next referenced string or the part's end
    let ended = false;

    do {
      const c = this._romDataReader.readByte();
      if (c === terminator) {
        ended = true;
        if (stringType.greedyTerminator) {
          while (this._romDataReader.peekByte() === terminator && this._blockReader.partCanContinue()) {
            this._romDataReader.position++;
          }
        }
        break;
      }

      let cmd: DbStringCommand | undefined = undefined;

      const mod = modifiers ? modifiers[c] : undefined;
      if(mod) {
        const prev = builder[builder.length - 1];
        const next = mod[prev]
        if(next) builder[builder.length - 1] = next;
        else StringReader.pushMapChar(builder, stringType, currentLayer.map[c - (currentLayer.base ?? 0)], c, strLoc);
      } else if ((cmd = commands[c]) && !this.operandsCrossEntry(cmd)) {
        this.resolveCommand(cmd, builder);
        if (cmd.halt) {
          ended = true;
          break;
        }
      } else if (cmd) {
        // its operands would run into the next referenced string or past the part: the byte alone, as a value
        builder.push(`[${c.toString(16).toUpperCase().padStart(2, '0')}]`);
      } else {
        let found = false;

        for(const dictionary of Object.values(dictionaries)) {
          if(dictionary.command === undefined && dictionary.base !== undefined 
            && c >= dictionary.base && c < dictionary.base + dictionary.entries.length) {
            builder.push(`{${c.toString(16).padStart(2, '0').toUpperCase()}}`);
            found = true;
            break;
          }
        }

        if(!found) {
          for(const layer of stringType.layers) {
            if(layer.on !== undefined) {
              if(c === layer.on) {
                // a switch that the writer makes again before the next character is a marker the text leaves out;
                // any other (before a command or the end, to the layer already on, ...) is written as [--:n]
                builder.push(this.switchIsImplicit(stringType, currentLayer, layer) ? "[--]" : `[--:${stringType.layers.indexOf(layer)}]`);
                currentLayer = layer;
                found = true;
                break;
              }
            } else if(layer.base && c >= layer.base && c < layer.base + layer.map.length && layer.map[c - layer.base] != null){
              StringReader.pushMapChar(builder, stringType, layer.map[c - layer.base], c, strLoc);
              found = true;
              break;
            }
          }
        }
        
        if(!found) {
          let index = c - (currentLayer.base ?? 0);
          if(typeof currentLayer.shiftBit === 'number') {
            const shiftBit = 1 << currentLayer.shiftBit;
            const lowerFlag = shiftBit - 1;
            const upperFlag = ~shiftBit & ~lowerFlag;
            index = ((index & upperFlag) >> 1) | (index & lowerFlag);
          }
          //const index = currentLayer.shift ? DbStringTypeUtils.getShiftDown(currentLayer.shift)(c) : c - (currentLayer.base ?? 0);
          // an empty map slot (null) is a byte with no character yet: written as a value like a byte past the map
          if (index >= 0 && index < currentLayer.map.length && currentLayer.map[index] != null) {
            StringReader.pushMapChar(builder, stringType, currentLayer.map[index], c, strLoc);
          } else {
            // a byte with no character: a two-digit value (`[1F]`); a null slot that the text uses is a gap in the map
            if (index >= 0 && index < currentLayer.map.length) StringReader.reportNullSlot(stringType.name, c, strLoc);
            builder.push(`[${c.toString(16).toUpperCase().padStart(2, '0')}]`);
          }
        }
      }

      if(fixedSize && this._romDataReader.position >= strLoc + fixedSize) break;
      
    } while (this._blockReader.partCanContinue());

    if(fixedSize && this._romDataReader.position < strLoc + fixedSize) this._romDataReader.position = strLoc + fixedSize;
    // runs on into the bytes after it (the next string) without a terminator: [>] tells the rebuild to write none
    if (!ended && !fixedSize && terminator !== undefined) builder.push(StringReader.OPEN_END);

    return {
      string: builder.join(''),
      type: stringType,
      marker: 0,
      location: strLoc,
      fixedSize,
      isRaw
    };
  }

  public resolveString(sw: StringWrapper, isBranch: boolean): void {
    let str = sw.string;
    let ix = indexOfAny(str, StringReader.STRING_REFERENCE_CHARACTERS);

    while(ix >= 0) {
      if(ix + 6 >= str.length) break;
    
      const hexStr = str.substring(ix + 1, ix + 7);
      let sloc = parseInt(hexStr, 16);

      if(isNaN(sloc)) break;
    
      const addrs = new Address((sloc >> 16) & 0xFF, sloc & 0xFFFF, this._blockReader._root.config.memoryMode);
      if (addrs.isROM) {
        sloc = addrs.toLocation();
        this._blockReader.resolveInclude(sloc, false);
        const name = this._blockReader._referenceManager.resolveName(sloc, AddressType.Unknown, false, this._blockReader._currentChunk!);
        const opix = indexOfAny(name, RomProcessingConstants.OPERATORS);
        
        if (opix > 0) {
          const offsetStr = name.substring(opix + 1);
          let offset: number;
          
          if (offsetStr === 'M') {
            offset = this._blockReader._referenceManager.markerTable.get(sloc) || 0;
          } else {
            offset = parseInt(offsetStr, 16) || 0;
          }

          if (name[opix] === '-') {
            offset = -offset;
          }

          const targetName = name.substring(0, opix);
          const target = sloc - offset;
          
          // Try to find the target using IsOutside pattern
          const [isOutside, block, part] = ChunkFileUtils.isOutsideWithPart(this._blockReader._enrichedChunks, this._blockReader._currentChunk!, sloc);
          if (part != null) {
            const entry = part.objList?.find((x): x is TableEntry => 
              typeof x === 'object' && x !== null && 'location' in x && 'object' in x && (x as TableEntry).location === target) as TableEntry | undefined;
            if (entry && entry.object) {
              (entry.object as StringWrapper).marker = offset;
            }
          }
        }
      }
      
      ix = indexOfAny(str, StringReader.STRING_REFERENCE_CHARACTERS, ix + 7);
    }
  }

}