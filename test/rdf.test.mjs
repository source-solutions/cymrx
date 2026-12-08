// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { parseRDF, serializeRDF, NS } from '../src/renderer/js/rdf.js';

const parseXML = (t) => new DOMParser({ errorHandler: { warning() {} } })
  .parseFromString(t, 'application/xml');

// Optional fixtures: the upstream checkout (not part of this repo).
const FIXTURE_DIRS = [
  'upstream/celtx/celtx/app/profile/CeltxTemplates',
  'upstream/celtx/celtx/app/profile/CeltxSamples',
];
const fixtures = FIXTURE_DIRS.filter((d) => fs.existsSync(d))
  .flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.celtx')).map((f) => path.join(d, f)));

function canon(g) {
  const out = [];
  for (const [s, props] of g.subjects)
    for (const [p, arr] of props)
      for (const o of arr) out.push(`${s} ${p} ${o.t}:${o.v}`);
  return out.sort();
}

test('parses typed nodes, attribute literals, and sequences', () => {
  const g = parseRDF(`<?xml version="1.0"?>
<RDF:RDF xmlns:RDF="${NS.RDF}" xmlns:cx="${NS.CX}" xmlns:dc="${NS.DC}">
  <cx:Project RDF:about="urn:p" dc:title="Hello &amp; bye">
    <cx:components RDF:resource="urn:seq"/>
  </cx:Project>
  <RDF:Seq RDF:about="urn:seq"><RDF:li RDF:resource="urn:a"/><RDF:li RDF:resource="urn:b"/></RDF:Seq>
  <RDF:Description RDF:about="urn:a"><dc:description>multi
line</dc:description></RDF:Description>
</RDF:RDF>`, parseXML);
  assert.ok(g.isa('urn:p', NS.CX + 'Project'));
  assert.equal(g.str('urn:p', NS.DC + 'title'), 'Hello & bye');
  assert.deepEqual(g.seq('urn:seq').map((o) => o.v), ['urn:a', 'urn:b']);
  assert.equal(g.str('urn:a', NS.DC + 'description'), 'multi\nline');
});

for (const file of fixtures) {
  test(`round-trips ${path.basename(file)}`, async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    for (const name of ['project.rdf', 'local.rdf']) {
      const entry = zip.file(name);
      if (!entry) continue;
      const g1 = parseRDF(await entry.async('string'), parseXML);
      const g2 = parseRDF(serializeRDF(g1), parseXML);
      assert.deepEqual(canon(g2), canon(g1), `${name} differs after round-trip`);
    }
  });
}
