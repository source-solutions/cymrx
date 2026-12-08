// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../src/renderer/js/history.js';

test('undo/redo walks snapshots and a new change clears redo', () => {
  let state = 'a';
  const h = new History(() => state, (s) => { state = s; });
  h.reset();
  assert.equal(h.commit(), false, 'no change, no step');
  state = 'b'; h.commit();
  state = 'c'; h.commit();
  assert.ok(h.undo()); assert.equal(state, 'b');
  assert.ok(h.undo()); assert.equal(state, 'a');
  assert.equal(h.undo(), false);
  assert.ok(h.redo()); assert.equal(state, 'b');
  state = 'x'; h.commit();
  assert.equal(h.canRedo, false);
  assert.ok(h.undo()); assert.equal(state, 'b');
});

test('history is bounded', () => {
  let n = 0;
  const h = new History(() => String(n), (s) => { n = Number(s); }, 3);
  h.reset();
  for (let i = 1; i <= 10; i++) { n = i; h.commit(); }
  let steps = 0;
  while (h.undo()) steps++;
  assert.equal(steps, 3);
  assert.equal(n, 7);
});
