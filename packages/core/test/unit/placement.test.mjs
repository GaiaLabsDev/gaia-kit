// Placement rules of the free and pinned layouts: split files, chains, upper, crossPage files, runs of blocks.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { AsmBlock, ChunkFile, DbFile, DbFileType, LayoutError, RomLayout, RomProcessor, dataRanges, splitSize } from '../../dist/index.mjs';

const type = new DbFileType({ name: 'Bin', extension: 'bin', type: 'Binary' });
const config = { memoryMode: 'Hi', cpuMode: 'Fast', pinnedLayout: true, entryPoints: [] };
const root = { config, headers: [], fileTypes: { Bin: type } };

/** A file as the rebuild sees it: the data of a files.json entry, or other data in its place. */
function load(entry, rom, data) {
  const db = new DbFile({ type: 'Bin', ...entry });
  const f = new ChunkFile(type, db.name);
  f.enrichWithRawDataFromDbFile(db, rom, undefined);
  Object.assign(f, { originalLocation: db.start, originalSize: db.size, crossPage: db.crossPage, split: db.split, chain: db.chain, upper: db.upper });
  if (data) { f.rawData = data; f.size = data.length; }
  return f;
}

test('a split range counts one half of each bank', () => {
  assert.equal(splitSize(0x4FFF0, 0x58010), 0x20);
  assert.deepEqual(dataRanges(0x4FFF0, 0x8020, true), [[0x4FFF0, 0x50000], [0x58000, 0x60000], [0x68000, 0x68010]]);
  assert.deepEqual(dataRanges(0x47FF0, 0x20, true), [[0x47FF0, 0x48000], [0x50000, 0x50010]]);
  assert.throws(() => splitSize(0x4FFF0, 0x57000), /same half/);
});

test('a split file covers only its own half', () => {
  const f = new DbFile({ name: 'a', type: 'Bin', start: 0x4FFF0, end: 0x58010, split: true });
  assert.deepEqual([0x4FFF0, 0x50000, 0x58000, 0x58010].map((x) => f.contains(x)), [true, false, true, false]);
});

// Records a loader walks one after another: a chain in the lower halves of banks 1 and 2, and two other files
function chained(memoryMode = 'Hi', pinnedLayout = false) {
  const rom = new Uint8Array(0x40000).fill(0xEE);
  const entries = [
    { name: 'r0', start: 0x10000, end: 0x16000, chain: 'sfx', upper: false },
    { name: 'r1', start: 0x16000, end: 0x21000, chain: 'sfx', upper: false, split: true },
    { name: 'r2', start: 0x21000, end: 0x21100, chain: 'sfx', upper: false },
    { name: 'x', start: 0x30000, end: 0x31000 },
    { name: 'y', start: 0x31000, end: 0x34000 },
  ];
  const files = entries.map((e) => load(e, rom));
  const layoutRoot = { ...root, config: { ...config, memoryMode, pinnedLayout }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) };
  new RomLayout(files, layoutRoot).organize();
  return files;
}

test('a chain is laid back to back from the start of its page and keeps to its half', () => {
  const [r0, r1, r2, x, y] = chained();
  assert.deepEqual([r0.location, r1.location, r2.location], [0x10000, 0x16000, 0x21000]);
  assert.equal(r1.split, true);
  assert.deepEqual(dataRanges(r1.location, r1.size, true), [[0x16000, 0x18000], [0x20000, 0x21000]]);
  for (const f of [x, y]) for (const [s, e] of [[0x10000, 0x18000], [0x20000, 0x21100]]) assert.ok(f.location >= e || f.location + f.size <= s, f.name);
});

test('a file that files.json does not list joins the chain of its folder, at the end', () => {
  const rom = new Uint8Array(0x40000).fill(0xEE);
  const entries = [
    { name: 'r0', start: 0x10000, end: 0x10100, chain: 'sfx', group: 'sfx', upper: false },
    { name: 'r1', start: 0x10100, end: 0x10200, chain: 'sfx', group: 'sfx', upper: false },
  ];
  const files = entries.map((e) => Object.assign(load(e, rom), { folder: 'C:/game/extracted/sfx' }));
  const added = (name, folder) => Object.assign(new ChunkFile(type, name), { rawData: new Uint8Array(0x40), size: 0x40, folder });
  const [r3, r2, other] = [added('r3', 'C:/game/mod/sfx'), added('r2', 'C:/game/extracted/sfx'), added('x', 'C:/game/extracted/misc')];
  files.unshift(r3, other, r2);
  const layout = new RomLayout(files, { ...root, config: { ...config, pinnedLayout: false }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) });
  layout.organize();
  assert.deepEqual(layout.chains.get('sfx').map((f) => f.name), ['r0', 'r1', 'r2', 'r3']);
  assert.deepEqual([r2.location, r3.location], [0x10200, 0x10240]);
  assert.equal(other.chain, undefined);
});

test('a pinned chain stays where it was', () => {
  const [r0, r1, r2] = chained('Hi', true);
  assert.deepEqual([r0.location, r1.location, r2.location], [0x10000, 0x16000, 0x21000]);
});

test('in LoROM a chain runs straight on into the next bank', () => {
  const rom = new Uint8Array(0x20000).fill(0xEE);
  const entries = [{ name: 'a', start: 0x8000, end: 0xFF00, chain: 'c' }, { name: 'b', start: 0xFF00, end: 0x10100, chain: 'c' }];
  const files = entries.map((e) => load(e, rom));
  new RomLayout(files, { ...root, config: { ...config, memoryMode: 'Lo', pinnedLayout: false }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) }).organize();
  assert.deepEqual(files.map((f) => [f.location, f.split]), [[0x8000, undefined], [0xFF00, undefined]]);
});

test('without pinnedLayout a file with upper set goes only into that half of a bank', () => {
  const rom = new Uint8Array(0x40000).fill(0xEE);
  const entries = [{ name: 'low', start: 0x18000, end: 0x18100, upper: false }, { name: 'high', start: 0x10000, end: 0x10100, upper: true }, { name: 'any', start: 0x20000, end: 0x20100 }];
  const files = entries.map((e) => load(e, rom));
  new RomLayout(files, { ...root, config: { ...config, pinnedLayout: false }, files: [] }).organize();
  assert.equal(files[0].location & 0x8000, 0);
  assert.equal(files[1].location & 0x8000, 0x8000);
});

test('without pinnedLayout a crossPage file is packed like any other, and one larger than a page stays inside one bank', () => {
  const rom = new Uint8Array(0x40000).fill(0xEE);
  const free = { ...root, config: { ...config, pinnedLayout: false }, files: [] };
  const entries = [
    { name: 'small', start: 0x17000, end: 0x19000, crossPage: true },
    { name: 'large', start: 0x2C000, end: 0x3A000, crossPage: true },
    { name: 'other', start: 0x20000, end: 0x24000 },
  ];
  const files = entries.map((e) => load(e, rom));
  new RomLayout(files, free).organize();
  const [small, large] = files;
  assert.equal(small.location >> 15, (small.location + small.size - 1) >> 15, 'small fits in one page');
  assert.equal(large.location >> 16, (large.location + large.size - 1) >> 16, 'large stays in one bank');
  for (const a of files) for (const b of files) if (a !== b) assert.ok(a.location + a.size <= b.location || b.location + b.size <= a.location, a.name + ' overlaps ' + b.name);
});

test('pinned layout: a block from several places in the ROM is placed run by run', () => {
  const blockType = new DbFileType({ name: 'Assembly', extension: 'asm', type: 'Assembly', isBlock: true });
  const file = new ChunkFile(blockType, 'blk');
  const part = (label, size) => { const p = new AsmBlock(file, 0, size, label); return p; };
  file.parts = [part('A', 4), part('B', 2), part('C', 6)];
  file.originalRuns = [{ start: 0x8000, end: 0x8006, label: 'A' }, { start: 0x9000, end: 0x9006, label: 'C' }];
  const all = [file], asm = [file];
  RomProcessor.splitRuns(all, asm, true);
  assert.equal(all.length, 2);
  assert.deepEqual(all.map(f => [f.name, f.originalLocation, f.originalSize, f.size]), [['blk', 0x8000, 6, 6], ['blk@009000', 0x9000, 6, 6]]);
  assert.equal(all[1].parts[0].file, all[1]);
  assert.equal(asm.length, 2);

  // a run whose first label is gone: the block stays whole
  const whole = new ChunkFile(blockType, 'whole');
  whole.parts = [new AsmBlock(whole, 0, 4, 'A'), new AsmBlock(whole, 0, 6, 'X')];
  whole.originalRuns = [{ start: 0x8000, end: 0x8004, label: 'A' }, { start: 0x9000, end: 0x9006, label: 'C' }];
  const all2 = [whole];
  RomProcessor.splitRuns(all2, [whole], true);
  assert.equal(all2.length, 1);
  assert.equal(whole.parts.length, 2);
});

test('a block that cannot be placed is reported with its bank, the room there and a hint', () => {
  const blockType = new DbFileType({ name: 'Assembly', extension: 'asm', type: 'Assembly', isBlock: true });
  // bank $01, upper half: a file keeps 0x1C000..0x20000, the block grew from 0x6000 to 0x7000 bytes at 0x18000
  const blk = new ChunkFile(blockType, 'chunk_018000', 0x7000);
  blk.parts = [new AsmBlock(blk, 0, 0x7000, 'chunk_018000')];
  Object.assign(blk, { bank: 1, originalLocation: 0x18000, originalSize: 0x6000, group: 'system' });
  const rom = new Uint8Array(0x20000).fill(0xEE);
  const other = load({ name: 'gfx', start: 0x1C000, end: 0x20000 }, rom);
  const layoutRoot = { ...root, files: [new DbFile({ type: 'Bin', name: 'gfx', start: 0x1C000, end: 0x20000 })] };
  let caught;
  try { new RomLayout([blk, other], layoutRoot).organize(); } catch (e) { caught = e; }
  assert.ok(caught instanceof LayoutError);
  const [u] = caught.unplaced;
  assert.equal(caught.unplaced.length, 1);
  assert.deepEqual(
    [u.name, u.kind, u.group, u.size, u.originalSize, u.expectedBank, u.bankBound, u.upper, u.expectedFree, u.expectedLargestGap, u.largestGap, u.largestGapBank, u.shortBy],
    ['chunk_018000', 'block', 'system', 0x7000, 0x6000, 1, true, true, 0x4000, 0x4000, 0x4000, 1, 0x3000]);
  assert.match(u.hint, /differs from its ROM range by \+4096 bytes/);
  assert.deepEqual(u.takenBy, ['gfx']);
  assert.match(caught.message, /^Unable to match 1 files\r\nchunk_018000: block system, 28672 bytes; was 018000\.\.01E000 \(24576 bytes\); bound to bank \$01 upper: 16384 free, largest gap 16384; largest usable gap 16384 in bank \$01, short by 12288; rules: bank-bound/);
});

test('the 16 bytes before the header are free unless the extended header is written', async () => {
  const { snes } = await import('../../dist/index.mjs');
  const rom = new Uint8Array(0x20000).fill(0xFF);
  const place = (developerId) => {
    const entries = [{ name: 'pad', start: 0xF000, end: 0xFFC0 }];
    const files = entries.map((e) => load(e, rom));
    const layoutRoot = { ...root, headers: snes.headers, config: { ...config, developerId }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) };
    new RomLayout(files, layoutRoot).organize();
    return files[0].location;
  };
  assert.equal(place(180), 0xF000);
  assert.notEqual(place(51), 0xF000);
});

test('a chain is laid out in the order of its files in the ROM, whatever order files.json lists them in (rs1-R3)', () => {
  const rom = new Uint8Array(0x20000).fill(0xEE);
  const entries = [{ name: 'late', start: 0x8100, end: 0x8200, chain: 'c' }, { name: 'early', start: 0x8000, end: 0x8100, chain: 'c' }];
  const files = entries.map((e) => load(e, rom));
  const layout = new RomLayout(files, { ...root, config: { ...config, memoryMode: 'Lo', pinnedLayout: false }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) });
  layout.organize();
  assert.deepEqual(layout.chains.get('c').map((f) => f.name), ['early', 'late']);
  assert.ok(files[0].location > files[1].location);
});

test('a free layout that would grow the ROM is packed again by subset sum (rs1-R4)', () => {
  // largest first leaves too little room in the two pages (the first ends at the header), and the 64-byte files go to a
  // third; two pages can hold all
  const sizes = [16150, 16203, 16499, 16466, 64, 64];
  const rom = new Uint8Array(0x10000).fill(0xEE);
  let at = 0;
  const entries = sizes.map((size, i) => { const e = { name: `f${i}`, start: at, end: at + size }; at += size; return e; });
  entries.push({ name: 'cross', start: at, end: at + 8, crossPage: true });
  const files = entries.map((e) => load(e, rom));
  const layout = new RomLayout(files, { ...root, config: { ...config, memoryMode: 'Lo', pinnedLayout: false }, files: entries.map((e) => new DbFile({ type: 'Bin', ...e })) });
  const log = console.log; console.log = () => {};
  let pages;
  try { pages = layout.organize(); } finally { console.log = log; }
  assert.equal(pages, 2);
  assert.ok(files.every((f) => f.location + f.size <= 0x10000), files.map((f) => `${f.name} ${f.location}`).join(', '));
});

test('a move test places the movable blocks away from their old ranges and keeps everything else in place (brainlord-R2)', () => {
  const blockType = new DbFileType({ name: 'Assembly', extension: 'asm', type: 'Assembly', isBlock: true });
  const block = (name, start, size, bank) => {
    const f = new ChunkFile(blockType, name);
    f.parts = [new AsmBlock(f, 0, size, name)];
    Object.assign(f, { size, location: start, originalLocation: start, originalSize: size, bank, upper: true });
    return f;
  };
  const run = (moveTest) => {
    const files = [block('mov', 0x18000, 0x100), block('fix', 0x18100, 0x80, 1), block('other', 0x18180, 0x40)];
    const layout = new RomLayout(files, { ...root, files: [], config: { ...config, pinnedLayout: false, moveTest } });
    layout.organize();
    return { at: Object.fromEntries(files.map(f => [f.name, f.location])), moved: layout.moved };
  };
  const outside = (to, size, [a, b]) => to + size <= a || to >= b;

  const all = run({});
  assert.equal(all.at.fix, 0x18100, 'a block with ?BANK keeps its place');
  assert.deepEqual(all.moved.map(m => m.name).sort(), ['mov', 'other']);
  for (const m of all.moved) assert.ok(outside(m.to, m.size, m.from[0]), `${m.name} stays out of its old range`);
  assert.deepEqual(all.moved.find(m => m.name === 'mov').from, [[0x18000, 0x18100]]);

  const one = run({ only: ['mov'] });
  assert.deepEqual(one.moved.map(m => m.name), ['mov']);
  assert.equal(one.at.other, 0x18180, 'a block not named keeps its place');
  assert.ok(outside(one.at.mov, 0x100, [0x18000, 0x18100]));

  assert.throws(() => run({ only: ['nosuch'] }), /move test: not a block of the ROM: nosuch/);

  // a block placed run by run (its pieces are `<block>@<location>`) is named by the block (iog-R3)
  const files = [block('blk', 0x18000, 0x40), block('blk@019000', 0x19000, 0x40), block('keep', 0x18040, 0x40)];
  const layout = new RomLayout(files, { ...root, files: [], config: { ...config, pinnedLayout: false, moveTest: { only: ['blk'] } } });
  layout.organize();
  assert.deepEqual(layout.moved.map(m => m.name).sort(), ['blk', 'blk@019000']);
  assert.equal(files[2].location, 0x18040);
});
