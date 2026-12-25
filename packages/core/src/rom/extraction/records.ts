import { Address, FieldAddress } from '../../types/addressing';
import { DirectByte } from '../../types/operands';
import type { DbRoot } from '../../database';

/**
 * The record of records.json whose address A, X and Y hold; `L`: a direct page long pointer at a record,
 * `<address of its low byte>:<record>:<low byte, or ? when not known>` (rs1-R8)
 */
export interface RecordRegs { A?: string; X?: string; Y?: string; L?: string }

/** A direct page long pointer that points at a record (RecordRegs.L, read) */
export interface LongPointerAt { address: number; record: string; low?: number }

/** records.json `longPointers`: the routine (ROM location) whose call sets it, the pointer's address and the record */
export type LongPointerSetters = Map<number, { address: number; record: string }>;

/** How the registers' records (records.json) change through one instruction; see BlockReader.trackRecords */
export class RecordTracking {
  static readonly BRANCHES = new Set(['BCC', 'BCS', 'BEQ', 'BNE', 'BMI', 'BPL', 'BVC', 'BVS', 'BRA', 'BRL', 'JMP']);
  static readonly ENDS = new Set(['BRA', 'BRL', 'JMP', 'JML', 'RTS', 'RTL', 'RTI']);
  private static readonly LOADS = new Set(['Absolute', 'AbsoluteLong', 'DirectPage']);

  /** RAM address (as mnemonics.json keys it) -> the record whose address it holds */
  static pointers(root: DbRoot): Map<number, string> {
    const byName = new Map<string, number>();
    for (const [key, name] of Object.entries(root.mnemonics)) byName.set(name, Number(key));
    const map = new Map<number, string>();
    for (const [record, def] of Object.entries(root.records ?? {})) for (const name of def.pointers ?? []) {
      const at = byName.get(name);
      if (at !== undefined) map.set(at, record);
    }
    return map;
  }

  /** The key mnemonics.json gives the RAM an operand reads: bank and offset in work RAM, the offset alone below $2000 */
  static ramKey(operand: unknown): number | undefined {
    if (!(operand instanceof Address) || operand instanceof FieldAddress) return undefined;
    if (operand.isWram) return operand.toInt();
    return operand.offset < 0x2000 ? operand.offset : undefined;
  }

  static merge(a: RecordRegs, b: RecordRegs): RecordRegs {
    const out: RecordRegs = {};
    for (const k of ['A', 'X', 'Y', 'L'] as const) if (a[k] !== undefined && a[k] === b[k]) out[k] = a[k];
    return out;
  }

  /** records.json `longPointers`: setter routine location -> pointer and record. Unknown names are errors. */
  static setters(root: DbRoot): LongPointerSetters {
    const ram = new Map<string, number>();
    for (const [key, name] of Object.entries(root.mnemonics)) ram.set(name, Number(key));
    const rom = new Map<string, number>();
    for (const [key, name] of Object.entries(root.names ?? {})) rom.set(name, Number(key));
    const map: LongPointerSetters = new Map();
    for (const [record, def] of Object.entries(root.records ?? {})) for (const [pointer, routines] of Object.entries(def.longPointers ?? {})) {
      for (const routine of routines) {
        const at = rom.get(routine);
        if (at === undefined) throw new Error(`records.json: '${routine}' (sets ${pointer} for '${record}') is not a name of the ROM`);
        map.set(at, { address: ram.get(pointer)!, record });
      }
    }
    return map;
  }

  static readL(regs: RecordRegs): LongPointerAt | undefined {
    if (!regs.L) return undefined;
    const [address, record, low] = regs.L.split(':');
    return { address: Number(address), record, low: low === '?' ? undefined : Number(low) };
  }

  static writeL(at: LongPointerAt | undefined): string | undefined {
    return at ? `${at.address}:${at.record}:${at.low ?? '?'}` : undefined;
  }

  /**
   * The direct page long pointer through one instruction. A call of a setter puts it at the start of its record (low
   * byte 0). A store to the low byte moves it inside the record: to the immediate loaded into A just before (that
   * immediate is then a field offset, `named`), else to an unknown place; `INC` and `DEC` of the low byte move it by
   * one. A write to the other two bytes, and any call but a setter, forget it.
   * Returns the new state and, for a store of an immediate, the field offset it names.
   */
  static stepLong(at: LongPointerAt | undefined, mnem: string, operand: unknown, target: number | undefined, setters: LongPointerSetters, lastImmA: number | undefined)
  : { at: LongPointerAt | undefined; named?: number } {
    if (mnem === 'JSR' || mnem === 'JSL') {
      const set = target !== undefined ? setters.get(target) : undefined;
      return { at: set ? { address: set.address, record: set.record, low: 0 } : undefined };
    }
    if (!at || !(operand instanceof DirectByte)) return { at };
    const writes = ['STA', 'STX', 'STY', 'STZ', 'INC', 'DEC', 'ASL', 'LSR', 'ROL', 'ROR', 'TSB', 'TRB'].includes(mnem);
    if (!writes) return { at };
    const d = operand.address - at.address;
    if (d === 1 || d === 2) return { at: undefined };
    if (d !== 0) return { at };
    if (mnem === 'STA' && lastImmA !== undefined) return { at: { ...at, low: lastImmA }, named: lastImmA };
    if (mnem === 'STZ') return { at: { ...at, low: 0 } };
    if ((mnem === 'INC' || mnem === 'DEC') && at.low !== undefined) return { at: { ...at, low: (at.low + (mnem === 'INC' ? 1 : -1)) & 0xFF } };
    return { at: { ...at, low: undefined } };
  }

  static step(regs: RecordRegs, mnem: string, mode: string, operand: unknown, pointers: Map<number, string>): RecordRegs {
    const r: RecordRegs = { ...regs };
    const loaded = () => { const key = RecordTracking.LOADS.has(mode) ? RecordTracking.ramKey(operand) : undefined; return key === undefined ? undefined : pointers.get(key); };
    switch (mnem) {
      case 'LDA': r.A = loaded(); break;
      case 'LDX': r.X = loaded(); break;
      case 'LDY': r.Y = loaded(); break;
      case 'TAX': r.X = r.A; break;
      case 'TAY': r.Y = r.A; break;
      case 'TXA': r.A = r.X; break;
      case 'TYA': r.A = r.Y; break;
      case 'TXY': r.Y = r.X; break;
      case 'TYX': r.X = r.Y; break;
      case 'INX': case 'DEX': case 'PLX': case 'TSX': r.X = undefined; break;
      case 'INY': case 'DEY': case 'PLY': r.Y = undefined; break;
      case 'PLA': case 'ADC': case 'SBC': case 'AND': case 'ORA': case 'EOR': case 'XBA': case 'TSC': case 'TDC':
        r.A = undefined; break;
      case 'ASL': case 'LSR': case 'ROL': case 'ROR': case 'INC': case 'DEC':
        if (mode === 'Accumulator') r.A = undefined;
        break;
      case 'JSR': case 'JSL': case 'MVN': case 'MVP': case 'COP': case 'BRK':
        return {};
    }
    return r;
  }

  /**
   * The field of `record` that an indexed operand at `offset` from its start reads: the field that starts there, or the
   * last field before it when the offset lies before the next field (`posX+1`). Undefined past the last field's start.
   */
  static fieldAt(fields: Record<string, number>, offset: number): { field: string; extra: number } | undefined {
    const sorted = Object.entries(fields).sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < sorted.length; i++) {
      const [field, start] = sorted[i], end = i + 1 < sorted.length ? sorted[i + 1][1] : start + 1;
      if (offset >= start && offset < end) return { field, extra: offset - start };
    }
    return undefined;
  }
}
