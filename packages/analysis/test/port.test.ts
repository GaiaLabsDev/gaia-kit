/** `port`: carry the map of the base region over to another region of the same game. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MapInput } from '../src/metrics/map.ts';
import { port, sameMasked, sameShape, type Opcodes, type PortSide } from '../src/port/port.ts';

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
