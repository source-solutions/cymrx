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

import { GraphHistory } from '../src/renderer/js/history.js';
import { Project } from '../src/renderer/js/project.js';
import { Catalog } from '../src/renderer/js/catalog.js';

test('graph history undoes only its own changes', () => {
  const p = Project.createEmpty({ workdir: '/tmp/x', path: null });
  const c = new Catalog(p);
  const h = new GraphHistory(p.g);
  const item = h.record(() => c.addItem('Props', 'Lamp'));
  h.record(() => c.set(item, 'cost', '10'));
  // An unrelated change made outside the history.
  const doc = p.addDocument('TextDocument', 'Notes');
  h.record(() => c.set(item, 'cost', '25'));
  assert.equal(c.get(item, 'cost'), '25');
  h.undo(); assert.equal(c.get(item, 'cost'), '10');
  h.undo(); assert.equal(c.get(item, 'cost'), '');
  h.undo(); assert.ok(!p.g.has(item), 'item creation undone');
  assert.equal(p.docTitle(doc), 'Notes', 'unrelated change kept');
  assert.ok(p.children(p.root).includes(doc));
  h.redo(); h.redo();
  assert.equal(c.get(item, 'cost'), '10');
  assert.equal(c.items().length, 1);
});

test('graph history restores a deleted item and its scene membership', () => {
  const p = Project.createEmpty({ workdir: '/tmp/x', path: null });
  const c = new Catalog(p);
  const h = new GraphHistory(p.g);
  const scene = 'urn:scene';
  p.g.set(scene, 'http://celtx.com/NS/v1/sceneid', { t: 'l', v: 's' });
  const item = c.addItem('Wardrobe', 'Coat');
  c.addToScene(scene, item);
  h.record(() => c.removeItem(item));
  assert.ok(!p.g.has(item));
  h.undo();
  assert.equal(c.title(item), 'Coat');
  assert.deepEqual(c.scenesUsing(item), [scene]);
});
