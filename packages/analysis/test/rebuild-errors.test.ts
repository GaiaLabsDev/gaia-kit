// The errors of a failed scratch rebuild, each with the place of its reference (mariokart-F3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAsmTree } from '../src/lib/asm-index.ts';
import { describeError, failureText, labelOf, rebuildErrorDetails, SHOWN_ERRORS, writeErrors } from '../src/blocks/rebuild-errors.ts';

test('the label of a message loses its prefix, block and offset', () => {
    assert.equal(labelOf("Invalid operand 'code_list_00ED47' (JMP AbsoluteIndexedIndirect) in code_00ED40: there is no such label"), 'code_list_00ED47');
    assert.equal(labelOf("Unknown label '!engine.table_001234+2' in rec"), 'table_001234');
    assert.equal(labelOf('Unknown COP command [99]: copdef has no such command'), undefined);
});

test('each error names the file, unit, line and offset of its reference, and the bytes at an offset label', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-rebuild-errors-'));
    try {
        mkdirSync(join(dir, 'g'));
        writeFileSync(join(dir, 'g', 'engine.asm'), '?BANK 00\n\n-----\n\ncode_000010 {\n    LDX #$02 ; {16}\n  loc_000012:\n    JMP ($&code_list_000020,X) ; {18}\n    RTS ; {21}\n}\n');
        const rom = new Uint8Array(0x40); rom.set([0x30, 0x00, 0x35, 0x00], 0x20);
        const [d, cop] = rebuildErrorDetails([
            "Invalid operand 'code_list_000020' (JMP AbsoluteIndexedIndirect) in loc_000012: there is no such label",
            'Unknown COP command [99]',
        ], loadAsmTree(dir), rom);
        assert.deepEqual(d, {
            message: "Invalid operand 'code_list_000020' (JMP AbsoluteIndexedIndirect) in loc_000012: there is no such label",
            label: 'code_list_000020',
            from: { file: 'engine', unit: 'code_000010', line: 'JMP ($&code_list_000020,X)', offset: 18 },
            target: { offset: 0x20, bytes: '30 00 35 00 00 00 00 00' },
        });
        assert.match(describeError(d), /\[reference in engine\.code_000010 at 000012; target 000020: 30 00 35 00/);
        assert.deepEqual(cop, { message: 'Unknown COP command [99]' });
        // all of them in the text up to a limit, and all of them in the file
        const many = Array.from({ length: SHOWN_ERRORS + 3 }, (_, i) => ({ message: `e${i}` }));
        const text = failureText(many);
        assert.match(text, new RegExp(`^${SHOWN_ERRORS + 3} error\\(s\\):`));
        assert.match(text, /e199\n {6}\.\.\. and 3 more: --errors=<file\.json> writes them all$/);
        const out = join(dir, 'out', 'errors.json');
        writeErrors(out, { errors: ['x'], rebuildErrors: [d] });
        assert.deepEqual(JSON.parse(readFileSync(out, 'utf-8')).rebuild[0].from.offset, 18);
        writeErrors(out, { errors: [] });
        assert.deepEqual(JSON.parse(readFileSync(out, 'utf-8')), { errors: [], rebuild: [] });
        assert.ok(existsSync(out));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
