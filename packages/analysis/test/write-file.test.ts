import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileAtomic } from '../src/lib/write-file.ts';

test('writeFileAtomic replaces a file and leaves nothing behind, also when it fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gaia-write-'));
    try {
        const path = join(dir, 'a.json');
        writeFileSync(path, 'old');
        writeFileAtomic(path, 'new');
        writeFileAtomic(join(dir, 'b.json'), 'fresh');
        assert.equal(readFileSync(path, 'utf-8'), 'new');
        assert.throws(() => writeFileAtomic(join(dir, 'missing', 'c.json'), 'x'));
        assert.deepEqual(readdirSync(dir).sort(), ['a.json', 'b.json']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
