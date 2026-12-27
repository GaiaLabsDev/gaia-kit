/** The metrics of a region: what is mapped, what supports it, what explains it. The ROMs here are made up. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { CHECK, collectEvidence, DISPUTED, NOTHING, REFERENCE, REVIEW, strangeText, TRACE } from '../src/metrics/evidence.ts';
import type { EvidenceInput } from '../src/metrics/evidence.ts';
import { checkFiles } from '../src/metrics/files.ts';
import { commentProblem, measureDocumented } from '../src/metrics/documented.ts';
import { noteProblem, templateLeads } from '../src/audit/note-floor.ts';
import { buildMap, hasStarted, isRawType } from '../src/metrics/map.ts';
import type { MapInput } from '../src/metrics/map.ts';
import { mappedOf, measureRegion, metricsLine, mixedFillers, percent, printMetrics, regionConflicts, typeSizer } from '../src/metrics/metrics.ts';
import { renamedReviews, runReview } from '../src/metrics/review.ts';
import { applyNames } from '../src/notes/names.ts';
import { executedRanges, readRanges, runTrace } from '../src/metrics/trace.ts';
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
        assert.deepEqual(mappedOf(folder, 'us', after), { bytes: after.mapped.bytes, binary: after.mapped.binary, of: 0x8000 });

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

    test('a COP command that ends the script ends the code', () => {
        const asm = 'Main {\n    COP [09] ; {0}\n    NOP ; {2}\n}\n';
        assert.deepEqual(evidence(asm, { Main: [0, 3, 'Code'] }, { 0: [2, 9] }).at(0, 2), [REFERENCE, NOTHING]);
        assert.deepEqual(evidence(asm, { Main: [0, 3, 'Code'] }, { 0: [2, 8] }).at(0, 2), [REFERENCE, REFERENCE]);
    });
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

    test('data nothing refers to is listed however small, and a list says when the report keeps only its largest (blazer-R7)', () => withGame({ g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, lost: { start: 0x20, end: 0x28, type: 'Byte' }, rest: { start: 0x28, end: 0x7FC0, type: 'Byte' } } } } }, async ({ load }) => {
        const r = await measureRegion(await load());
        assert.deepEqual(r.lists.unreferencedData.map(f => [f.name, f.bytes]), [['rest', 0x7F98], ['lost', 8]]);
        assert.equal(r.unreferenced.places, 2);
        const lines = (report: typeof r, top?: number) => { const all = printMetrics(report, top), at = all.findIndex(l => l.startsWith('  Typed data that nothing refers to')), end = all.findIndex((l, i) => i > at && /^  \S/.test(l)); return all.slice(at + 1, end < 0 ? undefined : end); };
        assert.deepEqual(lines(r, 1), ['    rest (000028, 32664 bytes)', '    ... 1 more (--top=N, --json=<path>)']);
        // a count beyond what the report keeps: the line names the limit, not --top
        assert.deepEqual(lines({ ...r, unreferenced: { ...r.unreferenced, places: 150 } }, 1).at(-1), '    ... 149 more (the report keeps the largest 2; --top=N shows up to those)');
    }));

    test('one Code part: all mapped, next to nothing verified', () => withGame({ g: { all: { start: 0, end: 0x7FC0, type: 'Code' } } }, async ({ folder, load, extract }) => {
        const r = await measureRegion(await load(), { test: 'pass', folder: 'abc' });
        assert.equal(r.mapped.bytes, 0x8000);
        assert.ok(r.verified.bytes / r.mapped.bytes < 0.01, `${r.verified.bytes} bytes verified`);
        assert.equal(r.verified.byReference, 7, 'the loop and the routine it calls');
        assert.deepEqual([r.stage, r.test, r.folder, r.documented.described.ofBlocks], ['started', 'pass', 'abc', 1]);
        // without the ROM, the number is the same
        assert.deepEqual(mappedOf(folder, 'us', r), { bytes: r.mapped.bytes, binary: r.mapped.binary, of: 0x8000 });
        const text = JSON.stringify(r);
        assert.ok(!/EAEA|234,234/.test(text), 'no bytes of the ROM');
        await extract(false);
        await assert.rejects(measureRegion(await load()), /no address tags/);
    }));

    test('a review counts until its part changes, and verifies only with a reason', () => withGame({ g: { a: { parts: { main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Byte' } } } } }, async ({ root, folder, load }) => {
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
        writeJson(root, 'games/toy/regions/us/blocks.json', { g: { a: { parts: { main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Word' } } } } });
        assert.equal((await measureRegion(await load())).verified.byReview, 0);
        assert.match((await review([], { list: true })).out, /rest .*VOID/);
        assert.equal((await review(['rest'], { remove: true })).value, true);
        assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(folder, 'notes/us/reviews.json'), 'utf-8'))), ['main']);
    }));

    test('names takes the record of a part along', () => withGame({ g: { a: { parts: { a: { start: 0, end: 0x20, type: 'Code' }, byte_008020: { start: 0x20, end: 0x7FC0, type: 'Byte' } } } } }, async ({ root, folder, load, extract }) => {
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
        const write = (crc: number) => { const head = Buffer.alloc(9); head.write('CDLv2', 'latin1'); head.writeUInt32LE(crc, 5); writeFileSync(path, Buffer.concat([head, flags])); };
        const trace = (options: object) => load().then(p => quiet(() => runTrace(p, path, { what: 'the title screen', date: '2026-12-26', ...options })));
        write(12345);
        assert.match((await trace({})).out, /another ROM/);
        write(0);
        assert.match((await trace({})).out, /--unchecked/);
        assert.equal(existsSync(out), false);
        write(crc32(rom));
        assert.equal((await trace({})).value, true);
        assert.deepEqual(JSON.parse(readFileSync(out, 'utf-8')).executed, [[0x10, 0x11]]);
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

test('executed ranges', () => assert.deepEqual(executedRanges(Uint8Array.from([1, 0x11, 2, 0, 1])), [[0, 2], [4, 5]]));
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
    });

    test('a unit counts with a name, a note above the floor and its comments; block notes count nothing', () => {
        const nops = (from: number, n: number, commented: number) => Array.from({ length: n }, (_, i) => `    NOP ; {${from + i}}${i < commented ? ' a comment' : ''}`).join('\n');
        const asm = [`Good {\n${nops(0, 12, 3)}\n}`, `Sparse {\n${nops(16, 12, 1)}\n}`, `code_000020 {\n${nops(32, 4, 0)}\n}`, `Thin {\n${nops(48, 4, 0)}\n}`, 'Words [\n  #$0001   ;00\n]', 'Bare [\n  #$0001   ;00\n]'].join('\n\n') + '\n';
        const e = evidence(asm, { Good: [0, 16, 'Code'], Sparse: [16, 32, 'Code'], code_000020: [32, 48, 'Code'], Thin: [48, 64, 'Code'], Words: [64, 80, 'Word'], Bare: [80, 96, 'Word'] });
        const partNotes = { Good: note, Sparse: note, code_000020: note, Thin: 'Waits a frame.', Words: `${note} Each word is one frame.` };
        const d = measureDocumented({ map: e.map, units: e.units, tree: e.tree, partNotes, blockNotes: { chunk: note }, comments: { every: 8, from: 8 } });   // short routines here, so a lower start
        assert.deepEqual([d.count.bytes, d.count.units, d.count.ofUnits], [32, 2, 6], 'Good and Words');
        assert.deepEqual(d.count.missing, { name: 1, note: 1, thinNote: 1, comments: 1 });
        assert.deepEqual([d.count.code, d.count.data], [{ bytes: 16, of: 64 }, { bytes: 16, of: 32 }]);
        assert.deepEqual(d.undocumented.map(p => [p.name, p.why]), [
            ['Sparse', '1 of 12 instructions have a comment, the floor is 2'], ['code_000020', 'no name of its own'], ['Thin', 'the note has 3 word(s), the floor is 15'], ['Bare', 'no part note'],
        ]);
        assert.deepEqual(d.thinNotes.map(p => p.name), ['Thin']);
        assert.deepEqual([d.byte[0], d.byte[16], d.byte[64]], [1, 0, 1]);
        // a block of one part: its block note is the note of the part
        const one = evidence('Only [\n  #$0001   ;00\n]\n', { Only: [0, 16, 'Word'] });
        assert.equal(measureDocumented({ map: one.map, units: one.units, tree: one.tree, partNotes: {}, blockNotes: { chunk: note } }).count.units, 1);
    });

    test('a whole region: the report has Documented, its lists, and the line says it', () => withGame({ g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Byte' } } } } }, async ({ load }) => {
        const r = await measureRegion(await load());
        assert.equal(r.format, 2);
        assert.deepEqual([r.documented.bytes, r.documented.of, r.documented.ofUnits], [0, 0x7FC0, 5]);
        assert.deepEqual(r.lists.undocumented!.map(p => p.name), ['rest', 'code_000011', 'code_000006', 'Main', 'code_000010'], 'the largest first');
        assert.match(r.lists.undocumented![1].why, /^no name of its own; no part note$/);
        assert.match(metricsLine(r), /named [\d.]+ %, documented 0\.0 %/);
        assert.ok(printMetrics(r).some(l => /^  Documented +0\.0 %/.test(l)));
        // a report of format 1 has no Documented: the line leaves it out
        const { bytes: _b, of: _o, ...old } = r.documented;
        assert.doesNotMatch(metricsLine({ ...r, documented: old }), /documented/);
    }));
});
