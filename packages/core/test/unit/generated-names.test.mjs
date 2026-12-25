// Generated names (`{type}_{loc}`): the assembler must be able to read every one.
// usage: npm run build && node --test "test/unit/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { ReferenceManager } from '../../dist/index.mjs';

const refs = new ReferenceManager({});

test('a pointer type names a list', () => {
  assert.equal(refs.createTypeName('&Code', 0xC855), 'code_list_00C855');
  assert.equal(refs.createTypeName('~&sprite-set', 0x108000), 'sprite_set_list_108000');
});

test('the bank suffix of a pointer type is not part of the name', () => {
  assert.equal(refs.createTypeName('&Code$2', 0xC855), 'code_list_00C855');
  assert.equal(refs.createTypeName('&anim_def$C3', 0x1234), 'anim_def_list_001234');
  assert.equal(refs.createTypeName('&Code$$', 0x10), 'code_list_000010');
  assert.equal(refs.createTypeName('&Binary$7E!', 0x20), 'binary_list_000020');
});

test('a prefixed manager prefixes the generated name', () => {
  assert.equal(new ReferenceManager({}, 'f_').createTypeName('&Word$2', 1), 'f_word_list_000001');
});
