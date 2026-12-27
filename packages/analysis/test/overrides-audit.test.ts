// audit --overrides: entries of overrides.json at no instruction, and those copied from the base region.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditOverrides, printOverrides } from '../src/audit/overrides.ts';

const parts = [
    { name: 'code_000100', start: 0x100, end: 0x120, type: 'Code' },
    { name: 'table_000120', start: 0x120, end: 0x140, type: 'Word' },
];
const files = [{ name: 'gfx_000200', start: 0x200, end: 0x300 }];
const starts = new Set([0x100, 0x102, 0x105, 0x108]);

test('an entry is dead where no instruction starts, and the place is named', () => {
    const r = auditOverrides({
        overrides: {
            [0x100]: { M: 1 }, [0x103]: { M: 0, X: 0 }, [0x110]: { X: 1 }, [0x124]: { M: 1 }, [0x126]: { B: 0x7E }, [0x210]: { M: 1 }, [0x400]: { M: 1 },
            [0x108]: { recordX: 'actor' }, [0x130]: { type: 'Word' },
        },
        starts, parts, files,
    });
    assert.equal(r.total, 8);   // the entry with only `type` sets no register; B alone in a table sets the bank of its pointers
    assert.deepEqual(r.dead.map(d => [d.at, d.where]), [[0x103, 'not-an-instruction'], [0x110, 'not-an-instruction'], [0x124, 'data'], [0x210, 'file'], [0x400, 'outside']]);
    assert.match(r.dead[0].text, /^000001 byte\(s\) into the instruction at 000102/);
    assert.match(r.dead[1].text, /where no instruction is read/);
    assert.match(printOverrides(r).join('\n'), /5  dead/);
});

test('without address tags in the extract nothing is called dead', () => {
    const r = auditOverrides({ overrides: { [0x103]: { M: 0 } }, starts: new Set(), parts, files });
    assert.deepEqual(r.dead, []);
    assert.match(printOverrides(r).join('\n'), /no address tags/);
});

test('entries with the same offset and value as the base region are listed', () => {
    const r = auditOverrides({
        overrides: { [0x100]: { M: 1, X: 1 }, [0x102]: { M: 0 } },
        starts, parts, files,
        base: { name: 'us', overrides: { [0x100]: { X: 1, M: 1 }, [0x102]: { M: 1 } } },
    });
    assert.deepEqual(r.sameAsBase.map(d => d.at), [0x100]);
    assert.match(printOverrides(r).join('\n'), /1  the same offset and value as in us/);
});
