// GaiaMesen playthrough mapping bundles (.gmap): the reader, and trace, census and bundles taking one.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import * as core from '@gaialabs/core';
import { buildCensus, readCdl, readLog } from '../src/census/census.ts';
import { cleanFlags, describeGmap, jumpTables, readGmap, readZip, taintedSegments } from '../src/lib/gmap.ts';
import { buildBundlesReport } from '../src/metrics/bundles.ts';
import { runTrace } from '../src/metrics/trace.ts';
import { loadGameProject } from '../src/project.ts';
import { quiet, writeJson } from './helpers.ts';

/** A ZIP as .NET writes it: deflated entries (stored ones with `store`) */
function zip(files: Record<string, Buffer | string>, store = new Set<string>()): Buffer {
    const locals: Buffer[] = [], central: Buffer[] = [];
    let offset = 0;
    for (const [name, value] of Object.entries(files)) {
        const body = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf-8'), packed = store.has(name) ? body : deflateRawSync(body), n = Buffer.from(name, 'utf-8');
        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(store.has(name) ? 0 : 8, 8);
        head.writeUInt32LE(crc32(body) >>> 0, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(body.length, 22); head.writeUInt16LE(n.length, 26);
        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(store.has(name) ? 0 : 8, 10);
        dir.writeUInt32LE(crc32(body) >>> 0, 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(body.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
        locals.push(head, n, packed); central.push(dir, n);
        offset += 30 + n.length + packed.length;
    }
    const cd = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
}

/** A bundle of `rom`: `flags` as its log, and its segments */
function bundle(rom: Buffer, flags: Uint8Array, segments: object[], more: Record<string, string> = {}, manifest: object = {}): Buffer {
    const head = Buffer.alloc(9);
    head.write('CDLv2', 'latin1'); head.writeUInt32LE(crc32(rom) >>> 0, 5);
    return zip({
        'manifest.json': JSON.stringify({ kind: 'gaiamesen-mapping', format: 1, session: 'abcdef0123456789', recorder: 'player', frames: 7200, rom: { sha1: createHash('sha1').update(rom).digest('hex'), crc32: (crc32(rom) >>> 0).toString(16), size: rom.length }, ...manifest }),
        'session.cdl': Buffer.concat([head, flags]), 'segments.json': JSON.stringify(segments), ...more,
    }, new Set(['manifest.json']));
}

const segment = (index: number, label: string, newCode: [number, number][], taint: string[] = [], newData: [number, number][] = []) =>
    ({ index, cause: 'variable', startFrame: index * 100, endFrame: index * 100 + 100, frames: 100, label, newCode, newData, taint });

describe('the reader', () => {
    test('reads stored and deflated entries, and refuses what is not a bundle', () => {
        const files = readZip(zip({ 'a.txt': 'hello', 'b.bin': Buffer.alloc(1000, 7) }, new Set(['a.txt'])));
        assert.deepEqual([files.get('a.txt')!.toString(), files.get('b.bin')!.length, files.get('b.bin')![999]], ['hello', 1000, 7]);
        const dir = mkdtempSync(join(tmpdir(), 'gaia-gmap-'));
        try {
            const rom = Buffer.alloc(0x100, 0xEA), flags = new Uint8Array(0x100);
            writeFileSync(join(dir, 'extra.gmap'), bundle(rom, flags, [], { 'screenshot.png': 'x' }));
            assert.throws(() => readGmap(join(dir, 'extra.gmap')), /holds screenshot\.png/);
            writeFileSync(join(dir, 'kind.gmap'), bundle(rom, flags, [], {}, { kind: 'other' }));
            assert.throws(() => readGmap(join(dir, 'kind.gmap')), /not a GaiaMesen mapping bundle/);
            writeFileSync(join(dir, 'size.gmap'), bundle(rom, flags.subarray(0, 0x80), []));
            assert.throws(() => readGmap(join(dir, 'size.gmap')), /the log has 128 bytes, the ROM 256/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    test('a Lua script and set_cpu_state taint a segment as a memory write does (GaiaMesen 0.10.1)', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gaia-gmap-'));
        try {
            const rom = Buffer.alloc(0x100, 0xEA), flags = new Uint8Array(0x100);
            flags.fill(0x01, 0x00, 0x10); flags.fill(0x01, 0x20, 0x30); flags.fill(0x01, 0x40, 0x50);
            writeFileSync(join(dir, 's.gmap'), bundle(rom, flags, [segment(0, 'a', [[0, 0x10]]), segment(1, 'b', [[0x20, 0x30]], ['script']), segment(2, 'c', [[0x40, 0x50]], ['cpuState'])]));
            const gmap = readGmap(join(dir, 's.gmap')), clean = cleanFlags(gmap);
            assert.deepEqual(taintedSegments(gmap).map(s => s.index), [1, 2]);
            assert.deepEqual([clean.tainted, clean.removedCode, clean.flags[0], clean.flags[0x20], clean.flags[0x40]], [2, 0x20, 0x01, 0, 0]);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    test('what tainted segments reached first is no evidence; the jump tables an indirect jump read are', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gaia-gmap-'));
        try {
            const rom = Buffer.alloc(0x100, 0xEA), flags = new Uint8Array(0x100);
            flags.fill(0x31, 0x00, 0x10);   // code, 8-bit M and X
            flags.fill(0x01, 0x20, 0x30);   // code a cheat led to
            flags.fill(0x02, 0x40, 0x48);   // a pointer table
            flags.fill(0x02, 0x50, 0x58);   // data read only after a memory write
            const indirect = [{ opcode: '7C', site: 4, siteCpu: '00:8004', table: 0x42, tableCpu: '00:8042', target: 0, targetCpu: '00:8000', m8: true, x8: true, count: 2 },
                { opcode: '7C', site: 4, siteCpu: '00:8004', table: 0x40, tableCpu: '00:8040', target: 0x20, targetCpu: '00:8020', m8: true, x8: true, count: 3 },
                { opcode: '6C', site: 8, siteCpu: '00:8008', table: null, tableCpu: '00:0000', target: 0, targetCpu: '00:8000', m8: true, x8: true, count: 1 }];
            writeFileSync(join(dir, 's.gmap'), bundle(rom, flags, [segment(0, 'scene=town', [[0, 0x10]]), segment(1, 'scene=cave', [[0x20, 0x30]], ['cheats']), segment(2, 'scene=cave', [], ['memoryWrite'], [[0x50, 0x58]]), segment(3, 'scene=cave', [], ['logRestarted'])],
                { 'indirect.jsonl': indirect.map(j => JSON.stringify(j)).join('\n') + '\n' }));
            const gmap = readGmap(join(dir, 's.gmap')), clean = cleanFlags(gmap);
            assert.deepEqual([clean.tainted, clean.removedCode, clean.removedData], [2, 0x10, 8]);
            assert.deepEqual([clean.flags[0], clean.flags[0x20], clean.flags[0x40], clean.flags[0x50], gmap.flags[0x20]], [0x31, 0, 0x02, 0, 0x01]);
            assert.deepEqual(jumpTables(gmap), [0x40]);
            assert.deepEqual(readCdl(join(dir, 's.gmap')), clean.flags);
            assert.equal(readLog(join(dir, 's.gmap')).crc, crc32(rom) >>> 0);
            assert.match(describeGmap(gmap), /session abcdef01 \(player\): 2 min, 4 segment\(s\), 2 distinct moment/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

const TOY_BLOCKS = { g: { main: { start: 0, end: 0x100, type: 'Code' }, menu: { start: 0x100, end: 0x400, type: 'Code' }, ending: { start: 0x400, end: 0x500, type: 'Code' }, rest: { start: 0x500, end: 0x7FC0, type: 'Binary' } } };

async function withGame(fn: (game: { root: string; rom: Buffer; load: () => ReturnType<typeof loadGameProject> }) => Promise<void>, blocks: object = TOY_BLOCKS, code: Record<number, number[]> = {}) {
    const root = mkdtempSync(join(tmpdir(), 'gaia-gmap-game-')), folder = join(root, 'games/toy'), rom = Buffer.alloc(0x8000, 0xEA);
    rom.fill(0, 0x7FC0);
    for (const [at, bytes] of Object.entries(code)) rom.set(bytes, Number(at));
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
        const p = await load(), db = await p.loadDb();
        db.config.emitLineTracking = true;
        await core.DbRootUtils.extractAllContent(core.DbRootUtils.fromGameModule(db), p.romPath(), p.extractedDir);
        core.writeExtractState(p.extractedDir, { status: 'complete' } as any);
        await fn({ root, rom, load });
    } finally { delete process.env.TOY_US_ROM; rmSync(root, { recursive: true, force: true }); }
}

describe('trace and bundles', () => {
    test('trace keeps what clean segments ran, says what was played, and refuses a bundle of another ROM', () => withGame(async ({ root, rom, load }) => {
        const flags = new Uint8Array(rom.length);
        flags.fill(1, 0, 0x20);
        flags.fill(1, 0x400, 0x410);
        writeFileSync(join(root, 'local/play.gmap'), bundle(rom, flags, [segment(0, 'scene=1', [[0, 0x20]]), segment(1, 'scene=2', [[0x400, 0x410]], ['cheats'])]));
        const out = quiet(await load().then(p => () => runTrace(p, join(root, 'local/play.gmap'), { date: '2026-12-28' })));
        assert.equal(out.value, true);
        assert.match(out.out, /Left out what 1 of 2 segment\(s\) with a taint \(cheats\)/);
        const trace = JSON.parse(readFileSync(join(root, 'metrics/toy/traces/us-play.json'), 'utf-8'));
        assert.deepEqual([trace.executed, trace.what], [[[0, 0x20]], 'playthrough mapping session abcdef01 (player): 2 min, 2 segment(s), 2 distinct moment(s)']);

        const other = Buffer.from(rom); other[0] = 0;
        writeFileSync(join(root, 'local/other.gmap'), bundle(other, flags, []));
        assert.equal(quiet(await load().then(p => () => runTrace(p, join(root, 'local/other.gmap'), {}))).value, false);
    }));

    test('bundles adds sessions up and lists Code parts nothing ran, the largest first', () => withGame(async ({ root, rom, load }) => {
        const a = new Uint8Array(rom.length), b = new Uint8Array(rom.length);
        a.fill(1, 0, 0x10); b.fill(1, 0x10, 0x20); b.fill(1, 0x400, 0x401);
        mkdirSync(join(root, 'local/toy/sessions'), { recursive: true });
        writeJson(root, 'games/toy/regions/us/mnemonics.json', { '1604': 'sceneCurrent' });
        writeFileSync(join(root, 'local/toy/sessions/a.gmap'), bundle(rom, a, [segment(0, 'scene=1', [[0, 0x10]])], {}, { variableCandidates: [{ ram: 1604, hex: '$0644', changes: 4, nearLoads: 4, share: 1, distinctValues: '3', values: [1, 2, 3] }, { ram: 32, hex: '$0020', changes: 4, nearLoads: 3, share: 0.75, distinctValues: '2', values: [0, 1] }] }));
        writeFileSync(join(root, 'local/toy/sessions/b.gmap'), bundle(rom, b, [segment(0, 'scene=1', [[0x10, 0x20]]), segment(1, 'scene=9', [[0x400, 0x401]], ['memoryWrite'])]));
        const report = await buildBundlesReport(await load(), [join(root, 'local/toy/sessions')], { helpWanted: true });
        assert.deepEqual([report.bundles.length, report.codeBytes, report.moments], [2, 0x20, [{ label: 'scene=1', segments: 2, frames: 200 }]]);
        assert.deepEqual(report.helpWanted?.map(h => [h.part, h.bytes]), [['menu', 0x300], ['ending', 0x100]]);
        assert.deepEqual(report.variables.map(v => [v.hex, v.name, v.values]), [['$0644', 'sceneCurrent', [1, 2, 3]], ['$0020', null, [0, 1]]]);
        const all = await buildBundlesReport(await load(), [join(root, 'local/toy/sessions')], { helpWanted: true, includeTainted: true });
        assert.deepEqual(all.helpWanted?.map(h => h.part), ['menu']);
    }));

    test('census takes a bundle, and keeps a label at the pointer table an indirect jump read', () => withGame(async ({ root, rom, load }) => {
        const flags = new Uint8Array(rom.length);
        flags.fill(0x31, 0, 5);          // LDX #0; JMP ($8100)
        flags[0x20] = 0x31 | 0x04;        // the target: RTS... a loop
        flags.fill(0x31, 0x20, 0x23);
        flags.fill(0x02, 0x100, 0x102);  // the pointer it read
        const indirect = { opcode: '6C', site: 2, siteCpu: '00:8002', table: 0x100, tableCpu: '00:8100', target: 0x20, targetCpu: '00:8020', m8: true, x8: true, count: 1 };
        writeFileSync(join(root, 'local/play.gmap'), bundle(rom, flags, [segment(0, 'scene=1', [[0, 5], [0x20, 0x23]])], { 'indirect.jsonl': JSON.stringify(indirect) + '\n' }));
        const result = await buildCensus(await load(), join(root, 'local/play.gmap'));
        assert.match(result.summary, /1 kept data labels/);
        assert.ok(result.ops.some((o: any) => o.op === 'split-part' && o.at === 0x100), JSON.stringify(result.ops));
    }, { g: { all: { parts: { all: { start: 0, end: 0x7FC0, type: 'Binary' } } } } }, { 0: [0xA2, 0x00, 0x6C, 0x00, 0x81], 0x20: [0x4C, 0x20, 0x80], 0x100: [0x20, 0x80] }));
});
