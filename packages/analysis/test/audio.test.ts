// Which files `audio` takes for a sample, and when it uses the instrument table of core. All bytes are made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from '@gaialabs/core';
import { brrOf, hasSampleTable } from '../src/audio/audio.ts';

/** Blocks whose headers are the given ones */
const blocks = (...headers: number[]) => Uint8Array.from(headers.flatMap(h => [h, 1, 2, 3, 4, 5, 6, 7, 8]));

test('a sample ends at its last block, with or without a size word or a filler byte', () => {
    const brr = blocks(0x20, 0x22, 0x23);
    assert.deepEqual(brrOf(brr), brr);
    assert.deepEqual(brrOf(Uint8Array.from([27, 0, ...brr])), brr);
    assert.deepEqual(brrOf(Uint8Array.from([...brr, 0])), brr);
});
test('other sound data is not taken for a sample', () => {
    assert.equal(brrOf(Uint8Array.from([26, 0, ...blocks(0, 0, 1)])), null, 'wrong size word');
    assert.equal(brrOf(blocks(0, 0)), null, 'no end');
    assert.equal(brrOf(blocks(1, 0, 1)), null, 'two samples');
    assert.equal(brrOf(new Uint8Array(14)), null);
    assert.equal(brrOf(new Uint8Array(0)), null);
    assert.equal(brrOf(blocks(1)), null, 'a single block');
});
test('the instrument table fits only samples of the same names and sizes', () => {
    const samples = new Map(core.SAMPLE_TABLE.map(s => [`sfx${s.id.toString(16).toUpperCase().padStart(2, '0')}`, new Uint8Array(s.sampleLength)]));
    assert.equal(hasSampleTable(core, samples), true);
    samples.set('sfx05', new Uint8Array(9));
    assert.equal(hasSampleTable(core, samples), false);
});
