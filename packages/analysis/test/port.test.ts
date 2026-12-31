/** `port`: carry the map of the base region over to another region of the same game. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MapInput } from '../src/metrics/map.ts';
import { buildMap } from '../src/metrics/map.ts';
import { markTwins } from '../src/metrics/metrics.ts';
import { NOTHING, REFERENCE, TWIN, DISPUTED } from '../src/metrics/evidence.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressMask, extractLabels, port, sameMasked, sameShape, type Opcodes, type PortSide } from '../src/port/port.ts';

// the operand sizes of the few opcodes the fixtures use: LDA #, LDA abs, STA abs, JSL long, RTS
const OPCODES: Opcodes = Array(256).fill(0);
Object.assign(OPCODES, { 0xA9: 'm', 0xAD: 2, 0x8D: 2, 0x22: 3, 0x60: 0 });

const SIZE = 0x8000;
/** A ROM of bytes that do not repeat: every run of 4 bytes is found once */
function rom(seed: number): Uint8Array {
    const r = new Uint8Array(SIZE);
    for (let i = 0; i < SIZE; i++) {
        let x = Math.imul(i + 1, 0x9E3779B1) ^ Math.imul(seed, 0x85EBCA77);
        x = Math.imul(x ^ (x >>> 15), 0x2C1B3C6D); x = Math.imul(x ^ (x >>> 12), 0x297A2D39);
        r[i] = (x ^ (x >>> 15)) >>> 24;
    }
    return r;
}
const map = (parts: Record<string, [number, number, string]>, types: Record<string, string> = {}): MapInput => ({
    memoryMode: 'Lo', size: SIZE, extendedHeader: false, names: [], types, files: {},
    blocks: { g: { blk: { parts: Object.fromEntries(Object.entries(parts).map(([n, [start, end, type]]) => [n, { start, end, type }])) } } },
});
const side = (r: Uint8Array, m: MapInput, extra: Partial<PortSide> = {}) => ({ region: 'x', rom: r, map: m, overrides: {}, names: new Map<number, string>(), ...extra });

const CODE = [0xA9, 0x01, 0xAD, 0x34, 0x12, 0x8D, 0x78, 0x56, 0x22, 0x00, 0x90, 0x01, 0x60];

test('the same code with other addresses has the same shape; other constants do not', () => {
    const a = Uint8Array.from(CODE);
    const b = Uint8Array.from(CODE); b[3] = 0x40; b[10] = 0x91;
    assert.equal(sameShape(a, 0, b, 0, a.length, OPCODES), true);
    const c = Uint8Array.from(CODE); c[1] = 0x02;
    assert.equal(sameShape(a, 0, c, 0, a.length, OPCODES), false, 'LDA #$01 is not LDA #$02');
    const mask = new Uint8Array(a.length); mask.fill(1, 3, 5);
    assert.equal(sameMasked(a, 0, b, 0, a.length, mask), false, 'the long address is not in the mask');
    mask.fill(1, 9, 12);
    assert.equal(sameMasked(a, 0, b, 0, a.length, mask), true);
});

test('port finds data and code that moved, and the spec cuts and types only what is certain', () => {
    const base = rom(1), other = rom(2);
    // a table of 32 bytes at $0100, at $0180 in the other ROM, inside one raw part there
    other.set(base.subarray(0x100, 0x120), 0x180);
    // a routine at $0400, at $0480 in the other ROM with other addresses
    base.set(CODE, 0x400);
    const moved = Uint8Array.from(CODE); moved[3] = 0x50; moved[6] = 0x99;
    other.set(moved, 0x480);
    // a table after it, the same in both
    other.set(base.subarray(0x500, 0x540), 0x580);

    const from = side(base, map({ speed_table: [0x100, 0x120, 'Word'], UpdateSpeed: [0x400, 0x400 + CODE.length, 'Code'], tail: [0x500, 0x540, 'Binary'], gone: [0x700, 0x720, 'Byte'] }, { 0x500: 'Byte' }),
        { names: new Map([[0x100, 'speed_table'], [0x400, 'UpdateSpeed']]) });
    const to = side(other, map({ binary_000100: [0x100, 0x300, 'Binary'], code_000480: [0x480, 0x480 + CODE.length, 'Code'], binary_000580: [0x580, 0x5C0, 'Binary'] }),
        { labels: new Map([[0x180, 'binary_000180'], [0x1A0, 'binary_0001A0'], [0x480, 'code_000480']]) });

    const r = port({ ...from, region: 'us' }, { ...to, region: 'jp' }, OPCODES);
    const at = Object.fromEntries(r.matches.map(m => [m.entry.name, [m.at, m.kind]]));
    assert.deepEqual(at.speed_table, [0x180, 'bytes']);
    assert.deepEqual(at.UpdateSpeed, [0x480, 'shape']);
    assert.equal(at.gone, undefined);

    assert.deepEqual(r.spec, [
        { op: 'split-part', part: 'binary_000100', at: 0x180, name: 'binary_000180' },
        { op: 'split-part', part: 'binary_000180', at: 0x1A0, name: 'binary_0001A0' },
        { op: 'type', part: 'binary_000180', type: 'Word' },
        { op: 'types', set: { [0x580]: 'Byte' } },
    ]);
    assert.deepEqual(r.names, [
        { address: 0x180, old: 'binary_000180', new: 'speed_table' },
        { address: 0x480, old: 'code_000480', new: 'UpdateSpeed' },
        // a part with a name of its own and none in names/: its name comes along too
        { address: 0x580, old: 'binary_000580', new: 'tail' },
    ]);
    const cls = (base: string) => r.items.find(i => i.base.startsWith(base))?.class;
    assert.equal(cls('UpdateSpeed'), 'same', 'a Code part with the same range');
    assert.equal(cls('gone'), 'missing');
    assert.deepEqual(r.diff.onlyFrom, [[0x700, 0x720]]);
    assert.deepEqual(r.diff.moved.find(m => m[0] === 0x400), [0x400, 0x480, CODE.length]);
});

test('a name the other region already gives another place is a conflict, not a rename', () => {
    const base = rom(3), other = rom(4);
    other.set(base.subarray(0x100, 0x140), 0x200);
    const from = side(base, map({ t: [0x100, 0x140, 'Byte'] }), { names: new Map([[0x100, 'item_table']]) });
    const to = side(other, map({ t2: [0x200, 0x240, 'Byte'] }), { names: new Map([[0x300, 'item_table']]), labels: new Map([[0x200, 't2']]) });
    const r = port({ ...from, region: 'us' }, { ...to, region: 'jp' }, OPCODES);
    assert.deepEqual(r.names, []);
    assert.equal(r.items.find(i => i.what === 'name')?.class, 'conflict');
});

test('by twin: a verified byte of the base counts where port found it and the type is the same', () => {
    const baseMap = buildMap(map({ t: [0x100, 0x110, 'Word'], c: [0x200, 0x210, 'Code'] })), here = buildMap(map({ t: [0x180, 0x190, 'Word'], c: [0x280, 0x290, 'Byte'] }));
    const baseState = new Uint8Array(SIZE), state = new Uint8Array(SIZE);
    baseState.fill(REFERENCE, 0x100, 0x10C); baseState.fill(DISPUTED, 0x10C, 0x110); baseState.fill(REFERENCE, 0x200, 0x210);
    state[0x181] = REFERENCE;
    const n = markTwins([{ entry: { start: 0x100, end: 0x110 }, at: 0x180 }, { entry: { start: 0x200, end: 0x210 }, at: 0x280 }], baseMap, baseState, here, state);
    assert.equal(n, 11, '12 verified there, one already verified here; disputed there and another type here do not count');
    assert.deepEqual([state[0x180], state[0x181], state[0x18C], state[0x280]], [TWIN, REFERENCE, NOTHING, NOTHING]);
});

test('a part not found by its bytes whose name the other map has is same or differs, not missing (iog-F1)', () => {
    const base = rom(5), other = rom(6);
    // dup_table: its 32 bytes occur twice in the other ROM, so the byte search finds no single place; the other map names one
    other.set(base.subarray(0x100, 0x120), 0x200); other.set(base.subarray(0x100, 0x120), 0x300);
    const from = side(base, map({ dup_table: [0x100, 0x120, 'Byte'], system_core: [0x400, 0x480, 'Code'], gone: [0x600, 0x640, 'Byte'] }),
        { names: new Map([[0x410, 'core_loop'], [0x610, 'gone_label']]) });
    // system_core: other bytes in the other ROM, under a block of that name with a part of another name
    const m = map({ dup_table: [0x300, 0x320, 'Byte'] });
    m.blocks.g.system_core = { parts: { ResetVector: { start: 0x400, end: 0x408, type: 'Code' } } };
    const to = side(other, m, { labels: new Map([[0x300, 'dup_table'], [0x400, 'ResetVector']]) });
    const r = port({ ...from, region: 'us' }, { ...to, region: 'jp' }, OPCODES);
    const item = (base: string) => r.items.find(i => i.base.startsWith(base));
    assert.equal(item('dup_table')?.class, 'same');
    assert.equal(item('dup_table')?.to, 0x300);
    assert.equal(item('system_core')?.class, 'differs');
    assert.match(item('system_core')!.detail, /block system_core: ResetVector 000400-000408/);
    assert.equal(item('core_loop')?.class, 'differs', 'a name inside a part that differs');
    assert.equal(item('gone')?.class, 'missing');
    assert.equal(item('gone_label')?.class, 'missing');
    assert.deepEqual(r.diff.changed, [[0x400, 0x480]]);
});

test('extractLabels: a struct label takes its offset from names/, never from a tagged line further down (iog-F5)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'port-labels-'));
    try {
        writeFileSync(join(dir, 'bank.asm'), [
            'aw_spirit_follower {', '    LDA $24               ; {769740}', '}',
            'gw82_wall_spear [', '  actor-def < #1C, #00, #02, {', '', '  code_0B8C1F:', '    LDA $0E               ; {756767}',
            'unnamed_struct [', '  actor-def < #1C, {', '    LDA $0E               ; {756900}',
            'commented {', '    ; a comment', '    RTS                   ; {757000}',
        ].join('\n'));
        const labels = extractLabels(dir, new Map([[756764, 'gw82_wall_spear'], [800000, 'not_printed']]));
        assert.equal(labels.get(769740), 'aw_spirit_follower');
        assert.equal(labels.get(756764), 'gw82_wall_spear', 'from names/');
        assert.equal(labels.get(0x0B8C1F), 'code_0B8C1F');
        assert.equal(labels.get(756900), undefined, 'a struct label is not at its first instruction');
        assert.equal(labels.get(757000), 'commented');
        assert.equal(labels.has(800000), false, 'a name the extract does not print');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('port cuts a unit of another type out of a struct part, not out of a table (iog-F5)', () => {
    const base = rom(7), other = rom(8);
    base.set(CODE, 0x400); other.set(CODE, 0x500);
    base.set(CODE, 0x800); other.set(CODE, 0x900);
    const from = side(base, map({ follower: [0x400, 0x400 + CODE.length, 'Code'], in_table: [0x800, 0x800 + CODE.length, 'Code'] }));
    const end = 0x500 + CODE.length, end2 = 0x900 + CODE.length;
    const to = side(other, map({ orb: [0x480, 0x600, 'actor-def'], table: [0x880, 0xA00, '&Code'] }),
        { labels: new Map([[0x500, 'follower'], [end, 'loc_00050D'], [0x900, 'code_000900'], [end2, 'loc_00090D']]) });
    const r = port({ ...from, region: 'us' }, { ...to, region: 'jp' }, OPCODES);
    assert.deepEqual(r.spec, [
        { op: 'split-part', part: 'orb', at: 0x500, name: 'follower' },
        { op: 'split-part', part: 'follower', at: end, name: 'loc_00050D' },
        { op: 'type', part: 'follower', type: 'Code' },
    ]);
    const item = r.items.find(i => i.base.startsWith('in_table'))!;
    assert.equal(item.class, 'conflict');
    assert.match(item.detail, /inside table \(&Code\), but it is a table of other entries/);
});

test('brainlord-R7: an immediate label in the form #$&label masks both bytes, #$^label one', () => {
    const ops: Opcodes = Array(256).fill(0);
    Object.assign(ops, { 0xA9: 'm', 0xC2: 1, 0x6B: 0 });
    // REP #$20 ; LDA #$&loc_02D95D ; SEP... (8-bit: LDA #$^loc_02D95D) ; RTL
    const code = [0xC2, 0x20, 0xA9, 0x5D, 0xD9, 0xA9, 0x02, 0x6B], r = Uint8Array.from(code);
    const dir = mkdtempSync(join(tmpdir(), 'port-immediate-'));
    try {
        writeFileSync(join(dir, 'a.asm'), ['R {', '    REP #$20 ; {0}', '    LDA #$&loc_02D95D ; {2}', '    LDA #$^loc_02D95D ; {5}', '    RTL ; {7}', '}'].join('\n'));
        assert.deepEqual([...addressMask(dir, r, ops, { everyOperand: true })], [0, 0, 0, 1, 1, 0, 1, 0]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('D3: with everyOperand the mask sets every operand aside but immediate constants, from the tagged extract', () => {
    const ops: Opcodes = Array(256).fill(0);
    Object.assign(ops, { 0xA9: 'm', 0xC2: 1, 0xE6: 1, 0xD0: 1, 0x8D: 2, 0x6B: 0 });
    // REP #$20 ; LDA #$0005 ; INC $38 ; BNE +2 ; STA $1234 ; RTL
    const code = [0xC2, 0x20, 0xA9, 0x05, 0x00, 0xE6, 0x38, 0xD0, 0x02, 0x8D, 0x34, 0x12, 0x6B], r = Uint8Array.from(code);
    const dir = mkdtempSync(join(tmpdir(), 'port-operands-'));
    try {
        writeFileSync(join(dir, 'a.asm'), ['R {', '    REP #$20 ; {0}', '    LDA #$0005 ; {2}', '    INC $38 ; {5}', '    BNE loc_00000B ; {7}', '    STA $1234 ; {9}', '    RTL ; {12}', '}'].join('\n'));
        const every = addressMask(dir, r, ops, { everyOperand: true }), plain = addressMask(dir, r, ops);
        assert.deepEqual([...every], [0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 0]);
        assert.deepEqual([...plain], [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0], 'without it: labels and absolute operands only');
        const other = Uint8Array.from(code); other[6] = 0x36; other[10] = 0x40;
        assert.equal(sameMasked(r, 0, other, 0, code.length, every), true);
        other[3] = 0x06;
        assert.equal(sameMasked(r, 0, other, 0, code.length, every), false, 'LDA #$0006 is another constant');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
