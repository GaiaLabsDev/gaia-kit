import { progress, warn } from '../../utils/log';
import { Registers } from '../../assembly';
import { Op } from '../../types/assembly';
import { RomDataReader } from './reader';
import { OverrideProbe, ProcessorStateManager } from './processor';
import { ReferenceManager } from './references';
import { StringReader } from './strings';
import { AsmReader } from './asm';
import { TypeParser } from './parser';
import { 
  Address, 
  LocationWrapper, 
  StructDef, 
  BlockReaderConstants,
  RomProcessingConstants,
  TableEntry,
  BinType,
  AsmBlock,
  StatusFlags,
  getListDelimiter,
  DirectByte,
  FieldAddress,
  Word,
  Byte,
  TypedNumber,
} from '../../types';
import type { StringWrapper } from '../../types';

/** Constants known in A, X and Y, the width in bytes of A (M) and of X/Y (XW), and the offset of X/Y from the base of a slot (XD, YD) */
interface DirectRegs { A?: number; X?: number; Y?: number; M?: number; XW?: number; XD?: number; YD?: number }
/** A push: the value when known, its size in bytes (undefined: not known), and the slot offset of a pushed X or Y */
interface DirectStackEntry { value?: number; size?: number; slot?: number }
interface DirectState { direct?: number; regs: DirectRegs; stack: DirectStackEntry[] }
import type { DbRoot } from '../../database';
import { ChunkFile, ChunkFileUtils } from '../../types/files';
import { indexOfAny } from '../../utils';
import { TransformProcessor } from './transforms';
import { RecordTracking, type RecordRegs } from './records';

/**
 * Central class for reading and analyzing ROM blocks
 * Converted from GaiaLib/Rom/Extraction/BlockReader.cs
 */
export class BlockReader {
  // Constants
  private static readonly REF_SEARCH_MAX_RANGE = 0x1A0;
  private static readonly BANK_MASK_CHECK = 0x40;
  private static readonly BYTE_DELIMITER_THRESHOLD = 0x100;
  private static readonly BANK_HIGH_MEMORY_1 = 0x7E;
  private static readonly BANK_HIGH_MEMORY_2 = 0x7F;
  private static readonly POINTER_CHARACTERS = ['&', '@'];

  // Location regex pattern: _([A-Fa-f0-9]{6})
  private static readonly LOCATION_REGEX = /_([A-Fa-f0-9]{6})/;

  // Core Dependencies
  public readonly _root: DbRoot;
  public readonly _stringReader: StringReader;
  public readonly _asmReader: AsmReader;
  public _typeParser: TypeParser;
  public _romDataReader: RomDataReader;
  public readonly _stateManager: ProcessorStateManager;
  public _referenceManager: ReferenceManager;
  public _transformProcessor: TransformProcessor;

  // Current Processing State (Database)
  //public _currentBlock!: DbBlock;
  //public _currentPart: DbPart | null = null;
  public _partEnd: number = 0;
  /** D register in the routine being read; undefined: not known, or direct page names are off for the part */
  public _direct?: number;
  /** What the routine pushed: the value when known, and its size in bytes (undefined: not known) */
  private _directStack: DirectStackEntry[] = [];
  /** D set by overrides.json (`D`): file offset -> value, winning over the state that reaches it */
  public _directOverrides = new Map<number, number>();
  /** State carried by forward branches to their target (file offset) */
  private _directPending = new Map<number, DirectState>();
  /** The instruction before ended the flow (BRA, JMP, RTS...): only branches reach the next one */
  private _directFlowEnds = false;
  /** The flow ended with BRA or BRL: a label right after it that no forward branch reaches is a loop head of the routine */
  private _directFlowBra = false;
  /** Loop heads after BRA/BRL that kept the D from before the branch (file offset -> D), checked by the branches back */
  private _directKept = new Map<number, number | undefined>();
  /** What `trackDirect` knows of A, X and Y (see DirectRegs) */
  private _regs: DirectRegs = {};
  
  // ChunkFile Processing State
  public _currentChunk: ChunkFile | null = null;
  public _currentAsmBlock: AsmBlock | null = null;
  /** Where the routine that trackDirect follows starts: a branch back before it is no loop */
  private _directStart = 0;
  /** The registers each instruction of the routine was read with: a branch back (a loop) keeps what its turns leave the same */
  private _directSeen = new Map<number, DirectRegs>();
  /** What `trackRecords` knows: the record each register points at */
  private _records: RecordRegs = {};
  /** Records carried by forward branches to their target (file offset) */
  private _recordPending = new Map<number, RecordRegs>();
  /** The instruction before ended the flow: only branches reach the next one */
  private _recordFlowEnds = false;
  /** records.json `longPointers`: setter routine location -> pointer and record (built on first use) */
  private _longSetters?: Map<number, { address: number; record: string }>;
  /** The operand of the instruction before when it was `LDA #imm` (a store to a long pointer's low byte names it) */
  private _lastImmA?: { operands: unknown[]; value: number };
  /** The operand of the last `LDY #imm`, while Y holds it (a `[dp], Y` read of a record names it) */
  private _immY?: { operands: unknown[]; value: number };
  /** overrides.json `recordX` / `recordY`: file offset -> the record the register points at there */
  public _recordOverrides = new Map<number, RecordRegs>();
  /** RAM address (as mnemonics.json keys it) -> the record whose address it holds (records.json `pointers`) */
  private _recordPointers = new Map<number, string>();
  /** Jump targets made labels inside their routine (AddressingModeHandler.markInsideJump); re-read if they turn out to be routines */
  public _insideJumps = new Set<number>();
  /** Targets of member types that declare `target` (TypeParser.parseModuleMember); re-read if they lie inside Binary read before */
  public _memberTargets = new Set<number>();
  public _enrichedChunks: ChunkFile[] = [];
  /** Locations that types.json or overrides.json type: read as typed also inside Binary (config.binaryCallTargets) */
  public _declaredStructs = new Set<number>();
  /** Tables of JMP/JSR (abs,X) that no type declares, warned once each */
  private _untypedJumpTables = new Set<number>();

  constructor(romData: Uint8Array, root: DbRoot) {
    this._root = root;
    this._romDataReader = new RomDataReader(romData);
    this._stateManager = new ProcessorStateManager();
    this._referenceManager = new ReferenceManager(root);
    this._transformProcessor = new TransformProcessor(this);

    this._stringReader = new StringReader(this as any);
    this._asmReader = new AsmReader(this as any);
    this._typeParser = new TypeParser(this as any);
  }

  /**
   * Processes predefined overrides for registers and bank notes
   */
  private initializeOverrides(): void {
    for (const [location, overrides] of Object.entries(this._root.overrides)) {
      for (const [register, value] of Object.entries(overrides)) {
        switch (register) {
          case 'M':
            this._stateManager.overrideFlag(parseInt(location), StatusFlags.AccumulatorMode, value === 1);
            break;
          case 'X':
            this._stateManager.overrideFlag(parseInt(location), StatusFlags.IndexMode, value === 1);
            break;
          case 'B':
            this._stateManager.get('dataBank').set(parseInt(location), value);
            this._stateManager.bankOverrides.set(parseInt(location), value);
            break;
          case 'D':
            this._directOverrides.set(parseInt(location), value);
            break;
          case 'recordX': case 'recordY': {
            if (this._root.records?.[value] === undefined) throw new Error(`overrides.json ${location}: '${register}' names '${value}', which is not a record of records.json`);
            const at = parseInt(location);
            this._recordOverrides.set(at, { ...this._recordOverrides.get(at), [register === 'recordX' ? 'X' : 'Y']: value });
            break;
          }
          case 'type':
            this._referenceManager.tryAddStruct(parseInt(location), value);
            this._declaredStructs.add(parseInt(location));
            break;
          case 'name':
            this._referenceManager.tryAddName(parseInt(location), value);
            break;
        }
      }
    }
    for (const [location, value] of Object.entries(this._root.names)) {
      this._referenceManager.tryAddName(parseInt(location), value);
    }
    for (const [location, value] of Object.entries(this._root.types)) {
      this._referenceManager.tryAddStruct(parseInt(location), value);
      this._declaredStructs.add(parseInt(location));
    }
  }

  /**
   * Processes predefined file references
   */
  // private initializeFileReferences(): void {
  //   for (const file of this._root.files) {
  //     this._referenceManager.tryAddName(file.start, file.name);
  //   }
  // }

  /**
   * Resolves mnemonic for a given address
   */
  public resolveMnemonic(addr: Address, emitAll: boolean): void {
    if (addr.isNull) return;   // a null pointer prints as its number, and needs no define
    let offset = 0;
    const isWram = addr.bank === 0x7E || addr.bank === 0x7F;

    if (isWram) {
      if (!addr.isShort && !emitAll) return;
      offset = addr.toInt();
    }
    else if (!addr.isCodeBank || addr.offset >= 0x8000) return;
    // A long address into the low area of a code bank other than $00/$80 (e.g. LDA $1E0000,X) is a table base reached with
    // a large index, not the RAM/register the name stands for; its define would also clash with the $00 one
    else if (!addr.isShort && (addr.bank & 0x7F) !== 0) return;
    else if (addr.isShort && !emitAll) return;
    else offset = addr.offset;
    
    let label = this._root.mnemonics[offset];
    if (!label) return;

    const ix = indexOfAny(label, RomProcessingConstants.OPERATORS);
    if (ix >= 0) {
      let opnd = parseInt(label.substring(ix + 1), 16);
      if(label[ix] === '-')
        opnd = -opnd;
      
      offset -= opnd;

      label = label.substring(0, ix);
    }

    if (isWram && addr.isShort) {
      this._currentChunk!.mnemonics[`S_${label}`] = (offset & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
      return;
    }

    if (!isWram && !addr.isShort) {
      this._currentChunk!.mnemonics[`L_${label}`] = (addr.bank << 16 | offset).toString(16).toUpperCase().padStart(6, '0');
      return;
    }

    this._currentChunk!.mnemonics[label] = offset.toString(16).toUpperCase().padStart(offset <= 0xFFFF ? 4 : 6, '0');
  }

  /**
   * Resolves name for a location (delegated to ReferenceManager)
   */
  // public resolveName(location: number, type: AddressType, isBranch: boolean): string {
  //   return this._referenceManager.resolveName(location, type, isBranch);
  // }

  /**
   * Resolves include for a location
   */
  public resolveInclude(loc: number, isBranch: boolean): void {
    const rewrite = this._currentChunk?.compressed ? undefined : this._root.rewrites[loc];
    const adjLoc = rewrite ?? loc;

    const [outside, foundBlock, foundPart] = ChunkFileUtils.isOutsideWithPart(this._enrichedChunks, this._currentChunk!, adjLoc);
    
    if (foundPart && rewrite) {
      const name = BlockReaderConstants.POINTER_CHARACTERS.includes(foundPart.structName![0]) ? foundPart.structName!.substring(1) : foundPart.structName!;
      if (this._root.stringTypes[name]) {
        this._referenceManager.markerTable.set(loc, loc - rewrite);
        this._referenceManager.markerTable.set(rewrite, loc - rewrite);
      }
    }

    if (outside && foundBlock && foundPart) {
      //if(foundBlock.location === loc) return; //Defer to direct file references
      //if(foundBlock.parts?.length === 1 && foundBlock.location === loc) return;
      this._currentAsmBlock!.includes!.add({block: foundBlock, part: foundPart});
    } else if (isBranch && !this._referenceManager.tryGetName(adjLoc).found) {
      // Not found in the name table (checked above), so this is a plain registration of `{prefix}loc_{adjLoc}`
      this._referenceManager.createBranchLabel(adjLoc);
    }
  }

  /**
   * Notes a type at a location and manages chunk references
   */
  /**
   * The table of a `JMP (abs,X)` or `JSR (abs,X)` at `at`: when no type declares it, warns once. The extractor reads it as
   * a list of code pointers up to the next label, also over the code or data after the table (mariokart-F4).
   */
  public noteJumpTable(loc: number, at: number, mnemonic: string): void {
    if (this._untypedJumpTables.has(loc)) return;
    const declared = this._referenceManager.tryGetStruct(loc);
    if (declared.found && !declared.isSoft) return;
    this._untypedJumpTables.add(loc);
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
    warn(`Warning: ${mnemonic} (abs,X) at ${hex(at)} reads a table at ${hex(loc)} that no type declares: a list of code pointers is read up to the next label; give it its type and end (a part "&Code", or types.json)`);
  }

  public noteType(loc: number, type: string, silent: boolean = false, reg?: Registers): string {
    const typeName = RomProcessingConstants.stripMarkers(type);
    //const isSoft = type[0] === '~';
    //const isRaw = type[type.length - 1] === '!';
    if(!this._referenceManager.tryAddStruct(loc, type) && typeName.name === 'Branch') return this._referenceManager.tryGetName(loc).referenceName ?? '';
    //if(!oldStruct || oldStruct === 'Branch') this._referenceManager.structTable.set(loc, type);

    const nameResult = this._referenceManager.tryGetName(loc);
    let name: string;
    
    if (!nameResult.found || nameResult.isSoft) {
      name = this._referenceManager.createTypeName(type, loc);
      this._referenceManager.tryAddName(loc, `${typeName.isSoft ? "~" : ""}${name}`);
    } else {
      name = nameResult.referenceName!;
    }

    if (!silent && type === BlockReaderConstants.CODE_TYPE && reg) {
      this.updateRegisterState(loc, reg);
    }

    return name;
  }

  private static readonly _entryReported = new Set<number>();

  /**
   * Whether the code from `loc` on reads differently with other flags: an immediate operand of their size comes before
   * the code sets them or ends. Follows no branch or call; what those reach is compared where they reach it.
   */
  private sizeMatters(loc: number, flags: number, differ: number): boolean {
    const rom = this._romDataReader.romData;
    for (let at = loc, open = differ; at < rom.length;) {
      const code = rom[at];
      if (code === 0xC2 || code === 0xE2) {         // REP, SEP
        open &= ~rom[at + 1];
        if (!open) return false;
        flags = code === 0xE2 ? flags | rom[at + 1] : flags & ~rom[at + 1];
        at += 2;
        continue;
      }
      // the code ends: BRK, COP, RTI, RTS, RTL, BRA, BRL, JMP, JML; or PLP brings back another state
      if ([0x00, 0x02, 0x40, 0x60, 0x6B, 0x80, 0x82, 0x4C, 0x5C, 0x6C, 0x7C, 0xDC, 0x28].includes(code)) return false;
      const op = this._root.opCodes[code];
      if (!op) return true;
      if (op.mode === 'Immediate') {
        const flag = (code & 0x1F) === 0x09 ? StatusFlags.AccumulatorMode : StatusFlags.IndexMode;
        if (open & flag) return true;
        at += flags & flag ? 2 : 3;
      } else at += this._root.addrLookup[op.mode].size;
    }
    return false;
  }

  /**
   * A routine or label is reached with another M or X than the one it is read with (the first way in decides). Warns
   * once per location, unless an override there settles it or the code reads the same either way. Mostly a sign of a misread: a caller or the routine is read
   * with the wrong state, or a callee before it returns in another state (an override after the call settles that).
   */
  private reportEntryDisagreement(loc: number, stored: number, other: number): void {
    const mask = StatusFlags.AccumulatorMode | StatusFlags.IndexMode;
    const differ = (stored ^ other) & mask;
    if (!differ) return;
    const o = this._stateManager.flagOverrides.get(loc);
    if (o) {
      // the override settles it: for the diagnostic, its keys are needed here (without it this would warn)
      const probe = this._stateManager.probe;
      if (probe && this.sizeMatters(loc, stored, differ)) {
        const keys = ([['M', StatusFlags.AccumulatorMode], ['X', StatusFlags.IndexMode]] as const).filter(([, bit]) => o.mask & bit);
        const named = keys.filter(([, bit]) => differ & bit);
        for (const [key, bit] of named.length ? named : keys) probe.note(loc, key, other & bit, o.value & bit, true);
      }
      return;
    }
    if (BlockReader._entryReported.has(loc)) return;
    if (!this.sizeMatters(loc, stored, differ)) return;
    BlockReader._entryReported.add(loc);
    const f = (p: number) => `M=${p & StatusFlags.AccumulatorMode ? 1 : 0} X=${p & StatusFlags.IndexMode ? 1 : 0}`;
    const from = this._romDataReader.position.toString(16).toUpperCase().padStart(6, '0');
    warn(`Warning: ${loc.toString(16).toUpperCase().padStart(6, '0')} is read with ${f(stored)}, but the reference near ${from} reaches it with ${f(other)}`);
  }

  public updateRegisterState(loc: number, reg: Registers): void {
    for (const [key, value] of Object.entries(reg.value)) {
      if (value === undefined || value === null) continue;
      const bucket = this._stateManager.get(key);
      if (!bucket.tryAdd(loc, value) && key === 'statusFlags') this.reportEntryDisagreement(loc, bucket.get(loc)!, value);
      // the diagnostic: the bank a reference would have stored where a B override keeps it out (the first one wins, as without it)
      else if (key === 'dataBank' && this._stateManager.probe && this._stateManager.bankOverrides.has(loc) && !this._stateManager.bankBlocked.has(loc)) this._stateManager.bankBlocked.set(loc, value);
    }
    // if (reg.accumulatorFlag !== undefined) {
    //   this._stateManager.tryAddAccumulatorFlag(loc, reg.accumulatorFlag);
    // }
    // if (reg.indexFlag !== undefined) {
    //   this._stateManager.tryAddIndexFlag(loc, reg.indexFlag);
    // }
    if (reg.stack.location > 0) {
      this._stateManager.tryAddStackPosition(loc, reg.stack.location);
    }
  }

  /**
   * Checks if a delimiter has been reached
   */
  public delimiterReached(delimiter?: number): boolean {
    if (delimiter === undefined) {
      return false;
    }

    if (delimiter >= BlockReaderConstants.BYTE_DELIMITER_THRESHOLD) {
      if (this._romDataReader.peekShort() === (delimiter & 0xFFFF)) {
        this._romDataReader.position += 2;
        return true;
      }
    } else if (this._romDataReader.peekByte() === delimiter) {
      this._romDataReader.position++;
      return true;
    }

    return false;
  }

  /**
   * Checks if processing of the current part can continue
   */
  public partCanContinue(): boolean {
    return this._romDataReader.position < this._partEnd && 
           !this._referenceManager.containsStruct(this._romDataReader.position);
  }

  /**
   * Turns on the override diagnostic (OverrideProbe) for the next analyzeAndResolve: what the state of each entry of
   * overrides.json was before the entry applied, on every read. The extraction stays the same.
   */
  public probeOverrides(): OverrideProbe {
    return this._stateManager.probe = new OverrideProbe();
  }

  public analyzeAndResolve(): ChunkFile[] {
    progress('analyzeAndResolve started');
    this.initializeOverrides();
    //this.initializeFileReferences();
    this.createChunkFilesFromDatabase();
    this.initializeBlocksAndParts();
    this.analyzeChunkFiles();
    this.resolveReferences();
    progress('analyzeAndResolve complete');
    
    return this._enrichedChunks;
  }

  /**
   * Analyzes all blocks in the ROM
   */
  // private analyzeBlocks(): void {
  //   this.initializeBlocksAndParts();

  //   for (const chunk of this._enrichedChunks) {
  //     this._currentChunk = chunk;
  //     for (const part of chunk.parts || []) {
  //       this.processPart(part);
  //     }
  //   }
  // }

  /**
   * Initializes blocks and parts with base references
   */
  private initializeBlocksAndParts(): void {
    progress('initializeBlocksAndParts');
    for (const block of this._enrichedChunks) {
      this._referenceManager.fileTable.set(block.location, block.name);
      for (const part of block.parts || []) {
        if(part.structName) {
          this._referenceManager.tryAddStruct(part.location, part.structName);
        }
        if(part.label) {
          this._referenceManager.tryAddName(part.location, part.label);
        }
      }
      this._referenceManager.tryAddName(block.location, block.name);
    }
  }

  /**
   * Processes a single part
   */
  public processPart(part: AsmBlock): void {
    this._currentAsmBlock = part;
    this._romDataReader.position = part.location;
    this._partEnd = part.location + part.size;

    const base = RomProcessingConstants.stripMarkers(part.structName || BlockReaderConstants.CODE_TYPE);
    let currentStruct = base;
    // config.binaryCallTargets: how far a call target found inside a Binary part is read as code
    const binaryCalls = base.name === 'Binary' ? this._root.config.binaryCallTargets ?? 'decode' : 'decode';
    // the entry before was code, so a soft label (after an RTS or a JMP) goes on as code
    let inCode = false;

    const chunks: TableEntry[] = [];
    const reg = new Registers(this._root.config.memoryMode); //platform.createRegisters()
    const bank : number | undefined = undefined;
    let last: TableEntry | null = null;

    while (this._romDataReader.position < this._partEnd) {
      this.hydrateRegisters(reg);

      const structResult = this._referenceManager.tryGetStruct(this._romDataReader.position);
      if (structResult.found) {
        currentStruct = { raw: structResult.rawType!, name: structResult.chunkType!, isSoft: structResult.isSoft!, isRaw: structResult.isRaw! };
        //current = structResult.isSoft ? "~" + structResult.chunkType! : structResult.chunkType!;
        const isCode = currentStruct.name === BlockReaderConstants.CODE_TYPE || currentStruct.name === 'Branch';
        if (isCode && binaryCalls !== 'decode' && !this._declaredStructs.has(this._romDataReader.position)) {
          // "label": a call target inside Binary keeps its label and stays Binary; a soft one (after an RTS, a branch
          // target) is code only while the code before it goes on (a place that types.json or overrides.json types)
          if (!currentStruct.isSoft || !inCode) currentStruct = base;
        }
      } else if (last !== null && !this._root.stringTypes[currentStruct.name]) {
        this.processContinuousEntry(currentStruct.raw, reg, bank, last);
        continue;
      }

      if(!this._referenceManager.nameTable.has(this._romDataReader.position)) {
        const name = this._referenceManager.createTypeName(currentStruct.name, this._romDataReader.position);
        this._referenceManager.nameTable.set(this._romDataReader.position, name);
      }
      last = new TableEntry(this._romDataReader.position);
      chunks.push(last);
      this.processNewEntry(currentStruct.raw, reg, bank, last);
      inCode = currentStruct.name === BlockReaderConstants.CODE_TYPE;
    }

    part.objList = chunks;
  }

  /**
   * Processes a continuous entry (same type as previous)
   */
  private processContinuousEntry(current: string, reg: Registers, bank: number | undefined, last: TableEntry): void {
    let obj = this._typeParser.parseType(current, reg, 0, bank, false);
    if (!Array.isArray(last.object)) last.object = [last.object];
    (last.object as unknown[]).push(obj);
  }

  /**
   * Processes a new entry
   */
  private processNewEntry(current: string, reg: Registers, bank: number | undefined, last: TableEntry): void {
    let res = this._typeParser.parseType(current, reg, 0, bank);
    if (current.indexOf("[") !== -1 || (
      BlockReaderConstants.POINTER_CHARACTERS.includes(current[0]) 
      && !Array.isArray(res))
     ) res = [res];
    last.object = res;
  }

  /**
   * Creates ChunkFile objects from database structure
   */
  private createChunkFilesFromDatabase(): void {
    progress('createChunkFilesFromDatabase');
    // Clear any previous results
    this._enrichedChunks = [];
    // Convert DbFiles to binary ChunkFiles with rawData
    this.createChunkFilesFromDbFiles();
    // Convert DbBlocks to assembly ChunkFiles with parts
    this.createChunkFilesFromDbBlocks();
  }

  /**
   * Creates binary ChunkFiles from DbFiles (enriched with rawData)
   */
  private createChunkFilesFromDbFiles(): void {
    for (const dbFile of this._root.files) {
      const fileType = this._root.fileTypes[dbFile.type];
      const chunkFile = new ChunkFile(fileType, dbFile.name);
      chunkFile.enrichWithRawDataFromDbFile(dbFile, this._romDataReader.romData, this._root.compression, this._root.codecs);
      this._enrichedChunks.push(chunkFile);
    }
  }

  /**
   * Creates assembly ChunkFiles from DbBlocks (enriched with parts)
   */
  private createChunkFilesFromDbBlocks(): void {
    const fileType = Object.values(this._root.fileTypes).find(x => x.isBlock)!;
    for (const block of this._root.blocks) {
      const chunkFile = new ChunkFile(fileType, block.name);
      chunkFile.enrichWithAsmBlocksFromDbBlock(block, this._root.config.memoryMode, this._root.config.directPage);
      this._enrichedChunks.push(chunkFile);
    }
  }
  /**
   * A struct array is read in one pass, so a pointer to one of its records found after the record was read (a record
   * that points at itself or at a later record of the same array, or at its delimiter: an empty tail list) gets no
   * entry and no label. Reads such parts
   * again: a record start that a struct of the same type is now registered at becomes the start of a new entry.
   * Repeats while new references appear (a re-read registers the same pointers again, so it settles quickly).
   */
  private reprocessReferencedRecords(): void {
    const norm = (n: string) => n.replaceAll('-', '_').replaceAll(' ', '_').toLowerCase();

    for (let pass = 0; pass < 8; pass++) {
      const keys = [...this._referenceManager.structTable.keys()].sort((a, b) => a - b);
      const firstAtOrAfter = (loc: number) => {
        let lo = 0, hi = keys.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < loc) lo = mid + 1; else hi = mid; }
        return lo;
      };

      let changed = 0;
      for (const chunkFile of this._enrichedChunks) {
        if (!chunkFile.parts?.length || chunkFile.compressed) continue;
        for (const part of chunkFile.parts) {
          const entryStarts = new Set<number>();
          const recordTypes = new Map<number, string>();
          // a string type read before the pointers to its strings were seen: a string referenced from inside one
          const stringTypes = new Set<string>();
          for (const entry of part.objList) {
            if (!(entry instanceof TableEntry)) continue;
            entryStarts.add(entry.location);
            for (const o of Array.isArray(entry.object) ? entry.object : [entry.object]) {
              const s = o as { string?: unknown; type?: { name?: string } };
              if (s && typeof s === 'object' && typeof s.string === 'string' && s.type?.name) stringTypes.add(norm(s.type.name));
            }
            const visit = (o: unknown) => {
              if (Array.isArray(o)) {
                const end = getListDelimiter(o);
                if (end) recordTypes.set(end.location, norm(end.type));
                for (const x of o) visit(x);
                return;
              }
              const def = o as StructDef;
              if (def && typeof def === 'object' && typeof def.location === 'number' && Array.isArray(def.parts) && typeof def.name === 'string') {
                // a subtype picked by a leading discriminator starts at that discriminator: the record's location is
                // after it (the parser hides the value)
                const sub = this._root.structs[norm(def.name)];
                const parent = sub?.parent ? this._root.structs[norm(sub.parent)] : undefined;
                const hidden = parent?.discriminator === 0 && sub!.discriminator !== undefined
                  && (sub!.discriminatorLogic ?? parent.discriminatorLogic ?? '=') === '='
                  ? ((sub!.discriminatorSize ?? parent.discriminatorSize ?? 1) > 1 || sub!.discriminator >= 256 ? 2 : 1) : 0;
                recordTypes.set(def.location - hidden, norm(def.name));
              }
            };
            if (Array.isArray(entry.object)) visit(entry.object);
          }
          const end = part.location + part.size;
          // a jump target read as a label inside its routine that a JSL, a pointer or a handler address read later made a routine
          let routine = false;
          if (this._insideJumps.size) for (let i = firstAtOrAfter(part.location + 1); i < keys.length && keys[i] < end; i++) {
            const loc = keys[i];
            if (!this._insideJumps.has(loc) || entryStarts.has(loc)) continue;
            const registered = this._referenceManager.tryGetStruct(loc);
            if (!registered.isSoft && registered.chunkType !== 'Branch') { routine = true; break; }
          }
          // a member type's target that lies inside Binary read before the member was (a target before its pointer)
          let lateTarget = false;
          // config.binaryCallTargets: a call or branch target found after a Binary part was read lies inside one of its
          // Binary entries without a label; the part is read again so that the target starts an entry
          const binaryCalls = RomProcessingConstants.stripMarkers(part.structName || BlockReaderConstants.CODE_TYPE).name === 'Binary'
            && (this._root.config.binaryCallTargets ?? 'decode') !== 'decode';
          if (this._memberTargets.size || binaryCalls) for (const entry of part.objList) {
            if (!(entry instanceof TableEntry) || !(entry.object instanceof Uint8Array)) continue;
            const binaryEnd = entry.location + entry.object.length;
            for (let i = firstAtOrAfter(entry.location + 1); i < keys.length && keys[i] < binaryEnd; i++) {
              if (binaryCalls) { lateTarget = true; break; }
              if (!this._memberTargets.has(keys[i])) continue;
              const registered = this._referenceManager.tryGetStruct(keys[i]);
              if (!registered.isSoft && registered.chunkType !== 'Binary') { lateTarget = true; break; }
            }
            if (lateTarget) break;
          }
          if (!routine && !lateTarget && !recordTypes.size && !stringTypes.size) continue;

          let split = routine || lateTarget;
          for (let i = firstAtOrAfter(part.location + 1); i < keys.length && keys[i] < end; i++) {
            if (split) break;
            const loc = keys[i];
            if (entryStarts.has(loc)) continue;
            const registered = this._referenceManager.tryGetStruct(loc);
            if (stringTypes.size && !registered.isSoft && stringTypes.has(norm(registered.chunkType!))) { split = true; break; }
            const recordType = recordTypes.get(loc);
            if (recordType === undefined) continue;
            // a record of a polymorphic list is named by its subtype: a pointer typed with the parent matches it too
            const registeredType = norm(registered.chunkType!);
            const parentType = this._root.structs[recordType]?.parent;
            if (registered.isSoft || (registeredType !== recordType && (parentType === undefined || norm(parentType) !== registeredType))) continue;
            split = true;
            break;
          }
          if (!split) continue;

          this._currentChunk = chunkFile;
          this._romDataReader.offset = chunkFile.base;
          this._currentAsmBlock = part;
          this.processPart(part);
          changed++;
        }
      }
      if (!changed) break;
      progress(`Re-read ${changed} parts for records referenced from inside their array`);
    }
  }

  /**
   * Analyzes only assembly ChunkFiles (those with parts from DbBlocks)
   */
  private analyzeChunkFiles(): void {
    progress('analyzeChunkFiles');
    
    for (const chunkFile of this._enrichedChunks) {
      if(!chunkFile.parts?.length) continue;
      chunkFile.referenceManager = this._referenceManager;
      this._currentChunk = chunkFile;
      this._romDataReader.offset = chunkFile.base;
      for (const asmBlock of chunkFile.parts) {
        this._currentAsmBlock = asmBlock;
        this.processPart(asmBlock);
      }
    }

    this.reprocessReferencedRecords();

    const oldState = this._referenceManager;
    const oldReader = this._romDataReader;
    const oldTypeParser = this._typeParser;
    
    for (const chunkFile of this._enrichedChunks) {
      if(!chunkFile.struct || !chunkFile.compressed) continue;
      this._currentChunk = chunkFile;

      const asmBlock = new AsmBlock(chunkFile, 0, chunkFile.size, chunkFile.name, chunkFile.struct);
      chunkFile.parts = [asmBlock];
      this._currentAsmBlock = asmBlock;
      // Locations in this pass are 0-oriented to the file, so generated names would collide across files.
      // Prefix them with the file name; the root part (location 0) keeps the bare file name.
      this._referenceManager = chunkFile.referenceManager = new ReferenceManager(this._root, `${chunkFile.name}_`);
      this._referenceManager.tryAddName(asmBlock.location, chunkFile.name);
      this._romDataReader = new RomDataReader(chunkFile.rawData!, chunkFile.base);
      this._typeParser = new TypeParser(this);
      this.processPart(asmBlock);
    }

    this._referenceManager = oldState;
    this._romDataReader = oldReader;
    this._typeParser = oldTypeParser;
  }

  /**
   * Resolves references in assembly ChunkFiles only
   */
  private resolveReferences(): void {
    progress('resolveReferences');
    for (const chunkFile of this._enrichedChunks) {
      if(!chunkFile.parts?.length) continue;
      this._currentChunk = chunkFile;
      for (const asmBlock of chunkFile.parts) {
        this._currentAsmBlock = asmBlock;
        this.resolveObject(asmBlock.objList, false);
      }
    }
  }

  /**
   * Resolves a single object and its references
   */
  private resolveObject(obj: unknown, isBranch: boolean): void {
    if(obj === undefined || obj === null) return;

    if (typeof obj === 'string') {
      // String objects don't need resolution
      return;
    }

    if (Array.isArray(obj)) {
      for (const o of obj) {
        this.resolveObject(o, isBranch);
      }
      return;
    }

    if (obj instanceof DirectByte) {
      this.resolveDirect(obj);
      return;
    }

    if (obj instanceof FieldAddress) {
      this.resolveField(obj);
      return;
    }

    if (obj instanceof Address) {
      this.resolveMnemonic(obj, true);
      return;
    }

    if (typeof obj === 'number') {
      this.resolveInclude(obj, isBranch);
      return;
    }

    if (obj instanceof LocationWrapper) {
      this.resolveInclude(obj.location, isBranch);
      return;
    }

    if (obj instanceof TableEntry) {
      this.resolveObject(obj.object, isBranch);
      return;
    }

    if (obj instanceof Op) {
      this.resolveOperationObject(obj);
      return;
    }

    if (typeof obj === 'object') {
      if ('string' in obj && 'type' in obj) {
        // StringWrapper
        this._stringReader.resolveString(obj as StringWrapper, isBranch);
        return;
      }

      if ('name' in obj && 'parts' in obj) {
        // StructDef
        this.resolveObject((obj as StructDef).parts, isBranch);
        return;
      }
    }
  }

  /**
   * Resolves references in an operation object
   */
  private resolveOperationObject(op: Op): void {
    const branch = this.isBranchOperation(op);
    for (const opnd of op.operands) {
      this.resolveObject(opnd, branch);
    }
  }

  /**
   * Checks if an operation is a branch operation
   */
  private isBranchOperation(op: Op): boolean {
    return op.mode === 'PCRelative' ||
           op.mode === 'PCRelativeLong' ||
           op.mnem[0] === 'J';
  }

  /**
   * Starts a routine: D is the value set for the part (config.directPage, or `direct` of the block or part).
   * A, X and Y are not known, X and Y hold the base of a slot (offset 0, see `indexBase`), and the stack is empty.
   */
  public resetDirect(): void {
    this._direct = this._currentAsmBlock?.direct;
    this._directStack = [];
    this._regs = { XD: 0, YD: 0 };
    this._directPending = new Map();
    this._directFlowEnds = false;
    this._directFlowBra = false;
    this._directStart = this._romDataReader.position;
    this._directSeen = new Map();
    this._directKept = new Map();
  }

  /** The state that `trackDirect` follows, copied (for a branch target). */
  private directState(): DirectState {
    return { direct: this._direct, regs: { ...this._regs }, stack: this._directStack.map(e => ({ ...e })) };
  }

  /**
   * Called before each instruction is read. Where a forward branch or jump of the routine lands, the state it carried is
   * merged with the state of the instruction before (a value that differs becomes unknown); after `BRA`, `JMP`, `RTS` and the
   * like, only the branches reach the instruction, so their state is taken; with none, the instruction is reached from
   * elsewhere and starts like a routine (D of the part, A, X and Y not known, X and Y at the base of a slot). A `D` key
   * of overrides.json at the position then sets D, whatever reached it.
   */
  public enterInstruction(position: number): void {
    if (this._currentAsmBlock?.direct === undefined) return;
    const pending = this._directPending.get(position);
    this._directPending.delete(position);
    if (this._directFlowEnds) {
      this._directFlowEnds = false;
      if (pending) { this._direct = pending.direct; this._regs = pending.regs; this._directStack = pending.stack; }
      else {
        // reached from elsewhere (a call or a jump table): it starts like a routine, keeping only the widths; after BRA or
        // BRL, a label that is no routine entry (no hard Code there) is a loop head that only a later branch back reaches:
        // it keeps the D from before the branch (rs1-R30), and each branch back checks that it arrives with that D
        const entry = this._referenceManager?.tryGetStruct(position);
        const loopHead = this._directFlowBra && !(entry?.found && !entry.isSoft && entry.chunkType !== 'Branch');
        if (loopHead) this._directKept.set(position, this._direct);
        else this._direct = this._currentAsmBlock.direct;
        this._directStack = [];
        this._regs = { M: this._regs.M, XW: this._regs.XW, XD: 0, YD: 0 };
      }
    } else if (pending) this.mergeDirect(pending);
    // overrides.json: D is known here, whatever reaches the instruction
    const forced = this._directOverrides?.get(position);
    if (forced !== undefined) this._stateManager?.probe?.note(position, 'D', this._direct, forced);
    if (forced !== undefined) this._direct = forced;
    this._directSeen.set(position, { ...this._regs });
  }

  private mergeDirect(other: DirectState): void {
    if (this._direct !== other.direct) this._direct = undefined;
    const r = this._regs as Record<string, number | undefined>, o = other.regs as Record<string, number | undefined>;
    for (const k of new Set([...Object.keys(r), ...Object.keys(o)])) if (r[k] !== o[k]) r[k] = undefined;
    const same = this._directStack.length === other.stack.length && this._directStack.every((e, i) => JSON.stringify(e) === JSON.stringify(other.stack[i]));
    if (!same) this._directStack = [];
  }

  /**
   * What an indexed operand below `$100` reads through X (or Y): `exact` when the register holds a known constant (the
   * operand is then the address constant + nn), otherwise `slot`: the offset of the register from the base of the slot
   * it was loaded with (`INX`, `INY` move it). Undefined when neither is known (after a loop that moves it).
   */
  public indexBase(byY: boolean): { exact?: number; slot?: number } | undefined {
    const r = this._regs;
    const value = byY ? r.Y : r.X, slot = byY ? r.YD : r.XD;
    if (value !== undefined) return { exact: value };
    if (slot !== undefined) return { slot };
    return undefined;
  }

  /**
   * Follows D through one instruction. A, X and Y keep the 16-bit constants loaded into them (`LDA/LDX/LDY #imm`,
   * the transfers between them, `TDC`), and the stack keeps what is pushed (`PHA`, `PHX`, `PHY`, `PEA`, `PHD`, and the
   * one-byte `PHB`, `PHK`, `PHP`), so `TCD` and `PLD` give D its new value: `LDX #imm`, `PHX`, `PLD` as well as
   * `LDA #imm`, `TCD` or `PHD` ... `PLD`. The width of a push comes from `REP`/`SEP` or from the last immediate load.
   * X and Y also keep their offset from the base of a slot: a load of an unknown value (`LDX $1C`, `TAX` after `ADC`) is
   * taken as the base of a slot (offset 0), `INX`/`DEX` move it, a pull gives back the offset pushed. A branch back (a loop)
   * makes A, X, Y and their offsets unknown, and branches forward carry the state to their target (`enterInstruction`).
   * Anything else that writes a register makes it unknown; a pull that does not match the push makes D unknown.
   * Only for parts with direct page names.
   */
  public trackDirect(mnem: string, mode: string, operands: unknown[]): void {
    if (this._currentAsmBlock?.direct === undefined) return;
    const r = this._regs;
    const imm = mode === 'Immediate' ? operands[0] : undefined;
    const load = (reg: 'A' | 'X' | 'Y', width: 'M' | 'XW') => {
      if (imm instanceof Word) { r[reg] = imm.value; r[width] = 2; }
      else if (imm instanceof Byte) {
        r[width] = 1;
        // an 8-bit load replaces only the low byte; the high byte of A stays (B), X and Y have none
        r[reg] = reg === 'A' && r.A !== undefined ? (r.A & 0xff00) | imm.value : reg === 'A' ? undefined : imm.value;
      } else r[reg] = undefined;
    };
    // X or Y loaded: a constant is exact; an unknown value is the base of a slot; a label (a pointer to a table) is neither
    const loadIndex = (reg: 'X' | 'Y') => {
      load(reg, 'XW');
      const d = reg === 'X' ? 'XD' : 'YD';
      r[d] = r[reg] !== undefined || mode === 'Immediate' ? undefined : 0;
    };
    const copy = (to: 'X' | 'Y', from: 'A' | 'X' | 'Y') => {
      r[to] = r[from];
      const d = to === 'X' ? 'XD' : 'YD';
      r[d] = from === 'A' ? (r.A === undefined ? 0 : undefined) : r[from === 'X' ? 'XD' : 'YD'];
    };
    const step = (reg: 'X' | 'Y', by: number) => {
      const v = r[reg], d = reg === 'X' ? 'XD' : 'YD', dv = r[d];
      r[reg] = v === undefined ? undefined : (v + by) & (r.XW === 1 ? 0xff : 0xffff);
      r[d] = dv === undefined ? undefined : dv + by;
    };
    const push = (value: number | undefined, size: number | undefined, slot?: number) => this._directStack.push({ value, size, slot });
    const pushReg = (reg: 'A' | 'X' | 'Y', width: 'M' | 'XW') => {
      const size = r[width], value = r[reg];
      push(value === undefined ? undefined : size === 1 ? value & 0xff : value, size, reg === 'X' ? r.XD : reg === 'Y' ? r.YD : undefined);
    };
    const pullEntry = (size: number | undefined) => {
      const top = this._directStack.pop();
      // a width not known on one side (no REP/SEP or immediate load yet) still pulls the entry; its value only with the same width
      if (!top || top.size === undefined || size === undefined) return top;
      if (top.size === size) return top;
      this._directStack = [];  // the pushes and pulls no longer line up
      return undefined;
    };
    const pull = (size: number | undefined): number | undefined => {
      const top = pullEntry(size);
      return top && top.size !== undefined && top.size === size ? top.value : undefined;
    };
    const pullIndex = (reg: 'X' | 'Y') => {
      const top = pullEntry(r.XW);
      r[reg] = top && top.size !== undefined && top.size === r.XW ? top.value : undefined;
      r[reg === 'X' ? 'XD' : 'YD'] = top ? top.slot : undefined;
    };
    const target = operands[0] instanceof LocationWrapper ? operands[0].location : undefined;
    const here = this._romDataReader.position;
    switch (mnem) {
      case 'LDA': load('A', 'M'); break;
      case 'LDX': loadIndex('X'); break;
      case 'LDY': loadIndex('Y'); break;
      case 'TAX': copy('X', 'A'); break;
      case 'TAY': copy('Y', 'A'); break;
      case 'TXA': r.A = r.X; break;
      case 'TYA': r.A = r.Y; break;
      case 'TXY': copy('Y', 'X'); break;
      case 'TYX': copy('X', 'Y'); break;
      case 'TDC': r.A = this._direct; break;
      case 'TCD': this._direct = r.A; break;
      case 'REP': case 'SEP':
        if (imm instanceof Byte || imm instanceof Word) {
          const size = mnem === 'REP' ? 2 : 1;
          if (imm.value & 0x20) r.M = size;
          if (imm.value & 0x10) r.XW = size;
        }
        break;
      case 'PHA': pushReg('A', 'M'); break;
      case 'PHX': pushReg('X', 'XW'); break;
      case 'PHY': pushReg('Y', 'XW'); break;
      case 'PEA': push(operands[0] instanceof Address ? operands[0].offset : undefined, 2); break;
      case 'PEI': case 'PER': push(undefined, 2); break;
      case 'PHD': push(this._direct, 2); break;
      case 'PHB': case 'PHK': case 'PHP': push(undefined, 1); break;
      case 'PLD': this._direct = pull(2); break;
      case 'PLA': r.A = pull(r.M); break;
      case 'PLX': pullIndex('X'); break;
      case 'PLY': pullIndex('Y'); break;
      case 'PLB': case 'PLP': pull(1); break;
      case 'INX': step('X', 1); break;
      case 'DEX': step('X', -1); break;
      case 'INY': step('Y', 1); break;
      case 'DEY': step('Y', -1); break;
      case 'TSX': r.X = r.XD = undefined; break;
      case 'ADC': case 'SBC': case 'AND': case 'ORA': case 'EOR': case 'XBA': case 'TSC':
        r.A = undefined; break;
      case 'ASL': case 'LSR': case 'ROL': case 'ROR': case 'INC': case 'DEC':
        if (mode === 'Accumulator') r.A = undefined;
        break;
      case 'MVN': case 'MVP': r.A = r.X = r.Y = r.XD = r.YD = undefined; break;
      case 'JSR': case 'JSL':
        // the routine called may change A and the values in X and Y; it keeps X and Y at the slot they point at (the slot
        // of an object stays in X across its calls), and the stack is balanced when it returns
        // a register whose slot is not known is taken as the base of one, as a load of an unknown value is (a routine
        // such as ObjectSpawn gives back a slot in Y)
        r.A = r.X = r.Y = undefined; r.XD ??= 0; r.YD ??= 0; break;
      case 'BCC': case 'BCS': case 'BEQ': case 'BNE': case 'BMI': case 'BPL': case 'BVC': case 'BVS':
      case 'BRA': case 'BRL': case 'JMP':
        if (target !== undefined && target >= here) {
          // forward: the target starts with this state, merged with any other way in
          const pending = this._directPending.get(target);
          if (pending) { const save = this.directState(); this.mergeDirect(pending); this._directPending.set(target, this.directState()); this._direct = save.direct; this._regs = save.regs; this._directStack = save.stack; }
          else this._directPending.set(target, this.directState());
        } else if (target !== undefined && target >= this._directStart) {
          // back inside the routine: a loop; a register its turns change is not known after it (a branch to code before
          // the routine leaves it)
          if (this._directKept.has(target) && this._directKept.get(target) !== this._direct) {
            const hex = (v: number | undefined) => v === undefined ? 'unknown' : '$' + v.toString(16).toUpperCase().padStart(4, '0');
            warn(`Warning: ${target} keeps D ${hex(this._directKept.get(target))} from before the BRA above it, but the branch back at ${here} arrives with D ${hex(this._direct)}; give it a D override in overrides.json`);
          }
          const seen = this._directSeen.get(target);
          const rr = r as Record<string, number | undefined>;
          if (seen) { const o = seen as Record<string, number | undefined>; for (const k of ['A', 'X', 'Y', 'XD', 'YD']) if (rr[k] !== o[k]) rr[k] = undefined; }
          else r.A = r.X = r.Y = r.XD = r.YD = undefined;
        }
        if (mnem === 'BRA' || mnem === 'BRL' || mnem === 'JMP') this._directFlowEnds = true;
        this._directFlowBra = mnem === 'BRA' || mnem === 'BRL';
        break;
      case 'JML': case 'RTS': case 'RTL': case 'RTI':
        this._directFlowEnds = true; this._directFlowBra = false; break;
    }
  }

  /**
   * Called before each instruction is read (every part): where a forward branch lands, the records it carried are merged
   * with those of the instruction before (one that differs is not known); after `BRA`, `JMP`, `RTS` and the like only
   * the branches reach it, and with none nothing is known. overrides.json `recordX` / `recordY` then set the register.
   */
  public enterRecords(position: number): void {
    const pending = this._recordPending.get(position);
    this._recordPending.delete(position);
    if (this._recordFlowEnds) { this._recordFlowEnds = false; this._records = pending ?? {}; }
    else if (pending) this._records = RecordTracking.merge(this._records, pending);
    const forced = this._recordOverrides.get(position);
    if (forced && this._stateManager?.probe) for (const r of ['X', 'Y'] as const) if (forced[r] !== undefined) this._stateManager.probe!.note(position, `record${r}`, this._records[r], forced[r]);
    if (forced) this._records = { ...this._records, ...forced };
    if (pending || this._recordFlowEnds) { this._lastImmA = undefined; this._immY = undefined; }
  }

  /** The record that X (or Y) points at before the instruction being read, if known */
  public recordIn(byY: boolean): string | undefined {
    return byY ? this._records.Y : this._records.X;
  }

  /**
   * Follows the records of records.json through one instruction: a load of a RAM name listed in `pointers` (`LDX
   * formationGrid`) makes the register point at that record, the transfers copy it, and anything else that writes the
   * register (another load, `INX`, a pull, a call) forgets it. Branches carry it forward, as for `trackDirect`.
   */
  public trackRecords(mnem: string, mode: string, operands: unknown[]): void {
    if (!this._root.records || Object.keys(this._root.records).length === 0) return;
    if (this._recordPointers.size === 0) this._recordPointers = RecordTracking.pointers(this._root);
    this._longSetters ??= RecordTracking.setters(this._root);
    const target = operands[0] instanceof LocationWrapper ? operands[0].location : undefined;
    const next = RecordTracking.step(this._records, mnem, mode, operands[0], this._recordPointers);
    if (this._longSetters.size) {
      // a direct page long pointer at a record (rs1-R8): name the immediates that are field offsets
      const at = RecordTracking.readL(this._records);
      const { at: after, named } = RecordTracking.stepLong(at, mnem, operands[0], target, this._longSetters, this._lastImmA?.value);
      if (named !== undefined && at) this.nameRecordImmediate(this._lastImmA!.operands, at.record, named);
      if (at && at.low === 0 && mode === 'DirectPageIndirectLongIndexedY' && this._immY && operands[0] instanceof DirectByte && operands[0].address === at.address)
        this.nameRecordImmediate(this._immY.operands, at.record, this._immY.value);
      next.L = RecordTracking.writeL(after);
      const imm = mode === 'Immediate' && operands[0] instanceof TypedNumber ? operands[0].value : undefined;
      this._lastImmA = mnem === 'LDA' && imm !== undefined ? { operands, value: imm } : undefined;
      if (mnem === 'LDY' && imm !== undefined) this._immY = { operands, value: imm };
      else if (['LDY', 'INY', 'DEY', 'PLY', 'TAY', 'TXY', 'JSR', 'JSL'].includes(mnem)) this._immY = undefined;
    }
    if (RecordTracking.BRANCHES.has(mnem) && target !== undefined && target > this._romDataReader.position - 1) {
      const pending = this._recordPending.get(target);
      this._recordPending.set(target, pending ? RecordTracking.merge(pending, this._records) : { ...this._records });
    }
    this._records = next;
    if (RecordTracking.ENDS.has(mnem)) this._recordFlowEnds = true;
  }

  /** An immediate that is the offset of a field: it becomes `#$R_<record>_<field>`, with the same bytes */
  private nameRecordImmediate(operands: unknown[], record: string, offset: number): void {
    const imm = operands[0];
    if (!(imm instanceof TypedNumber)) return;
    const at = RecordTracking.fieldAt(this._root.records[record].fields, offset);
    if (at === undefined) return;
    const field = new FieldAddress(0, offset, this._root.config.memoryMode, true);
    field.record = { name: record, field: at.field, extra: at.extra, size: imm.size === 1 ? 1 : 2 };
    operands[0] = field;
  }

  /** Starts a part: nothing is known of the records */
  public resetRecords(): void {
    this._records = {};
    this._recordPending = new Map();
    this._recordFlowEnds = false;
  }

  /**
   * Names a direct page operand after the mnemonic at its address, written `D_name` with a define of the byte in the
   * chunk. A name that would need another byte in the same chunk (another D) keeps the number.
   */
  private resolveDirect(obj: DirectByte): void {
    obj.label = this.defineSlotName(obj.address, obj.value, 'D_', 2);
  }

  /**
   * Names a field operand (FieldAddress) after the mnemonic at its slot address: `F_name` (absolute, 4 digits) or
   * `FL_name` (long, 6 digits), with a define of the operand as it was encoded.
   */
  private resolveField(obj: FieldAddress): void {
    if (obj.record !== undefined) {
      // R_<record>_<field>: the offset of the field, defined in the chunk; an operand past the field's start adds to it.
      // A one-byte immediate (rs1-R8) is RB_<record>_<field>, with a two-digit define, as D_ is to F_.
      const { name, field, extra, size = 2 } = obj.record;
      const key = `${size === 1 ? 'RB' : 'R'}_${name}_${field}`;
      const value = (this._root.records[name].fields[field] & 0xFFFF).toString(16).toUpperCase().padStart(size * 2, '0');
      const had = this._currentChunk!.mnemonics[key];
      if (had !== undefined && had.length !== value.length) return;
      this._currentChunk!.mnemonics[key] = value;
      obj.label = extra ? `${key}+${extra.toString(16).toUpperCase()}` : key;
      return;
    }
    if (obj.field === undefined) return;
    obj.label = obj.isShort
      ? this.defineSlotName(obj.field, obj.offset, 'F_', 4)
      : this.defineSlotName(obj.field, (obj.bank << 16) | obj.offset, 'FL_', 6);
  }

  /**
   * The name of the mnemonic at `address` with `prefix`, and its define in the chunk: `value` (the encoded operand)
   * less the label's own offset (`name+1`). Undefined when there is no mnemonic, or the chunk already has the define
   * with another value.
   */
  private defineSlotName(address: number, encoded: number, prefix: string, digits: number): string | undefined {
    const label = this._root.mnemonics[address];
    if (!label) return undefined;
    let value = encoded;
    let base = label;
    const ix = indexOfAny(label, RomProcessingConstants.OPERATORS);
    if (ix >= 0) {
      const n = parseInt(label.substring(ix + 1), 16);
      value -= label[ix] === '-' ? -n : n;
      base = label.substring(0, ix);
    }
    if (value < 0 || value >= 1 << (digits * 4)) return undefined;
    const key = `${prefix}${base}`;
    const hex = value.toString(16).toUpperCase().padStart(digits, '0');
    const defines = this._currentChunk!.mnemonics;
    if (defines[key] !== undefined && defines[key] !== hex) return undefined;
    defines[key] = hex;
    return `${prefix}${label}`;
  }

  /**
   * Hydrates registers with stored state
   */
  public hydrateRegisters(reg: Registers): void {
    this._stateManager.hydrateRegisters(this._romDataReader.position, reg);
  }

}