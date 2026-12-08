// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';

globalThis.DOMParser = class { parseFromString(t, type) { return new DOMParser({ errorHandler: { warning() {}, error() {} } }).parseFromString(t, type); } };
const { parseStoryboard, serializeStoryboard } = await import('../src/renderer/js/editors/storyboard-editor.js');

test('round-trips sequences, shots and unknown attributes', () => {
  const xml = `<?xml version="1.0"?><storyboard title="T">
    <sequence title="Open &amp; close" id="s1"><shot title="A wide view&#10;line two" shottype="WIDE" ratio="16x9" imageres="urn:i1" imageno="0" custom="keep"/>
    <shot title="Close" ratio="4x3"/></sequence><sequence title="Two"/></storyboard>`;
  const m = parseStoryboard(xml);
  assert.equal(m.sequences.length, 2);
  assert.equal(m.sequences[0].title, 'Open & close');
  assert.equal(m.sequences[0].shots[0].title, 'A wide view\nline two');
  const m2 = parseStoryboard(serializeStoryboard(m));
  assert.deepEqual(m2, m);
  assert.equal(m2.sequences[0].shots[0].custom, 'keep');
});

test('invalid or empty files give an empty storyboard', () => {
  assert.deepEqual(parseStoryboard('').sequences, []);
  assert.deepEqual(parseStoryboard('<nope/>').sequences, []);
});

const SAMPLES = 'upstream/celtx/celtx/app/profile/CeltxSamples';
if (fs.existsSync(SAMPLES)) {
  test('sample storyboards survive a round trip', async () => {
    let shots = 0;
    for (const f of fs.readdirSync(SAMPLES).filter((x) => x.endsWith('.celtx'))) {
      const zip = await JSZip.loadAsync(fs.readFileSync(path.join(SAMPLES, f)));
      for (const name of Object.keys(zip.files).filter((n) => /^storyboard.*\.xml$/.test(n))) {
        const m = parseStoryboard(await zip.file(name).async('string'));
        const m2 = parseStoryboard(serializeStoryboard(m));
        assert.deepEqual(m2, m, `${f}/${name}`);
        shots += m.sequences.reduce((n, s) => n + s.shots.length, 0);
      }
    }
    assert.ok(shots > 5, `expected shots in sample storyboards, got ${shots}`);
  });
}
