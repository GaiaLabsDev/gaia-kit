/** The census helpers (CDL, instruction and COP operand sizes) and the database operations of `blocks`. */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { branchTargetEnd, codeTypesToRemove, copOperandSize, copPartSize, findOverruns, gapJoins, grownChunk, labelsAtOffsets, lastSection, leftOutTable, opcodeTable, pruneOrphanTypes, readCdl, referenceOf, trimOverrides } from '../src/census/census.ts';
import { createHash } from 'node:crypto';
import { loadGameProject } from '../src/project.ts';
import { findJumpTables } from '../src/census/tables.ts';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { CopLists } from '../src/census/census.ts';
import { callTarget, followCode, usesBrk } from '../src/census/follow.ts';
import { DatabaseEdits } from '../src/blocks/database-edit.ts';
import { makeProject, writeJson, writeText, readText } from './helpers.ts';

const lists = core as unknown as CopLists;

describe('census', () => {
    test('instruction sizes come from the addressing modes', () => {
        const t = opcodeTable(core.snes.addressingModes as any);
        assert.equal(t[0xA9], 'm');    // LDA #
        assert.equal(t[0xA2], 'x');    // LDX #
        assert.equal(t[0xC2], 1);      // REP #
        assert.equal(t[0x22], 3);      // JSL long
        assert.equal(t[0x60], 0);      // RTS
        assert.equal(t[0x02], 'c');    // COP
        assert.equal(t[0x80], 1);      // BRA
        assert.equal(t[0x82], 2);      // BRL
    });

    test('a branch target typed Code ends with its part, not at the end of the page (blazer-R1)', () => {
        // blazer jp: a Code label at 1FB26, then FF padding in its own Binary part from 1FF4E to the end of the bank
        const parts = [{ start: 0x1FAFE, end: 0x1FBAC }, { start: 0x1FBAC, end: 0x1FF4E }, { start: 0x1FF4E, end: 0x20000 }];
        assert.equal(branchTargetEnd(0x1FB26, 0x20000, parts, []), 0x1FBAC);
        assert.equal(branchTargetEnd(0x1FB26, 0x20000, parts, [[0x1FB30, 0x1FB40]]), 0x1FB30);
        assert.equal(branchTargetEnd(0x1FB26, 0x20000, [], []), 0x20000);
    });

    test('a Code type at a branch target stays unless a part typed Code now starts there (blazer-R2)', () => {
        assert.deepEqual(codeTypesToRemove([71923, 18054], new Set([18054])), { remove: [18054], keep: [71923] });
    });

    test('a cut keeps the label the extract has at its offset', () => {
        const dir = mkdtempSync(join(tmpdir(), 'census-names-'));
        const names = join(dir, 'names'); mkdirSync(names);
        writeFileSync(join(names, 'bank00.json'), JSON.stringify({ '33714': 'CopHandlerTable', '40000': 'NotInExtract' }));
        const hex = (n: number) => n.toString(16).toUpperCase().padStart(6, '0');
        const name = labelsAtOffsets(new Set(['CopHandlerTable', 'code_0E8225', 'loc_0E8300', 'binary_0E8400', 'code_0E8400']), names, hex);
        assert.equal(name('binary', 33714), 'CopHandlerTable');   // a named label
        assert.equal(name('binary', 0x0E8225), 'code_0E8225');    // a code label inside a Binary part
        assert.equal(name('code', 0x0E8300), 'loc_0E8300');       // a generated label of another kind
        assert.equal(name('code', 0x0E8400), 'code_0E8400');      // the one of the cut's kind first
        assert.equal(name('code', 40000), 'code_009C40');         // a name the extract does not have does not count
        assert.equal(name('code', 0x0E8500), 'code_0E8500');
    });

    test('an instruction that needs bytes of the next part is found', () => {
        const dir = mkdtempSync(join(tmpdir(), 'census-overrun-'));
        const file = join(dir, 'chunk_000000.asm');
        writeFileSync(file, [
            'code_000000 {', '    ORA $34, S            ; {0}', '    JSR $01A9             ; {2}', '}', '',
            'code_000003 {', '    LDA #$0001            ; {3}', '    COP [Cop60] ( #58, #$01A4, #34 ) ; {6}', '}', '',
            'binary_000009 #A401', '',
        ].join('\n'));
        const rom = new Uint8Array([0x03, 0x34, 0x20, 0xA9, 0x01, 0x00, 0x02, 0x60, 0x58, 0xA4, 0x01]);
        const found = findOverruns([file], rom, opcodeTable(core.snes.addressingModes as any));
        assert.deepEqual(found.map(o => [o.label, o.op, o.at, o.size, o.room]), [['code_000000', 'JSR', 2, 3, 1], ['code_000003', 'COP', 6, 6, 3]]);
    });

    test('a grown chunk is read from both layout errors of core, LoROM included (harvestmoon-R1)', () => {
        assert.deepEqual(grownChunk('No bank has room for chunk_0E8000 (32770 bytes)'), { name: 'chunk_0E8000', size: 32770 });
        // LoROM: a bank is one page, so a chunk one byte over it stops before any bank is tried
        assert.deepEqual(grownChunk('larger than a page and cannot be placed: chunk_008000 (32769 bytes)'), { name: 'chunk_008000', size: 32769 });
        assert.equal(grownChunk('Duplicate label in chunk_008000: loc_00AAA7'), null);
        assert.equal(grownChunk(null), null);
        // the harvestmoon us case: a run of LDA (dp) in a sub-label whose last operand is the first byte of the next part
        const dir = mkdtempSync(join(tmpdir(), 'census-overrun-'));
        const file = join(dir, 'chunk_008000.asm');
        writeFileSync(file, [
            'code_000000 {', '    LDA ($B3)             ; {0}', '', '  loc_000002:', '    LDA ($B4)             ; {2}', '    LDA ($C2)             ; {4}', '}', '',
            'code_000005 {', '    REP #$30              ; {5}', '}', '',
        ].join('\n'));
        const rom = new Uint8Array([0xB2, 0xB3, 0xB2, 0xB4, 0xB2, 0xC2, 0x30]);
        const found = findOverruns([file], rom, opcodeTable(core.snes.addressingModes as any));
        assert.deepEqual(found.map(o => [o.label, o.op, o.at, o.size, o.room]), [['loc_000002', 'LDA', 4, 2, 1]]);
    });

    test('COP operand types have their sizes', () => {
        assert.deepEqual(['Byte', 'Word', '&Code', '@Code', 'Address', '&Code$81', '^Bank'].map(copPartSize), [1, 2, 2, 3, 3, 2, 1]);
        assert.throws(() => copPartSize('Thing'), /unknown size/);
    });

    test('COP operands: plain parts, conditions, count and until lists', () => {
        const copdef = {
            Plain: { id: 1, parts: ['Word', '&Code'] },
            Cond: { id: 2, parts: ['Byte'], conditions: [{ offset: 0, value: 0xFF, parts: ['Byte', 'Word'] }] },
            Table: { id: 3, parts: ['Byte', 'Byte', { repeat: ['&Code'], count: '@1-@0+1' }] },
            Until: { id: 4, parts: [{ repeat: ['Word'], until: [{ mask: 0x8000, value: 0x8000 }] }, '&Code'] },
        };
        // operands start at index 2 (opcode, id before them)
        const at = (bytes: number[]) => new Uint8Array([0x02, ...bytes, 0, 0, 0, 0]);
        assert.equal(copOperandSize(at([1, 0x34, 0x12, 0x00, 0x80]), 2, copdef, lists), 4);
        assert.equal(copOperandSize(at([2, 0x10]), 2, copdef, lists), 1);
        assert.equal(copOperandSize(at([2, 0xFF, 0, 0]), 2, copdef, lists), 3);
        assert.equal(copOperandSize(at([3, 4, 6, 0, 0, 0, 0, 0, 0]), 2, copdef, lists), 2 + 3 * 2);
        assert.equal(copOperandSize(at([3, 6, 4]), 2, copdef, lists), null);   // a count below 0
        assert.equal(copOperandSize(at([4, 0x01, 0x00, 0x02, 0x80, 0x00, 0x90]), 2, copdef, lists), 2 * 2 + 2);
        assert.equal(copOperandSize(at([9]), 2, copdef, lists), null);   // no such id
    });

    test('a code/data log must be Mesen2 CDLv2', () => {
        const p = makeProject();
        try {
            const file = join(p.root, 'log.cdl');
            writeFileSync(file, Buffer.from([...Buffer.from('CDLv2'), 0, 0, 0, 0, 1, 0x31, 2]));
            assert.deepEqual([...readCdl(file)], [1, 0x31, 2]);
            writeFileSync(file, Buffer.from('nothing'));
            assert.throws(() => readCdl(file), /CDLv2/);
        } finally { p.cleanup(); }
    });
});

describe('blocks: types, overrides and copdef', () => {
    const db = (extra: Record<string, unknown> = {}) => ({ types: { 100: 'Binary' }, overrides: { 200: { M: 1, X: 1 } }, copdef: {}, ...extra }) as any;

    test('entries are set and removed, and written in the format of the file', () => {
        const p = makeProject();
        try {
            writeText(p.root, 'db-us/types.json', '{\r\n    "100": "Binary"\r\n}\r\n');
            const edits = new DatabaseEdits(p.project, db());
            const errors: string[] = [];
            edits.apply({ op: 'types', set: { 100: null, 50: 'Code', 300: 'Binary' } }, '#1', errors);
            edits.apply({ op: 'overrides', set: { 200: { M: 1, X: 1 }, 10: { M: 0, X: 0 } } }, '#2', errors);
            assert.deepEqual(errors, []);
            assert.equal(edits.size, 4);   // the unchanged override is not counted
            assert.deepEqual(edits.after('types'), { 50: 'Code', 300: 'Binary' });
            const writes = edits.writes();
            assert.equal(writes.get(join(p.project.dbDir, 'types.json')), '{\r\n    "50": "Code",\r\n    "300": "Binary"\r\n}\r\n');
            assert.equal(writes.get(join(p.project.dbDir, 'overrides.json')), '{\n  "10": { "M": 0, "X": 0 }\n}\n');   // one line per entry (lib/json-layout.ts); no file yet: the module's entries stay where they are
        } finally { p.cleanup(); }
    });

    test('recordX and recordY take the name of a record (rs1-R5)', () => {
        const p = makeProject();
        try {
            const edits = new DatabaseEdits(p.project, db());
            const errors: string[] = [];
            edits.apply({ op: 'overrides', set: { 78955: { recordX: 'formationCell' } } }, '#1', errors);
            assert.deepEqual(errors, []);
            edits.apply({ op: 'overrides', set: { 78956: { recordY: 4 } } }, '#2', errors);
            assert.match(errors.join('\n'), /recordX and recordY: the name of a record/);
        } finally { p.cleanup(); }
    });

    test('wrong entries are refused', () => {
        const p = makeProject();
        try {
            const edits = new DatabaseEdits(p.project, db());
            const errors: string[] = [];
            edits.apply({ op: 'types', set: { 'x1': 'Binary', 5: 7 } }, '#1', errors);
            edits.apply({ op: 'overrides', set: { 5: { M: 'a' } } }, '#2', errors);
            edits.apply({ op: 'copdef', set: { Cop01: { parts: [] } } }, '#3', errors);
            edits.apply({ op: 'types', set: {} }, '#4', errors);
            edits.apply({ op: 'labels', set: { 2436549: '&252DC4', 2436550: '*252DC4' } }, '#5', errors);   // terranigma-F2: an offset after & is no label
            assert.equal(errors.length, 6);
            for (const re of [/decimal file offset/, /type name/, /integer/, /ID is required/, /one or more entries/, /#5: labels '2436549': "&252DC4" names no label/]) assert.ok(errors.some(e => re.test(e)), String(re));
        } finally { p.cleanup(); }
    });

    test('copdef: list parts are checked, ids stay unique, an inherited copdef is edited where it lives', () => {
        const p = makeProject();
        try {
            writeJson(p.root, 'db-us/copdef.json', { Cop01: { id: 1, parts: [] } });
            const edits = new DatabaseEdits(p.project, db({ copdef: { Cop01: { id: 1, parts: [] } } }));
            const errors: string[] = [];
            edits.apply({ op: 'copdef', set: { Cop09: { id: 9, parts: [{ repeat: ['Word'], until: [{ mask: 32768, value: 32768 }] }] } } }, '#1', errors);
            edits.apply({ op: 'copdef', set: { Bad: { id: 2, parts: [{ repeat: ['&Code'] }] } } }, '#2', errors);
            assert.equal(errors.length, 1);
            assert.match(errors[0], /either "count" or "until"/);
            edits.apply({ op: 'copdef', set: { Twin: { id: 1, parts: [] } } }, '#3', errors);
            edits.finish(errors);
            assert.match(errors.at(-1)!, /same id 1/);
            assert.ok(JSON.parse(edits.writes().get(join(p.project.dbDir, 'copdef.json'))!).Cop09);
            assert.ok(readText(p.root, 'db-us/copdef.json').includes('Cop01'));

            const inherited = new DatabaseEdits({ ...p.project, dbDir: join(p.root, 'jp') }, db({ copdef: { Cop01: { id: 1, parts: [] } } }));
            const e2: string[] = [];
            inherited.apply({ op: 'copdef', set: { Cop02: { id: 2, parts: [] } } }, '#1', e2);
            assert.match(e2[0], /takes the copdef of the region it extends/);
        } finally { p.cleanup(); }
    });

    test('copdef: an entry named by its hex id can be changed and removed, not added (robotrek-R1)', () => {
        const p = makeProject();
        try {
            writeJson(p.root, 'db-us/copdef.json', { '59': { id: 89, parts: ['Word', 'Word'] } });
            const edits = new DatabaseEdits(p.project, db({ copdef: { '59': { id: 89, parts: ['Word', 'Word'] } } }));
            const errors: string[] = [];
            edits.apply({ op: 'copdef', set: { '59': { id: 89, parts: ['Byte', '&Code'] } } }, '#1', errors);
            assert.deepEqual(errors, []);
            assert.deepEqual(JSON.parse(edits.writes().get(join(p.project.dbDir, 'copdef.json'))!)['59'].parts, ['Byte', '&Code']);
            edits.apply({ op: 'copdef', set: { '5A': { id: 90, parts: [] } } }, '#2', errors);
            assert.match(errors.join('\n'), /the name must be an identifier/);
            const removed = new DatabaseEdits(p.project, db({ copdef: { '59': { id: 89, parts: [] } } }));
            const e2: string[] = [];
            removed.apply({ op: 'copdef', set: { '59': null, set_focus_bind: { id: 89, parts: ['Byte', '&Code'] } } }, '#1', e2);
            removed.finish(e2);
            assert.deepEqual(e2, []);
        } finally { p.cleanup(); }
    });
});

describe('census: code that executed code leads to', () => {
    const M = 0x20, RAN = 0x01 | M;
    /** A LoROM of one bank with `code` at 0; `ran` = instruction starts the log saw, with M = 1 and X = 0 */
    const follow = (code: number[], ran: Record<number, number>, change: (rom: Uint8Array, flags: Uint8Array) => void = () => {}, inlineTables?: Set<number>) => {
        const rom = new Uint8Array(0x8000), flags = new Uint8Array(0x8000), table = opcodeTable(core.snes.addressingModes as any);
        rom.set(code);
        for (const [at, size] of Object.entries(ran)) flags.fill(RAN, +at, +at + size);
        change(rom, flags);
        const size = (at: number, m: boolean, x: boolean) => { const k = table[rom[at]]; return k === 'm' ? (m ? 2 : 3) : k === 'x' ? (x ? 2 : 3) : k === 'c' ? (rom[at + 1] === 1 ? 2 : null) : 1 + k; };
        return followCode({ rom, flags, starts: new Set(Object.keys(ran).map(Number)), loRom: true, size, halts: () => false, inlineTables });
    };

    test('both sides of a branch and the routines called there, with their M and X', () => {
        // 0 BNE 8 (always taken); 2 REP #$20; 4 JSR $8010; 7 RTS; 8 RTS; 10 LDA #$1234; 13 RTS
        const r = follow([0xD0, 0x06, 0xC2, 0x20, 0x20, 0x10, 0x80, 0x60, 0x60, 0, 0, 0, 0, 0, 0, 0, 0xA9, 0x34, 0x12, 0x60], { 0: 2, 8: 1 });
        assert.deepEqual([...r.starts].sort((a, b) => a - b), [0, 2, 4, 7, 8, 0x10, 0x13], 'LDA is read as 16-bit, as REP left it');
        assert.equal(r.flags[2] & M, M);
        assert.equal(r.flags[0x10] & M, 0);
        assert.deepEqual(r.left, []);
    });

    test('a path that cannot be code is left out as a whole', () => {
        const at2 = (code: number[], change?: (rom: Uint8Array, flags: Uint8Array) => void) => {
            const r = follow([0xD0, 0x0E, ...code], { 0: 2, 16: 1 }, (rom, flags) => { rom[16] = 0x60; change?.(rom, flags); });
            assert.equal(r.count, 0);
            assert.equal(r.left.length, 1);
            return r.left[0].why;
        };
        assert.match(at2([0xEA, 0x00]), /decodes BRK/);
        assert.match(at2([0xEA, 0x02, 0x09]), /unknown COP/);
        assert.match(at2([0xEA, 0xEA, 0x60], (_, flags) => { flags[3] = 0x02; }), /runs into data/);
        assert.match(at2([0xEA, 0x80, 0xFC]), /goes into an instruction of known code/);   // BRA to 1, inside the BNE
        // mariokart-F5: a JSL to a bank past the end of the ROM (a mirror core cannot place), a branch into the path's own
        // instruction, a call into data, an instruction whose operand covers the start of known code
        assert.match(at2([0x22, 0x00, 0x80, 0x01]), /past the end of the ROM \(000002 to 008000\)/);
        assert.match(at2([0xEA, 0x80, 0xFF]), /middle of its own instruction \(000003 to 000004\)/);
        assert.match(at2([0x20, 0x20, 0x80], (_, flags) => { flags[0x20] = 0x02; }), /calls or jumps into data/);
        assert.match(at2([0xEA, 0xAD, 0x00, 0x00], (_, flags) => { flags[5] = RAN; }), /runs into known code inside its instruction/);
    });

    test('a gap between two runs is joined only where its instructions end at the next run (mariokart-F5)', () => {
        const table = opcodeTable(core.snes.addressingModes as any);
        const gap = (bytes: number[], b: number, left: { at: number }[] = []) => {
            const rom = new Uint8Array(0x8000), flags = new Uint8Array(0x8000);
            rom.set([0xEA, 0xEA, ...bytes]);
            flags.fill(RAN, 0, 2);
            const size = (at: number, m: boolean, x: boolean) => { const k = table[rom[at]]; return k === 'm' ? (m ? 2 : 3) : k === 'x' ? (x ? 2 : 3) : 1 + (k as number); };
            return gapJoins({ rom, flags, left, loRom: true, size }, 2, b);
        };
        assert.equal(gap([0xEA, 0xA9, 0x34], 5), true, 'NOP, LDA #$34 (M = 1) end at 5');
        assert.equal(gap([0xEA, 0xA9, 0x34], 4), false, 'LDA # reads across the next run');
        assert.equal(gap([0x22, 0x00, 0x80, 0x01], 6), false, 'JSL past the end of the ROM');
        assert.equal(gap([0xEA, 0xEA], 4, [{ at: 3 }]), false, 'a path left out starts in it');
    });

    test('a path joins known code in another state where that code reads the same in both (harvestmoon-F5)', () => {
        // 0 BNE 5 (always taken); 2 REP #$20; 4 NOP; 5 RTS, run with M = 1: the path from 2 runs into it with M = 0
        const r = follow([0xD0, 0x03, 0xC2, 0x20, 0xEA, 0x60], { 0: 2, 5: 1 });
        assert.deepEqual(r.left, []);
        assert.deepEqual([...r.starts].sort((a, b) => a - b), [0, 2, 4, 5]);
        assert.equal(r.flags[5] & 0x04, 0x04, 'the join gets the entry of a jump target: it keeps the state the log saw');
        assert.equal(r.flags[5] & M, M);
        // 5 LDA #$12, RTS: with M = 0 the LDA takes 3 bytes, so the path stays out, listed once with both branches that lead there
        const out = follow([0xD0, 0x03, 0xC2, 0x20, 0xEA, 0xA9, 0x12, 0x60], { 0: 2, 5: 3, 0x10: 2, 0x12: 1 }, rom => { rom.set([0xF0, 0xF0, 0x60], 0x10); });
        assert.deepEqual(out.left.map(l => [l.at, [...l.by].sort((a, b) => a - b)]), [[2, [0, 0x10]]]);
        assert.match(out.left[0].why, /another M\/X state \(000005\)/);
        assert.equal(out.count, 0);
        assert.match(leftOutTable('C:/logs/us-play.cdl', out.left), /## Paths left out \(us-play\.cdl, 1\)[\s\S]*\| 000002 \| M=1 X=0 \| meets known code in another M\/X state \(000005\) \| 000000, 000010 \|/);
    });

    test('a call to a routine that takes an inline table does not go on into the table (robotrek-R8)', () => {
        // 0 BNE 8 (always taken); 2 JSR $8010, a routine that returns past the table at 5-7, which the log saw read; 8 RTS; 16 RTS
        const code = [0xD0, 0x06, 0x20, 0x10, 0x80, 0x34, 0x12, 0x00, 0x60, 0, 0, 0, 0, 0, 0, 0, 0x60];
        const table = (_: Uint8Array, flags: Uint8Array) => { flags.fill(0x02, 5, 8); };
        const before = follow(code, { 0: 2, 8: 1 }, table);
        assert.deepEqual([before.count, before.left.map(l => l.at)], [0, [2]], 'without the list, the path runs into the table and is lost');
        const r = follow(code, { 0: 2, 8: 1 }, table, new Set([0x10]));
        assert.deepEqual([...r.starts].sort((a, b) => a - b), [0, 2, 8, 0x10]);
        assert.deepEqual(r.left, []);
        assert.equal(r.flags[5] & 0x01, 0, 'the table stays data');
        assert.deepEqual([callTarget(Uint8Array.from([0x20, 0x10, 0x80]), 0, true), callTarget(Uint8Array.from([0x22, 0x10, 0x80, 0x01]), 0, true), callTarget(Uint8Array.from([0xFC, 0x10, 0x80]), 0, true)], [0x10, 0x8010, -1]);
    });

    test('BRK counts as an instruction only in a game whose handler does something', () => {
        const rom = new Uint8Array(0x8000);
        rom[0x7FE6] = 0x00; rom[0x7FE7] = 0x90;   // handler at $9000
        rom[0x1000] = 0x40;                        // RTI
        assert.equal(usesBrk(rom, new Set([0]), true), false);
        rom[0x1000] = 0xC2;
        assert.equal(usesBrk(rom, new Set([0]), true), true);
        assert.equal(usesBrk(rom.fill(0xEA, 0, 1), new Set([0]), true), false, 'none ran');
    });
});

describe('census: jump tables (mariokart-F5)', () => {
    const CODE = 0x01, DATA = 0x02;
    /** A LoROM of one bank: JMP ($8200,X) at 0x100, the table at 0x200 with `words`; `ran` targets the log ran */
    const tables = (words: number[], change: (flags: Uint8Array) => void = () => {}, from?: (at: number) => boolean) => {
        const rom = new Uint8Array(0x8000), flags = new Uint8Array(0x8000);
        rom.set([0x7C, 0x00, 0x82], 0x100);
        words.forEach((w, i) => { rom[0x200 + 2 * i] = w & 0xFF; rom[0x201 + 2 * i] = w >> 8; });
        flags.fill(CODE, 0x100, 0x103);
        const starts = new Set([0x100, 0x300, 0x310]);
        flags[0x300] = flags[0x310] = CODE;
        change(flags);
        return findJumpTables({ rom, flags, starts, loRom: true, parts: [{ start: 0x180, end: 0x280 }], from });
    };

    test('a table right before code takes every word up to the code', () => {
        const [t] = tables([0x8300, 0x8310, 0x8320, 0x8330], f => { f[0x208] = CODE; f.fill(DATA, 0x204, 0x206); });
        assert.deepEqual({ start: t.start, end: t.end, by: t.by, unseen: t.unseen, stop: t.stop }, { start: 0x200, end: 0x208, by: [0x100], unseen: [0x320, 0x330], stop: '' });
    });

    test('a table that runs on into other words ends at the last entry the log speaks for', () => {
        // 8300 ran, 8320 nothing ran but the log read its word, 8330 neither, then $0040: no ROM address
        const [t] = tables([0x8300, 0x8320, 0x8330, 0x0040, 0x8310], f => { f.fill(DATA, 0x202, 0x204); });
        assert.equal(t.end, 0x204);
        assert.deepEqual(t.unseen, [0x320]);
        assert.match(t.stop, /000204: points at 000330, which nothing ran.*\$0040 is no ROM address/);
    });

    test('a word that points into an instruction or at data ends it', () => {
        assert.equal(tables([0x8300, 0x8301], f => { f[0x301] = CODE; })[0].end, 0x202);
        assert.equal(tables([0x8300, 0x8340], f => { f[0x340] = DATA; })[0].end, 0x202);
        assert.deepEqual(tables([0x8340], f => { f[0x340] = DATA; }), [], 'no entry: no table');
    });

    test('only the jumps of the code the census types count', () => {
        assert.deepEqual(tables([0x8300], () => {}, at => at !== 0x100), []);
    });
});

describe('census --resolve: what an error of the build says', () => {
    test('the instruction, the label it stands in and whether that is a table', () => {
        assert.deepEqual(referenceOf("Invalid operand 'code_088AED' (JSL AbsoluteLong) in code_008166: there is no such label"), { mnemonic: 'JSL', in: 'code_008166', table: false, what: 'JSL' });
        assert.deepEqual(referenceOf("Invalid operand 'code_00A42E' in code_list_00ED47: there is no such label"), { mnemonic: null, in: 'code_list_00ED47', table: true, what: 'a table word' });
        assert.deepEqual(referenceOf("Invalid relative operand 'loc_01DCAE' in code_01DC7F: there is no such label"), { mnemonic: null, in: 'code_01DC7F', table: false, what: 'a branch' });
        assert.equal(referenceOf("Invalid operand 'chunk_018000.code_01A8F0' (JSR Absolute) in loc_01A40C: there is no such label").in, 'loc_01A40C');
    });

    test('the --log sections: decisions after another section get a heading of their own', () => {
        assert.equal(lastSection('# Code census\n\n| a |\n'), 'Label types');
        assert.equal(lastSection('# x\n\n## Paths left out (a.cdl, 3)\n\n| a |\n'), 'Paths left out');
        assert.equal(lastSection('# x\n\n## Jump tables (a.cdl, 2)\n\n## Label types (b.cdl)\n'), 'Label types');
    });
});

describe('census: M/X entries that change nothing (harvestmoon-F6)', () => {
    test('an entry the state already arrives with is left out; one that changes the asm stays', async () => {
        const root = mkdtempSync(join(tmpdir(), 'gaia-census-trim-')), rom = Buffer.alloc(0x8000, 0xEA);
        rom.fill(0, 0x7FC0);
        // 0 REP #$20; 2 LDA #$1234; 5 SEP #$20; 7 LDA #$01; 9 RTS
        rom.set([0xC2, 0x20, 0xA9, 0x34, 0x12, 0xE2, 0x20, 0xA9, 0x01, 0x60], 0);
        rom.writeUInt16LE(0x8000, 0x7FFC);
        const sha1 = createHash('sha1').update(rom).digest('hex');
        try {
            writeJson(root, 'games/toy/game.json', { format: 1, id: 'toy', title: 'Toy', version: '0.1.0', credits: [], regions: { us: { sha1 } } });
            writeJson(root, 'games/toy/regions/us/config.json', { memoryMode: 'Lo', cpuMode: 'Slow', chipset: 0, ramSize: 0, countryCode: 1, developerId: 1, gameTitle: 'TOY', gameVersion: 0, compression: null, emulationReset: 0x8000 });
            writeJson(root, 'games/toy/regions/us/blocks.json', { g: { a: { parts: { Main: { start: 0, end: 0x20, type: 'Code' }, rest: { start: 0x20, end: 0x7FC0, type: 'Binary' } } } } });
            writeJson(root, 'games/toy/regions/us/fileTypes.json', { Assembly: { extension: 'asm', type: 'Assembly', isBlock: true } });
            writeJson(root, 'games/toy/regions/us/overrides.json', { 5: { M: 1 } });
            mkdirSync(join(root, 'local'), { recursive: true });
            writeFileSync(join(root, 'local/toy.sfc'), rom);
            process.env.TOY_US_ROM = join(root, 'local/toy.sfc');
            const project = await loadGameProject(join(root, 'games/toy'), { region: 'us' });
            const db = await project.loadDb();
            db.config.emitLineTracking = true;
            await core.DbRootUtils.extractAllContent(core.DbRootUtils.fromGameModule(db), project.romPath(), project.extractedDir);
            core.writeExtractState(project.extractedDir, { status: 'complete' } as any);
            // 2: M = 1 reads LDA #$34 (the asm changes: stays); 7: M = 1 after SEP #$20 (nothing changes: goes);
            // 5: the map's entry, which the spec sets to what arrives there anyway: it goes from the map
            const ops: Record<string, unknown>[] = [{ op: 'overrides', set: { 2: { M: 1 }, 5: { M: 0 }, 7: { M: 1 } } }];
            const r = await trimOverrides(project, ops);
            assert.deepEqual(r, { removed: 1, trimmed: 0, ofMap: 1, kept: 0, total: 3 });
            assert.deepEqual(ops, [{ op: 'overrides', set: { 2: { M: 1 }, 5: null } }]);
        } finally { delete process.env.TOY_US_ROM; rmSync(root, { recursive: true, force: true }); }
    });
});

describe('census --resolve: Binary types that nothing refers to any more (dkc-F2)', () => {
    // Main refers to 0x44; 0x46 lies after hex and nothing refers to it; 0x4A ends the code before it
    const asm = 'Main {\n    LDA $@binary_000044 ; {0}\n    RTS ; {4}\n}\n\nbinary_000040 #01\n\nbinary_000044 #02\n\nbinary_000046 #03\n\ncode_000048 {\n    RTS ; {72}\n}\n\nbinary_00004A #04\n';
    const blocks = { g: { chunk: { parts: { Main: { start: 0, end: 8, type: 'Code' }, binary_000040: { start: 64, end: 80, type: 'Binary' } } } } };
    const setup = () => {
        const dir = mkdtempSync(join(tmpdir(), 'gaia-census-orphans-'));
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'chunk.asm'), `?BANK 00\n\n-----\n\n${asm}`);
        const added: Record<string, string> = { 68: 'Binary', 70: 'Binary', 74: 'Binary', 72: 'Code' };
        const decisions = ['| 000044 | Binary | a |', '| 000046 | Binary | b |', '| 00004A | Binary | c |', '| 000048 | Code | d |'];
        return { dir, added, decisions };
    };
    test('an entry the passes added that only makes its own label goes, checked by the test', async () => {
        const { dir, added, decisions } = setup();
        try {
            const checked: Record<string, string>[] = [], lines: string[] = [];
            const n = await pruneOrphanTypes({ dir, types: { ...added, 99: 'Binary' }, added, decisions, blocks, before: { passed: true, message: '' }, log: l => lines.push(l),
                check: async types => { checked.push(types); return { passed: true, message: '', dir }; } });
            assert.equal(n, 1);
            assert.deepEqual(added, { 68: 'Binary', 74: 'Binary', 72: 'Code' }, 'one that is referred to, or that ends code, stays; so does one of the map (99)');
            assert.equal(checked.length, 1);
            assert.equal(checked[0][70], undefined);
            assert.deepEqual(decisions.slice(0, 3), ['| 000044 | Binary | a |', '| 00004A | Binary | c |', '| 000048 | Code | d |']);
            assert.match(decisions[3], /1 Binary type\(s\) of the passes left out/);
            assert.match(lines[0], /1 Binary type\(s\) left out that nothing refers to any more \(orphan-types\); the test still passes/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    test('the same errors at other lines count as the same', async () => {
        const { dir, added, decisions } = setup();
        try {
            const n = await pruneOrphanTypes({ dir, types: { ...added }, added, decisions, blocks, before: { passed: false, message: '1 errors:\n  Error processing chunk at line 352: Unknown COP command 57' }, log: () => {},
                check: async () => ({ passed: false, message: '1 errors:\n  Error processing chunk at line 350: Unknown COP command 57', dir }) });
            assert.equal(n, 1);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    test('they stay when the test does not give what it gave with them', async () => {
        const { dir, added, decisions } = setup();
        try {
            const lines: string[] = [];
            const n = await pruneOrphanTypes({ dir, types: { ...added }, added, decisions, blocks, before: { passed: false, message: '1 reference(s) to another bank' }, log: l => lines.push(l),
                check: async () => ({ passed: false, message: '2 errors:\n  x\n  y', dir }) });
            assert.equal(n, 0);
            assert.equal(added[70], 'Binary');
            assert.equal(decisions.length, 4);
            assert.match(lines[0], /1 Binary type\(s\) that nothing refers to stay: without them 2 errors:/);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});
