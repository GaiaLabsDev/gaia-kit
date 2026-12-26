import { resolveCompression } from '../../compression';
import { DbRoot, DbStringCommand, DbStringLayer, DbStringType, layerFor } from '../../database';
import { MemberType, StringMarker } from '../../types';
import type { Assembler } from './assembler';

/**
 * String processor for assembly parsing
 * Converted from GaiaLib/Rom/Rebuild/StringProcessor.cs
 */
export class StringProcessor {
  private memBuffer: number[] = [];
  private totalSize: number = 0;
  private fixedStr: number = 0;
  private readonly context: Assembler;
  private readonly root: DbRoot;
  private readonly stringCharLookup: Record<string, DbStringType>;
  private readonly testRegex: RegExp;
  private inShift: boolean = false;

  constructor(context: Assembler) {
    this.context = context;
    this.root = context.root;
    this.stringCharLookup = context.root.stringDelimiterLookup;
    this.testRegex = new RegExp(/^[0-9A-F]+$/i);
  }

  public consumeString(typeChar: string): void {
    let str: string | null = null;
    let fixedStr: number = 0;
    let isRaw = false;

    // Get character code of string type
    //const typeChar = this.context.lineBuffer[0];

    // Find last index of character code
    const endIx = this.context.lineBuffer.indexOf(typeChar, 1);
    if (endIx >= 0) {
      // Take the line up until the type code
      str = this.context.lineBuffer.substring(1, endIx);
      // Line takes content after and code
      this.context.lineBuffer = this.context.lineBuffer.substring(endIx + 1).replace(/^[\s,\t]+/, '');
      
      if(this.context.lineBuffer[0] === '(') {
        const endIx = this.context.lineBuffer.indexOf(')');
        if(endIx >= 0) {
          fixedStr = parseInt(this.context.lineBuffer.substring(1, endIx), 10);
          this.context.lineBuffer = this.context.lineBuffer.substring(endIx + 1).replace(/^[\s,\t]+/, '');
        }
      }
      
      isRaw = this.context.lineBuffer[0] === '!';
      if(isRaw) this.context.lineBuffer = this.context.lineBuffer.substring(1).replace(/^[\s,\t]+/, '');

    } else {
      // Take the remaining line
      str = this.context.lineBuffer.substring(1);
      this.context.lineBuffer = '';
    }

    // Reset memory buffer for new string
    this.memBuffer.length = 0;
    this.totalSize = 0;
    this.fixedStr = fixedStr;

    this.processString(str!, typeChar, isRaw);
  }

  private flushBuffer(stringType: DbStringType, wrap: boolean = false): void {
    const size = this.memBuffer.length;
    if (size > 0) {
      const newSize = this.totalSize + size;
      if(this.fixedStr && newSize > this.fixedStr) {
        const buffer = new Uint8Array(this.memBuffer.slice(0, this.fixedStr - this.totalSize));
        this.context.currentBlock!.objList.push(buffer);
        this.context.currentBlock!.size += buffer.length;
        this.totalSize = this.fixedStr;
      } else {
        const buffer = new Uint8Array(this.memBuffer);
        this.context.currentBlock!.objList.push(buffer);
        this.context.currentBlock!.size += size;
        this.totalSize += size;
      }
      this.memBuffer.length = 0;
    }
  }

  /** Whether `ix` lies inside a `[command]` of the string, after its opening and before the end of its closing bracket */
  private static insideCommand(str: string, ix: number): boolean {
    return ix > 0 && str.lastIndexOf('[', ix - 1) > str.lastIndexOf(']', ix - 1);
  }

  /**
   * Replaces the dictionary entries in a string by their commands, in the order the string type asks for. An entry may
   * hold whole commands (`[82] `), but none starts or ends inside one: a label or a value in there is not text.
   */
  public static applyDictionaries(str: string, stringType: DbStringType): string {
    const entries = stringType.dictionaryLookup;
    const command = (id: number) => `[${id.toString(16).toUpperCase()}]`;
    const wordStart = (at: number) => !stringType.dictionaryWordStart || at === 0 || !/[A-Za-z]/.test(str[at - 1]);
    const fits = (at: number, text: string) => wordStart(at) && !this.insideCommand(str, at) && !this.insideCommand(str, at + text.length);

    if (stringType.dictionaryOrder === 'leftToRight') {
      let out = '';
      for (let x = 0; x < str.length;) {
        const entry = entries.find(e => str.startsWith(e.text, x) && fits(x, e.text));
        if (entry) {
          out += command(entry.id);
          x += entry.text.length;
          continue;
        }
        const end = str[x] === '[' ? str.indexOf(']', x) + 1 : 0;
        const next = end || x + 1;
        out += str.substring(x, next);
        x = next;
      }
      return out;
    }

    for (const { text, id } of entries) {
      let index = 0;
      while ((index = str.indexOf(text, index)) >= 0) {
        if (!fits(index, text)) { index++; continue; }
        str = str.substring(0, index) + command(id) + str.substring(index + text.length);
        index = 0;
      }
    }
    return str;
  }

  private processString(str: string, typeChar: string, isRaw: boolean): void {
    const stringType = this.stringCharLookup[typeChar];
    let currentLayer = stringType.layers[0];

    //const charMap = stringType.characterMap;
    //const shift = this.getShiftUp(stringType.shiftType);
    let lastCmd: DbStringCommand | null = null;
    let openEnd = false;

    const block = this.context.currentBlock!;
    const objStart = block.objList.length, sizeStart = block.size;

    // A raw string (type marked `!`, such as a dictionary's own entries on ROM) is written as it is; any other
    // string has every dictionary entry it contains replaced by the entry's command.
    if (!isRaw) str = StringProcessor.applyDictionaries(str, stringType);


    // the characters that a modifier byte makes: result -> the base character and the byte that follows it
    const modified = new Map<string, { base: string; byte: number }>();
    for (const [byte, pairs] of Object.entries(stringType.modifiers ?? {})) for (const [base, result] of Object.entries(pairs)) if (!modified.has(result)) modified.set(result, { base, byte: Number(byte) });
    // Process string layers: the current layer when it has the character, else the first that has it (layerFor)
    const writeChar = (c: string): boolean => {
      const layer = layerFor(stringType, currentLayer, c);
      if (!layer) return false;
      const i = layer.map.indexOf(c);
      if (i < 0) return false;
      //Toggle layers if they are not active
      if (layer.on !== undefined && currentLayer !== layer) {
        this.memBuffer.push(layer.on);
        currentLayer = layer;
      }
      let value = i + (layer.base ?? 0);
      if (typeof layer.shiftBit === 'number') {
        const shiftBit = 1 << layer.shiftBit;
        const lowerFlag = shiftBit - 1;
        const upperFlag = ~lowerFlag;
        value = ((value & upperFlag) << 1) | (value & lowerFlag);
      }
      this.memBuffer.push(value);
      return true;
    };

    for (let x = 0; x < str.length; x++) {
      const c = str[x];
      if (c === '[') {
        const endIx = str.indexOf(']', x + 1);
        const splitChars = [':', ',', ' '];

        const parts = str.substring(x + 1, endIx)
          .split(new RegExp(`[${splitChars.join('')}]`))
          .filter(p => p.length > 0);

        x = endIx;

        // [>]: the string runs on into the next one, so no terminator is written; only as its last token
        if (parts.length === 1 && parts[0] === '>') {
          if (endIx !== str.length - 1) throw new Error(`String open end [>] must be the last token: ${str}`);
          openEnd = true;
          continue;
        }

        // A layer switch the reader kept ([--:n]): one the writer would not make before the next character
        if (parts[0] === '--') {
          const layer = parts.length === 2 && /^\d+$/.test(parts[1]) ? stringType.layers[Number(parts[1])] : undefined;
          if (parts.length === 1) continue; // [--] is a switch the writer makes again by itself
          if (layer?.on === undefined) throw new Error(`String layer switch [${parts.join(':')}]: ${stringType.name} has no layer ${parts[1]} with 'on'`);
          this.memBuffer.push(layer.on);
          currentLayer = layer;
          lastCmd = null;
          continue;
        }

        // Marker
        if (parts.length === 0) {
          this.flushBuffer(stringType, true);
          this.context.currentBlock!.objList.push({
            offset: this.context.currentBlock!.size
          } as StringMarker);
          continue;
        }

        const use = stringType.resolveCommand(parts);
        if (use) {
          const cmd = lastCmd = use.command;
          this.memBuffer.push(cmd.id);
          this.processStringCommand(cmd, stringType, [cmd.name, ...use.operands]);
          continue;
        }

        //Direct values for dictionary commands etc
        if(parts.length === 1 && this.testRegex.test(parts[0])) {
          const value = parseInt(parts[0], 16);
          if(value < 0x100) this.memBuffer.push(value);
          else this.memBuffer.push((value >> 8) & 0xFF, value & 0xFF);
          continue;
        }
      }

      lastCmd = null;

      // A character of a layer; else one that a modifier byte makes of another (robotrek JP: か + 0x82 = が); else an error:
      // a character the type cannot write must not vanish from the build (robotrek-R6)
      if (writeChar(c)) continue;
      const made = modified.get(c);
      if (made && writeChar(made.base)) { this.memBuffer.push(made.byte); continue; }
      throw new Error(`String of ${stringType.name}: '${c}' is in no layer of the type, and no modifier makes it: ${str}`);
    }

    if(this.fixedStr) {
      let count = this.fixedStr - this.totalSize;
      while(count--) this.memBuffer.push(stringType.terminator ?? 0);
    } else if (!openEnd && stringType.terminator !== undefined && (lastCmd === null || !lastCmd.halt)) {
      this.memBuffer.push(stringType.terminator);
    }

    this.flushBuffer(stringType, true);
    if (stringType.compression) this.packString(stringType, objStart, sizeStart);
  }

  /** A string type with `compression`: the plain bytes of the string just written, packed by its codec. */
  private packString(stringType: DbStringType, objStart: number, sizeStart: number): void {
    const block = this.context.currentBlock!;
    const pieces = block.objList.slice(objStart);
    if (pieces.some(piece => !(piece instanceof Uint8Array))) {
      throw new Error(`String of ${stringType.name} in ${block.label ?? 'a block'}: a packed string holds bytes only, no pointer or marker`);
    }
    const plain = new Uint8Array(pieces.reduce((n, piece) => n + (piece as Uint8Array).length, 0));
    let at = 0;
    for (const piece of pieces as Uint8Array[]) { plain.set(piece, at); at += piece.length; }
    const packed = resolveCompression(stringType.compression, undefined, this.root.codecs)!.compact(plain);
    block.objList.splice(objStart, pieces.length, Uint8Array.from(packed));
    block.size = sizeStart + packed.length;
  }

  private processStringCommand(cmd: DbStringCommand, stringType: DbStringType, parts: string[]): void {
    const hasPointer = cmd.types.includes(MemberType.Address) || cmd.types.includes(MemberType.Offset);
    // if (hasPointer) {
    //   this.flushBuffer(stringType, true);
    // }

    const types = cmd.operandTypes((ix) => parseInt(parts[ix + 1], 16));
    // the count is an operand of its own, so a list that was edited without it would give a broken string
    if (cmd.counted && !types.includes(MemberType.Binary) && types.length !== parts.length - 1)
      throw new Error(`String command [${parts[0]}:${parts.slice(1).join(',')}]: its count asks for ${types.length} operands, not ${parts.length - 1}`);
    for (let y = 0, pix = 1; y < types.length; y++, pix++) {
      switch (types[y]) {
        case MemberType.Byte:
          this.memBuffer.push(parseInt(parts[pix], 16));
          break;

        case MemberType.Word:
          const us = parseInt(parts[pix], 16);
          this.memBuffer.push(us & 0xFF);
          this.memBuffer.push((us >> 8) & 0xFF);
          break;

        case MemberType.Binary:
          while (pix < parts.length) {
            const ch = parseInt(parts[pix], 16);
            this.memBuffer.push(ch);
            pix++;
          }
          if (cmd.delimiter !== undefined) {
            this.memBuffer.push(cmd.delimiter);
          }
          break;

        case MemberType.Offset:
        case MemberType.Address:
          this.flushBuffer(stringType, true);
          // Have to keep these for later since we don't have lookups yet
          //this.flushBuffer(stringType, false);
          this.context.currentBlock!.objList.push(parts[pix]);
          this.context.currentBlock!.size += types[y] === MemberType.Offset ? 2 : 3;
          break;
      }
    }

    // if (hasPointer) {
    //   this.flushBuffer(stringType, false);
    // }
  }
}
