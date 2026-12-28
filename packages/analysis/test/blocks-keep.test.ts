// GAIA_BLOCKS_KEEP keeps the scratch folder of a verification where no cleanup removes it, and out of commits (mariokart-F7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { scratchFolder } from '../src/blocks/blocks-verify.ts';

test('GAIA_BLOCKS_KEEP=1 keeps it in local/<game>/kept, which Git ignores; a path keeps it there', () => {
    const local = mkdtempSync(join(tmpdir(), 'gaia-keep-'));
    try {
        execFileSync('git', ['init', '-q'], { cwd: local });
        const kept = scratchFolder({ localDir: local }, '1', new Date('2026-12-28T10:11:12Z'));
        assert.ok(kept.dir.startsWith(join(local, 'kept', 'blocks-20261228-101112-')), kept.dir);
        assert.match(kept.note, /stays until you remove it/);
        writeFileSync(join(kept.dir, 'rebuild.log'), 'x');
        assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: local, encoding: 'utf-8' }), '', 'nothing of kept/ is ever committed');
        const named = scratchFolder({ localDir: local }, join(local, 'mine'));
        assert.ok(named.dir.startsWith(resolve(local, 'mine', 'blocks-')));
        assert.equal(existsSync(join(local, 'mine', '.gitignore')), false, 'a folder of your choice is yours');
        const none = scratchFolder({}, '1');
        assert.ok(none.dir.startsWith(tmpdir()));
        assert.match(none.note, /temporary folder/);
        rmSync(none.dir, { recursive: true, force: true });
        const off = scratchFolder({ localDir: local }, undefined);
        assert.ok(off.dir.startsWith(tmpdir()) && off.note === '');
        rmSync(off.dir, { recursive: true, force: true });
    } finally { rmSync(local, { recursive: true, force: true }); }
});
