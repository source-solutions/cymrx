// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { Project } from '../src/renderer/js/project.js';
import { Catalog, DEPARTMENTS, FORMS, formNameForType } from '../src/renderer/js/catalog.js';
import { NS } from '../src/renderer/js/rdf.js';

const parseXML = (t) => new DOMParser({ errorHandler: { warning() {} } }).parseFromString(t, 'application/xml');
const loc = { workdir: '/tmp/x', path: null };
const SAMPLES = 'upstream/celtx/celtx/app/profile/CeltxSamples';

async function load(name) {
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(SAMPLES, name)));
  return Project.parse(await zip.file('project.rdf').async('string'), parseXML, loc);
}

test('department table is consistent', () => {
  assert.equal(new Set(DEPARTMENTS.map((d) => d.cls)).size, DEPARTMENTS.length);
  assert.equal(formNameForType('Cast'), 'character');
  assert.equal(formNameForType('Vehicles'), 'generic');
  for (const fields of Object.values(FORMS)) assert.equal(new Set(fields.map((f) => f[0])).size, fields.length);
});

test('create items, scene breakdown, remove', () => {
  const p = Project.createEmpty(loc);
  const c = new Catalog(p);
  const prop = c.addItem('Props', 'Lantern');
  assert.equal(c.typeOf(prop), 'Props');
  assert.equal(c.findOrAdd('Props', 'lantern'), prop, 'find is case-insensitive');
  c.set(prop, 'cost', '12.50');
  assert.equal(c.get(prop, 'cost'), '12.50');
  assert.ok(p.g.has(prop));
  assert.ok([...p.g.subjects.get(prop).keys()].some((k) => k.endsWith('/NS/prop-cost')), 'custom field uses <project>/NS/<form>-<field>');
  c.set(prop, 'description', 'Brass, dented');
  assert.equal(p.g.str(prop, NS.DC + 'description'), 'Brass, dented');

  const scene = 'urn:scene1';
  p.g.set(scene, NS.CX + 'sceneid', { t: 'l', v: 's1' });
  const cast = c.addItem('Cast', 'NELL');
  c.addToScene(scene, prop, { markup: true });
  c.addToScene(scene, cast);
  c.addToScene(scene, prop); // idempotent
  const bd = c.sceneBreakdown(scene);
  assert.deepEqual(bd.map((g) => [g.dept.id, g.items.length]), [['Cast', 1], ['Props', 1]]);
  assert.deepEqual(c.scenesUsing(prop), [scene]);
  c.removeFromScene(scene, prop);
  assert.deepEqual(c.scenesUsing(prop), []);
  c.removeItem(cast);
  assert.ok(!p.g.has(cast));
  assert.equal(c.items().length, 1);
});

if (fs.existsSync(SAMPLES)) {
  test('reads catalogs and scene breakdowns from sample projects', async () => {
    let totalItems = 0, scenesWithBreakdown = 0;
    for (const f of fs.readdirSync(SAMPLES).filter((x) => x.endsWith('.celtx'))) {
      const p = await load(f);
      const c = new Catalog(p);
      const items = c.items();
      totalItems += items.length;
      for (const it of items) assert.ok(c.typeOf(it));
      for (const [s] of p.g.subjects) if (p.g.str(s, NS.CX + 'sceneid') && c.sceneItems(s).length) scenesWithBreakdown += 1;
    }
    assert.ok(totalItems > 10, `expected catalog items in samples, got ${totalItems}`);
    assert.ok(scenesWithBreakdown > 0, 'expected some scene breakdowns in samples');
  });

  test('custom form fields from the original app are readable', async () => {
    const p = await load('4_StageplaySampleProject.celtx');
    const c = new Catalog(p);
    const actors = c.items().filter((r) => c.typeOf(r) === 'Actor');
    assert.ok(actors.length > 0);
    assert.ok(actors.some((a) => c.get(a, 'considered-for')), 'actor-considered-for should map to the actor form');
  });
}

test('item documents resolve or create their linked item like Celtx 2.9.7', () => {
  const p = Project.createEmpty(loc);
  const c = new Catalog(p);
  const doc = p.addDocument('CharacterDocument', 'NELL');
  assert.equal(c.itemForDocument(doc), null, 'no item until created');
  const item = c.itemForDocument(doc, { create: true });
  assert.equal(c.typeOf(item), 'Cast');
  assert.equal(c.title(item), 'NELL');
  assert.equal(c.itemForDocument(doc), item, 'dc:source link is followed');
  c.set(item, 'age', '34');
  assert.ok([...p.g.subjects.get(item).keys()].some((k) => k.endsWith('/NS/character-age')));
  assert.ok(c.items().includes(item), 'listed in the master catalog');
  const scene = c.itemForDocument(p.addDocument('SceneDocument', 'Scene 1'), { create: true });
  assert.equal(c.formFor(scene), 'scene');
});
