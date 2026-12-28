//import { AddressingMode } from '../types/addressing';
import { BinType } from '../types/resources';
import type { DbEntryPoint } from './entrypoints';
import type { DbPath } from './paths';
import { CpuMode, MemoryMapMode } from '../types';

/**
 * Database configuration
 * Converted from GaiaLib/Database/DbConfig.cs
 */
export interface DbConfig {
  //accentMap: string[];
  compression: string;
  uncompress: boolean;
  /**
   * Opt-in: extraction also writes every packed file as the ROM stores it (`<name>.<ext>.packed`), and the rebuild
   * writes those bytes back unchanged while the unpacked file still expands from them, instead of packing it again.
   * With `uncompress` the rebuild leaves the packed files alone; they are there for the byte-exact test.
   * Gives the original bytes for unchanged assets when the packer does not reproduce the original one.
   */
  keepPacked?: boolean;
  //asmFormats: Record<AddressingMode, string>;
  entryPoints: DbEntryPoint[];
  memoryMode: MemoryMapMode;
  cpuMode: CpuMode;
  chipset: number;
  ramSize: number;
  defaultBank?: number;
  emitLineTracking?: boolean;
  /** Opt-in: every file and block whose rebuilt size equals its original size stays at its original location; the others are packed into the space left. */
  pinnedLayout?: boolean;
  /**
   * A move-test build (set by the rebuild command, not in config.json): every movable block (`only`: just these) is
   * placed away from its original location, and its old ranges stay empty, filled with `fill` (default $00). A code or
   * data read that still uses a fixed address of such a block then reads the filler, which an emulator can watch for.
   */
  moveTest?: { only?: string[]; fill?: number };
  /**
   * Opt-in: the bank mirror of references without a `.bXX` suffix: 0x00, 0x40, 0x80 or 0xC0. config.json has it as the
   * hex digits of the suffix ("C0"). Default: $80+ in FastROM, $00+ in SlowROM. Also turns the suffix on for `^label`.
   */
  bankMirror?: number;
  /** Labels whose code may refer to another bank with a 2-byte address without failing the rebuild (unused code). */
  allowCrossBank?: string[];
  /**
   * Opt-in: value of the D register for all code, so that direct page operands are named after the mnemonic at
   * D + operand (written `$D_name`). A block or part can set its own (`direct`, `index` in blocks.json).
   */
  directPage?: number;
  /**
   * Opt-in: how the extractor reads a call or jump target (JSR, JSL, JMP, JML) that lies inside a part typed `Binary`.
   * Absent or `"decode"`: as code up to the next label or the end of the part. `"label"`: not as code; the target gets its
   * label and stays `Binary` until it is typed. For a game that is new to mapping, set from the start. Targets that
   * types.json or overrides.json type are read as before.
   */
  binaryCallTargets?: 'decode' | 'label';
} 