// audit --overrides --state: the verdict of an entry from what core's override diagnostic recorded at it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdictOf } from '../src/audit/override-state.ts';

test('needed, partly, redundant and dead', () => {
    assert.equal(verdictOf(1, { M: 1 }, { M: { reads: 3, differs: 1 } }).verdict, 'needed');
    const partly = verdictOf(2, { M: 1, X: 1 }, { M: { reads: 3, differs: 2 }, X: { reads: 3, differs: 0 } });
    assert.equal(partly.verdict, 'partly');
    assert.deepEqual(partly.keep, { M: 1 });
    const redundant = verdictOf(3, { M: 0, X: 0 }, { M: { reads: 2, differs: 0 }, X: { reads: 2, differs: 0 } });
    assert.equal(redundant.verdict, 'redundant');
    assert.equal(redundant.keep, null);
    assert.equal(verdictOf(4, { M: 0 }, undefined).verdict, 'dead');
    // D in a part without direct page names is never read, while M there is
    const d = verdictOf(5, { M: 1, D: 7936 }, { M: { reads: 1, differs: 1 } });
    assert.equal(d.verdict, 'partly');
    assert.deepEqual(d.keep, { M: 1 });
});

test('keys that set no register stay', () => {
    assert.deepEqual(verdictOf(6, { M: 1, type: 'Word' }, { M: { reads: 1, differs: 0 } }).keep, { type: 'Word' });
    assert.deepEqual(verdictOf(7, { recordX: 'actor', name: 'x' }, { recordX: { reads: 1, differs: 1 } }).keep, { recordX: 'actor', name: 'x' });
});
