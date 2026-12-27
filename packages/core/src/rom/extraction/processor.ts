import { Registers } from '../../assembly';
import { StatusFlags } from '../../types';

export class MapExt<K, V> extends Map<K, V> {

  constructor() {
    super();
  }

  public tryAdd(key: K, value: V): boolean {
    if (this.has(key)) {
      return false;
    }
    this.set(key, value);
    return true;
  }

  public setFlag(key: K, flag: number, value: boolean = true): void {
    if (!value) this.clearFlag(key, flag);
    else this.set(key, (((this.get(key) as number) ?? 0) | flag) as V);
  }

  public clearFlag(key: K, flag: number): void {
    this.set(key, (((this.get(key) as number) ?? 0) & ~flag) as V);
  }
}

/** What arrived at one entry of overrides.json for one key, over every read of the instruction there */
export interface OverrideKeyArrivals {
  /** Reads of the instruction (or arrivals of the state) */
  reads: number;
  /** Reads where the state arrived with another value, or with none known: the entry changed something */
  differs: number;
}

/**
 * The override diagnostic (opt-in, `BlockReader.probeOverrides`): for each entry of overrides.json and each key of it,
 * how often the state arrived at the instruction and how often it did not already have the entry's value. It only
 * records: the extraction reads and writes the same with it on and off. A key with no reads never acted (no
 * instruction is read there, or `D` in a part without direct page names); one with reads and no `differs` changed
 * nothing (the state arrives with that value on every way in), so removing it alone leaves the extraction the same.
 */
export class OverrideProbe {
  public readonly entries = new Map<number, Record<string, OverrideKeyArrivals>>();

  /**
   * One arrival at `location` for `key`: `arrived` is the value the state had without the override (undefined: not
   * known). `settles`: a later reference that reaches the read instruction with other M/X than the first way in; the
   * entry keeps the warning about it out, so it counts as needed even where its value is the one the first way in had.
   */
  public note(location: number, key: string, arrived: unknown, value: unknown, settles = false): void {
    const e = this.entries.get(location) ?? this.entries.set(location, {}).get(location)!;
    const k = e[key] ?? (e[key] = { reads: 0, differs: 0 });
    k.reads++;
    if (settles || arrived === undefined || arrived === null || arrived !== value) k.differs++;
  }
}

/**
 * Manages CPU processor state during ROM analysis
 * Converted from GaiaLib/Rom/Extraction/ProcessorStateManager.cs
 */
export class ProcessorStateManager {
  // public readonly accumulatorFlags = new MapExt<number, boolean | null>();
  // public readonly indexFlags = new MapExt<number, boolean | null>();
  // public readonly bankNotes = new MapExt<number, number | null>();
  public readonly stackPositions = new MapExt<number, number>();
  /**
   * Overrides of single status flags (overrides.json `M`, `X`): per location the flags an override names (`mask`) and
   * their values. Applied over the state that arrives there, after any stored state, so an override changes only what
   * it names and always wins: `{ "M": 0 }` makes A 16-bit and leaves X as it is.
   */
  public readonly flagOverrides = new Map<number, { mask: number; value: number }>();
  /** overrides.json `B`, also kept here for the diagnostic: the stored data bank at the location is the override's */
  public readonly bankOverrides = new Map<number, number>();
  /** The data bank a reference tried to store at a `B` override's location first (the override kept it out) */
  public readonly bankBlocked = new Map<number, number>();
  /** The override diagnostic, when it is on */
  public probe?: OverrideProbe;
  /** The location hydrated last: the first instruction of an entry is hydrated twice in a row, the second time with the override in */
  private _lastHydrated = -1;

  /** Records an override of one status flag at a location. */
  public overrideFlag(location: number, flag: number, set: boolean): void {
    const o = this.flagOverrides.get(location) ?? { mask: 0, value: 0 };
    o.mask |= flag;
    o.value = set ? o.value | flag : o.value & ~flag;
    this.flagOverrides.set(location, o);
  }

  private readonly _buckets: Record<string, MapExt<number, number>> = {};

  public get(key: string): MapExt<number, number> {
    return this._buckets[key] ?? (this._buckets[key] = new MapExt<number, number>());
  }

  /**
   * Hydrate processor registers with stored state
   * Uses Registers from gaia-core/assembly for processor state management
   */
  public hydrateRegisters(position: number, reg: Registers): void {
    const probe = this.probe && position !== this._lastHydrated ? this.probe : undefined;
    this._lastHydrated = position;
    const bankBefore = reg.value['dataBank'];

    for (const [key, value] of Object.entries(this._buckets)) {
      const val = value.get(position);
      if (val !== undefined) {
        reg.value[key] = val;
      }
    }

    // const acc = this.accumulatorFlags.get(position);
    // if (acc !== undefined) {
    //   reg.accumulatorFlag = acc ?? undefined;
    // }

    // const ind = this.indexFlags.get(position);
    // if (ind !== undefined) {
    //   reg.indexFlag = ind ?? undefined;
    // }

    // const bnk = this.bankNotes.get(position);
    // if (bnk !== undefined) {
    //   reg.dataBank = bnk ?? undefined;
    // }

    const o = this.flagOverrides.get(position);
    if (probe) {
      const flags = reg.value['statusFlags'];
      for (const [key, bit] of [['M', StatusFlags.AccumulatorMode], ['X', StatusFlags.IndexMode]] as const) {
        if (o && o.mask & bit) probe.note(position, key, flags === undefined ? undefined : flags & bit, o.value & bit);
      }
      const bank = this.bankOverrides.get(position);
      if (bank !== undefined) probe.note(position, 'B', this.bankBlocked.get(position) ?? bankBefore, bank);
    }
    if (o) reg.value['statusFlags'] = ((reg.value['statusFlags'] ?? 0) & ~o.mask) | o.value;
    const stack = this.stackPositions.get(position);
    if (stack !== undefined) {
      reg.stack.location = stack;
    }
  }

  // // Accumulator flag methods
  // public getAccumulatorFlag(location: number): boolean | null | undefined {
  //   return this.accumulatorFlags.get(location);
  // }

  // public setAccumulatorFlag(location: number, value: boolean | null): void {
  //   this.accumulatorFlags.set(location, value);
  // }

  // public tryAddAccumulatorFlag(location: number, value: boolean | null): boolean {
  //   if (this.accumulatorFlags.has(location)) {
  //     return false;
  //   }
  //   this.accumulatorFlags.set(location, value);
  //   return true;
  // }

  // // Index flag methods
  // public getIndexFlag(location: number): boolean | null | undefined {
  //   return this.indexFlags.get(location);
  // }

  // public setIndexFlag(location: number, value: boolean | null): void {
  //   this.indexFlags.set(location, value);
  // }

  // public tryAddIndexFlag(location: number, value: boolean | null): boolean {
  //   if (this.indexFlags.has(location)) {
  //     return false;
  //   }
  //   this.indexFlags.set(location, value);
  //   return true;
  // }

  // // Bank note methods
  // public getBankNote(location: number): number | null | undefined {
  //   return this.bankNotes.get(location);
  // }

  // public setBankNote(location: number, value: number | null): void {
  //   this.bankNotes.set(location, value);
  // }

  // Stack position methods
  public getStackPosition(location: number): number | undefined {
    return this.stackPositions.get(location);
  }

  public setStackPosition(location: number, value: number): void {
    this.stackPositions.set(location, value);
  }

  public tryAddStackPosition(location: number, value: number): boolean {
    if (this.stackPositions.has(location)) {
      return false;
    }
    this.stackPositions.set(location, value);
    return true;
  }
} 