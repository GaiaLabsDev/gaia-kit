// labels.json entries whose target lies too far past every label for gaia-core to name it (rs1-R22, rs1-R23).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { farLabelEntries, labelEntryTarget, labelLocations } from '../src/blocks/label-reach.ts';

const MAX = 0x380;

/** A LoROM image of 0x100000 bytes with the 16-bit operand `value` at `at` */
function rom(at: number, value: number): Uint8Array {
    const r = new Uint8Array(0x100000);
    r[at] = value & 0xFF; r[at + 1] = value >> 8;
    return r;
}

describe('labelEntryTarget', () => {
    test('a bank number with the operand of the instruction', () => {
        assert.deepEqual(labelEntryTarget(22616, '$1C', rom(22616, 0xD420), 'Lo'), { target: 939040, kind: 'address', shown: '$1C:D420' });
    });
    test('"" takes the bank of the instruction', () => {
        // 0x58A0 is in bank $00: $00:8100 is offset 0x100
        assert.equal(labelEntryTarget(0x58A0, '', rom(0x58A0, 0x8100), 'Lo')?.target, 0x100);
    });
    test('^, *, <, > name the offset', () => {
        assert.deepEqual(labelEntryTarget(22625, '^0E5420', new Uint8Array(0x100000), 'Lo'), { target: 0x0E5420, kind: 'bank', shown: '^0E5420' });
        assert.equal(labelEntryTarget(1, '<0E5420', new Uint8Array(0x100000), 'Lo')?.kind, 'byte');
    });
    test('names, RAM banks and addresses outside the ROM give nothing', () => {
        assert.equal(labelEntryTarget(1, '^item_technique_names', new Uint8Array(0x100000), 'Lo'), null);
        assert.equal(labelEntryTarget(1, '&item_technique_names+A00', new Uint8Array(0x100000), 'Lo'), null);
        assert.equal(labelEntryTarget(1, '$7E', rom(1, 0x8000), 'Lo'), null);
        assert.equal(labelEntryTarget(1, '$1C', rom(1, 0x1234), 'Lo'), null);
    });
});

describe('farLabelEntries', () => {
    const labels = new Map([[0x0E4A20, 'item_technique_names'], [0x0E0000, 'bank1c_start']]);

    test('a target 0xA00 past the part start: the written-out text and the rewrites entry (rs1-R22)', () => {
        const errors = farLabelEntries([['22616', '$1C']], rom(22616, 0xD420), 'Lo', labels, {}, MAX);
        assert.deepEqual(errors, ['labels 22616: $1C:D420 is item_technique_names+A00, 0xA00 bytes past the nearest label; core prints it as a number. Write "&item_technique_names+A00", or a rewrites entry 939040 -> 936480']);
    });
    test('a bank of a far target names the part start', () => {
        const [e] = farLabelEntries([['22625', '^0E5420']], new Uint8Array(0x100000), 'Lo', labels, {}, MAX);
        assert.match(e, /^labels 22625: \^0E5420 is item_technique_names\+A00, .*Write "\^0E4A20" \(the bank of item_technique_names/);
    });
    test('a target inside the reach, at a label, or with a rewrites entry is left alone', () => {
        assert.deepEqual(farLabelEntries([['22616', '$1C']], rom(22616, 0xCCAD), 'Lo', labels, {}, MAX), []);   // +28D
        assert.deepEqual(farLabelEntries([['22616', '$1C']], rom(22616, 0xCA20), 'Lo', labels, {}, MAX), []);   // +0
        assert.deepEqual(farLabelEntries([['22616', '$1C']], rom(22616, 0xD420), 'Lo', labels, { '939040': 936480 }, MAX), []);
    });
    test('the limit is the first distance core does not reach', () => {
        const at = (d: number) => farLabelEntries([['22625', `^${(0x0E4A20 + d).toString(16).toUpperCase().padStart(6, '0')}`]], new Uint8Array(0x100000), 'Lo', labels, {}, MAX).length;
        assert.equal(at(MAX - 1), 0);
        assert.equal(at(MAX), 1);
    });
    test('a target before every label, or a key that is not an offset, gives nothing', () => {
        assert.deepEqual(farLabelEntries([['x', '$1C'], ['22616', '$01']], rom(22616, 0x8000), 'Lo', new Map([[0x0E0000, 'a']]), {}, MAX), []);
    });
});

describe('labelLocations', () => {
    test('part starts, names and generated labels', () => {
        const at = labelLocations(new Map([['item_technique_names', 0x0E4A20]]), { '100': '~SpellLinePrint' }, ['loc_00ABCD', 'named']);
        assert.equal(at.get(0x0E4A20), 'item_technique_names');
        assert.equal(at.get(100), 'SpellLinePrint');
        assert.equal(at.get(0xABCD), 'loc_00ABCD');
        assert.equal(at.size, 3);
    });
});
