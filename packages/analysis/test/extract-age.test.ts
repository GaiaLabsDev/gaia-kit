/** An extract older than the map it is read for (dkc-F3): audit and census say so, with the command that makes it new. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '@gaialabs/core';
import { extractAge, extractAgeWarning } from '../src/lib/extract-age.ts';
import { runAudit } from '../src/audit/audit.ts';
import { makeProject, quiet } from './helpers.ts';

test('a map file changed after the extract began makes the extract old', () => {
    const p = makeProject();
    try {
        const { project } = p, began = new Date('2026-12-28T10:00:00Z');
        core.writeExtractState(project.extractedDir, { status: 'complete', mode: 'tagged', startedAt: began.toISOString() });
        const old = new Date('2026-12-28T09:00:00Z');
        const all = (t: Date) => { for (const f of ['blocks.json', 'config.json']) utimesSync(join(project.dbDir, f), t, t); };
        // every file of the map and the notes before the extract: nothing to say (other files of the fixture are set too)
        const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); if (e.isDirectory()) walk(f); else utimesSync(f, old, old); } };
        walk(project.dbDir); walk(project.notesDir);
        assert.equal(extractAge(project), null);
        // a blocks step after it
        const later = new Date('2026-12-28T11:30:00Z');
        all(later);
        const age = extractAge(project);
        assert.ok(age);
        assert.match(age.file, /db-us\/(blocks|config)\.json$/);
        assert.equal(age.changed.getTime(), later.getTime());
        const warning = extractAgeWarning(project, 'this audit')!;
        assert.match(warning, /is older than the map: db-us\/(blocks|config)\.json changed at 2026-12-28 11:30:00, the extract was made at 2026-12-28 10:00:00 \(UTC\)\. This audit reads the old extract/);
        assert.match(warning, new RegExp(`Run ${project.commands.extractTagged.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} first`));
        // audit says it before its report and again after it
        const { out } = quiet(() => { const log = console.warn; console.warn = console.log; try { return runAudit(project, {}); } finally { console.warn = log; } });
        assert.equal(out.split('is older than the map').length - 1, 2);
    } finally { p.cleanup(); }
});

test('an extract without a marker, or made after the map, is not called old', () => {
    const p = makeProject();
    try {
        const { project } = p;
        core.writeExtractState(project.extractedDir, { status: 'complete', mode: 'tagged', startedAt: new Date(Date.now() + 60_000).toISOString() });
        assert.equal(extractAgeWarning(project), null);
    } finally { p.cleanup(); }
});
