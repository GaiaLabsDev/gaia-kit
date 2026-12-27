/** notes/<region>/inlineTables.json: routines that take the table after their call (robotrek-R8) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inlineTableOffsets, readInlineTables, renamedInlineTables } from '../src/metrics/inline-tables.ts';
import type { Project } from '../src/project.ts';

test('the list is read and checked, renames take an entry along, and a label finds its offset', () => {
    const notesDir = mkdtempSync(join(tmpdir(), 'gaia-inline-')), project = { notesDir } as Project, path = join(notesDir, 'inlineTables.json');
    try {
        assert.deepEqual(readInlineTables(project), {}, 'no file, no list');
        for (const [text, error] of [['[]', /must hold an object/], ['{"a b": "x"}', /is not a label/], ['{"Jump": ""}', /needs a reason/], ['{', /inlineTables\.json/]] as const) {
            writeFileSync(path, text);
            assert.throws(() => readInlineTables(project), error);
        }
        writeFileSync(path, JSON.stringify({ code_0BD839: 'reads its return address and jumps through the &Code list after the JSR', Other: 'x' }));
        const moved = renamedInlineTables(project, new Map([['code_0BD839', 'JumpByMenuChoice']]))!;
        assert.deepEqual([moved.count, JSON.parse(moved.text)], [1, { JumpByMenuChoice: 'reads its return address and jumps through the &Code list after the JSR', Other: 'x' }]);
        assert.equal(renamedInlineTables(project, new Map([['nope', 'x']])), null);
        const { offsets, unknown } = inlineTableOffsets({ code_0BD839: 'a', Named: 'b', Gone: 'c' }, { [0x8010]: 'Named' });
        assert.deepEqual([[...offsets], unknown], [[0x0BD839, 0x8010], ['Gone']]);
    } finally { rmSync(notesDir, { recursive: true, force: true }); }
});
