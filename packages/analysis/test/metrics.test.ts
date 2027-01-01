/** The metrics of a region: what is mapped, what supports it, what explains it. The ROMs here are made up. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { opcodeTable } from '../src/census/census.ts';
import { sameInstructions } from '../src/port/port.ts';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { CHECK, collectEvidence, DISPUTED, NOTHING, REFERENCE, REVIEW, strangeText, TRACE } from '../src/metrics/evidence.ts';
import type { EvidenceInput } from '../src/metrics/evidence.ts';
import { checkFiles } from '../src/metrics/files.ts';
import { CORE_TYPES, HAND_KINDS, generatedKinds, generatedName, kindsOfType } from '../src/metrics/generated.ts';
import { bankBytes, commentProblem, measureDocumented, namedInCodePart, namedInDataPart, namedThroughParent, PIECE_MAX, unrolledInstructions } from '../src/metrics/documented.ts';
import { noteProblem, templateLeads } from '../src/audit/note-floor.ts';
import { buildMap, hasStarted, isRawType } from '../src/metrics/map.ts';
import { extractTypes } from '../src/metrics/extract-types.ts';
import type { MapInput } from '../src/metrics/map.ts';
import { baseWithAddress, mappedOf, measureRegion, metricsLine, mixedFillers, numberVectors, percent, printMetrics, regionConflicts, sameRoutines, similarShares, typeSizer, unnamedByPart } from '../src/metrics/metrics.ts';
import { renamedReviews, runReview } from '../src/metrics/review.ts';
import { applyNames } from '../src/notes/names.ts';
import { enteredOffsets, executedRanges, readRanges, runTrace } from '../src/metrics/trace.ts';
import type { TraceFile } from '../src/metrics/trace.ts';
import { checkFillers, namedTraces } from '../src/metrics/filler-check.ts';
import { loadGameProject } from '../src/project.ts';
import { quiet, writeJson } from './helpers.ts';

const input = (more: Partial<MapInput>): MapInput => ({ memoryMode: 'Lo', size: 0x10000, blocks: {}, files: {}, types: {}, names: [], extendedHeader: false, ...more });

describe('Mapped', () => {
    test('each byte counts once, for the most specific entry', () => {
        const map = buildMap(input({
            blocks: { g: { a: { parts: { a1: { start: 0, end: 100, type: 'Code' }, a2: { start: 100, end: 200, type: 'Binary' } } }, b: { start: 200, end: 300, type: 'Binary' } } },
            types: { 40: 'Binary', 120: 'Word', 5000: 'Word' }, names: [50, 130],
            files: { g: { '': { f: { start: 250, end: 280, type: 'Bitmap' }, u: { start: 280, end: 290, type: 'Unknown' } } } },
        }));
        // a1 without 40-50 (Binary up to the next name), 120-130 of a2, the bitmap, the header
        assert.equal(map.mapped, 90 + 10 + 30 + 64);
        assert.equal(map.binary, 10 + 90 + 60 + 10);
        assert.equal(map.entries[map.owner[125] - 1].type, 'Word');
        assert.equal(map.owner[4000], 0, 'a types entry outside every part does nothing');
        assert.equal(hasStarted(map), true);
    });

    test('raw types, also behind a pointer, say nothing; a region with only a header has not started', () => {
        for (const type of ['Binary', 'Binary(10)', '&Binary', '@Binary!', 'Unknown']) assert.equal(isRawType(type), true, type);
        for (const type of ['Code', 'BinaryTree', 'Word', '&Code', 'Filler']) assert.equal(isRawType(type), false, type);
        const map = buildMap(input({ blocks: { g: { all: { start: 0, end: 0x10000, type: 'Binary' } } } }));
        assert.equal(map.mapped, 64);
        assert.equal(hasStarted(map), false);
        assert.equal(buildMap(input({ memoryMode: 'Hi', extendedHeader: true, size: 0x20000 })).owner[0xFFB0] > 0, true);
    });

    test('a file that keeps to one half of each bank covers only that half; filler with several values is Binary', () => {
        const files = { g: { '': { s: { start: 0x4000, end: 0x14000, type: 'Bitmap', split: true }, pad: { start: 0x9000, end: 0x9010, type: 'Filler' }, junk: { start: 0x9010, end: 0x9020, type: 'Filler' } } } };
        const rom = new Uint8Array(0x20000);
        rom[0x9015] = 7;
        const map = buildMap(input({ size: 0x20000, memoryMode: 'Hi', files }));
        assert.deepEqual([map.owner[0x4000] > 0, map.owner[0x8000], map.owner[0x10000] > 0, map.owner[0x14000]], [true, 0, true, 0]);
        assert.deepEqual(mixedFillers(map, rom), ['junk']);
        assert.equal(buildMap(input({ size: 0x20000, memoryMode: 'Hi', files, mixedFillers: new Set(['junk']) })).binary, 16);
    });

    test('a file whose type reads as Binary, and a bare Byte or Word array of 64 bytes or more, count as not mapped', () => {
        const map = buildMap(input({
            blocks: { g: {
                big: { start: 0, end: 0x100, type: 'Word' }, small: { start: 0x100, end: 0x13F, type: 'Byte' },
                ptrs: { start: 0x200, end: 0x300, type: '&Word' }, rec: { start: 0x300, end: 0x400, type: 'Stat' },
                hex: { start: 0x400, end: 0x500, type: 'Binary' },
            } },
            files: { g: { '': { res: { start: 0x1000, end: 0x1100, type: 'PackedResource' }, pic: { start: 0x1100, end: 0x1200, type: 'Tiles' } } } },
            fileTypes: { PackedResource: { type: 'Binary' }, Tiles: { type: 'Bitmap' } },
        }));
        assert.equal(map.arrays, 0x100, 'the Word array; the Byte array of 63 bytes still counts');
        assert.equal(map.opaque, 0x100);
        assert.equal(map.binary, 0x100);
        assert.equal(map.mapped, 0x3F + 0x100 + 0x100 + 0x100 + 64);
        assert.deepEqual(map.rawBlocks.map(b => [b.name, b.kind]), [['big', 'array'], ['hex', 'binary'], ['res', 'opaque']]);
        assert.equal(map.typed[0x10], 0);
    });
    test('a file of type Input (recorded pad input) counts as mapped; the same file as Binary does not (brainlord-R6)', () => {
        const files = { g: { '': { demoinput_015000: { start: 0x1000, end: 0x1A00, type: 'DemoInput' } } } };
        const asInput = buildMap(input({ files, fileTypes: { DemoInput: { type: 'Input' } } }));
        const asBinary = buildMap(input({ files, fileTypes: { DemoInput: { type: 'Binary' } } }));
        assert.equal(isRawType('Input'), false);
        assert.deepEqual([asBinary.mapped, asBinary.opaque], [64, 0xA00]);
        assert.deepEqual([asInput.mapped, asInput.opaque], [64 + 0xA00, 0]);
        assert.deepEqual(asInput.rawBlocks, []);
    });
});

describe('what the extract reads with another type (evermore-R17, terranigma-R20, mariokart-F10, terranigma-F11)', () => {
    const asm = [
        'main {\n    RTS ; {0}\n}\n', 'binary_000004 #01020304\n', 'code_000008 {\n    RTS ; {8}\n}\n',
        'blob #0102\n', 'script_000050 [\n  End <  >   ;00\n]\n', 'named_target [\n  End <  >   ;00\n]\n',
        'calls [\n  Call < !script_000050 >   ;00\n  Call < !named_target >   ;01\n]\n',
    ].join('\n');
    const blocks = { g: { chunk: { parts: { main: { start: 0, end: 64, type: 'Code' }, blob: { start: 64, end: 128, type: 'Binary' }, calls: { start: 128, end: 134, type: 'Word' } } } } };
    const measure = (types: Record<string, string>) => {
        const dir = mkdtempSync(join(tmpdir(), 'gaia-extract-types-'));
        try {
            mkdirSync(join(dir, 'g'));
            writeFileSync(join(dir, 'g', 'chunk.asm'), `-----\n\n${asm}`);
            const tree = loadAsmTree(dir), base = input({ blocks, types }), map = buildMap(base);
            const found = extractTypes(tree, map, new Map([['main', 0], ['blob', 64], ['calls', 128], ['named_target', 96]]), ['Script', 'Binary']);
            return { found, before: map, after: buildMap({ ...base, extractTypes: found }) };
        } finally { rmSync(dir, { recursive: true, force: true }); }
    };

    test('a routine after a types.json entry ends the entry where the extract ends it', () => {
        const { found, before, after } = measure({ 4: 'Binary' });
        assert.deepEqual(found.filter(x => x.type === 'Code'), [{ name: 'code_000008', at: 8, end: 64, type: 'Code' }]);
        assert.equal(before.entries[before.owner[8] - 1].type, 'Binary', 'without it the entry ran to the end of the part');
        assert.equal(after.entries[after.owner[8] - 1].type, 'Code');
        assert.equal(after.entries[after.owner[5] - 1].type, 'Binary', 'the table itself stays what types.json says');
        assert.equal(after.mapped - before.mapped, 56 + 16, 'and the script target of the next test');
    });

    test('a member type target inside Binary counts by the type of its generated label', () => {
        const { found, before, after } = measure({});
        assert.deepEqual(found, [{ name: 'script_000050', at: 80, end: 96, type: 'Script' }], 'not the named target: the extract does not show its type');
        assert.equal(after.mapped - before.mapped, 16);
        assert.equal(after.binary, before.binary - 16);
    });

    test('nothing where the map already has the type, or types.json says Binary at the target itself', () => {
        assert.deepEqual(measure({ 8: 'Code', 80: 'Binary' }).found, []);
    });
});

describe('filler with more than one value (terranigma-F3)', () => {
    const files = { g: { '': { junk: { start: 0x1000, end: 0x1100, type: 'Filler' }, inner: { start: 0x1080, end: 0x1090, type: 'Bitmap' } } } };
    const map = buildMap(input({ files })), sha1 = 'a'.repeat(40);
    const trace = (more: Partial<TraceFile> = {}): TraceFile => ({ format: 1, game: 'toy', region: 'us', date: '2026-12-27', rom: sha1, what: 'x', executed: [[0, 0x100]], read: [[0x800, 0x1000], [0x1100, 0x1200]], ...more });
    const check = (note: string | undefined, traces: Record<string, TraceFile>) => checkFillers({ map, mixed: ['junk'], noteOf: () => note, traces: new Map(Object.entries(traces)), region: 'us', sha1 })[0];

    test('the mark names traces by file name', () => {
        assert.equal(namedTraces('Bank-end noise.'), null);
        assert.deepEqual(namedTraces('Bank-end noise. Checked filler: us-a.json and us-b.json show no read; a search of the code found no pointer.'), ['us-a.json', 'us-b.json']);
        assert.deepEqual(namedTraces('Checked filler: a search of the code.'), []);
    });

    test('counts only when every named trace can say so and no trace used it', () => {
        const good = { 'us-a.json': trace() };
        assert.deepEqual(check('Checked filler: us-a.json, no read.', good), { name: 'junk', bytes: 0xF0, counted: true, traces: ['us-a.json'], why: 'no run and no read in us-a.json' });
        assert.match(check(undefined, good).why, /no note with "Checked filler: <trace>\.json/);
        assert.match(check('Nothing reads it, by trace.', good).why, /no note with/, 'words without the mark count nothing');
        assert.match(check('Checked filler: a search of the code.', good).why, /names no trace file/);
        assert.match(check('Checked filler: us-b.json.', good).why, /us-b\.json: no such trace/);
        assert.match(check('Checked filler: us-a.json.', { 'us-a.json': trace({ read: undefined }) }).why, /has no read ranges: make it again/);
        assert.match(check('Checked filler: us-a.json.', { 'us-a.json': trace({ rom: 'b'.repeat(40) }) }).why, /another ROM/);
        assert.match(check('Checked filler: us-a.json.', { 'us-a.json': trace({ region: 'jp' }) }).why, /a trace of jp/);
        assert.match(check('Checked filler: us-a.json.', { 'us-a.json': trace({ read: [[0x10F0, 0x1101]] }) }).why, /us-a\.json read it at 0010F0/);
        // the bytes of a file inside it are not its own
        assert.equal(check('Checked filler: us-a.json.', { 'us-a.json': trace({ read: [[0x1080, 0x1090]] }) }).counted, true);
        // a trace the note does not name speaks against it as well
        const other = { ...good, 'us-b.json': trace({ read: [], executed: [[0x1000, 0x1002]] }) };
        assert.match(check('Checked filler: us-a.json.', other).why, /us-b\.json ran code in it at 001000/);
        assert.equal(check('Checked filler: us-a.json.', { ...good, 'jp-b.json': trace({ region: 'jp', read: [[0, 0x8000]] }) }).counted, true, 'a trace of another region says nothing here');
    });

    test('a whole region: Binary without a check, mapped with one, and the same without the ROM', () => withGame({ g: { all: { start: 0, end: 0x7FC0, type: 'Code' } } }, async ({ root, folder, rom, load, extract }) => {
        rom[0x7050] = 0xFF;
        writeFileSync(join(root, 'local/toy.sfc'), rom);
        writeJson(root, 'games/toy/regions/us/fileTypes.json', { Assembly: { extension: 'asm', type: 'Assembly', isBlock: true }, Filler: { extension: 'fill', type: 'Filler', pinnedOnly: true } });
        writeJson(root, 'games/toy/regions/us/files.json', { g: { '': { filler_7000: { start: 0x7000, end: 0x7100, type: 'Filler' } } } });
        await extract();
        const before = await measureRegion(await load());
        assert.deepEqual([before.lists.mixedFillers, before.lists.fillerChecks?.[0].why], [['filler_7000'], 'no note with "Checked filler: <trace>.json ..."']);
        assert.match(printMetrics(before).join('\n'), /counted as Binary.*\n    filler_7000: no note with/);

        const { crc32 } = await import('node:zlib'), flags = Buffer.alloc(rom.length), path = join(root, 'local/run.cdl'), head = Buffer.alloc(9);
        flags.fill(1, 0, 0x11);
        flags.fill(2, 0x7FC0, 0x8000);
        head.write('CDLv2', 'latin1'); head.writeUInt32LE(crc32(rom), 5);
        writeFileSync(path, Buffer.concat([head, flags]));
        assert.equal(quiet(await load().then(p => () => runTrace(p, path, { what: 'the title screen', date: '2026-12-27' }))).value, true);
        assert.deepEqual(JSON.parse(readFileSync(join(root, 'metrics/toy/traces/us-run.json'), 'utf-8')).read, [[0x7FC0, 0x8000]]);
        writeJson(root, 'games/toy/notes/us/blockNotes/bank00.json', { filler_7000: 'Bank-end noise. Checked filler: us-run.json shows no run and no read of it.' });
        const after = await measureRegion(await load());
        assert.deepEqual([after.mapped.bytes - before.mapped.bytes, after.lists.mixedFillers, after.lists.fillerChecks?.[0].counted], [0x100, [], true]);
        assert.match(printMetrics(after).join('\n'), /nobody uses, counted as mapped: 1\n    filler_7000: no run and no read in us-run\.json/);
        assert.deepEqual(mappedOf(folder, 'us', after), { bytes: after.mapped.bytes, binary: after.mapped.binary, of: 0x8000, opaque: 0, arrays: 0 });

        // the trace read it after all: Binary again
        flags.fill(2, 0x7040, 0x7041);
        writeFileSync(path, Buffer.concat([head, flags]));
        quiet(await load().then(p => () => runTrace(p, path, { what: 'the title screen', date: '2026-12-27' })));
        const read = await measureRegion(await load());
        assert.deepEqual([read.mapped.bytes, read.lists.fillerChecks?.[0].why], [before.mapped.bytes, 'us-run.json read it at 007040']);
    }));
});

/** Evidence of a LoROM whose NMI vector leads to $8000, offset 0. `asm` has the address tags of an extract */
function evidence(asm: string, blocks: Record<string, [number, number, string]>, bytes: Record<number, number[]> = {}, more: Partial<EvidenceInput> = {}, map: Partial<MapInput> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-evidence-')), rom = new Uint8Array(0x8000).fill(0xEA);
    rom.fill(0, 0x7FC0);
    rom[0x7FEB] = 0x80;
    for (const [at, list] of Object.entries(bytes)) rom.set(list, Number(at));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'chunk.asm'), `-----\n\n${asm}`);
        const parts = Object.fromEntries(Object.entries(blocks).map(([name, [start, end, type]]) => [name, { start, end, type }]));
        const built = buildMap(input({ size: 0x8000, blocks: { g: { chunk: { parts } } }, ...map }));
        const size: Record<number, number> = { 0xEA: 1, 0x60: 1, 0x20: 3, 0xBD: 3, 0xA9: 3, 0x7C: 3, 0xD0: 2, 0x02: 2 };
        const result = collectEvidence({
            tree: loadAsmTree(dir), rom, map: built, loRom: true, offsets: new Map(Object.entries(blocks).map(([n, p]) => [n, p[0]])), entryPoints: [],
            size: at => size[rom[at]] ?? 1, halts: id => id === 9, typeSize: t => (t === 'Word' || t[0] === '&' ? 2 : null), strings: [{ delimiter: '`', hexCommands: new Set(['0A']) }],
            executed: [], files: { broken: new Map(), loose: new Map() }, chains: new Map(), impossible: new Map(), brk: false, reviewed: new Set(), ...more,
        });
        return { ...result, map: built, tree: loadAsmTree(dir), at: (...offsets: number[]) => offsets.map(o => result.state[o]) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('Accuracy', () => {
    test('from the vectors along the code, through a table, and no further', () => {
        const asm = 'Main {\n    JSR $&Sub ; {0}\n    JMP ($&table, X) ; {3}\n}\n\nSub {\n    RTS ; {16}\n    NOP ; {17}\n}\n\ntable [\n  &Far   ;00\n]\n\nFar {\n    RTS ; {48}\n}\n\nLost {\n    RTS ; {64}\n}\n';
        const e = evidence(asm, { Main: [0, 16, 'Code'], Sub: [16, 32, 'Code'], table: [32, 34, '&Code'], Far: [48, 64, 'Code'], Lost: [64, 80, 'Code'] }, { 0: [0x20], 3: [0x7C], 16: [0x60], 48: [0x60], 64: [0x60] });
        assert.deepEqual(e.at(0, 2, 3, 16, 32, 33, 48), Array(7).fill(REFERENCE));
        assert.deepEqual(e.at(17, 64), [NOTHING, NOTHING], 'what stands behind an RTS, and what only the map names');
        assert.deepEqual(e.at(0x7FC0), [CHECK], 'the header');
    });

    test('a branch reaches a label inside a routine, a bank byte or a jump into data verifies nothing', () => {
        const asm = 'Main {\n    BNE next ; {0}\n    RTS ; {2}\n\n  next:\n    LDA #$^words ; {3}\n    JSR $&hex ; {6}\n    RTS ; {9}\n}\n\nwords [\n  #$0001   ;00\n]\n\nhex #0102\n';
        const e = evidence(asm, { Main: [0, 10, 'Code'], words: [32, 34, 'Word'], hex: [40, 42, 'Word'] }, { 0: [0xD0], 2: [0x60], 3: [0xA9], 6: [0x20], 9: [0x60] });
        assert.deepEqual(e.at(0, 3, 6, 9), Array(4).fill(REFERENCE));
        assert.deepEqual(e.at(32, 40), [NOTHING, NOTHING]);
        assert.deepEqual(e.unreferenced, [], 'both have a reference, so neither is lost');
    });

    test('a bank byte verifies what starts its bank half when the routine has no constant for the low word (iog-F9)', () => {
        // Main at $80EA, an entry point; font at offset 0, the start of the bank half
        const asm = (low: string, mnemonic: string) => `font [\n  #$0001   ;00\n]\n\nMain {\n    LDA #$^font ; {234}\n    ${mnemonic} #$${low} ; {237}\n    RTS ; {240}\n}\n`;
        const run = (low: string, mnemonic = 'LDA') => evidence(asm(low, mnemonic), { font: [0, 2, 'Word'], Main: [234, 241, 'Code'] }, { 234: [0xA9], 237: [mnemonic === 'AND' ? 0x29 : 0xA9], 240: [0x60], 0x7FE0: [0xEA, 0x80] }, { entryPoints: [0x7FE0] });
        const computed = run('00FF');
        assert.deepEqual(computed.at(234, 0), [REFERENCE, REFERENCE], '$00FF is no address in LoROM: the low word is computed from 0');
        assert.deepEqual(computed.unverified().map(f => f.name), []);
        assert.deepEqual(run('9000', 'AND').at(0), [REFERENCE], 'a mask builds no address');
        const constant = run('9000');
        assert.deepEqual(constant.at(234, 0), [REFERENCE, NOTHING], 'with $9000 the bank byte may lead into the middle of the half');
        assert.equal(constant.unverified().find(f => f.name === 'font')?.why, 'Main is reached and refers to it, but by a bank byte, which alone says where, not what');
    });

    test('a reference through another bank mirror (label.b80) refers to the label (brainlord-R5)', () => {
        const asm = 'Main {\n    LDA $@ids.b80, X ; {0}\n    LDA $@more.bC0 ; {3}\n    RTS ; {6}\n}\n\nids [\n  #$0001   ;00\n]\n\nmore [\n  #$0002   ;00\n]\n';
        const e = evidence(asm, { Main: [0, 7, 'Code'], ids: [32, 34, 'Word'], more: [40, 42, 'Word'] }, { 0: [0xBD], 3: [0xA9], 6: [0x60] });
        assert.deepEqual(e.at(32, 40), [REFERENCE, REFERENCE]);
        assert.deepEqual(e.unreferenced, []);
        assert.deepEqual(e.tree.refs.filter(r => r.fromLabel === 'Main').map(r => [r.to, r.form, r.qualifier]), [['ids', 'long', null], ['more', 'long', null]]);
    });

    test('a range that does not fit its type, and text with an unknown byte, stay unverified', () => {
        const asm = 'Main {\n    LDA $&words, X ; {0}\n    LDA $&good, X ; {3}\n    LDA $&bad, X ; {6}\n    RTS ; {9}\n}\n\nwords [\n  #$0001   ;00\n]\n\ngood `Hi[0A]you`\n\nbad `Hi[8F]`\n\nnobody `x`\n';
        const e = evidence(asm, { Main: [0, 10, 'Code'], words: [32, 35, 'Word'], good: [40, 44, 'Text'], bad: [50, 53, 'Text'], nobody: [60, 62, 'Text'] }, { 0: [0xBD], 3: [0xBD], 6: [0xBD], 9: [0x60] });
        assert.deepEqual(e.at(32, 40, 50), [NOTHING, REFERENCE, NOTHING]);
        assert.deepEqual(e.unfit.map(f => f.name), ['words', 'bad']);
        assert.deepEqual(e.unreferenced.map(f => [f.name, f.bytes]), [['nobody', 2]]);
        assert.match(strangeText(['`open[>]`'], [{ delimiter: '`', hexCommands: new Set() }])!, /no end/);
        assert.equal(strangeText(['  #$0001 ; a [8F] in a comment'], [{ delimiter: '`', hexCommands: new Set() }]), null);
    });

    test('a string that ends in [>] fits when the next string follows at once, not when data does (blazer-R6)', () => {
        const asm = 'Main {\n    LDA $&runs, X ; {0}\n    LDA $&lost, X ; {3}\n    RTS ; {6}\n}\n\nruns `Hi[>]`\n\nnext `you`\n\nlost `Hi[>]`\n\nwords [\n  #$0001   ;00\n]\n';
        const e = evidence(asm, { Main: [0, 7, 'Code'], runs: [40, 42, 'Text'], next: [42, 45, 'Text'], lost: [50, 52, 'Text'], words: [52, 54, 'Word'] }, { 0: [0xBD], 3: [0xBD], 6: [0x60] });
        assert.deepEqual(e.at(40, 50), [REFERENCE, NOTHING]);
        assert.deepEqual(e.unfit.map(f => [f.name, f.why]), [['lost', 'the text has no end of its own']]);
    });

    test('code inside the records of a table is reached with the table', () => {
        const asm = 'Main {\n    LDA $&actor, X ; {0}\n    RTS ; {3}\n}\n\nactor [\n  actor-def < #00, {\n    NOP ; {33}\n    RTS ; {34}\n  } >   ;00\n]\n';
        const e = evidence(asm, { Main: [0, 4, 'Code'], actor: [32, 35, 'actor-def'] }, { 0: [0xBD], 3: [0x60], 34: [0x60] });
        assert.deepEqual(e.at(32, 33, 34), [REFERENCE, REFERENCE, REFERENCE]);
    });

    test('files: reached by name, a chain from its first one, broken and loose ones not verified', () => {
        const files = { g: { '': { one: { start: 100, end: 110, type: 'S' }, two: { start: 110, end: 120, type: 'S' }, bad: { start: 200, end: 210, type: 'B' }, long: { start: 220, end: 230, type: 'B' } } } };
        const e = evidence('Main {\n    LDA $&one, X ; {0}\n    LDA $&bad, X ; {3}\n    LDA $&long, X ; {6}\n    RTS ; {9}\n}\n', { Main: [0, 10, 'Code'] }, { 0: [0xBD], 3: [0xBD], 6: [0xBD], 9: [0x60] },
            { chains: new Map([['one', ['two']], ['two', []]]), files: { broken: new Map([['bad', 'no']]), loose: new Map([['long', 'ends early']]) } }, { files });
        assert.deepEqual(e.at(100, 110, 200, 220), [REFERENCE, REFERENCE, DISPUTED, NOTHING]);
        assert.deepEqual([e.disputed.map(f => f.name), e.unfit.map(f => f.name)], [['bad'], ['long']]);
    });

    test('a trace verifies code nothing leads to, and disputes data that ran; code no game runs is disputed', () => {
        const asm = 'Main {\n    RTS ; {0}\n}\n\nHidden {\n    NOP ; {16}\n    RTS ; {17}\n}\n\nwords [\n  #$0001   ;00\n]\n\nOdd {\n    STP ; {48}\n}\n';
        const e = evidence(asm, { Main: [0, 1, 'Code'], Hidden: [16, 18, 'Code'], words: [32, 34, 'Word'], Odd: [48, 49, 'Code'] }, { 0: [0x60], 17: [0x60] },
            { executed: [[16, 17], [32, 33]], impossible: new Map([['Odd', 'has a STP']]), reviewed: new Set(['Odd', 'words']) });
        assert.deepEqual(e.at(16, 17, 32, 33, 48), [TRACE, REFERENCE, DISPUTED, REVIEW, DISPUTED], 'a review does not overrule what the bytes say');
        assert.deepEqual(e.disputed.map(f => f.name), ['words', 'Odd']);
    });

    test('data a trace read counts by a trace: only the bytes read, only where the range fits, only from a trace that ran known code (rs1-R28)', () => {
        const asm = 'Main {\n    RTS ; {0}\n}\n\nwords [\n  #$0001   ;00\n  #$0002   ;01\n]\n\nodd [\n  #$0003   ;00\n]\n\nlater [\n  #$0004   ;00\n]\n';
        const blocks: Record<string, [number, number, string]> = { Main: [0, 1, 'Code'], words: [32, 36, 'Word'], odd: [40, 43, 'Word'], later: [48, 50, 'Word'] };
        const files = { g: { '': { tiles: { start: 100, end: 110, type: 'S' }, long: { start: 120, end: 130, type: 'B' } } } };
        const known = { name: 'us-known.json', executed: [[0, 1]] as [number, number][], read: [[32, 34], [40, 43], [100, 104], [120, 122]] as [number, number][] };
        const e = evidence(asm, blocks, { 0: [0x60] }, { files: { broken: new Map(), loose: new Map([['long', 'ends early']]) }, reads: [known] }, { files });
        assert.deepEqual(e.at(32, 33, 34, 35), [TRACE, TRACE, NOTHING, NOTHING], 'the bytes read, not the whole unit');
        assert.deepEqual(e.at(40, 100, 103, 104, 120), [NOTHING, TRACE, TRACE, NOTHING, NOTHING], 'a range that does not fit, and a loose file, count nothing');
        assert.deepEqual(e.unfit.map(f => [f.name, f.why]), [['odd', '3 bytes are no whole number of Word (2) (read by a trace)'], ['long', 'ends early']]);
        assert.deepEqual(e.reads, [{ trace: 'us-known.json', counted: true, bytes: 6, why: 'every byte it ran is code of the map' }]);
        assert.deepEqual(e.unreferenced.map(f => [f.name, f.bytes]), [['long', 10], ['tiles', 6], ['odd', 3], ['words', 2], ['later', 2]], 'what was not read, or does not fit, is still listed');

        // a trace that ran bytes the map does not have as code may have read with that code: none of its reads count
        const stray = { name: 'us-stray.json', executed: [[0, 1], [60, 62]] as [number, number][], read: [[48, 50]] as [number, number][] };
        const left = evidence(asm, blocks, { 0: [0x60] }, { reads: [stray] });
        assert.deepEqual(left.at(48), [NOTHING]);
        assert.deepEqual(left.reads, [{ trace: 'us-stray.json', counted: false, bytes: 0, why: 'it ran 2 bytes the map does not have as code: 2 that the extract does not print as instructions; the first at offset 60 (00003C), outside every part and file' }]);
    });

    test('the typed table right after a call to a routine of inlineTables.json is referred to and reached; the call does not go on (robotrek-R8)', () => {
        const asm = 'Main {\n    JSR $&Jump ; {0}\n}\n\ntable [\n  &A   ;00\n  &B   ;01\n]\n\nJump {\n    RTS ; {16}\n}\n\nA {\n    JSR $&Jump ; {48}\n    RTS ; {51}\n}\n\nB {\n    RTS ; {56}\n}\n';
        const blocks: Record<string, [number, number, string]> = { Main: [0, 3, 'Code'], table: [3, 7, '&Code'], Jump: [16, 17, 'Code'], A: [48, 52, 'Code'], B: [56, 57, 'Code'] };
        const bytes = { 0: [0x20, 0x10, 0x80], 16: [0x60], 48: [0x20, 0x10, 0x80], 51: [0x60], 56: [0x60] };
        const before = evidence(asm, blocks, bytes);
        assert.deepEqual(before.at(0, 16, 3, 48, 56), [REFERENCE, REFERENCE, NOTHING, NOTHING, NOTHING]);
        assert.deepEqual(before.unreferenced.map(f => f.name), ['table']);
        const e = evidence(asm, blocks, bytes, { inlineTables: ['Jump', 'Gone'] });
        assert.deepEqual(e.at(3, 5, 48, 56), [REFERENCE, REFERENCE, REFERENCE, REFERENCE], 'the table, and the routines it points at');
        assert.deepEqual(e.at(51), [NOTHING], 'a call to the routine with code right after it: no table, and it does not go on');
        assert.deepEqual(e.unreferenced, []);
        assert.deepEqual(e.inline, { calls: 2, tables: 1, unknown: ['Gone'] });
    });

    test('a COP command that ends the script ends the code', () => {
        const asm = 'Main {\n    COP [09] ; {0}\n    NOP ; {2}\n}\n';
        assert.deepEqual(evidence(asm, { Main: [0, 3, 'Code'] }, { 0: [2, 9] }).at(0, 2), [REFERENCE, NOTHING]);
        assert.deepEqual(evidence(asm, { Main: [0, 3, 'Code'] }, { 0: [2, 8] }).at(0, 2), [REFERENCE, REFERENCE]);
    });

    test('a label that the list or text before it runs on into has a reference; one after an end, an own loop or another part does not (rs1-R25)', () => {
        const asm = [
            'Main {\n    LDA $&pool, X ; {0}\n    LDA $&shut_000030, X ; {3}\n    LDA $&spelled_000040, X ; {6}\n    LDA $&runs_000050, X ; {9}\n    RTS ; {12}\n}\n',
            // pool runs on into loop_000024; loop_000024 refers only to itself and runs on into the next part
            'pool [\n  ev_set < #01 >   ;00\n]!\n', 'loop_000024 [\n  ev_inc < #00 >   ;00\n  ev_goto < &loop_000024 >   ;01\n]!\n', 'other_part [\n  ev_inc < #00 >   ;00\n]\n',
            // a list with its delimiter, and an empty list that spells it, end; after_spelled_000041 runs on into spelled_00004A
            'shut_000030 [\n  ev_set < #01 >   ;00\n]\n', 'after_shut_000034 [\n  ev_goto < &after_shut_000034 >   ;00\n]!\n',
            'spelled_000040 [ #FF ]!\n', 'after_spelled_000041 [\n  ev_inc < #00 >   ;00\n]!\n', 'spelled_00004A [\n  #FF\n]!\n', 'after_spelled_00004B [\n  ev_inc < #00 >   ;00\n]\n',
            // text without its end runs on into the next string, not into data
            'runs_000050 `Hi[>]`\n', 'next_000052 `you`\n', 'lost_000055 `Hi[>]`\n', 'table_000057 [\n  #$0001   ;00\n]\n',
        ].join('\n');
        const e = evidence(asm, { Main: [0, 13, 'Code'], pool: [32, 44, 'event_script'], other_part: [44, 48, 'event_script'], shut_000030: [48, 80, 'event_script'], runs_000050: [80, 90, 'Text'] },
            { 0: [0xBD], 3: [0xBD], 6: [0xBD], 9: [0xBD], 12: [0x60] });
        assert.deepEqual(e.unreferenced.map(f => f.name).sort(), ['after_shut_000034', 'after_spelled_000041', 'after_spelled_00004B', 'lost_000055', 'other_part', 'table_000057']);
    });
});

test('unverified units, the largest first, with why: no reference, only unverified ones and where that chain begins, a reference not followed, a range that does not fit, bytes a reached unit leaves (rs1-R31)', () => {
    const asm = [
        'Main {\n    JSR $&Sub ; {0}\n    LDA $&bad, X ; {3}\n    LDA #$^words ; {6}\n    RTS ; {9}\n}\n', 'Sub {\n    RTS ; {16}\n    NOP ; {17}\n}\n',
        'words [\n  #$0001   ;00\n]\n', 'bad `Hi[8F]`\n', 'otable [\n  &Behind   ;00\n]\n', 'Behind {\n    JSR $&Deeper ; {64}\n    RTS ; {67}\n}\n', 'Deeper {\n    RTS ; {80}\n}\n',
        'Lost {\n    RTS ; {96}\n}\n', 'seen [\n  &Later   ;00\n]\n', 'Later {\n    RTS ; {128}\n}\n',
        // code that runs on into the next unit leads there
        'Flow {\n    NOP ; {144}\n}\n', 'Next {\n    RTS ; {145}\n}\n',
    ].join('\n');
    const blocks: Record<string, [number, number, string]> = { Main: [0, 10, 'Code'], Sub: [16, 18, 'Code'], words: [32, 34, 'Word'], bad: [40, 43, 'Text'], otable: [48, 50, '&Code'], Behind: [64, 68, 'Code'], Deeper: [80, 81, 'Code'], Lost: [96, 97, 'Code'], seen: [112, 114, '&Code'], Later: [128, 129, 'Code'], Flow: [144, 145, 'Code'], Next: [145, 146, 'Code'] };
    const e = evidence(asm, blocks, { 0: [0x20], 3: [0xBD], 6: [0xA9], 9: [0x60], 16: [0x60], 64: [0x20], 67: [0x60], 80: [0x60], 96: [0x60], 128: [0x60], 145: [0x60] }, { reviewed: new Set(['seen']) });
    const list = e.unverified();
    assert.deepEqual(list.map(f => [f.name, f.bytes, f.kind, f.by ?? null, f.root ?? null]), [
        ['Behind', 4, 'unverified', 'otable', null], ['bad', 3, 'unfit', null, null], ['words', 2, 'not-followed', 'Main', null], ['otable', 2, 'unreferenced', null, null],
        ['Sub', 1, 'partly', null, null], ['Deeper', 1, 'unverified', 'Behind', 'otable'], ['Lost', 1, 'unreferenced', null, null], ['Later', 1, 'not-followed', 'seen', null],
        ['Flow', 1, 'unreferenced', null, null], ['Next', 1, 'unverified', 'Flow', null],
    ]);
    const why = Object.fromEntries(list.map(f => [f.name, f.why]));
    assert.equal(why.Behind, 'only unverified units refer to it: otable; otable: nothing refers to it');
    assert.equal(why.Deeper, 'only unverified units refer to it: Behind; the chain begins at otable: nothing refers to it');
    assert.equal(why.words, 'Main is reached and refers to it, but by a bank byte, which alone says where, not what');
    assert.equal(why.Later, 'seen refers to it, but is verified only by a review, not reached: what it points at is not followed');
    assert.match(why.Sub, /^reached, but 1 of its bytes are not, the first at 000011: code after a jump/);
    assert.match(why.bad, /^the range does not fit its type: the text has a byte without a character/);
    // every unverified typed byte is in one entry of the list
    let open = 0;
    for (let at = 0; at < e.state.length; at++) if (e.map.typed[at] && e.state[at] === NOTHING) open++;
    assert.equal(list.reduce((n, f) => n + f.bytes, 0), open);
});

test('sizes of types: arrays, pointers and structs of fixed members have one', () => {
    const size = typeSizer({ pair: { types: ['Byte', '&Code'] }, two: { types: ['pair', 'pair'] }, list: { types: ['Byte'], delimiter: 0 }, base: { types: ['Byte'] }, kind: { types: ['Word'], parent: 'base' }, loop: { types: ['loop'] } }, { High: { size: 2 } }, { Text: {} });
    assert.deepEqual(['Byte', 'Word', '&x', '@x', 'pair', 'two', 'Word[10]', 'Binary(A)', 'High', '~Word'].map(size), [1, 2, 2, 3, 3, 6, 32, 10, 2, 2]);
    assert.deepEqual(['list', 'base', 'kind', 'Text', 'Code', 'loop', 'nothing'].map(size), Array(7).fill(null));
});

test('a share is never rounded to all or nothing', () => {
    assert.deepEqual([percent(0, 10), percent(1, 100000), percent(99999, 100000), percent(5, 5), percent(1, 0)], ['0.0 %', '<0.1 %', '99.9 %', '100.0 %', '-']);
});

test('names that mean something else in the other region', () => {
    const tree = (asm: string) => { const dir = mkdtempSync(join(tmpdir(), 'gaia-twin-')); try { writeFileSync(join(dir, 'chunk.asm'), `-----\n\n${asm}`); return loadAsmTree(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
    const main = tree('Same {\n    RTS ; {0}\n}\n\nOther {\n    NOP ; {1}\n}\n\nKind {\n    RTS ; {2}\n}\n\ncode_000003 {\n    RTS ; {3}\n}\n');
    const found = regionConflicts(tree('Same {\n    RTS ; {0}\n}\n\nOther {\n    RTS ; {1}\n}\n\nKind #00\n\ncode_000003 #00\n'), main, {});
    assert.equal(found.shared, 3);
    assert.deepEqual(found.conflicts.map(c => c.name), ['Kind', 'Other']);
    assert.deepEqual(found.similar, []);
});

test('iog-F11: a routine that port finds similar is the same routine, an unrelated one still means something else', () => {
    // the base routine, and here the same one with a run inserted before its end (two STX, as iog jp's OpenInventoryScreen
    // lacks), one with a run removed, and one of the same name that is something else
    const body = [0x08, 0xE2, 0x20, 0xA9, 0x01, 0x8D, 0x00, 0x21, 0xA2, 0x00, 0x00, 0x8E, 0x10, 0x00, 0xA9, 0x0F, 0x8D, 0x00, 0x21, 0x22, 0x00, 0x80, 0x01, 0x28, 0x60];
    const base = new Uint8Array(0x100), rom = new Uint8Array(0x100);
    base.set(body, 0);
    rom.set([...body.slice(0, 19), 0x8E, 0xF4, 0x00, 0x8E, 0xF8, 0x00, ...body.slice(19)], 0x20);   // a run inserted near the end
    rom.set([...body.slice(0, 14), ...body.slice(19)], 0x60);                                         // a run removed, past the middle
    rom.set(Array.from({ length: 25 }, (_, i) => 0x40 + i * 7), 0xA0);                                  // something else
    const unit = (label: string, start: number, end: number) => ({ label, start, end, code: true });
    const shares = similarShares([unit('Inserted', 0, 25), unit('Removed', 0, 25), unit('Unrelated', 0, 25), unit('Elsewhere', 0, 25)], base,
        [unit('Inserted', 0x20, 0x20 + 30), unit('Removed', 0x60, 0x60 + 20), unit('Unrelated', 0xA0, 0xA0 + 25)], rom);
    assert.ok(shares.get('Inserted')! >= 0.5 && shares.get('Removed')! >= 0.5, `${shares.get('Inserted')} ${shares.get('Removed')}`);
    assert.ok(shares.get('Unrelated')! < 0.5);
    assert.equal(shares.has('Elsewhere'), false);

    const tree = (asm: string) => { const dir = mkdtempSync(join(tmpdir(), 'gaia-twin-')); try { writeFileSync(join(dir, 'chunk.asm'), `-----\n\n${asm}`); return loadAsmTree(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
    const routine = (name: string, ops: string[]) => `${name} {\n${ops.map((op, i) => `    ${op} ; {${i}}\n`).join('')}}\n\n`;
    const main = tree(routine('Inserted', ['PHP', 'SEP #$20', 'LDA #$01', 'STA $2100', 'JSL $018000', 'PLP', 'RTS']) + routine('Unrelated', ['PHP', 'PLP', 'RTS']) + routine('Kind', ['RTS']));
    const here = tree(routine('Inserted', ['PHP', 'SEP #$20', 'LDA #$01', 'STX $00F4', 'STX $00F8', 'STA $2100', 'JSL $018000', 'PLP', 'RTS']) + routine('Unrelated', ['LDA #$00', 'RTL']) + 'Kind #00\n');
    const found = regionConflicts(here, main, {}, new Map([['Inserted', 0.8], ['Unrelated', 0.2], ['Kind', 0.9]]));
    assert.deepEqual(found.conflicts.map(c => c.name), ['Kind', 'Unrelated']);   // code against data stays a conflict whatever the bytes
    assert.deepEqual(found.similar.map(c => c.name), ['Inserted']);
    assert.match(found.similar[0].why, /instruction 4 is STX.*80 % of the bytes the same/);
    // without the shares (no base ROM) it means something else, as before
    assert.deepEqual(regionConflicts(here, main, {}).conflicts.map(c => c.name), ['Inserted', 'Kind', 'Unrelated']);
});

test('packed files: garbage is broken, unused bytes make a file loose, the end of the packer does not', () => {
    // pairs of (count, value); a count of 0 ends the data
    const pairs = {
        alwaysPacked: true,
        expand(src: Uint8Array, at = 0) { const out: number[] = []; for (; src[at]; at += 2) { if (src[at] > 100) throw new Error('bad count'); for (let i = 0; i < src[at]; i++) out.push(src[at + 1]); } return Uint8Array.from(out); },
        compact(data: Uint8Array) { return Uint8Array.from([...data].flatMap(b => [1, b]).concat(0)); },
    };
    const rom = new Uint8Array(0x8000), put = (at: number, ...bytes: number[]) => rom.set(bytes, at);
    put(0, 2, 5, 1, 6, 0); put(16, 2, 5, 0, 9, 8, 7, 6); put(32, 200, 1, 0); put(48, 2, 5, 0, 1, 2); put(64, 2, 5, 3, 7);
    const file = (start: number, size: number) => ({ start, end: start + size, type: 'P' });
    const module: any = {
        addrModes: core.snes.addressingModes, headers: [], names: {}, config: { memoryMode: 'Lo' }, structs: {}, strings: {}, groups: {}, mnemonics: {}, copdef: {}, blocks: {}, labels: {}, overrides: {}, rewrites: {}, types: {}, transforms: {},
        fileTypes: { P: { extension: 'p', type: 'P', compressed: true, compression: 'Pairs' } }, compression: { Pairs: () => pairs },
        files: { g: { '': { good: file(0, 5), long: file(16, 7), bad: file(32, 3), flushed: file(48, 5), short: file(64, 4) } } },
    };
    const found = checkFiles(core, module, rom);
    assert.deepEqual([[...found.broken.keys()], [...found.loose.keys()].sort()], [['bad'], ['long', 'short']]);
});

test('packed files: a codec that reads the ROM gets the ROM and the file offset, as extraction gives it', () => {
    // each byte of a file is doubled or kept, as a table at 0x7000 says for its ROM offset: the bytes alone do not say
    const table = 0x7000, seen: number[] = [];
    const lookup = {
        alwaysPacked: true,
        expand(src: Uint8Array, at = 0, length = src.length - at) {
            if (src.length <= table) throw new Error('needs the whole ROM');
            seen.push(at);
            const out: number[] = [];
            for (let p = at; p < at + length; p++) out.push(...(src[table + p] ? [src[p], src[p]] : [src[p]]));
            return Uint8Array.from(out);
        },
        compact(data: Uint8Array) { throw new Error(`no table for ${data.length} bytes`); },
    };
    // packs again by the table at its offset, so that a file in one piece round-trips
    const tablePacked = { ...lookup, compact(data: Uint8Array) { const out: number[] = []; for (let i = 0, p = 0x100; i < data.length; p++) { out.push(data[i]); i += rom[table + p] ? 2 : 1; } return Uint8Array.from(out); } };
    const rom = new Uint8Array(0x8000);
    rom.set([1, 2, 3, 4], 0x100); rom.set([1, 1], table + 0x100);
    rom.set([5, 6, 7, 8], 0x200);
    const before = rom.slice();
    const file = (start: number, size: number, type: string) => ({ start, end: start + size, type });
    const module: any = {
        addrModes: core.snes.addressingModes, headers: [], names: {}, config: { memoryMode: 'Lo' }, structs: {}, strings: {}, groups: {}, mnemonics: {}, copdef: {}, blocks: {}, labels: {}, overrides: {}, rewrites: {}, types: {}, transforms: {},
        fileTypes: { T: { extension: 't', type: 'T', compressed: true, compression: 'Table' }, N: { extension: 'n', type: 'N', compressed: true, compression: 'NoCompact' } },
        compression: { Table: () => tablePacked, NoCompact: () => lookup },
        files: { g: { '': { tiles: file(0x100, 4, 'T'), other: file(0x200, 4, 'N') } } },
    };
    const found = checkFiles(core, module, rom);
    assert.deepEqual([...found.broken], [['other', 'N: no table for 4 bytes']]);
    assert.deepEqual([...found.loose], []);
    assert.ok(seen.includes(0x100) && seen.includes(0x200), 'expand was called at the file offsets in the ROM');
    assert.ok(same(rom, before), 'the ROM is not changed');
});

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

/** A game folder with one region, its ROM and its extract */
async function withGame(blocks: object, fn: (game: { root: string; folder: string; rom: Buffer; load: () => ReturnType<typeof loadGameProject>; extract: (tags?: boolean) => Promise<void> }) => Promise<void>) {
    const root = mkdtempSync(join(tmpdir(), 'gaia-metrics-')), folder = join(root, 'games/toy'), rom = Buffer.alloc(0x8000, 0xEA);
    rom.fill(0, 0x7FC0);
    rom.set([0x20, 0x10, 0x80, 0x4C, 0x03, 0x80], 0);   // JSR $8010, then a loop
    rom[0x10] = 0x60;
    rom.writeUInt16LE(0x8000, 0x7FFC);
    const sha1 = createHash('sha1').update(rom).digest('hex');
    try {
        writeJson(root, 'games/toy/game.json', { format: 1, id: 'toy', title: 'Toy', version: '0.1.0', credits: [], regions: { us: { sha1 } } });
        writeJson(root, 'games/toy/regions/us/config.json', { memoryMode: 'Lo', cpuMode: 'Slow', chipset: 0, ramSize: 0, countryCode: 1, developerId: 1, gameTitle: 'TOY', gameVersion: 0, compression: null, emulationReset: 0x8000 });
        writeJson(root, 'games/toy/regions/us/blocks.json', blocks);
        // a struct of one number: a bare Byte or Word array of 64 bytes or more counts as not mapped
        writeJson(root, 'games/toy/regions/us/structs.json', { Pad: { types: ['Byte'] }, Pair: { types: ['Word'] } });
        writeJson(root, 'games/toy/regions/us/fileTypes.json', { Assembly: { extension: 'asm', type: 'Assembly', isBlock: true } });
        mkdirSync(join(root, 'local'), { recursive: true });
        writeFileSync(join(root, 'local/toy.sfc'), rom);
        process.env.TOY_US_ROM = join(root, 'local/toy.sfc');
        const load = () => loadGameProject(folder, { region: 'us' });
        const extract = async (tags = true) => { const p = await load(), db = await p.loadDb(); db.config.emitLineTracking = tags; await core.DbRootUtils.extractAllContent(core.DbRootUtils.fromGameModule(db), p.romPath(), p.extractedDir); core.writeExtractState(p.extractedDir, { status: 'complete' } as any); };
        await extract();
        await fn({ root, folder, rom, load, extract });
    } finally { delete process.env.TOY_US_ROM; rmSync(root, { recursive: true, force: true }); }
}

describe('a whole region', () => {
    test('one Binary part: set up, nothing mapped', () => withGame({ g: { all: { start: 0, end: 0x7FC0, type: 'Binary' } } }, async ({ load }) => {
        const r = await measureRegion(await load(), { date: '2026-12-26' });
        assert.deepEqual([r.stage, r.mapped.bytes, r.mapped.binary, metricsLine(r)], ['setup', 64, 0x7FC0, 'Set up, mapping not started']);
        assert.deepEqual(r.cells, ['.'.repeat(64)]);
    }));

    test('data nothing refers to is listed however small, and a list says when the report keeps only its largest (blazer-R7)', () => withGame({ g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, lost: { start: 0x20, end: 0x28, type: 'Byte' }, rest: { start: 0x28, end: 0x7FC0, type: 'Pad' } } } } }, async ({ load }) => {
        const r = await measureRegion(await load());
        assert.deepEqual(r.lists.unreferencedData.map(f => [f.name, f.bytes]), [['rest', 0x7F98], ['lost', 8]]);
        assert.equal(r.unreferenced.places, 2);
        // rs1-R31: the same places are in the list of what nothing verifies, with the code behind the loop and the RTS, and the text shows why
        assert.deepEqual(r.lists.unverified?.map(f => [f.name, f.bytes, f.kind]), [['rest', 0x7F98, 'unreferenced'], ['code_000011', 15, 'unreferenced'], ['code_000006', 10, 'unreferenced'], ['lost', 8, 'unreferenced']]);
        assert.equal(r.unverified?.bytes, r.lists.unverified?.reduce((n, f) => n + f.bytes, 0));
        assert.ok(printMetrics(r).includes('    rest (000028, 32664 bytes): nothing refers to it'));
        const lines = (report: typeof r, top?: number) => { const all = printMetrics(report, top), at = all.findIndex(l => l.startsWith('  Typed data that nothing refers to')), end = all.findIndex((l, i) => i > at && /^  \S/.test(l)); return all.slice(at + 1, end < 0 ? undefined : end); };
        assert.deepEqual(lines(r, 1), ['    rest (000028, 32664 bytes)', '    ... 1 more (--top=N, --json=<path>)']);
        // a count beyond what the report keeps: the line names the limit, not --top
        assert.deepEqual(lines({ ...r, unreferenced: { ...r.unreferenced, places: 150 } }, 1).at(-1), '    ... 149 more (the report keeps the first 2; --top=N shows up to those)');
    }));

    test('brainlord-F18: --unnamed lists exactly the labels Named counts as unnamed, by part', () => withGame({ g: { a: { parts: { code_008000: { start: 0, end: 0x20, type: 'Code' }, lost: { start: 0x20, end: 0x28, type: 'Byte' }, rest: { start: 0x28, end: 0x7FC0, type: 'Pad' } } } } }, async ({ load }) => {
        const r = await measureRegion(await load()), n = r.documented.named, parts = r.lists.unnamed ?? [];
        assert.ok(n.of > n.labels, 'the made-up game has unnamed labels');
        assert.equal(parts.reduce((sum, p) => sum + p.labels, 0), n.of - n.labels, 'the groups add up to what Named counts as unnamed');
        assert.equal(n.parts, parts.length);
        assert.equal(parts[0].name, 'code_008000');
        const plain = printMetrics(r), listed = printMetrics(r, 1, { unnamed: true });
        assert.ok(plain.some(l => l.startsWith('  Named ') && l.endsWith(`the ${n.of - n.labels} unnamed lie in ${n.parts} part(s), --unnamed lists them`)));
        assert.ok(!plain.some(l => l.startsWith('  Unnamed, by part')), 'only with --unnamed');
        const at = listed.findIndex(l => l.startsWith('  Unnamed, by part'));
        assert.match(listed[at + 1], /^    code_008000 \(000000\): \d+ unnamed, \d+ refs?; code_/);
        if (parts.length > 1) assert.equal(listed[at + 2], `    ... ${parts.length - 1} more (--top=N, --json=<path>)`);
    }));

    test('one Code part: all mapped, next to nothing verified', () => withGame({ g: { all: { start: 0, end: 0x7FC0, type: 'Code' } } }, async ({ folder, load, extract }) => {
        const r = await measureRegion(await load(), { test: 'pass', folder: 'abc' });
        assert.equal(r.mapped.bytes, 0x8000);
        assert.ok(r.verified.bytes / r.mapped.bytes < 0.01, `${r.verified.bytes} bytes verified`);
        assert.equal(r.verified.byReference, 7, 'the loop and the routine it calls');
        assert.deepEqual([r.stage, r.test, r.folder, r.documented.described.ofBlocks], ['started', 'pass', 'abc', 1]);
        // without the ROM, the number is the same
        assert.deepEqual(mappedOf(folder, 'us', r), { bytes: r.mapped.bytes, binary: r.mapped.binary, of: 0x8000, opaque: 0, arrays: 0 });
        const text = JSON.stringify(r);
        assert.ok(!/EAEA|234,234/.test(text), 'no bytes of the ROM');
        await extract(false);
        await assert.rejects(measureRegion(await load()), /no address tags/);
    }));

    test('the milestone: executed bytes outside Code and a vector that is a number hold it at M3; recorded evidence stays', () => withGame({ g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, lost: { start: 0x20, end: 0x28, type: 'Byte' }, rest: { start: 0x28, end: 0x7FC0, type: 'Pad' } } } } }, async ({ root, rom, load }) => {
        const sha1 = createHash('sha1').update(rom).digest('hex');
        writeJson(root, 'metrics/toy/traces/us-boot.json', { format: 1, game: 'toy', region: 'us', date: '2026-12-28', rom: sha1, what: 'boot', executed: [[0, 6], [0x10, 0x11], [0x20, 0x24]] });
        writeJson(root, 'metrics/toy/us.json', { milestone: { reached: 'M3', since: '2026-12-01', evidence: { researched: { date: '2026-12-01', evidence: 'walkthrough/research.md' } } } });
        const r = await measureRegion(await load(), { test: 'pass', date: '2026-12-28', sanity: { wrong: 0, calledHex: 0 } });
        const m = r.milestone!;
        assert.deepEqual([m.ladder, m.reached, m.next, m.since], ['base', 'M3', 'M4', '2026-12-01']);
        assert.equal(m.rungs.find(x => x.id === 'M4')!.now, '4 executed bytes outside Code, in 1 part(s) (lost 4); vectors still numbers: emulationReset');
        assert.deepEqual(m.evidence, { researched: { date: '2026-12-01', evidence: 'walkthrough/research.md' } }, 'the evidence of the report before stays');
        assert.ok(printMetrics(r).some(l => l.startsWith('  Milestone  M3 Traced since 2026-12-01; next M4 Code reached: 4 executed bytes')));
        // without the counts of audit --sanity, M4 is not known when the rest passes
        writeJson(root, 'metrics/toy/traces/us-boot.json', { format: 1, game: 'toy', region: 'us', date: '2026-12-28', rom: sha1, what: 'boot', executed: [[0, 6], [0x10, 0x11]] });
        writeJson(root, 'games/toy/regions/us/config.json', { memoryMode: 'Lo', cpuMode: 'Slow', chipset: 0, ramSize: 0, countryCode: 1, developerId: 1, gameTitle: 'TOY', gameVersion: 0, compression: null, emulationReset: 'Main' });
        const again = (await measureRegion(await load(), { test: 'pass', date: '2026-12-29' })).milestone!;
        assert.deepEqual([again.rungs.find(x => x.id === 'M4')!.ok, again.unknown?.[0], again.next], [null, 'M4', 'M6'], 'Mapped passes, accuracy does not');
    }));

    test('a review counts until its part changes, and verifies only with a reason', () => withGame({ g: { a: { parts: { main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Pad' } } } } }, async ({ root, folder, load }) => {
        const review = (names: string[], options: object) => load().then(p => quiet(() => runReview(p, names, { date: '2026-12-26', ...options })));
        assert.equal((await review(['nope'], { by: 'x' })).value, false);
        assert.equal((await review(['rest'], {})).value, false, 'nobody named');
        assert.equal((await review(['rest'], { by: 'agent-1', verified: 'yes' })).value, false, 'no reason');
        assert.equal((await review(['main'], { by: 'agent-1', checked: 'type,name' })).value, true);
        assert.equal((await review(['rest'], { by: 'User', person: true, verified: 'Read in a hex viewer: it is the noise table.' })).value, true);
        const r = await measureRegion(await load());
        assert.deepEqual([r.verified.byReview, r.documented.reviewed], [0x7FC0 - 0x20, { bytes: 0x7FC0, people: 0x7FC0 - 0x20, agents: 0x20 }]);
        // read with the types inside it, but not with a file in its range
        writeJson(root, 'games/toy/regions/us/files.json', { g: { '': { pic: { start: 0x100, end: 0x200, type: 'Assembly' } } } });
        assert.equal((await measureRegion(await load())).verified.byReview, 0x7FC0 - 0x20 - 0x100);
        rmSync(join(root, 'games/toy/regions/us/files.json'));
        writeJson(root, 'games/toy/regions/us/types.json', { [0x400]: 'Word' });
        assert.equal((await measureRegion(await load())).verified.byReview, 0, 'nobody read the type inside it');
        rmSync(join(root, 'games/toy/regions/us/types.json'));
        const moved = renamedReviews(await load(), new Map([['rest', 'noise_table'], ['other', 'x']]))!;
        assert.deepEqual([moved.count, Object.keys(JSON.parse(moved.text))], [1, ['main', 'noise_table']]);
        assert.equal(renamedReviews(await load(), new Map([['other', 'x']])), null);
        writeJson(root, 'games/toy/regions/us/blocks.json', { g: { a: { parts: { main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Pair' } } } } });
        assert.equal((await measureRegion(await load())).verified.byReview, 0);
        assert.match((await review([], { list: true })).out, /rest .*VOID/);
        assert.equal((await review(['rest'], { remove: true })).value, true);
        assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(folder, 'notes/us/reviews.json'), 'utf-8'))), ['main']);
    }));

    test('names takes the record of a part along', () => withGame({ g: { a: { parts: { a: { start: 0, end: 0x20, type: 'Code' }, byte_008020: { start: 0x20, end: 0x7FC0, type: 'Pad' } } } } }, async ({ root, folder, load, extract }) => {
        const list = async () => quiet(await load().then(p => () => runReview(p, [], { list: true }))).out;
        const said = quiet(await load().then(p => () => runReview(p, ['byte_008020'], { by: 'agent-1', verified: 'Read in a hex viewer: it is the noise table.' })));
        assert.match(said.out, /verified: "Read in a hex viewer: it is the noise table\." \(stored as you see it here/, 'the reason is echoed as stored');
        const spec = writeJson(root, 'local/spec.json', [{ address: 0x20, old: 'byte_008020', new: 'noise_table' }]), project = await load();
        const { value } = quiet(() => applyNames(project, spec));
        assert.deepEqual(value.errors, []);
        assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(folder, 'notes/us/reviews.json'), 'utf-8'))), ['noise_table']);
        assert.match(await list(), /1 record\(s\), 1 current/);
        await extract();
        assert.equal((await measureRegion(await load())).verified.byReview, 0x7FC0 - 0x20);
    }));

    test('a trace is kept as ranges, only from the right ROM, and is evidence', () => withGame({ g: { all: { start: 0, end: 0x7FC0, type: 'Code' } } }, async ({ root, rom, load }) => {
        const { crc32 } = await import('node:zlib'), flags = Buffer.alloc(rom.length), path = join(root, 'local/run.cdl'), out = join(root, 'metrics/toy/traces/us-run.json');
        flags.fill(1, 0x10, 0x11);
        flags[0x10] |= 0x08;
        const write = (crc: number) => { const head = Buffer.alloc(9); head.write('CDLv2', 'latin1'); head.writeUInt32LE(crc, 5); writeFileSync(path, Buffer.concat([head, flags])); };
        const trace = (options: object) => load().then(p => quiet(() => runTrace(p, path, { what: 'the title screen', date: '2026-12-26', ...options })));
        write(12345);
        assert.match((await trace({})).out, /another ROM/);
        write(0);
        assert.match((await trace({})).out, /--unchecked/);
        assert.equal(existsSync(out), false);
        write(crc32(rom));
        assert.equal((await trace({})).value, true);
        assert.deepEqual([JSON.parse(readFileSync(out, 'utf-8')).executed, JSON.parse(readFileSync(out, 'utf-8')).entered], [[[0x10, 0x11]], [0x10]]);
        const r = await measureRegion(await load());
        assert.deepEqual([r.verified.byTrace, r.verified.byReference, r.traces], [1, 6, ['us-run.json']]);
        // a trace of another dump must not stop the gate
        writeFileSync(out, readFileSync(out, 'utf-8').replace(/"rom": "\w+"/, `"rom": "${'0'.repeat(40)}"`));
        const { error } = console, said: string[] = [];
        console.error = (text: string) => { said.push(text); };
        const without = await measureRegion(await load()).finally(() => { console.error = error; });
        assert.deepEqual([without.verified.byTrace, without.traces], [0, []]);
        assert.match(said.join(), /us-run\.json is left out: it was made with another ROM/);
    }));
});

describe('vectors that M4 wants as labels (harvestmoon-F10, terranigma-F7)', () => {
    // LoROM: $8000 is offset 0. An NMI handler at $867B..$8698 that ends with RTI; an IRQ handler at $8699
    const rom = new Uint8Array(0x10000).fill(0xEA);
    rom[0x0698] = 0x40;
    const handlers: [number, number][] = [[0x067B, 0x0699], [0x0699, 0x06B0]];
    const filler = { nativeCop: 0x8698, nativeBrk: 0x8698, nativeAbort: 0x8698, emulationCop: 0x8698, emulationAbort: 0x8698, emulationNmi: 0x8698, emulationBrk: 0x8698 };
    const harvestmoon = { ...filler, nativeNmi: 0x867B, nativeIrq: 0x8699, emulationReset: 'Reset' };
    // a native-mode game whose emulationCop is the middle of a routine that ran; the other emulation vectors are no code addresses
    const terranigma = { nativeCop: 'native_cop', nativeNmi: 'native_nmi', emulationReset: 'emulation_reset', emulationCop: 0xA000, emulationAbort: 0x5000, emulationNmi: 0x20 };
    const ranRoutine: [number, number][] = [[0x1F00, 0x2100]];
    test('a trace that records entries: a vector counts where an interrupt or a call entered', () => {
        assert.deepEqual(numberVectors(harvestmoon, rom, true, [{ name: 'a', executed: handlers, entered: [0x067B, 0x0699] }]), ['nativeNmi', 'nativeIrq']);
        assert.deepEqual(numberVectors(terranigma, rom, true, [{ name: 'a', executed: ranRoutine, entered: [0x1F00] }]), []);
        // a taken emulation vector counts as well; an ABORT vector never: the SNES has no source of ABORT
        assert.deepEqual(numberVectors({ emulationNmi: 0x9000, nativeAbort: 0x9000 }, rom, true, [{ name: 'a', executed: [[0x1000, 0x1010]], entered: [0x1000] }]), ['emulationNmi']);
    });
    test('an older trace without entries: native vectors whose target ran and is no RTI; no emulation vector', () => {
        assert.deepEqual(numberVectors(harvestmoon, rom, true, [{ name: 'a', executed: handlers }]), ['nativeNmi', 'nativeIrq']);
        assert.deepEqual(numberVectors(terranigma, rom, true, [{ name: 'a', executed: ranRoutine }]), []);
        assert.deepEqual(numberVectors(harvestmoon, rom, true, []), [], 'nothing ran');
    });
    test('the reset vector counts always, a label never, HiROM reads the value as the offset', () => {
        assert.deepEqual(numberVectors({ emulationReset: 0xFF70, nativeNmi: 'Nmi' }, rom, false, []), ['emulationReset']);
        assert.deepEqual(numberVectors({ nativeNmi: 0xFF85 }, rom, false, [{ name: 'a', executed: [[0xFF85, 0xFF89]] }]), ['nativeNmi']);
    });
});

test('executed ranges', () => assert.deepEqual(executedRanges(Uint8Array.from([1, 0x11, 2, 0, 1])), [[0, 2], [4, 5]]));
test('entered offsets', () => assert.deepEqual(enteredOffsets(Uint8Array.from([0x39, 1, 0x09, 0x04, 0x08])), [0, 2, 4]));
test('read ranges', () => assert.deepEqual(readRanges(Uint8Array.from([2, 3, 1, 0x12, 0])), [[0, 2], [3, 4]]));

describe('Documented', () => {
    const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';

    test('the floor of a note: words, more than the label, no placeholder, no template', () => {
        assert.equal(noteProblem(note, 'ReadPad'), null);
        assert.match(noteProblem('Reads the pad.', 'ReadPad')!, /3 word\(s\), the floor is 15/);
        assert.match(noteProblem('Read pad routine: the read pad routine reads the pad, the pad is read by this read pad routine for the pad.', 'ReadPad')!, /little more than its label/);
        assert.match(noteProblem(`${note} TODO: check the second read.`, 'ReadPad')!, /placeholder \("TODO"\)/);
        const many = Array.from({ length: 11 }, (_, i) => `Handler for the actor of this room number ${i}, which moves it along its path and turns at walls.`);
        const templates = templateLeads(many);
        assert.equal(templates.size, 1);
        assert.match(noteProblem(many[0], 'ActorHandler', templates)!, /one of 11 that begin "handler for the actor of this"/);
        assert.equal(noteProblem(many[0], 'ActorHandler', templateLeads(many.slice(1))), null, 'ten that share a beginning are no template');
    });

    test('comments: one for each 8 instructions, in routines of more than 16', () => {
        assert.equal(commentProblem(16, 0), null, 'the note covers a short routine');
        assert.equal(commentProblem(24, 3), null);
        assert.match(commentProblem(17, 0)!, /0 of 17 instructions have a comment, the floor is 3/);
        assert.match(commentProblem(24, 2)!, /2 of 24 instructions have a comment, the floor is 3/);
        assert.equal(commentProblem(40, 1, 8, 16, 12), null, 'brainlord-F13: 12 after the unrolled runs');
        assert.match(commentProblem(40, 2, 8, 16, 24)!, /2 of 40 instructions have a comment \(24 with each unrolled run as one copy\), the floor is 3/);
    });

    test('brainlord-F13: an unrolled run, a block 4 times or more in a row whose numbers move by one step, counts as one copy', () => {
        const body = (lines: string[]) => ['Name {', ...lines.map((l, i) => `    ${l} ; {${i}}`), '}'];
        const copy = (k: number) => [`LDA #$&gfx+${(k * 0x400).toString(16).toUpperCase()}`, 'STA $D_ptr', `LDA #$${(0x10 + 8 * k).toString(16).toUpperCase()}`, 'STA $72', 'JSL $@Upload'];
        // 4 copies of 5 instructions with steps $400 and 8: 20 instructions count as 5, the 2 around them stay
        assert.equal(unrolledInstructions(body(['REP #$20', ...[0, 1, 2, 3].flatMap(copy), 'RTL'])), 7);
        // 3 copies are too few; a copy with another step, another label or another addressing mode ends the run
        assert.equal(unrolledInstructions(body([0, 1, 2].flatMap(copy))), 15);
        assert.equal(unrolledInstructions(body([0, 1, 2, 4].flatMap(copy))), 20, 'the last step is $800');
        assert.equal(unrolledInstructions(body([...[0, 1, 2].flatMap(copy), ...copy(3).map(l => l.replace('Upload', 'Other'))])), 20);
        assert.equal(unrolledInstructions(body([...[0, 1, 2].flatMap(copy), ...copy(3).map(l => l.replace('STA $72', 'STA $72,X'))])), 20);
        // other data in each copy (texts, masks that do not move by one step) is no unrolled run: a comment says what differs
        assert.equal(unrolledInstructions(body(['#$8000', '#$4000', '#$2000', '#$1000'].flatMap(m => [`BIT ${m}`, 'BEQ loc_000010']))), 8);
        // one instruction 8 times (a step of 0 too), and sub-labels and comments in between, do not matter
        assert.equal(unrolledInstructions(body([...Array(8).fill('INY'), 'RTS'])), 2);
        assert.equal(unrolledInstructions(body(Array(7).fill('LSR'))), 7, 'fewer than 8 instructions in all');
        assert.equal(unrolledInstructions(['Name {', ...[0, 1, 2, 3].flatMap(k => [`  loc_00000${k}:`, `    STZ $${(0x10 + 2 * k).toString(16)} ; {${k}} clears ${k}`, `    BRA loc_00000${k + 1} ; {${k}}`]), '}']), 2);
    });

    test('brainlord-F13: a routine short of its floor counts when its unrolled runs count as one copy', () => {
        const run = [0, 1, 2, 3, 4, 5, 6, 7].flatMap(k => [`    LDA #$${k} ; {${10 * k}}`, `    STA $${(0x20 + 2 * k).toString(16).toUpperCase()} ; {${10 * k + 2}}`]).join('\n');
        const asm = [`Unrolled {\n    REP #$20 ; {0} sets the 8 words\n${run}\n    RTS ; {90}\n}`, `Plain {\n${Array.from({ length: 18 }, (_, i) => `    NOP ; {${0x100 + i}}`).join('\n')}\n}`].join('\n\n') + '\n';
        const e = evidence(asm, { Unrolled: [0, 0x100, 'Code'], Plain: [0x100, 0x200, 'Code'] });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Unrolled: note, Plain: note }, blockNotes: {} });
        // Unrolled: 18 instructions, 1 comment; counted 4 (REP, LDA, STA, RTS), under the floor's start. Plain: 18 NOPs are one
        // instruction 18 times with no number, an unrolled run as well
        assert.deepEqual(d.undocumented.map(p => p.name), []);
        const lda = asm.replace(/LDA #\$(\d)/g, (_, k) => `LDA #$${'31415926'[Number(k)]}`);
        const f = evidence(lda, { Unrolled: [0, 0x100, 'Code'] });
        assert.deepEqual(measureDocumented({ map: f.map, units: f.units, tree: f.tree, partNotes: { Unrolled: note }, blockNotes: {} }).undocumented.map(p => [p.name, p.why]),
            [['Unrolled', '1 of 18 instructions have a comment, the floor is 3']], 'other data in each copy');
    });

    test('a unit counts with a name, a note above the floor and its comments; block notes count nothing', () => {
        // numbers that move by no one step: no unrolled run (brainlord-F13)
        const nops = (from: number, n: number, commented: number) => Array.from({ length: n }, (_, i) => `    LDA #$${(i * i).toString(16).toUpperCase()} ; {${from + i}}${i < commented ? ' a comment' : ''}`).join('\n');
        const asm = [`Good {\n${nops(0, 12, 3)}\n}`, `Sparse {\n${nops(16, 12, 1)}\n}`, `code_000020 {\n${nops(32, 4, 0)}\n}`, `Thin {\n${nops(48, 4, 0)}\n}`, 'Words [\n  #$0001   ;00\n]', 'Bare [\n  #$0001   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { Good: [0, 16, 'Code'], Sparse: [16, 32, 'Code'], code_000020: [32, 48, 'Code'], Thin: [48, 64, 'Code'], Words: [64, 80, 'Word'], Bare: [80, 96, 'Word'] });
        const partNotes = { Good: note, Sparse: note, code_000020: note, Thin: 'Waits a frame.', Words: `${note} Each word is one frame.` };
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: { chunk: note }, comments: { every: 8, from: 8 } });   // short routines here, so a lower start
        assert.deepEqual([d.count.bytes, d.count.units, d.count.ofUnits], [32, 2, 6], 'Good and Words');
        assert.deepEqual(d.count.missing, { name: 1, note: 1, thinNote: 1, comments: 1 });
        assert.deepEqual([d.count.code, d.count.data], [{ bytes: 16, of: 64 }, { bytes: 16, of: 32 }]);
        assert.deepEqual(d.count.parts, { code: { bytes: 16, of: 64 }, data: { bytes: 16, of: 32 }, files: { bytes: 0, of: 0 } });
        assert.deepEqual(d.undocumented.map(p => [p.name, p.why]), [
            ['Sparse', '1 of 12 instructions have a comment, the floor is 2'], ['code_000020', 'no name of its own'], ['Thin', 'the note has 3 word(s), the floor is 15'], ['Bare', 'no part note'],
        ]);
        assert.deepEqual(d.thinNotes.map(p => p.name), ['Thin']);
        // brainlord-F3: code_000020 has its note and its comments, a rename documents it
        assert.deepEqual([d.count.onlyName, d.onlyName.map(p => p.name)], [1, ['code_000020']]);
        // brainlord-F4: with the references, the most referenced first, then the largest; Documented itself does not change
        const references = new Map([['Bare', 7], ['Thin', 2], ['code_000020', 2]]);
        const r = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: { chunk: note }, comments: { every: 8, from: 8 }, references });
        assert.deepEqual(r.undocumented.map(p => [p.name, p.refs]), [['Bare', 7], ['code_000020', 2], ['Thin', 2], ['Sparse', 0]]);
        assert.deepEqual([r.count.bytes, r.count.units], [d.count.bytes, d.count.units]);
        assert.deepEqual([d.byte[0], d.byte[16], d.byte[64]], [1, 0, 1]);
        // a block of one part: its block note is the note of the part
        const one = evidence('Only [\n  #$0001   ;00\n]\n', { Only: [0, 16, 'Word'] });
        assert.equal(measureDocumented({ map: one.map, units: one.units, tree: one.tree, partNotes: {}, blockNotes: { chunk: note } }).count.units, 1);
    });

    test('blazer-F4: a leaf of a named, noted data table counts as named through it', () => {
        const asm = ['Steps [\n  &word_000010   ;00\n]', 'word_000010 [\n  #$0001   ;00\n]', 'Plain [\n  &word_000030   ;00\n]', 'word_000030 [\n  #$0001   ;00\n]',
            'Thin [\n  &word_000050   ;00\n]', 'word_000050 [\n  #$0001   ;00\n]', 'Main {\n    NOP ; {96}\n}', 'word_000068 [\n  #$0001   ;00\n]', 'code_000070 {\n    NOP ; {112}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, { Steps: [0, 32, '&Word'], Plain: [32, 64, '&Word'], Thin: [64, 96, '&Word'], Main: [96, 128, 'Code'] });
        const partNotes = { Steps: note, Thin: 'The steps.', Main: note };
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: {} });
        assert.deepEqual(['Steps', 'Plain', 'Thin', 'Main', 'word_000010'].map(d.explained), [true, false, false, true, false], 'a name of its own and a note above the floor');
        // Plain has no note, Thin a thin one, Main is code: a data label in a code part, and a code piece, keep their own test
        assert.deepEqual([...namedThroughParent(e.map, e.units, e.tree, d.explained)], ['chunk\nword_000010']);
        // terranigma-F9: for Named alone, the two labels in Main count through that code part
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree)].sort(), ['chunk\ncode_000070', 'chunk\nword_000068']);
        // and documented through it: Steps, word_000010 and Main pass, and code_000070 in Main's span (blazer-F5); the leaves of Plain and Thin and the data label in Main do not
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Plain', 'Thin', 'word_000030', 'word_000050', 'word_000068']);
        assert.deepEqual(d.count.missing.name, 3, 'word_000010 is not missing a name');
    });

    test('N2, N3: a data label inside a data part with a name of its own counts as named, with no note asked; a code label when the part is explained', () => {
        const asm = ['Steps [\n  &word_000010   ;00\n]', 'word_000010 [\n  #$0001   ;00\n]', 'Plain [\n  &word_000030   ;00\n]', 'word_000030 [\n  #$0001   ;00\n]',
            'word_000040 [\n  &word_000050   ;00\n]', 'word_000050 [\n  #$0001   ;00\n]', 'Main {\n    NOP ; {96}\n}', 'word_000068 [\n  #$0001   ;00\n]', 'code_000038 {\n    NOP ; {56}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, { Steps: [0, 32, '&Word'], Plain: [32, 64, '&Word'], word_000040: [64, 96, '&Word'], Main: [96, 128, 'Code'] });
        const named = (part: string) => !/_[0-9A-F]{6}$/.test(part);
        // Steps has a note, Plain none: both name their leaves. word_000040 is a part with a generated name, Main a code part
        // (terranigma-F9), and code_000038 a code label in Plain, which a name alone does not name
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, named)].sort(), ['chunk\nword_000010', 'chunk\nword_000030']);
        // Documented keeps blazer-F4: only the leaf of the noted table counts through it
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Steps: note, Main: note }, blockNotes: {} });
        assert.deepEqual([...namedThroughParent(e.map, e.units, e.tree, d.explained)], ['chunk\nword_000010']);
        assert.ok(d.undocumented.some(p => p.name === 'word_000030'));
        // N3: a code label counts through an explained data part (a name and a note), not through a part that only has a name
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, named, d.explained)].sort(), ['chunk\nword_000010', 'chunk\nword_000030']);
        const f = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Plain: note }, blockNotes: {} });
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, named, f.explained)].sort(), ['chunk\ncode_000038', 'chunk\nword_000010', 'chunk\nword_000030']);
        // Named only: the code label still needs its own name and note for Documented
        assert.ok(f.undocumented.some(p => p.name === 'code_000038'));
    });

    test('terranigma-F9: a label with a generated name inside a code part with a name of its own counts as named through it', () => {
        const asm = ['Main {\n    JSR $&code_000010 ; {0}\n    RTS ; {3}\n}', 'code_000010 {\n    NOP ; {16}\n    RTS ; {17}\n}', 'word_000018 [\n  #$0001   ;00\n]',
            'code_000020 {\n    NOP ; {32}\n}', 'code_000030 {\n    NOP ; {48}\n}', 'Other {\n    JSR $&code_000010 ; {64}\n}',
            'Table [\n  &word_000058   ;00\n]', 'word_000058 [\n  #$0001   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { Main: [0, 32, 'Code'], code_000020: [32, 64, 'Code'], Other: [64, 80, 'Code'], Table: [80, 96, '&Word'] });
        // in Main: a code label (Other calls it too, which does not matter) and a data label. code_000030 lies in a part with a
        // generated name; word_000058 in a data part, which keeps blazer-F4 (a name and a note); a part's own label never counts
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree)].sort(), ['chunk\ncode_000010', 'chunk\nword_000018']);
        // Named only: Documented does not change, code_000010 still needs its own test or a parent's span
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note, Other: note }, blockNotes: {} });
        assert.ok(d.undocumented.some(p => p.name === 'code_000010'));
        assert.deepEqual(d.count.through, { pieces: 0, leaves: 0, records: 0, texts: 0, parents: 0, fileTypes: 0, base: 0 });
    });

    test('D10 (blazer-R10): no label counts as named through a part that is a whole bank', () => {
        assert.deepEqual([bankBytes('Lo'), bankBytes('Hi'), bankBytes('ExHi')], [0x8000, 0x10000, 0x10000]);
        const asm = ['Main {\n    NOP ; {0}\n}', 'code_000010 {\n    NOP ; {16}\n}', 'Table [\n  &word_000030   ;00\n]', 'word_000030 [\n  #$0001   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { Main: [0, 32, 'Code'], Table: [32, 56, '&Word'] });
        const named = (part: string) => !/_[0-9A-F]{6}$/.test(part), AUTO = (l: string) => /^[a-z][a-z0-9_]*_[0-9A-F]{6}$/.test(l);
        // a bank of 32 bytes: Main is one, Table is not
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree, AUTO, 32)], []);
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, named, () => false, AUTO, 32)], ['chunk\nword_000030']);
        // a bank of 16 bytes: neither gives credit; of 33, both do, as without a bound
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, named, () => false, AUTO, 16)], []);
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree, AUTO, 33)], [...namedInCodePart(e.map, e.units, e.tree)]);
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree, AUTO, 33)], ['chunk\ncode_000010']);
    });

    test('blazer-R10: a name of the base with this region\'s own address added is generated for Named', () => {
        const asm = ['npc_record_000000 {\n    NOP ; {0}\n}', 'npc_greeting_000010 {\n    NOP ; {16}\n}', 'npc_other_000020 {\n    NOP ; {32}\n}', 'code_000030 {\n    NOP ; {48}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, { npc_record_000000: [0, 16, 'Code'], npc_greeting_000010: [16, 32, 'Code'], npc_other_000020: [32, 48, 'Code'], code_000030: [48, 64, 'Code'] });
        const base = evidence('npc_record {\n    NOP ; {0}\n}\n\nnpc_greeting_001234 {\n    NOP ; {16}\n}\n\ncode {\n    NOP ; {32}\n}\n', { npc_record: [0, 16, 'Code'], npc_greeting_001234: [16, 32, 'Code'], code: [32, 48, 'Code'] });
        const gen = (l: string) => /^code_[0-9A-F]{6}$/.test(l);
        // npc_record_000000: the base name and its own address. npc_greeting_000010: the base has another name. npc_other_000020:
        // no such name in the base. code_000030: generated, also when the base has a label `code`
        assert.deepEqual([...baseWithAddress(e.tree, base.tree, e.units, new Set(), gen)], ['npc_record_000000']);
        // the address must be the label's own: a unit that starts elsewhere does not count
        assert.equal(baseWithAddress(e.tree, base.tree, e.units.map(u => ({ ...u, start: u.start + 1 })), new Set(), gen).size, 0);
        // nor a label inside a file of files.json
        assert.equal(baseWithAddress(e.tree, base.tree, e.units, new Set(['chunk']), gen).size, 0);
        // Named takes such a name as generated (User decision 2026-12-30), as a label and as the name of a part: a label
        // inside that part gets no credit through it (terranigma-F9) either
        const inPart = evidence('npc_record_000000 {\n    NOP ; {0}\n}\n\ncode_000010 {\n    NOP ; {16}\n}\n', { npc_record_000000: [0, 32, 'Code'] });
        const withAddress = baseWithAddress(inPart.tree, base.tree, inPart.units, new Set(), gen), unnamedName = (n: string) => gen(n) || withAddress.has(n);
        assert.deepEqual([...namedInCodePart(inPart.map, inPart.units, inPart.tree, gen)], ['chunk\ncode_000010']);
        assert.deepEqual([...namedInCodePart(inPart.map, inPart.units, inPart.tree, unnamedName)], []);
    });

    test('brainlord-F18: the unnamed labels, grouped by the part that holds them, the most first, with the most referenced as examples', () => {
        const asm = ['code_000000 {\n    JSR $&code_000010 ; {0}\n    JSR $&code_000018 ; {3}\n    JSR $&code_000018 ; {6}\n    RTS ; {9}\n}', 'code_000010 {\n    NOP ; {16}\n}', 'code_000018 {\n    NOP ; {24}\n}',
            'Main {\n    NOP ; {32}\n}', 'code_000030 {\n    NOP ; {48}\n}', 'word_000040 [\n  #$0001   ;00\n]', 'Table [\n  &word_000058   ;00\n]', 'word_000058 [\n  #$0001   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { code_000000: [0, 32, 'Code'], Main: [32, 64, 'Code'], word_000040: [64, 80, 'Word'], Table: [80, 96, '&Word'] });
        const gen = (l: string) => /_[0-9A-F]{6}$/.test(l), through = new Set([...namedInCodePart(e.map, e.units, e.tree), ...namedInDataPart(e.map, e.units, e.tree, p => !gen(p))]);
        const unnamed = [...e.tree.files.values()].flatMap(f => f.units.filter(u => gen(u.label) && !through.has(`${f.name}\n${u.label}`)).map(u => ({ file: f.name, label: u.label })));
        // code_000030 lies in Main and word_000058 in Table, both named: they count as named. The part code_000000 holds
        // itself and the two it calls; word_000040 is a part of its own
        assert.deepEqual(unnamedByPart(e.map, e.units, e.tree, unnamed), [
            { name: 'code_000000', at: 0, labels: 3, refs: 3, examples: ['code_000018', 'code_000010', 'code_000000'] },
            { name: 'word_000040', at: 64, labels: 1, refs: 0, examples: ['word_000040'] },
        ]);
        // a label in no part is listed under its asm file
        assert.deepEqual(unnamedByPart(e.map, e.units.filter(u => u.label !== 'word_000040'), e.tree, [{ file: 'chunk', label: 'word_000040' }]), [{ name: 'chunk', labels: 1, refs: 0, examples: ['word_000040'] }]);
    });

    test('blazer-F5: a code piece of 6 instructions or fewer that only its fully documented parent reaches counts through it', () => {
        const nops = (from: number, n: number) => Array.from({ length: n }, (_, i) => `    NOP ; {${from + i}}`).join('\n');
        const asm = ['Script {\n    NOP ; {0}\n    JSR $&code_000010 ; {1}\n}', 'code_000010 {\n    JSR $&code_000018 ; {16}\n}', `code_000018 {\n${nops(24, PIECE_MAX - 1)}\n}`, `Tail {\n${nops(30, 1)}\n}`,
            `code_000020 {\n${nops(32, PIECE_MAX + 1)}\n}`, `code_000030 {\n${nops(48, 1)}\n}`, `code_000038 {\n${nops(56, 1)}\n}`, 'Other {\n    JSR $&code_000030 ; {64}\n}', `Bare {\n${nops(80, 1)}\n}`, `code_000058 {\n${nops(88, 1)}\n}`].join('\n\n') + '\n';
        const blocks: Record<string, [number, number, string]> = { Script: [0, 64, 'Code'], Other: [64, 80, 'Code'], Bare: [80, 96, 'Code'] };
        const e = evidence(asm, blocks, { 1: [0x20], 16: [0x20], 64: [0x20] }, { offsets: new Map([...Object.entries(blocks).map(([n, b]) => [n, b[0]] as [string, number]), ['Tail', 30]]) });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Script: note, Other: note, Bare: 'Waits.', Tail: 'Ends.' }, blockNotes: {} });
        // in Script's span: code_000010 (only Script calls it), code_000018 (only a piece of the span calls it), Tail (a name and
        // a thin note). code_000020 has PIECE_MAX + 1 instructions and ends the span: code_000038 after it has no parent, and
        // Other calls code_000030. Bare, the parent of code_000058, has a thin note itself
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Bare', 'code_000020', 'code_000030', 'code_000038', 'code_000058']);
        assert.deepEqual([d.count.units, d.count.ofUnits, d.count.missing.name], [5, 10, 4]);
    });

    test('rs1-F6: a stub of one jump, or one call and a return, counts when the routine it leads to is documented', () => {
        // Far_A -> Entry_A -> Main: stubs that lead, through one another, to a routine that passes on its own. Jump_U leads to
        // a routine with no note; Three is a call, an instruction and a return; Thin_Far has a thin note of its own
        const asm = ['Main {\n    NOP ; {0}\n}', 'Far_A {\n    JSL $@Entry_A ; {16}\n    RTS ; {20}\n}', 'Entry_A {\n    JSR $&Main ; {32}\n    RTL ; {35}\n}',
            'Jump_U {\n    JML $@Undoc ; {48}\n}', 'Undoc {\n    NOP ; {64}\n}', 'Three {\n    JSR $&Main ; {80}\n    NOP ; {83}\n    RTS ; {84}\n}', 'Thin_Far {\n    JMP $&Main ; {96}\n}'].join('\n\n') + '\n';
        const blocks: Record<string, [number, number, string]> = {
            Main: [0, 16, 'Code'], Far_A: [16, 32, 'Code'], Entry_A: [32, 48, 'Code'], Jump_U: [48, 64, 'Code'], Undoc: [64, 80, 'Code'], Three: [80, 96, 'Code'], Thin_Far: [96, 112, 'Code'],
        };
        const e = evidence(asm, blocks);
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note, Thin_Far: 'Jumps to Main.' }, blockNotes: {} });
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Jump_U', 'Thin_Far', 'Three', 'Undoc']);
        assert.deepEqual(d.count.through, { pieces: 2, leaves: 0, records: 0, texts: 0, parents: 0, fileTypes: 0, base: 0 });
        // with Undoc documented, Jump_U counts too
        assert.equal(measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note, Undoc: note }, blockNotes: {} }).count.through!.pieces, 4);
    });

    test('terranigma-F6: a data unit that only one explained data part refers to counts through it', () => {
        const asm = ['Table [\n  &word_000020   ;00\n  &word_000030   ;02\n]', 'Other [\n  &word_000030   ;00\n]', 'Plain [\n  &word_000040   ;00\n]',
            'word_000020 [\n  &word_000080   ;00\n]', 'word_000030 [\n  #$0001   ;00\n]', 'word_000040 [\n  #$0001   ;00\n]', 'word_000050 [\n  #$0001   ;00\n]',
            'Main {\n    LDA $&word_000060 ; {96}\n    LDA $&Table ; {99}\n}', 'word_000060 [\n  #$0001   ;00\n]', 'word_000080 [\n  #$0001   ;00\n]',
            'Rows [\n  &text_000090   ;00\n]', 'text_000090 `Row text`'].join('\n\n') + '\n';
        const e = evidence(asm, {
            Table: [0, 8, '&Word'], Other: [8, 16, '&Word'], Plain: [16, 32, '&Word'], word_000020: [32, 40, 'Word'], word_000030: [40, 64, 'Word'], word_000040: [64, 72, 'Word'],
            word_000050: [72, 80, 'Word'], Main: [96, 104, 'Code'], word_000060: [108, 112, 'Word'], word_000080: [128, 136, 'Word'], Rows: [136, 144, '&Text'], text_000090: [144, 152, 'Text'],
        });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Table: note, Other: note, Main: note, Rows: note }, blockNotes: {} });
        // word_000020: only Table refers to it; text_000090: only Rows. word_000030: two tables. word_000040: a table without a note.
        // word_000050: nothing refers to it. word_000060: Table and code. word_000080: only word_000020, which counts through a parent itself.
        // word_000030 and word_000080 count all the same by brainlord-F15: only documented data reaches them
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Plain', 'word_000040', 'word_000050', 'word_000060']);
        assert.deepEqual(d.count.through, { pieces: 0, leaves: 0, records: 2, texts: 0, parents: 2, fileTypes: 0, base: 0 });
        // Named does not change: none of them is a leaf of an explained table
        assert.deepEqual([...namedThroughParent(e.map, e.units, e.tree, d.explained)], []);
        // a record with a note of its own that fails the test stays undocumented, so that its note shows up to be repaired
        const own = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Table: note, Other: note, Main: note, Rows: note, word_000020: 'Not known yet.' }, blockNotes: {} });
        assert.ok(own.undocumented.some(p => p.name === 'word_000020'));
        assert.equal(own.count.through!.records, 1);
        assert.ok(own.undocumented.some(p => p.name === 'word_000080'), 'brainlord-F15: what only that record reaches stays too');
    });

    test('brainlord-F15/F16: a record with a generated name that only documented data reaches counts, once', () => {
        // RunAnim and JumpAnim are explained animations in parts of their own. frame_def_000040: both refer to it. frame_def_000048:
        // only RunAnim, a record of one table (terranigma-F6); tile_pieces_000060: only frame_def_000048, so one step past a record;
        // word_000068: only tile_pieces_000060, which counts by this rule itself. frame_def_000050: RunAnim and a routine that
        // reads it. frame_def_000058: only an animation without a note. Named: JumpAnim and that animation
        const asm = ['RunAnim [\n  &frame_def_000040   ;00\n  &frame_def_000048   ;02\n  &frame_def_000050   ;04\n]', 'JumpAnim [\n  &frame_def_000040   ;00\n  &Named   ;02\n]',
            'Bare [\n  &frame_def_000058   ;00\n  &Named   ;02\n]', 'frame_def_000040 [\n  #$0001   ;00\n]', 'frame_def_000048 [\n  &tile_pieces_000060   ;00\n]', 'frame_def_000050 [\n  #$0001   ;00\n]',
            'frame_def_000058 [\n  #$0001   ;00\n]', 'tile_pieces_000060 [\n  &word_000068   ;00\n]', 'word_000068 [\n  #$0001   ;00\n]', 'Named [\n  #$0001   ;00\n]', 'Main {\n    LDA $&frame_def_000050 ; {128}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, {
            RunAnim: [0, 8, '&Word'], JumpAnim: [8, 16, '&Word'], Bare: [16, 24, '&Word'], frame_def_000040: [0x40, 0x48, 'Word'], frame_def_000048: [0x48, 0x50, '&Word'],
            frame_def_000050: [0x50, 0x58, 'Word'], frame_def_000058: [0x58, 0x60, 'Word'], tile_pieces_000060: [0x60, 0x68, '&Word'], word_000068: [0x68, 0x70, 'Word'],
            Named: [0x70, 0x78, 'Word'], Main: [0x80, 0x88, 'Code'],
        });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { RunAnim: note, JumpAnim: note, Main: note }, blockNotes: {} });
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Bare', 'Named', 'frame_def_000050', 'frame_def_000058', 'word_000068']);
        assert.deepEqual(d.count.through, { pieces: 0, leaves: 0, records: 1, texts: 0, parents: 2, fileTypes: 0, base: 0 });
        // a frame with a note of its own that fails the floor stays, so that its note is repaired
        const thin = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { RunAnim: note, JumpAnim: note, Main: note, frame_def_000040: 'A frame.' }, blockNotes: {} });
        assert.ok(thin.undocumented.some(p => p.name === 'frame_def_000040'));
        assert.equal(thin.count.through!.parents, 1);
    });

    test('terranigma-F12: naming such a record keeps it counting through its parents', () => {
        // two explained animations refer to one frame; first with a generated name, then with a name of its own and no note
        const run = (frame: string) => {
            const asm = [`RunAnim [\n  &${frame}   ;00\n]`, `JumpAnim [\n  &${frame}   ;00\n]`, `${frame} [\n  #$0001   ;00\n]`].join('\n\n') + '\n';
            const e = evidence(asm, { RunAnim: [0, 8, '&Word'], JumpAnim: [8, 16, '&Word'], [frame]: [0x40, 0x48, 'Word'] });
            return measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { RunAnim: note, JumpAnim: note }, blockNotes: {} });
        };
        for (const frame of ['frame_def_000040', 'SharedFrame']) {
            const d = run(frame);
            assert.deepEqual(d.undocumented.map(p => p.name), [], frame);
            assert.equal(d.count.through!.parents, 1, frame);
        }
    });

    test('blazer-F10: a text that a fully documented routine shows counts through it; its own words never', () => {
        const asm = ['Main {\n    LDA $&text_000070 ; {0}\n}', 'Thin {\n    LDA $&text_000078 ; {4}\n}', 'text_000070 `Hello there`', 'text_000078 `Goodbye`',
            'Plain [\n  &text_000088   ;00\n]', 'text_000088 `Alone`', 'Both {\n    LDA $&text_000098 ; {8}\n}', 'Words [\n  &text_000098   ;00\n]', 'text_000098 `Twice`',
            'word_0000A0 [\n  #$0001   ;00\n]', 'Data {\n    LDA $&word_0000A0 ; {12}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, {
            Main: [0, 4, 'Code'], Thin: [4, 8, 'Code'], Both: [8, 12, 'Code'], Data: [12, 16, 'Code'], text_000070: [0x70, 0x78, 'Text'], text_000078: [0x78, 0x80, 'Text'],
            Plain: [0x80, 0x88, '&Text'], text_000088: [0x88, 0x90, 'Text'], Words: [0x90, 0x98, '&Text'], text_000098: [0x98, 0xA0, 'Text'], word_0000A0: [0xA0, 0xA8, 'Word'],
        });
        const partNotes = { Main: note, Thin: 'Shows a text.', Both: note, Words: 'Texts.', Data: note };
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: {}, textDelimiters: ['`'] });
        // text_000070: Main shows it. text_000098: Both shows it, a table without a note refers to it as well. text_000078: its
        // routine has a thin note. text_000088: only a table without a note. word_0000A0: a routine reads it, but it is no text
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Plain', 'Thin', 'Words', 'text_000078', 'text_000088', 'word_0000A0']);
        assert.deepEqual(d.count.through, { pieces: 0, leaves: 0, records: 0, texts: 2, parents: 0, fileTypes: 0, base: 0 });
        // without the delimiters of the string types no unit is a text
        assert.equal(measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: {} }).count.through!.texts, 0);
    });

    test('blazer-R9: a text with a name of its own counts when any documented unit refers to it; a generated name does not', () => {
        // Main passes on its own; code_000004 is a piece in its span (blazer-F5); Pages is a table documented on its own;
        // Thin has a thin note. Pages and Thin both refer to PageText and text_000098, so neither counts as a record of one table
        const asm = ['Main {\n    JSR $&code_000004 ; {0}\n}', 'code_000004 {\n    LDA $&PieceText ; {4}\n    LDA $&text_000078 ; {7}\n}', 'Thin {\n    LDA $&ByThin ; {16}\n    LDA $&PageText ; {17}\n    LDA $&text_000098 ; {18}\n}',
            'Pages [\n  &PageText   ;00\n  &text_000098   ;02\n]', 'PieceText `Hello there`', 'text_000078 `Goodbye`', 'ByThin `Alone`', 'PageText `Page one`', 'text_000098 `Page two`',
            'Noted `Noted text`', 'Other {\n    LDA $&Noted ; {20}\n}'].join('\n\n') + '\n';
        const blocks: Record<string, [number, number, string]> = {
            Main: [0, 16, 'Code'], Thin: [16, 20, 'Code'], Other: [20, 24, 'Code'], Pages: [0x60, 0x68, '&Text'], PieceText: [0x68, 0x70, 'Text'], text_000078: [0x78, 0x80, 'Text'],
            ByThin: [0x80, 0x88, 'Text'], PageText: [0x88, 0x90, 'Text'], text_000098: [0x98, 0xA0, 'Text'], Noted: [0xA0, 0xA8, 'Text'],
        };
        const e = evidence(asm, blocks, { 0: [0x20] }, { offsets: new Map([...Object.entries(blocks).map(([n, b]) => [n, b[0]] as [string, number]), ['code_000004', 4]]) });
        const partNotes = { Main: note, Thin: 'Shows a text.', Pages: note, Other: note, Noted: 'A text.' };
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: {}, textDelimiters: ['`'] });
        // PieceText: a piece documented through Main shows it. PageText: a table documented on its own refers to it.
        // text_000078 and text_000098: the same, but generated names. ByThin: only a routine with a thin note. Noted: a thin note of its own
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['ByThin', 'Noted', 'Thin', 'text_000078', 'text_000098']);
        assert.deepEqual(d.count.through, { pieces: 1, leaves: 0, records: 0, texts: 2, parents: 0, fileTypes: 0, base: 0 });
    });

    test('a whole region: the report has Documented, its lists, and the line says it', () => withGame({ g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Pad' } } } } }, async ({ load }) => {
        const r = await measureRegion(await load());
        assert.equal(r.format, 2);
        assert.deepEqual([r.documented.bytes, r.documented.of, r.documented.ofUnits], [0, 0x7FC0, 5]);
        // brainlord-F4: the most referenced first; among those referenced as often (here none), the largest (blazer-F2)
        assert.deepEqual(r.lists.undocumented!.map(p => [p.name, p.refs]), [['code_000010', 1], ['rest', 0], ['code_000011', 0], ['code_000006', 0], ['Main', 0]]);
        assert.match(r.lists.undocumented![0].why, /^no name of its own; no part note$/);
        assert.ok(printMetrics(r).includes('  Undocumented, the most referenced first, then the largest: 5'));
        assert.ok(printMetrics(r).some(l => /^    code_000010 \(000010, \d+ bytes, 1 ref\): /.test(l)));
        // a report from before the references keeps its old title
        const old1 = { ...r, lists: { ...r.lists, undocumented: r.lists.undocumented!.map(({ refs: _r, ...p }) => p) } };
        assert.ok(printMetrics(old1).includes('  Undocumented, the largest first: 5'));
        assert.match(metricsLine(r), /named [\d.]+ %, documented 0\.0 %/);
        assert.deepEqual([r.documented.onlyName, r.lists.onlyName], [0, []], 'no unit has a note');
        const named = { ...r, documented: { ...r.documented, onlyName: 1 }, lists: { ...r.lists, onlyName: [{ name: 'code_000011', at: 0x11, bytes: 5, why: 'no name of its own' }] } };
        const lines = printMetrics(named);
        assert.ok(lines.some(l => /^ +missing: \d+ a name \(1 of them nothing else\)/.test(l)), lines.join('\n'));
        assert.deepEqual(lines.slice(lines.findIndex(l => l.startsWith('  Only the name is missing')) + 1), ['    code_000011 (000011, 5 bytes): no name of its own']);
        assert.ok(printMetrics(r).some(l => /^  Documented +0\.0 %/.test(l)));
        // a report of format 1 has no Documented: the line leaves it out
        const { bytes: _b, of: _o, ...old } = r.documented;
        assert.doesNotMatch(metricsLine({ ...r, documented: old }), /documented/);
    }));
});

describe('raw blocks with references inside', () => {
    test('a label or label+N after the start of a raw block counts; a stride shows when most distances agree', async () => {
        const { innerReferences, strideOf } = await import('../src/metrics/inner-refs.ts');
        assert.equal(strideOf([0xC, 0x18, 0x24, 0x30]), 0xC);
        assert.equal(strideOf([3, 7, 20]), null);
        const map = buildMap(input({ blocks: { g: { stats: { start: 0x100, end: 0x200, type: 'Word' }, hex: { start: 0x200, end: 0x300, type: 'Binary' }, code: { start: 0, end: 0x100, type: 'Code' } } } }));
        const unit = (label: string, body: string[]) => ({ label, kind: 'code', fileName: 'f', leading: [], body: [label, ...body], subLabels: [], instructions: body.length, commented: 0 });
        const units = [unit('main', ['  LDA stats+C,X', '  LDA stats+18', '  LDA stats+$24', '  LDA &stats', '  LDA stats+30 ; stats+99 in a comment', '  LDA hex']), { ...unit('words', []), body: ['words `the stats+4 of a text`'] }];
        const tree = { root: '', files: new Map([['f', { name: 'f', rel: 'f.asm', group: 'g', scene: '', includes: [], units, lines: 0, hasBlockNoteText: false, bank: 0, oddLines: [] }]]), labels: new Map([['stats', { file: 'f', top: 'stats', sub: false, kind: 'data' }], ['hex', { file: 'f', top: 'hex', sub: false, kind: 'data' }]]), refs: [], duplicates: new Map() } as any;
        const found = innerReferences(tree, map, new Map([['stats', 0x100], ['hex', 0x200]]));
        assert.deepEqual(found.map(b => [b.name, b.refs, b.offsets, b.fields, b.stride]), [['stats', 4, 4, [0xC, 0x18, 0x24, 0x30], null]]);
        // labels inside, evenly spaced, give a stride; +N on another label inside counts as that label's place
        const tree2 = { ...tree, labels: new Map([...tree.labels, ['r1', { file: 'f', top: 'r1', sub: false, kind: 'data' }], ['r2', { file: 'f', top: 'r2', sub: false, kind: 'data' }], ['r3', { file: 'f', top: 'r3', sub: false, kind: 'data' }]]),
            files: new Map([['f', { ...tree.files.get('f'), units: [unit('main', ['  dw &r1, &r2, &r3', '  LDA r1+2'])] }]]) };
        const [b] = innerReferences(tree2, map, new Map([['stats', 0x100], ['r1', 0x110], ['r2', 0x120], ['r3', 0x130]]));
        assert.deepEqual([b.name, b.fields, b.stride, b.offsets], ['stats', [], 0x10, 4]);
    });

    test('rs1-F13: +1 on a Word array read with the same index as +0 is the high byte of the word, no field', async () => {
        const { innerReferences } = await import('../src/metrics/inner-refs.ts');
        const map = buildMap(input({ blocks: { g: { loops: { start: 0x100, end: 0x200, type: 'Word' }, bytes: { start: 0x200, end: 0x300, type: 'Byte' }, code: { start: 0, end: 0x100, type: 'Code' } } } }));
        const unit = (label: string, body: string[]) => ({ label, kind: 'code', fileName: 'f', leading: [], body: [label, ...body], subLabels: [], instructions: body.length, commented: 0 });
        const labels = new Map([['loops', { file: 'f', top: 'loops', sub: false, kind: 'data' }], ['bytes', { file: 'f', top: 'bytes', sub: false, kind: 'data' }]]);
        const found = (units: ReturnType<typeof unit>[]) => innerReferences({ root: '', files: new Map([['f', { name: 'f', rel: 'f.asm', group: 'g', scene: '', includes: [], units, lines: 0, hasBlockNoteText: false, bank: 0, oddLines: [] }]]), labels, refs: [], duplicates: new Map() } as any,
            map, new Map([['loops', 0x100], ['bytes', 0x200]])).map(b => [b.name, b.refs, b.fields]);
        // the 8-bit read of a word: +1 after +0 or before it, with the same index, also written with a block and spaces
        assert.deepEqual(found([unit('upload', ['  LDA $&g.loops, Y', '  STA $00', '  LDA $&g.loops+1, Y', '  LDA bytes,X', '  LDA bytes+1,X'])]), [['bytes', 1, [1]]], 'a Byte array keeps its field');
        assert.deepEqual(found([unit('upload', ['  LDA loops+1,X', '  LDA loops,X'])]), []);
        // another index, no index, +0 only in another unit, or +3: still a field
        assert.deepEqual(found([unit('a', ['  LDA loops,Y', '  LDA loops+1,X'])]), [['loops', 1, [1]]]);
        assert.deepEqual(found([unit('a', ['  LDA loops', '  LDA loops+1'])]), [['loops', 1, [1]]]);
        assert.deepEqual(found([unit('a', ['  LDA loops,Y']), unit('b', ['  LDA loops+1,Y'])]), [['loops', 1, [1]]]);
        assert.deepEqual(found([unit('a', ['  LDA loops,Y', '  LDA loops+1,Y', '  LDA loops+3,Y'])]), [['loops', 1, [3]]]);
    });

    test('lumps: a stored palette file over 512 bytes, and a stored file that references land inside', async () => {
        const { fileLumps, lumpLine } = await import('../src/metrics/lumps.ts');
        const files = { g: { '': {
            bank: { start: 0x1000, end: 0x1400, type: 'Palette' }, table: { start: 0x1400, end: 0x1800, type: 'Palette', view: { codec: 'bgr555', colors: 16 } },
            one: { start: 0x1800, end: 0x1A00, type: 'Palette' }, sheet: { start: 0x2000, end: 0x3000, type: 'Raw' }, whole: { start: 0x3000, end: 0x3400, type: 'Raw' },
            packed: { start: 0x4000, end: 0x4800, type: 'Packed' }, blob: { start: 0x5000, end: 0x5800, type: 'Unknown' }, gap: { start: 0x5800, end: 0x6000, type: 'Filler' },
        } } };
        const fileTypes = { Palette: { type: 'Palette' }, Raw: { type: 'Bitmap' }, Packed: { type: 'Palette', compressed: true }, Unknown: { type: 'Binary' }, Filler: { type: 'Filler' } };
        const map = buildMap(input({ size: 0x8000, blocks: { g: { code: { start: 0, end: 0x100, type: 'Code' } } }, files, fileTypes } as any));
        const unit = (label: string, body: string[]) => ({ label, kind: 'code', fileName: 'f', leading: [], body: [label, ...body], subLabels: [], instructions: body.length, commented: 0 });
        // sheet+$800 twice and a name of the map inside it; whole is only read from its start; code_002100 is a generated name, which says nothing about a file
        const units = [unit('main', ['  LDA #&sheet+800', '  LDA @sheet+$800', '  LDA #&inside', '  LDA @whole', '  LDA @packed+10', '  LDA @table+20', '  JSR code_003100', '  LDA @blob+4', '  LDA @gap+4'])];
        const tree = { root: '', files: new Map([['f', { name: 'f', rel: 'f.asm', group: 'g', scene: '', includes: [], units, lines: 0, hasBlockNoteText: false, bank: 0, oddLines: [] }]]), labels: new Map([['code_003100', { file: 'f', top: 'code_003100', sub: false, kind: 'code' }]]), refs: [], duplicates: new Map() } as any;
        const lumps = fileLumps(tree, map, new Map([['inside', 0x2400]]), files, fileTypes);
        assert.deepEqual(lumps.map(l => [l.name, l.why, l.bytes, l.refs ?? null, l.offsets ?? null]), [['sheet', 'inner', 0x1000, 3, 2], ['bank', 'palette', 0x400, null, null]]);
        assert.match(lumpLine(lumps[0]), /3 reference\(s\) land inside at 2 place\(s\)/);
        assert.match(lumpLine(lumps[1]), /"colors"/);
        // their bytes count as not verified, whatever verified them; a dispute stays, and so does what lies outside
        const { unverifyLumps } = await import('../src/metrics/lumps.ts'), { NOTHING, REFERENCE, REVIEW, TWIN, DISPUTED } = await import('../src/metrics/evidence.ts');
        const state = [REFERENCE, REFERENCE, REVIEW, TWIN, DISPUTED, NOTHING, REFERENCE];
        unverifyLumps(state, [{ at: 1, bytes: 5 }]);
        assert.deepEqual(state, [REFERENCE, NOTHING, NOTHING, NOTHING, DISPUTED, NOTHING, REFERENCE]);
    });

    test('a bare array counts as mapped with a name of its own, a note above the floor and nothing read inside it', async () => {
        const { explainedArrays, mappedOf: _m } = await import('../src/metrics/metrics.ts');
        const map = buildMap(input({ blocks: { g: { sine_table: { start: 0x100, end: 0x200, type: 'Word' }, word_000200: { start: 0x200, end: 0x300, type: 'Word' }, stats: { start: 0x300, end: 0x400, type: 'Word' }, thin: { start: 0x400, end: 0x500, type: 'Word' } } } }));
        const note = 'Sine of each angle from zero to a quarter turn, as signed eight dot eight values that the camera sway reads';
        const notes = { sine_table: note, word_000200: note, stats: note, thin: 'A table.' };
        assert.deepEqual([...explainedArrays(map, new Set(['stats']), {}, notes)], ['sine_table']);
        const again = buildMap(input({ blocks: { g: { sine_table: { start: 0x100, end: 0x200, type: 'Word' } } }, explainedArrays: new Set(['sine_table']) }));
        assert.equal(again.arrays, 0);
        assert.equal(again.rawBlocks.length, 0);
    });
});

describe('Documented by part (D1)', () => {
    test('code, data and files apart; the total and the old code and data numbers stay', () => {
        const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';
        const asm = ['Main {\n    JSR $&Table ; {0}\n    RTS ; {3}\n}', 'Table [\n  &gfx   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { Main: [0, 16, 'Code'], Table: [16, 32, '&Word'] }, {}, {}, { files: { g: { '': { gfx: { start: 64, end: 128, type: 'Gfx' }, pic: { start: 128, end: 160, type: 'Gfx' } } } }, fileTypes: { Gfx: { type: 'Bitmap' } } });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note }, blockNotes: { gfx: note } });
        assert.deepEqual(d.count.parts, { code: { bytes: 16, of: 16 }, data: { bytes: 0, of: 16 }, files: { bytes: 64, of: 96 } });
        assert.deepEqual([d.count.code, d.count.data, d.count.bytes, d.count.of], [{ bytes: 16, of: 16 }, { bytes: 64, of: 112 }, 80, 128]);
    });
});

describe('files of a documented file type (D2)', () => {
    test('a file counts through the note of its file type when a documented unit refers to it', () => {
        const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';
        const typeNote = 'Tiles of one room, packed with the LZ codec; the room loader unpacks them into VRAM before the room fades in.';
        const asm = ['Main {\n    JSR $&Table ; {0}\n    RTS ; {3}\n}', 'Table [\n  &gfx_000040   ;00\n  &thin   ;00\n  &raw   ;00\n  &other   ;00\n]', 'Lost [\n  &lone   ;00\n]'].join('\n\n') + '\n';
        const files = { gfx_000040: { start: 64, end: 96, type: 'Gfx' }, lone: { start: 96, end: 128, type: 'Gfx' }, thin: { start: 128, end: 160, type: 'Gfx' }, raw: { start: 160, end: 192, type: 'Packed' }, other: { start: 192, end: 224, type: 'Map' } };
        const fileTypes = { Gfx: { type: 'Bitmap', note: typeNote }, Packed: { type: 'Bitmap', note: typeNote }, Map: { type: 'Tilemap', note: 'Room tiles.' } };
        const e = evidence(asm, { Main: [0, 16, 'Code'], Table: [16, 32, '&Word'], Lost: [32, 48, '&Word'] }, {}, {}, { files: { g: { '': files } }, fileTypes });
        const run = (types: Record<string, any>, blockNotes: Record<string, string> = { thin: 'A few tiles.' }) => measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note, Table: note }, blockNotes, fileTypes: types, referredBy: e.referredBy });
        const d = run(fileTypes);
        // gfx_000040: a generated name, no note of its own, its type has a note and the documented Table refers to it. lone: only
        // Lost, which is not documented, refers to it. thin: a thin note of its own, to repair. other: the note of Map is thin
        const undocumented = d.undocumented.map(p => p.name).sort();
        assert.ok(!undocumented.includes('gfx_000040'));
        for (const name of ['lone', 'thin', 'other']) assert.ok(undocumented.includes(name), name);
        assert.equal(d.count.through!.fileTypes, 2, 'gfx_000040 and raw');
        assert.deepEqual(d.count.parts!.files, { bytes: 64, of: 160 });
        // a file type that reads as Binary is opaque: its files are not mapped, so not counted at all
        assert.equal(run({ ...fileTypes, Packed: { type: 'Binary', note: typeNote } }).count.through!.fileTypes, 1);
        // without notes on the file types nothing changes
        assert.equal(run({}).count.through!.fileTypes, 0);
    });

    test('iog-F14: the files of a chain count behind the file a documented unit refers to, not before it', () => {
        const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';
        const typeNote = 'Sound effect samples of the SPC, each a size word and the sample; the loader walks them from the first to the one it needs.';
        const asm = ['Main {\n    JSR $&Table ; {0}\n    RTS ; {3}\n}', 'Table [\n  &sfx01   ;00\n]'].join('\n\n') + '\n';
        const files = { sfx00: { start: 64, end: 96, type: 'Sfx', chain: 'sfx' }, sfx01: { start: 96, end: 128, type: 'Sfx', chain: 'sfx' }, sfx02: { start: 128, end: 160, type: 'Sfx', chain: 'sfx' } };
        const fileTypes = { Sfx: { type: 'Sound', note: typeNote } };
        const e = evidence(asm, { Main: [0, 16, 'Code'], Table: [16, 32, '&Word'] }, {}, {}, { files: { g: { '': files } }, fileTypes });
        const run = (chains: Map<string, string[]>) => measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Main: note, Table: note }, blockNotes: {}, fileTypes, referredBy: e.referredBy, chains });
        const chained = run(new Map([['sfx00', ['sfx01', 'sfx02']], ['sfx01', ['sfx02']]]));
        assert.equal(chained.count.through!.fileTypes, 2, 'sfx01, and sfx02 behind it');
        assert.deepEqual(chained.undocumented.map(p => p.name).filter(n => n.startsWith('sfx')), ['sfx00']);
        // without the chain only the file the table names counts
        assert.equal(run(new Map()).count.through!.fileTypes, 1);
    });
});

describe('generated names (N4)', () => {
    test('a kind core writes for a type: lower case, - as _, no marks or bank, a pointer sign adds _list; also in snake case', () => {
        assert.deepEqual(kindsOfType('actor-header'), ['actor_header']);
        assert.deepEqual(kindsOfType('~SpriteFrame!'), ['spriteframe', 'sprite_frame']);
        assert.deepEqual(kindsOfType('SoundProgram'), ['soundprogram', 'sound_program']);
        assert.deepEqual(kindsOfType('&Code$2'), ['code', 'code_list']);
        assert.deepEqual(kindsOfType('&&anim-def'), ['anim_def', 'anim_def_list_list']);
        assert.deepEqual(kindsOfType('Branch'), ['loc']);
        assert.deepEqual(kindsOfType('frame-def[4]'), ['frame_def']);
    });

    test('core\'s own types are kinds, all of them, and only chunk and the placeholder words are listed by hand', () => {
        const kinds = generatedKinds();
        for (const k of ['byte', 'word', 'offset', 'address', 'binary', 'code', 'loc', 'location', 'bitmap', 'tilemap', 'tileset', 'palette', 'sound', 'music', 'soundprogram', 'sound_program', 'meta17', 'spritemap', 'input', 'filler', 'assembly', 'patch', 'transform', 'chunk'])
            assert.ok(kinds.has(k), k);
        assert.deepEqual(HAND_KINDS, ['chunk', 'func', 'sub', 'unk', 'data', 'label', 'lbl', 'loc']);
        for (const t of CORE_TYPES) assert.ok(kindsOfType(t).every(k => kinds.has(k)), t);
    });

    test('placeholder words of tools and older maps are generated, unk also with a number; words around them are not', () => {
        const gen = generatedName(generatedKinds());
        for (const name of ['func_0A1234', 'sub_0A1234', 'unk_0A1234', 'unk18_0A1234', 'unk36_list_0FD000', 'data_0A1234', 'label_0A1234', 'lbl_0A1234', 'loc_0A1234'])
            assert.equal(gen(name), true, name);
        for (const name of ['dm_func_0A1234', 'func_table_0A1234', 'unknown_0A1234', 'data_table_0A1234', 'sub_menu_0A1234'])
            assert.equal(gen(name), false, name);
    });

    test('a list form is generated whatever its word: a list carries unknown information', () => {
        const gen = generatedName(generatedKinds()), noLists = generatedName(generatedKinds(), new Set(), { lists: false });
        for (const name of ['addr_list_0A1234', 'choice_list_0A1234', 'door_script_list_list_01A3F0', 'code_list_008000'])
            assert.equal(gen(name), true, name);
        assert.equal(noLists('addr_list_0A1234'), false);
        assert.equal(noLists('code_list_008000'), true, 'a list of a kind is a kind');
        assert.equal(gen('list_0A1234'), false, 'list alone is a word');
        assert.equal(gen('door_script_01A3F0'), false);
    });

    test('a name is generated only when it is a kind of the tools or of the game and an address', () => {
        const kinds = generatedKinds({ types: ['Code', '&anim-def', 'map-meta-cmd'], structs: { 'sprite-frame': { types: ['Byte', '@actor-header'] } }, strings: { DialogString: {} }, fileTypes: { Packed: { struct: 'room-head' } }, copdef: { Spawn: { parts: ['&thinker-def', 'Byte'] } } });
        const gen = generatedName(kinds, new Set(['spm_prison']));
        for (const name of ['code_0A1234', 'loc_0A1240', 'binary_000000', 'word_0A1240', 'anim_def_list_01D4D0', 'map_meta_cmd_02F000', 'sprite_frame_05A1B2', 'actor_header_05A1C0', 'dialogstring_01D4D0',
            'packed_1A0000', 'room_head_1A0000', 'thinker_def_0BF000', 'chunk_008000', 'spm_prison_code_1A0010', 'tilemap_1A0000', 'sound_program_1A0000'])
            assert.equal(gen(name), true, name);
        // words of its own that keep the address, the shape of guide 14; and names without an address
        // words that are no type and no placeholder of the hand list count (User decisions 2026-12-29)
        for (const name of ['addr_0A0000', 'anim_0A0000', 'gv_npc_lisa_text_01D4D0', 'door_script_01A3F0', 'choice_table_0A0000', 'spm_prison_other_1A0010', 'ReadPad', 'code_0A123', 'code_0a1234', 'sprite_frames'])
            assert.equal(gen(name), false, name);
        // without kinds, the shape alone, as before
        assert.equal(generatedName()('gv_npc_lisa_text_01D4D0'), true);
    });

    test('Named and Documented take the kinds: a name of its own that keeps its address counts', () => {
        const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';
        const asm = ['door_script_000000 [\n  #$0001   ;00\n]', 'word_000010 [\n  #$0001   ;00\n]', 'code_000020 {\n    NOP ; {32}\n}', 'loc_000030 {\n    NOP ; {48}\n}'].join('\n\n') + '\n';
        const e = evidence(asm, { door_script_000000: [0, 32, 'Word'], code_000020: [32, 64, 'Code'] });
        const gen = generatedName(generatedKinds({ types: ['Word', 'Code'] }));
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { door_script_000000: note, code_000020: note }, blockNotes: {}, generated: gen });
        assert.equal(d.explained('door_script_000000'), true);
        assert.ok(!d.undocumented.some(p => p.name === 'door_script_000000'));
        assert.ok(d.undocumented.some(p => p.name === 'code_000020' && /no name of its own/.test(p.why)));
        // the record of door_script_000000 counts as named through it (N2); with AUTO_LABEL the part counted as unnamed
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, p => !gen(p), d.explained, gen)], ['chunk\nword_000010']);
        assert.deepEqual([...namedInDataPart(e.map, e.units, e.tree, p => !/_[0-9A-F]{6}$/.test(p))], []);
        // a code part with a generated name names nothing (terranigma-F9)
        assert.deepEqual([...namedInCodePart(e.map, e.units, e.tree, gen)], []);
    });
});

describe('routines the same as the base (D3)', () => {
    test('a routine of the same name and length with the same instructions, addresses set aside, wherever it lies', () => {
        // REP #$20; LDA #$0005; STA $1234; JSL $018000; BNE +2; LDA $7E2000; INC $38; RTL
        const body = (lda: number, sta: number, jsl: number, ram: number, dp = 0x38) => [0xC2, 0x20, 0xA9, lda, 0x00, 0x8D, sta & 0xFF, sta >> 8, 0x22, jsl & 0xFF, (jsl >> 8) & 0xFF, jsl >> 16, 0xD0, 0x02, 0xAF, ram & 0xFF, (ram >> 8) & 0xFF, ram >> 16, 0xE6, dp, 0x6B];
        const A = new Uint8Array(0x400), B = new Uint8Array(0x2000);
        A.set(body(5, 0x1234, 0x018000, 0x7E2000), 0x100);
        B.set(body(5, 0x1240, 0x018040, 0x7E2010, 0x36), 0x1100);     // Same: other addresses (RAM and direct page too), elsewhere
        A.set(body(5, 0x1234, 0x018000, 0x7E2000), 0x200);
        B.set(body(6, 0x1234, 0x018000, 0x7E2000), 0x1200);           // Constant: LDA #$0006, a real difference (EnemyDeathAnim)
        A.set(body(5, 0x1234, 0x018000, 0x7E2000), 0x300);
        B.set([...body(5, 0x1234, 0x018000, 0x7E2000).slice(0, -1), 0xEA, 0x6B], 0x1300); // Longer: one NOP more (Cop1D_SetActorFlags)
        const opcodes = opcodeTable(core.snes.addressingModes as any), n = 21;
        const alike = (b: { start: number; end: number }, h: { start: number }) => sameInstructions(A, b.start, B, h.start, b.end - b.start, opcodes);
        // another mode is another instruction: INC $38 (E6) is not INC $0038 (EE)
        const C = new Uint8Array(0x2000); C.set([...body(5, 0x1234, 0x018000, 0x7E2000).slice(0, -3), 0xEE, 0x38, 0x00], 0x100);
        assert.equal(sameInstructions(A, 0x100, C, 0x100, n, opcodes), false);
        const code = (label: string, start: number, end: number) => ({ label, start, end, code: true });
        const own = new Set(['Same', 'Constant', 'Longer', 'Missing']);
        const base = [code('Same', 0x100, 0x100 + n), code('Constant', 0x200, 0x200 + n), code('Longer', 0x300, 0x300 + n), code('Missing', 0x380, 0x390), code('NotOwn', 0x100, 0x100 + n)];
        const here = [code('Same', 0x1100, 0x1100 + n), code('Constant', 0x1200, 0x1200 + n), code('Longer', 0x1300, 0x1301 + n), code('NotOwn', 0x1100, 0x1100 + n), { label: 'data', start: 0, end: 1, code: false }];
        const r = sameRoutines(own, base, here, alike);
        assert.deepEqual([...r.sameAsBase], ['Same']);
        assert.deepEqual(r.sameName.map(x => [x.name, x.same]), [['Same', true], ['Constant', false], ['Longer', false]]);
    });

    test('such a routine counts as documented through the base, never as a parent; a thin note of its own stays', () => {
        const note = 'Reads the joypad twice per frame and keeps the buttons that were newly pressed since the last frame in a mask.';
        const nops = (from: number, n: number) => Array.from({ length: n }, (_, i) => `    LDA #$${(i * i).toString(16).toUpperCase()} ; {${from + i}}`).join('\n');
        const asm = [`Long {\n${nops(0, 20)}\n}`, 'code_000020 {\n    NOP ; {32}\n}', `Thin {\n${nops(48, 20)}\n}`].join('\n\n') + '\n';
        const e = evidence(asm, { Long: [0, 48, 'Code'], Thin: [48, 96, 'Code'] });
        const input = { map: e.map, units: e.units, tree: e.tree, partNotes: { Long: note, Thin: 'Waits.' }, blockNotes: {} };
        assert.deepEqual(measureDocumented(input).undocumented.map(p => p.name).sort(), ['Long', 'Thin', 'code_000020']);
        const d = measureDocumented({ ...input, sameAsBase: new Set(['Long', 'Thin']) });
        // Long has no comments here: the base's are one link away. code_000020 in its span does not count through it
        assert.deepEqual(d.undocumented.map(p => p.name).sort(), ['Thin', 'code_000020']);
        assert.equal(d.count.through!.base, 1);
        assert.deepEqual([...d.own], []);
    });
});

describe('"same 6 words" without files (D4)', () => {
    test('notes of files of files.json that start alike stay; units and parts that start alike are still thin', () => {
        const lead = 'Tiles of one room packed with';
        const noteOf = (i: number) => `${lead} the LZ codec, number ${i}: the loader of room ${i} unpacks them into video memory before the fade.`;
        const files: Record<string, { start: number; end: number; type: string }> = {}, blockNotes: Record<string, string> = {};
        for (let i = 0; i < 12; i++) { files[`room${i}`] = { start: 64 + 4 * i, end: 68 + 4 * i, type: 'Gfx' }; blockNotes[`room${i}`] = noteOf(i); }
        const asm = 'Table [\n' + Object.keys(files).map(f => `  &${f}   ;00`).join('\n') + '\n]\n';
        const e = evidence(asm, { Table: [0, 24, '&Word'] }, {}, {}, { files: { g: { '': files } }, fileTypes: { Gfx: { type: 'Bitmap' } } });
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes: { Table: 'The table of the rooms: one pointer per room to its packed tiles, read by the room loader on entry.' }, blockNotes });
        assert.deepEqual(d.undocumented.map(p => p.name), [], 'twelve file notes that begin alike all count');
        // the same notes as part notes of twelve units are a template
        assert.equal(noteProblem(noteOf(0), 'room0', templateLeads(Array.from({ length: 12 }, (_, i) => noteOf(i)))), `the note is one of 12 that begin "${lead.toLowerCase()}": say what is particular to this one first`);
    });
});
