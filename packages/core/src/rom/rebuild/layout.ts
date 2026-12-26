import { RomProcessingConstants } from '../../types/constants';
import { ChunkFile } from '../../types/files';
import { Address, MemoryMapMode } from '../../types/addressing';
import type { DbConfig } from '../../database/config';
import type { DbRoot } from '../../database/root';
import { dataRanges } from '../halves';

/** A file or block that the layout could not place, with what it needed and the room there was. */
export interface UnplacedItem {
  name: string;
  kind: 'file' | 'block';
  group?: string;
  scene?: string;
  /** Its size as rebuilt. */
  size: number;
  /** Where it was in the original ROM and how large it was there, when known. */
  originalLocation?: number;
  originalSize?: number;
  /** The bank it is bound to (assembly reached with 16-bit addresses), else the bank of its original location. */
  expectedBank?: number;
  /** True when it must go into `expectedBank` (a block pinned to its bank); false when any bank will do. */
  bankBound: boolean;
  /** The half of a HiROM bank it keeps to: true upper ($8000-$FFFF), false lower; undefined when either will do, or in LoROM. */
  upper?: boolean;
  /** Free bytes in the expected bank's half (or page), and the largest free run there. */
  expectedFree?: number;
  expectedLargestGap?: number;
  /** The largest free run in any page it may use, the bank of that run, and how many bytes it is short of the item. */
  largestGap: number;
  largestGapBank?: number;
  shortBy: number;
  /** Placement rules that apply: bank-bound, upper/lower half, crossPage, split, pinned layout. */
  constraints: string[];
  /** Files placed over its original location. */
  takenBy: string[];
  /** A likely cause, when the data shows one. */
  hint?: string;
}

/** The error organize() throws when files are left over; `unplaced` has the details, one item per file or block. */
export class LayoutError extends Error {
  constructor(public readonly unplaced: UnplacedItem[]) {
    super(`Unable to match ${unplaced.length} files\r\n${unplaced.map(formatUnplaced).join('\r\n')}`);
    this.name = 'LayoutError';
  }
}

const hex6 = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
const hexBank = (n: number) => '$' + n.toString(16).toUpperCase().padStart(2, '0');

/** One line per item, the name first (a caller that lists names takes the text up to the first colon). */
export function formatUnplaced(u: UnplacedItem): string {
  const where = [u.group, u.scene].filter(Boolean).join('/');
  const half = u.upper === undefined ? '' : u.upper ? ' upper' : ' lower';
  const out: string[] = [`${u.name}: ${u.kind}${where ? ' ' + where : ''}, ${u.size} bytes`];
  if (u.originalLocation !== undefined) out.push(`was ${hex6(u.originalLocation)}..${hex6(u.originalLocation + (u.originalSize ?? u.size))}${u.originalSize !== undefined && u.originalSize !== u.size ? ` (${u.originalSize} bytes)` : ''}`);
  if (u.expectedBank !== undefined) out.push(`${u.bankBound ? 'bound to' : 'expected in'} bank ${hexBank(u.expectedBank)}${half}: ${u.expectedFree ?? 0} free, largest gap ${u.expectedLargestGap ?? 0}`);
  out.push(u.largestGap > 0 ? `largest usable gap ${u.largestGap}${u.largestGapBank !== undefined ? ` in bank ${hexBank(u.largestGapBank)}` : ''}, short by ${u.shortBy}` : 'no usable gap');
  if (u.constraints.length) out.push(`rules: ${u.constraints.join(', ')}`);
  if (u.takenBy.length) out.push(`its place is taken by ${u.takenBy.slice(0, 4).join(', ')}${u.takenBy.length > 4 ? ', ...' : ''}`);
  if (u.hint) out.push(`hint: ${u.hint}`);
  return out.join('; ');
}

/** A block a move-test build moved: where it was (its runs in the original ROM) and where it went. */
export interface MovedBlock { name: string; from: [number, number][]; to: number; size: number }

/**
 * ROM layout planner
 * Converted from ext/GaiaLib/Rom/Rebuild/RomLayout.cs
 */
export class RomLayout {
  private static readonly MIN_ACCEPTED_REMAINING = 0x20;

  public readonly unmatchedFiles: ChunkFile[];
  /** Every file given to the layout, placed or not: the room left is worked out from them when files are left over. */
  private readonly allFiles: ChunkFile[];
  private readonly bestResult: number[] = new Array(0x200).fill(0);
  private readonly bestSample: number[] = new Array(0x200).fill(0);

  private currentBank = 0;
  private currentUpper = false;
  private bestDepth = 0;
  private bestOffset = 0;
  private bestRemain = 0;
  private root: DbRoot;
  private config: DbConfig;
  /** The files of each chain (files.json `chain`): those files.json lists in the order of their original place, then added ones by name */
  public readonly chains = new Map<string, ChunkFile[]>();
  /** config.moveTest: the blocks moved, and their old ranges (kept empty) */
  public readonly moved: MovedBlock[] = [];
  private readonly movedFiles = new Set<ChunkFile>();

  constructor(files: ChunkFile[], root: DbRoot) {
    this.root = root;
    this.config = root.config;
    this.allFiles = files;
    const order = new Map(root.files.map((f, i) => [f.name, i]));
    // A file that files.json does not list (added by a project) joins the chain whose files.json entries share its
    // folder (`<group>/<scene>`), so a new record goes on the end of the list the loader walks.
    const chainFolders = new Map<string, string>();
    for (const f of root.files) if (f.chain && f.group) chainFolders.set('/' + [f.group, f.scene].filter(Boolean).join('/'), f.chain);
    for (const file of files) {
      if (!file.chain && file.folder && !order.has(file.name) && !file.type.isBlock && !file.type.isPatch)
        for (const [folder, chain] of chainFolders) if (file.folder.endsWith(folder)) file.chain = chain;
      if (!file.chain) continue;
      const chain = this.chains.get(file.chain) ?? [];
      chain.push(file);
      this.chains.set(file.chain, chain);
    }
    // listed files in ROM order, whatever order files.json groups them in (a walked list lies back to back in ROM order)
    const startOf = new Map(root.files.map(f => [f.name, f.start]));
    const rank = (f: ChunkFile) => order.has(f.name) ? startOf.get(f.name)! : Infinity;
    for (const chain of this.chains.values()) chain.sort((a, b) => rank(a) - rank(b) || (rank(a) === Infinity ? a.name.localeCompare(b.name) : 0));

    // config.moveTest: the movable blocks (no `?BANK`) with a known original place, or those named in `only`
    const moveTest = root.config.moveTest;
    if (moveTest) {
      const only = moveTest.only ? new Set(moveTest.only) : undefined;
      for (const f of files) {
        if (!f.type.isBlock || f.type.isPatch || f.originalLocation === undefined || !f.originalSize) continue;
        // a block placed run by run (splitRuns) has pieces named `<block>@<location>`: `only` names the block
        if (only ? !only.has(f.name.replace(/@[0-9A-F]{6}$/, '')) : f.bank !== undefined) continue;
        this.movedFiles.add(f);
        const from = f.originalRuns?.map(r => [r.start, r.end] as [number, number]) ?? [[f.originalLocation, f.originalLocation + f.originalSize]];
        this.moved.push({ name: f.name, from, to: -1, size: f.size });
      }
      if (only) {
        const known = new Set(this.moved.map(m => m.name));
        const missing = [...only].filter(n => !known.has(n) && ![...known].some(k => k.startsWith(`${n}@`)));
        if (missing.length) throw new Error(`move test: not a block of the ROM: ${missing.join(', ')}`);
      }
    }

    // Filter out zero-size files and order: assembly first, then by size desc
    this.unmatchedFiles = files.filter(x => (x.size || 0) > 0)
      .filter(x => !x.chain)
      .sort((a, b) => {
        const aAsm = a.rawData ? 1 : 0;
        const bAsm = b.rawData ? 1 : 0;
        if (aAsm !== bAsm) return aAsm - bAsm;
        if (b.size !== a.size) return b.size - a.size;
        if (a.location !== b.location) return a.location - b.location;
        return a.name.localeCompare(b.name);
      });
  }

  /**
   * The internal header: from the first header the writer writes (snes/headers.json, the same conditions on config.json)
   * to the page end. The 16 bytes before $FFC0 (HiROM) belong to it only when the extended header is written
   * (developerId 51); otherwise they hold the bank's own bytes, often padding.
   */
  private headerRange(): [number, number] | undefined {
    const end = this.config.memoryMode === MemoryMapMode.Lo ? RomProcessingConstants.PAGE_SIZE
      : this.config.memoryMode === MemoryMapMode.Hi ? 2 * RomProcessingConstants.PAGE_SIZE : 0;
    if (!end) return undefined;
    // `values` is the name the header conditions use, as in RomWriter.writeHeaders
    const values = { ...this.config } as any;
    const starts = (this.root.headers ?? [])
      .filter(h => !h.condition || eval(h.condition))
      .map(h => new Address(h.bank ?? 0, h.address, this.config.memoryMode).toLocation())
      .filter(at => at < end && at >= end - RomProcessingConstants.SNES_HEADER_SIZE);
    return [starts.length ? Math.min(...starts) : end - RomProcessingConstants.SNES_HEADER_SIZE, end];
  }

  public organize(): number {
    const pages = this.organizeLayout();
    for (const m of this.moved) m.to = [...this.movedFiles].find(f => f.name === m.name)!.location;
    return pages;
  }

  private organizeLayout(): number {
    if (this.config.pinnedLayout) return this.organizePinned(false);
    // a move test changes the place of the blocks it moves only: everything else keeps its original location, as in a
    // pinned layout, and the moved blocks go into the room left (their old ranges stay empty)
    if (this.moved.length) return this.organizePinned(false);
    // files across a page, and split files larger than a page: placed by organizePinned in its free mode
    const PAGE_SIZE = RomProcessingConstants.PAGE_SIZE;
    if (this.unmatchedFiles.some(x => x.crossPage || (x.split && x.size > PAGE_SIZE))) return this.organizePinned(true);
    let page: number;
    const maxPages = this.config.memoryMode === MemoryMapMode.Hi ? 0x80 
      : this.config.memoryMode === MemoryMapMode.ExHi ? 0x100
      : 0x40;
    const PAGE = RomProcessingConstants.PAGE_SIZE;
    const reserved = this.placeChains([], maxPages, true);
    const header = this.headerRange();
    const chainEnd = reserved.reduce((m, r) => Math.max(m, r[1]), 0);
    for (page = 0; page < maxPages; page++) {
      if (this.unmatchedFiles.length === 0) break;
      const pageStart = page << 15; // 0x8000 per page
      // a chain starts at a page start: the page is packed after it, up to the next one
      let start = pageStart;
      for (const [a, b] of reserved) if (a <= start && start < b) start = b;
      const end = reserved.filter(([a]) => a >= start && a < pageStart + PAGE).reduce((m, [a]) => Math.min(m, a), pageStart + PAGE);
      let remain = end - start;
      if (remain <= 0) continue;

      if ((page === 0 && this.config.memoryMode === MemoryMapMode.Lo) ||
          (page === 1 && this.config.memoryMode === MemoryMapMode.Hi)) {
        remain -= header ? header[1] - header[0] : RomProcessingConstants.SNES_HEADER_SIZE;
      }

      this.currentUpper = this.config.memoryMode === MemoryMapMode.Lo || (page & 1) !== 0;
      this.currentBank = this.config.memoryMode === MemoryMapMode.Lo ? page : (page >> 1);
      this.bestDepth = 0;
      this.bestRemain = remain;
      this.bestOffset = 0;

      // Pass 1: assembly preferred in upper banks
      this.testDepth(0, this.bestDepth, this.bestRemain, true);

      // Pass 2: if upper, also try binary-only fill
      //if (this.currentUpper) {
      this.bestOffset = this.bestDepth;
      this.testDepth(0, this.bestDepth, this.bestRemain, false);
      //}

      // Assign positions for best selection
      let position = start;
      for (let i = 0; i < this.bestDepth;) {
        const file = this.unmatchedFiles[this.bestResult[i++]];
        file.location = position;
        console.log(`  ${position.toString(16).toUpperCase().padStart(6, '0')}: ${file.name}`);
        position += file.size;
      }

      console.log(`Page ${start.toString(16).toUpperCase().padStart(6, '0')} matched with ${this.bestDepth} files ${this.bestRemain} remaining`);
      // Commit: remove placed files from queue
      this.commitPage();
    }

    if (this.unmatchedFiles.length > 0) throw new LayoutError(this.describeUnplaced(maxPages));

    return Math.max(page, Math.ceil(chainEnd / PAGE));
  }

  /**
   * Places each chain (files.json `chain`) as one run, before any other file. Pinned (`free` false): at its original
   * location. Otherwise at the start of the first page where the whole run is free, from the page it was in upward, then
   * downward; in HiROM only pages of the half it keeps to (its first file's `upper`, else the half it was in).
   * Adds the ranges taken to `reserved` and returns it.
   */
  private placeChains(reserved: [number, number][], maxPages: number, free: boolean): [number, number][] {
    const PAGE = RomProcessingConstants.PAGE_SIZE;
    const hi = this.config.memoryMode !== MemoryMapMode.Lo;
    const fits = (ranges: [number, number][]) => ranges.every(([s, e]) => e <= maxPages * PAGE && !reserved.some(([a, b]) => s < b && e > a));
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
    for (const [name, files] of this.chains) {
      const original = files[0].originalLocation ?? 0;
      let ranges: [number, number][] | undefined;
      if (!free) {
        ranges = this.layChain(files, original);
        if (!fits(ranges)) throw new Error(`Chain ${name}: no room at its original location ${hex(original)}`);
      } else {
        const upper = files[0].upper ?? (original & PAGE) !== 0;
        const own = Math.min(Math.floor(original / PAGE), maxPages - 1);
        const pages = [...Array.from({ length: maxPages - own }, (_, i) => own + i), ...Array.from({ length: own }, (_, i) => own - 1 - i)];
        for (const page of pages) {
          if (hi && ((page & 1) === 1) !== upper) continue;
          const tried = this.layChain(files, page * PAGE);
          if (fits(tried)) { ranges = tried; break; }
        }
        if (!ranges) throw new Error(`Chain ${name}: no room for its ${files.length} files`);
      }
      reserved.push(...ranges);
      reserved.sort((a, b) => a[0] - b[0]);
      console.log(`Chain ${name}: ${files.length} files from ${hex(files[0].location)} to ${hex(ranges[ranges.length - 1][1])}`);
    }
    return reserved;
  }

  /**
   * Lays the files of a chain out back to back from `start` and returns the ranges they take. In HiROM the run keeps to
   * the half of a bank `start` is in: at the end of that half it goes on in the same half of the next bank, and a file
   * across that end is written split.
   */
  private layChain(files: ChunkFile[], start: number): [number, number][] {
    const PAGE = RomProcessingConstants.PAGE_SIZE;
    const hi = this.config.memoryMode !== MemoryMapMode.Lo;
    const upper = (start & PAGE) !== 0;
    const ranges: [number, number][] = [];
    let pos = start;
    for (const file of files) {
      if (hi && pos % PAGE === 0 && ((pos & PAGE) !== 0) !== upper) pos += PAGE;
      file.location = pos;
      const pieces = dataRanges(pos, file.size, hi);
      file.split = hi && pieces.length > 1 ? true : undefined;
      if (!pieces.length) continue;
      ranges.push(...pieces);
      pos = pieces[pieces.length - 1][1];
    }
    return ranges;
  }

  /**
   * config.pinnedLayout (opt-in): a file or block whose size is unchanged keeps its original location
   * (files.json start, or a block's first part); a file may span a 32 KB page boundary there only when
   * files.json marks it crossPage. Everything else is packed, page by page, into the space left between
   * the pinned ranges, with the same search as organize().
   * Chains go first.
   *
   * `free` (no pinnedLayout, a project with crossPage files or split files larger than a page): nothing keeps its
   * original location. A crossPage file is packed like any other: one that fits in a page goes into a page, a larger
   * one (HiROM) is placed whole inside one bank first, since a DMA source or a bank-relative read does not leave its bank.
   * A split file goes into the room left at the end of a page and runs on into the same half of the next bank.
   */
  private organizePinned(free: boolean): number {
    const PAGE = RomProcessingConstants.PAGE_SIZE;
    const maxPages = this.config.memoryMode === MemoryMapMode.Hi ? 0x80
      : this.config.memoryMode === MemoryMapMode.ExHi ? 0x100
      : 0x40;

    // Ranges no packed file may use: the internal header, then every pinned file
    const reserved: [number, number][] = [];
    const header = this.headerRange();
    if (header) reserved.push(header);
    // config.moveTest: the old ranges of the blocks it moves stay empty
    for (const m of this.moved) reserved.push(...m.from);
    reserved.sort((a, b) => a[0] - b[0]);

    // Chains go first: pinned, at their original location; free, from the page they were in
    this.placeChains(reserved, maxPages, free);

    const pinned = new Set<ChunkFile>();
    const candidates = free ? [] : this.unmatchedFiles
      .filter(f => f.originalLocation !== undefined && f.originalSize === f.size && !this.movedFiles.has(f))
      .sort((a, b) => a.originalLocation! - b.originalLocation!);
    const displaced: string[] = [];
    for (const f of candidates) {
      const start = f.originalLocation!;
      const ranges = dataRanges(start, f.size, f.split);
      if (!f.crossPage && ranges.some(([a, b]) => (a >> 15) !== ((b - 1) >> 15))) continue;
      if (ranges.some(([start, end]) => reserved.some(([a, b]) => start < b && end > a))) {
        displaced.push(f.name);
        continue;
      }
      f.location = start;
      pinned.add(f);
      reserved.push(...ranges);
    }
    const kept = pinned.size;

    // A file larger than a page goes whole into one bank (HiROM: two pages). Banks are tried from its original bank up,
    // then down (the low banks stay for the code that must be in them, and the ROM does not grow). In a bank, a place is
    // taken only if each half keeps room for the assembly bound to that bank and half (blocks reached with a 16-bit
    // address); the first such place counting from the bank start, then from the bank end.
    const BANK = 2 * PAGE;
    const banks = Math.floor(maxPages * PAGE / BANK);
    const need = new Map<string, number>();
    for (const f of this.unmatchedFiles) {
      if (pinned.has(f) || f.bank === undefined) continue;
      const upper = f.upper ?? (f.type.isPatch || f.type.isBlock ? true : false);
      const key = `${f.bank}:${upper ? 1 : 0}`;
      need.set(key, (need.get(key) ?? 0) + (f.size || 0));
    }
    const freeIn = (start: number, end: number, taken: [number, number][]) => {
      let free = end - start;
      for (const [a, b] of taken) free -= Math.max(0, Math.min(b, end) - Math.max(a, start));
      return free;
    };
    const large = this.unmatchedFiles.filter(f => !pinned.has(f) && !f.split && f.size > PAGE).sort((a, b) => b.size - a.size);
    const tooLarge = large.filter(f => this.config.memoryMode === MemoryMapMode.Lo || f.size > BANK);
    if (tooLarge.length) throw new Error(`larger than a page and cannot be placed: ${tooLarge.map(f => `${f.name} (${f.size} bytes)`).join(", ")}`);
    for (const f of large) {
      const own = f.originalLocation !== undefined ? Math.min(Math.floor(f.originalLocation / BANK), banks - 1) : 0;
      const order = [...Array.from({ length: banks - own }, (_, i) => own + i), ...Array.from({ length: own }, (_, i) => own - 1 - i)];
      let at = -1;
      for (const bank of order) {
        const bankStart = bank * BANK, bankEnd = bankStart + BANK;
        const inBank = reserved.filter(([a, b]) => a < bankEnd && b > bankStart);
        const starts = [bankStart, ...inBank.map(([, b]) => b), bankEnd - f.size, ...inBank.map(([a]) => a - f.size)]
          .filter(s => s >= bankStart && s + f.size <= bankEnd);
        at = starts.find(s => {
          if (inBank.some(([a, b]) => s < b && s + f.size > a)) return false;
          const taken: [number, number][] = [...inBank, [s, s + f.size]];
          return freeIn(bankStart, bankStart + PAGE, taken) >= (need.get(`${bank}:0`) ?? 0)
            && freeIn(bankStart + PAGE, bankEnd, taken) >= (need.get(`${bank}:1`) ?? 0);
        }) ?? -1;
        if (at >= 0) break;
      }
      if (at < 0) throw new Error(`No bank has room for ${f.name} (${f.size} bytes)`);
      f.location = at;
      pinned.add(f);
      reserved.push([at, at + f.size]);
      console.log(`  ${at.toString(16).toUpperCase().padStart(6, '0')}: ${f.name} (larger than a page, whole in its bank)`);
    }

    reserved.sort((a, b) => a[0] - b[0]);
    const maxEnd = reserved.reduce((m, r) => Math.max(m, r[1]), 0);
    const rest = this.unmatchedFiles.filter(f => !pinned.has(f));
    this.unmatchedFiles.splice(0, this.unmatchedFiles.length, ...rest);
    console.log(`Pinned layout: ${kept} files at their original location, ${rest.length} to place`);
    if (displaced.length) console.log(`  moved, their place is taken: ${displaced.join(', ')}`);

    // Packs the files left into the free gaps of each page, largest first; returns the pages used. In a free layout that
    // grows the ROM past its original pages, the gaps are packed again by subset sum (fillExactly), and the layout that
    // uses fewer pages is kept (rs1-R4).
    const pack = (exact: boolean, log: (line: string) => void): number => {
      let page: number;
      for (page = 0; page < maxPages; page++) {
        const pageStart = page * PAGE, pageEnd = pageStart + PAGE;
        if (this.unmatchedFiles.length === 0 && pageStart >= maxEnd) break;
        if (this.unmatchedFiles.length === 0) continue;

        this.currentUpper = this.config.memoryMode === MemoryMapMode.Lo || (page & 1) !== 0;
        this.currentBank = this.config.memoryMode === MemoryMapMode.Lo ? page : (page >> 1);

        // free gaps of this page between the reserved ranges
        let pos = pageStart;
        const gaps: [number, number][] = [];
        for (const [a, b] of reserved) {
          if (b <= pos || a >= pageEnd) continue;
          if (a > pos) gaps.push([pos, a]);
          pos = Math.max(pos, b);
        }
        if (pos < pageEnd) gaps.push([pos, pageEnd]);

        for (const [gapStart, gapEnd] of gaps) {
          if (this.unmatchedFiles.length === 0) break;
          this.bestDepth = 0;
          this.bestRemain = gapEnd - gapStart;
          this.bestOffset = 0;
          this.testDepth(0, this.bestDepth, this.bestRemain, true);
          this.bestOffset = this.bestDepth;
          if (exact) this.fillExactly();
          else this.testDepth(0, this.bestDepth, this.bestRemain, false);

          let position = gapStart;
          for (let i = 0; i < this.bestDepth;) {
            const file = this.unmatchedFiles[this.bestResult[i++]];
            file.location = position;
            log(`  ${position.toString(16).toUpperCase().padStart(6, '0')}: ${file.name}`);
            position += file.size;
          }
          if (this.bestDepth) log(`Gap ${gapStart.toString(16).toUpperCase().padStart(6, '0')} matched with ${this.bestDepth} files ${this.bestRemain} remaining`);
          this.commitPage();

          // The room left at the end of a page goes to a split file that is too large for it: it runs on in the same half
          // of the next bank, as the loader reads it.
          // It starts at an even address: a loader that reads words (Brain Lord) would read the last byte of a half and
          // the first of the next bank together.
          const at = position + (position & 1);
          if (free && gapEnd === pageEnd && at < gapEnd && this.config.memoryMode !== MemoryMapMode.Lo) {
            const room = gapEnd - at;
            const index = this.unmatchedFiles.findIndex(f => f.split && f.size > room && (f.upper ?? this.currentUpper) === this.currentUpper
              && dataRanges(at, f.size, true).every(([s, e]) => e <= maxPages * PAGE && !reserved.some(([a, b]) => s < b && e > a)));
            if (index >= 0) {
              const [file] = this.unmatchedFiles.splice(index, 1);
              file.location = at;
              reserved.push(...dataRanges(at, file.size, true));
              reserved.sort((a, b) => a[0] - b[0]);
              log(`  ${at.toString(16).toUpperCase().padStart(6, '0')}: ${file.name} (split, runs on into the next bank)`);
            }
          }
        }
      }
      return page;
    };
    const romPages = Math.ceil(this.allFiles.reduce((m, f) => Math.max(m, (f.originalLocation ?? 0) + (f.originalSize ?? 0)), maxEnd) / PAGE);
    const files0 = [...this.unmatchedFiles], reserved0 = reserved.map(r => [...r] as [number, number]);
    const attempt = (exact: boolean) => {
      this.unmatchedFiles.splice(0, this.unmatchedFiles.length, ...files0);
      reserved.splice(0, reserved.length, ...reserved0.map(r => [...r] as [number, number]));
      const lines: string[] = [];
      const pages = pack(exact, line => lines.push(line));
      return { pages: this.unmatchedFiles.length ? Infinity : pages, lines };
    };
    let result = attempt(false);
    if (free && result.pages > romPages) {
      const exact = attempt(true);
      if (exact.pages < result.pages) result = exact;
      else result = attempt(false);
      if (result === exact) console.log(`Packed by subset sum: ${exact.pages} pages, against more largest first`);
    }
    for (const line of result.lines) console.log(line);
    const page = result.pages === Infinity ? maxPages : result.pages;

    if (this.unmatchedFiles.length > 0) throw new LayoutError(this.describeUnplaced(maxPages));

    return Math.max(page, Math.ceil(maxEnd / PAGE));
  }

  /**
   * What each file left over needed, and the room there was: the ranges every placed file takes (and the internal
   * header) are taken, the rest of each page is free. Sorted by the bank expected, then name.
   */
  public describeUnplaced(maxPages: number): UnplacedItem[] {
    const PAGE = RomProcessingConstants.PAGE_SIZE;
    const hi = this.config.memoryMode !== MemoryMapMode.Lo;
    const left = new Set(this.unmatchedFiles);
    const taken: { range: [number, number]; name: string }[] = [];
    const header = this.headerRange();
    if (header) taken.push({ range: header, name: 'internal header' });
    for (const f of this.allFiles) {
      if (left.has(f) || !(f.size > 0)) continue;
      for (const range of dataRanges(f.location, f.size, f.split ?? false)) taken.push({ range, name: f.name });
    }
    taken.sort((a, b) => a.range[0] - b.range[0]);
    const pageRoom = (page: number) => {
      const start = page * PAGE, end = start + PAGE;
      let pos = start, free = 0, largest = 0;
      for (const { range: [a, b] } of taken) {
        if (b <= pos || a >= end) continue;
        if (a > pos) { free += a - pos; largest = Math.max(largest, a - pos); }
        pos = Math.max(pos, b);
      }
      if (pos < end) { free += end - pos; largest = Math.max(largest, end - pos); }
      return { free, largest };
    };
    const bankOf = (page: number) => hi ? page >> 1 : page;
    const items = this.unmatchedFiles.map((f): UnplacedItem => {
      const kind = f.type.isBlock || f.parts ? 'block' : 'file';
      const bankBound = f.bank !== undefined;
      const upper = !hi ? undefined : f.upper ?? (f.type.isPatch || f.type.isBlock ? true : undefined);
      const originalPage = f.originalLocation !== undefined ? Math.floor(f.originalLocation / PAGE) : undefined;
      const expectedBank = bankBound ? f.bank : originalPage !== undefined ? bankOf(originalPage) : undefined;
      // the page of the expected bank it would go into: its half, else the half it was in
      let expectedPage: number | undefined;
      if (expectedBank !== undefined) {
        if (!hi) expectedPage = expectedBank;
        else if (upper !== undefined) expectedPage = expectedBank * 2 + (upper ? 1 : 0);
        else expectedPage = originalPage !== undefined && bankOf(originalPage) === expectedBank ? originalPage : expectedBank * 2 + 1;
      }
      let largestGap = 0, largestGapBank: number | undefined;
      for (let page = 0; page < maxPages; page++) {
        if (hi && upper !== undefined && ((page & 1) === 1) !== upper) continue;
        if (bankBound && bankOf(page) !== f.bank) continue;
        const { largest } = pageRoom(page);
        if (largest > largestGap) { largestGap = largest; largestGapBank = bankOf(page); }
      }
      const room = expectedPage !== undefined && expectedPage < maxPages ? pageRoom(expectedPage) : undefined;
      const constraints: string[] = [];
      if (bankBound) constraints.push(`bank-bound (16-bit references), bank ${hexBank(f.bank!)}`);
      if (upper !== undefined) constraints.push(upper ? 'upper half' : 'lower half');
      if (f.crossPage) constraints.push('crossPage');
      if (f.split) constraints.push('split');
      if (this.config.pinnedLayout) constraints.push('pinned layout');
      if (f.size > PAGE && !f.split) constraints.push(`larger than a page (${PAGE})`);
      const takenBy = f.originalLocation === undefined ? [] : [...new Set(taken
        .filter(({ range: [a, b] }) => a < f.originalLocation! + (f.originalSize ?? f.size) && b > f.originalLocation!)
        .map((t) => t.name))];
      let hint: string | undefined;
      if (this.movedFiles.has(f) && bankBound) {
        hint = `move test: a block with ?BANK moves only inside its bank, and bank ${hexBank(f.bank!)} has no room outside its old place (the free room counted here includes the old ranges, which stay empty): make it movable to test it`;
      } else if (this.movedFiles.size && bankBound) {
        hint = `move test: the old ranges of the moved blocks stay empty and take the room of bank ${hexBank(f.bank!)}: name fewer blocks with --move-test=`;
      } else if (f.originalSize !== undefined && f.originalSize !== f.size) {
        const d = f.size - f.originalSize;
        hint = `rebuilt size differs from its ROM range by ${d > 0 ? '+' : ''}${d} bytes, so it cannot keep its place: a wrong end, or data read as something that rebuilds to another size (an overlapping list, a misread instruction, a string written back another way), usually causes this`;
      } else if (takenBy.length) hint = 'another file now covers its original place: check the ends of the files named';
      else if (bankBound && largestGap < f.size) hint = `its bank has no run of ${f.size} free bytes: something else in bank ${hexBank(f.bank!)} grew or moved in`;
      return {
        name: f.name, kind, group: f.group, scene: f.scene, size: f.size,
        originalLocation: f.originalLocation, originalSize: f.originalSize,
        expectedBank, bankBound, upper,
        expectedFree: room?.free, expectedLargestGap: room?.largest,
        largestGap, largestGapBank, shortBy: Math.max(0, f.size - largestGap),
        constraints, takenBy, hint,
      };
    });
    return items.sort((a, b) => (a.expectedBank ?? Infinity) - (b.expectedBank ?? Infinity) || a.name.localeCompare(b.name));
  }

  /**
   * Free layout: the files not bound to a bank that fill the room left in the gap best, by subset sum. The largest-first
   * search of testDepth stops with up to 32 bytes left in each page, which together can leave no room for the last
   * small files, so the ROM grows past its original size (rs1-R4). Adds them to bestResult after the bank-bound ones.
   */
  private fillExactly(): void {
    const room = this.bestRemain;
    const chosen = new Set(this.bestResult.slice(0, this.bestDepth));
    const items: number[] = [];
    this.unmatchedFiles.forEach((file, i) => {
      if (chosen.has(i) || !file.size || file.size > room || file.bank !== undefined) return;
      const isUpper = file.upper ?? (file.type.isPatch || file.type.isBlock ? true : this.currentUpper);
      if (isUpper === this.currentUpper) items.push(i);
    });
    // from[s]: the file whose addition first reached the sum s (-1: not reached); a 0/1 knapsack read back from the best sum
    const from = new Int32Array(room + 1).fill(-1);
    const reached = new Uint8Array(room + 1);
    reached[0] = 1;
    let best = 0;
    for (const i of items) {
      const size = this.unmatchedFiles[i].size;
      for (let s = room; s >= size; s--) {
        if (!reached[s] && reached[s - size]) { reached[s] = 1; from[s] = i; if (s > best) best = s; }
      }
      if (best === room) break;
    }
    const picked: number[] = [];
    for (let s = best; s > 0; s -= this.unmatchedFiles[from[s]].size) picked.push(from[s]);
    picked.sort((a, b) => a - b);
    for (const i of picked) this.bestResult[this.bestDepth++] = i;
    this.bestRemain = room - best;
  }

  private testDepth(startIndex: number, depth: number, remain: number, asmMode: boolean): boolean {
    for (let fileIndex = startIndex; fileIndex < this.unmatchedFiles.length; fileIndex++) {
      const file = this.unmatchedFiles[fileIndex];

      const fileSize = file.size || 0;
      if (fileSize > remain) continue;

      const isUpper = file.upper ?? (file.type.isPatch || file.type.isBlock ? true : this.currentUpper);

      if(isUpper !== this.currentUpper) continue;

      // Assembly preference and constraints; a file with a bank (files.json sameBank) goes with the assembly of that bank
      if (file.parts || file.bank !== undefined) {
        if (!asmMode) {
          if (file.bank !== undefined) continue;
        } else if (file.bank !== this.currentBank) {
          continue;
        }
      } else if (asmMode) {
        continue;
      }

      // Skip if already selected in first pass window
      let inList = false;
      for (let y = this.bestOffset; --y >= 0;) {
        if (this.bestResult[y] === fileIndex) {
          inList = true;
          break;
        }
      }
      if (inList) continue;

      // Try this file at current depth
      this.bestSample[depth] = fileIndex;
      const newRemain = remain - fileSize;

      if (newRemain < this.bestRemain) {
        this.bestRemain = newRemain;
        this.bestDepth = depth + 1;
        for (let i = this.bestOffset; i < this.bestDepth; i++) {
          this.bestResult[i] = this.bestSample[i];
        }
      }

      // Bank-bound assembly is placed in full: it has no other page to go to (a bank filled to the byte, as RS1's bank $18)
      if (newRemain < RomLayout.MIN_ACCEPTED_REMAINING && !asmMode) return true;

      if (this.testDepth(fileIndex + 1, depth + 1, newRemain, asmMode)) return true;
    }
    return true;
  }

  private commitPage(): void {
    if (this.bestOffset > 0) {
      for (let i = this.bestDepth; --i >= 0;) {
        let lastY = 0;
        let lastX = 0;
        let y = 0;
        for (let x = this.bestDepth; --x >= 0;) {
          y = this.bestResult[x];
          if (y > lastY) {
            lastY = y;
            lastX = x;
          }
        }
        this.bestResult[lastX] = 0;
        this.unmatchedFiles.splice(lastY, 1);
      }
    } else {
      for (let i = this.bestDepth; --i >= 0;) {
        this.unmatchedFiles.splice(this.bestResult[i], 1);
      }
    }
  }
}



