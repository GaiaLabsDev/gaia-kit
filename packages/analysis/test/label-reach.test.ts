// labels.json entries whose target lies too far past every label for gaia-core to name it (rs1-R22, rs1-R23).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { farLabelEntries, labelEntryTarget, labelLocations, labelValueProblem, labelValueSize, operandSizeEntries } from '../src/blocks/label-reach.ts';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { opcodeTable } from '../src/lib/overruns.ts';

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

describe('labels values and operand sizes (terranigma-F2)', () => {
    test('a sigil before an offset that is no label name is refused, with the form to write', () => {
        assert.match(labelValueProblem('&252DC4')!, /^"&252DC4" names no label: "&" takes a label name .*"\^252DC4" \(1 byte\) or "\*252DC4" \(2 bytes\)/);
        assert.match(labelValueProblem('^252DC')!, /"\^" takes exactly six hex digits of a file offset \("\^0252DC"\)/);
        assert.match(labelValueProblem('*0x252DC4')!, /"\*" takes exactly six hex digits/);
        assert.match(labelValueProblem('$252DC4')!, /is no bank: "\$" takes the bank of the address, one or two hex digits/);
        for (const good of ['', '$C3', '$7E', '$0', '^252DC4', '*252DC4', '<0A8000', '>0A8000', '&item_names+A00', '&code_002D16-1', '^enemy_table', '#$0000', '@label'])
            assert.equal(labelValueProblem(good), null, good);
    });

    test('operand sizes of the forms', () => {
        assert.deepEqual(['^0A8000', '<0A8000', '>0A8000', '*0A8000', '', '$C3', '&x', '#$00'].map(labelValueSize), [1, 1, 1, 2, 2, 2, null, null]);
    });

    test('a 1-byte form on a 16-bit immediate, and a 2-byte form on an 8-bit one, name the instruction and the form', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gaia-label-size-'));
        try {
            mkdirSync(join(dir, 'g'));
            // LDA #$00E5 (A9 E5 00) at 0x10, 16-bit; LDA #$12 (A9 12) at 0x13, 8-bit; LDA $1234 (AD 34 12) at 0x15
            writeFileSync(join(dir, 'g', 'chunk.asm'), '?BANK 00\n\n-----\n\nload_source {\n    LDA #$00E5 ; {16}\n    LDA #$12 ; {19}\n    LDA $1234 ; {21}\n    RTS ; {24}\n}\n');
            const r = new Uint8Array(0x100);
            r.set([0xA9, 0xE5, 0x00, 0xA9, 0x12, 0xAD, 0x34, 0x12, 0x60], 0x10);
            const opcodes = opcodeTable(core.snes.addressingModes as any), tree = loadAsmTree(dir);
            assert.deepEqual(operandSizeEntries([['17', '^252DC4'], ['20', '*252DC4'], ['22', '^000100']], r, opcodes, tree), [
                'labels 17: "^252DC4" writes a 1-byte operand, but LDA at 000010 (in load_source) has 2 (#$00E5, an immediate of 16 bits: M is 0 there); every byte after it would shift. Write "*252DC4" for the bank as a word, or "" / "$XX" for an address (core guide 08, labels.json)',
                'labels 20: "*252DC4" writes a 2-byte operand, but LDA at 000013 (in load_source) has 1 (#$12, an immediate of 8 bits: M is 1 there); every byte after it would shift. Write "^252DC4" for the bank, or "<252DC4" / ">252DC4" for the low / high byte of the address (core guide 08, labels.json)',
                'labels 22: "^000100" writes a 1-byte operand, but LDA at 000015 (in load_source) has 2 ($1234); every byte after it would shift. Write "*000100" for the bank as a word, or "" / "$XX" for an address (core guide 08, labels.json)',
            ]);
            // the right sizes, text core writes as it is, and keys with no instruction say nothing
            assert.deepEqual(operandSizeEntries([['17', '*252DC4'], ['20', '^252DC4'], ['22', ''], ['23', '&x'], ['99', '^000000']], r, opcodes, tree), []);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
