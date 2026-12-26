// Options of audit that go in the next release warn and name what to use instead.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retiredAuditOptions } from '../src/audit/audit.ts';

test('--matrix and --group warn, other options do not', () => {
    assert.deepEqual(retiredAuditOptions({}), []);
    const [matrix, group] = retiredAuditOptions({ matrix: true, group: 'system' });
    assert.match(matrix, /--matrix goes in the next release.*--block=<name>/);
    assert.match(group, /--group goes in the next release.*--blocks/);
});
