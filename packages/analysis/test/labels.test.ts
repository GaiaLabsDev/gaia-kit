// `labels`: the names of a region as one file. All names here are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABELS_FORMAT, labelsOf } from '../src/query/labels.ts';

test('names of names/*.json win over the key of a part, keys are sorted numbers, empty and odd entries are left out', () => {
    const file = labelsOf({
        game: 'made', region: 'us', sha1: 'ab', names: { 512: 'FadeIn', 16: 'Reset', x: 'odd', 700: '' }, parts: { fade_part: 512, table: 1024 },
        mnemonics: { 8448: 'INIDISP', 54: 'frameCounter' }, comments: { 520: 'wait a frame', 16: 'first instruction' },
    });
    assert.equal(file.format, LABELS_FORMAT);
    assert.deepEqual(Object.entries(file.names), [['16', 'Reset'], ['512', 'FadeIn'], ['1024', 'table']]);
    assert.deepEqual(Object.keys(file.ram), ['54', '8448']);
    assert.deepEqual(Object.keys(file.comments), ['16', '520']);
    assert.equal(file.notes, undefined);
});

test('--notes: the part notes of names the file has', () => {
    const file = labelsOf({ game: 'made', region: 'us', sha1: null, names: { 512: 'FadeIn' }, parts: {}, mnemonics: {}, comments: {}, partNotes: { FadeIn: 'Fades the screen in.', Gone: 'No such label.' } });
    assert.deepEqual(file.notes, { FadeIn: 'Fades the screen in.' });
});
