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
import { nextElement } from '../src/renderer/js/formats.js';

const parseXML = (t) => new DOMParser({ errorHandler: { warning() {} } })
  .parseFromString(t, 'application/xml');
const loc = { workdir: '/tmp/x', path: null };

const dirs = ['upstream/celtx/celtx/app/profile/CeltxTemplates', 'upstream/celtx/celtx/app/profile/CeltxSamples'];
const fixtures = dirs.filter((d) => fs.existsSync(d))
  .flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.celtx')).map((f) => path.join(d, f)));

for (const file of fixtures) {
  test(`loads project model: ${path.basename(file)}`, async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const names = Object.keys(zip.files);
    const p = Project.parse(await zip.file('project.rdf').async('string'), parseXML, loc);
    assert.equal(p.doctype(p.masterCatalog), 'CatalogDocument');
    const tree = p.tree();
    assert.ok(tree.length >= 1);
    for (const n of tree) {
      const f = p.localFile(n.res);
      if (f) assert.ok(names.includes(f), `${f} referenced but missing from archive`);
    }
    // Survives a save/reload with the same tree.
    const p2 = Project.parse(p.serialize(), parseXML, loc);
    assert.deepEqual(p2.tree().map((n) => [p2.docTitle(n.res), p2.doctype(n.res)]),
      tree.map((n) => [p.docTitle(n.res), p.doctype(n.res)]));
  });
}

test('create, add, move, remove', () => {
  const p = Project.createEmpty(loc, 'Mine');
  const f = p.addFolder('Drafts');
  const s = p.addDocument('ScriptDocument', 'Draft 1');
  p.move(s, f, 0);
  assert.deepEqual(p.children(f), [s]);
  p.move(f, f, 0); // cycle ignored
  assert.ok(p.localFile(s).match(/^script-\w{3}\.html$/));
  const file = p.localFile(s);
  assert.deepEqual(p.remove(f), [file]);
  assert.equal(p.tree().length, 1); // only the master catalog remains
  assert.deepEqual(p.remove(p.masterCatalog), []); // catalog is permanent
});

test('flow rules match the original film preferences', () => {
  assert.equal(nextElement('film', 'sceneheading', 'enter').next, 'action');
  assert.equal(nextElement('film', 'action', 'tab').next, 'character');
  assert.equal(nextElement('film', 'character', 'enter').next, 'dialog');
  assert.equal(nextElement('film', 'character', 'tab').next, 'action'); // falls back to default
  assert.equal(nextElement('film', 'dialog', 'blankenter').next, 'action');
  assert.deepEqual(nextElement('comic', 'sceneheading', 'blankenter'), { next: 'shot', ignoreBlank: true });
});

test('empty Celtx folders (cx:Folder without RDF:Seq) are folders', () => {
  const p = Project.createEmpty(loc);
  const empty = 'http://celtx.com/res/emptyFolder';
  p.g.add(empty, 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type', { t: 'r', v: 'http://celtx.com/NS/v1/Folder' });
  p.g.set(empty, 'http://purl.org/dc/elements/1.1/title', { t: 'l', v: 'Empty' });
  p.insert(p.root, empty);
  assert.ok(p.isFolder(empty));
  assert.ok(p.tree().find((n) => n.res === empty).folder);
  // A document moved into it makes it a normal folder with children.
  const doc = p.addDocument('TextDocument', 'Notes');
  p.move(doc, empty, 0);
  assert.deepEqual(p.children(empty), [doc]);
  // Folders Cymrx creates carry the Celtx type too.
  assert.ok(p.g.isa(p.addFolder('New'), 'http://celtx.com/NS/v1/Folder'));
});

test('bare-title entries from older Celtx are empty folders; entries with files are not', () => {
  const p = Project.createEmpty(loc);
  const bare = 'http://my.celtx.com/res/id0xlegacy';
  p.g.set(bare, 'http://purl.org/dc/elements/1.1/title', { t: 'l', v: 'Scenes' });
  p.insert(p.root, bare);
  assert.ok(p.isFolder(bare));
  const withFile = 'http://celtx.com/res/untypedWithFile';
  p.g.set(withFile, 'http://purl.org/dc/elements/1.1/title', { t: 'l', v: 'Mystery' });
  p.g.set(withFile, 'http://celtx.com/NS/v1/localFile', { t: 'l', v: 'mystery.html' });
  p.insert(p.root, withFile);
  assert.ok(!p.isFolder(withFile));
});
