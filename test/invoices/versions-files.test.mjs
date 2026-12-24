// After an update a browser must never mix old and new files: every module has a versioned address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stalePages } from '../../scripts/invoices-versions.mjs';

test('index.html and print.html carry the current version of every file', () => {
  assert.deepEqual(stalePages(), [], 'run: node scripts/invoices-versions.mjs');
});
