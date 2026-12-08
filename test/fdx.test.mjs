// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { parseFDX, toFDX } from '../src/renderer/js/fdx.js';

const parseXML = (t) => new DOMParser({ errorHandler: { warning() {}, error() {} } }).parseFromString(t, 'application/xml');

const SAMPLE = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
  <Content>
    <Paragraph Type="Scene Heading" Number="7A"><Text>INT. BOATHOUSE - DAWN</Text></Paragraph>
    <Paragraph Type="Action"><Text>Oars rest against the wall. </Text><Text Style="Bold+Underline">One is missing.</Text></Paragraph>
    <Paragraph Type="Character"><Text>WREN</Text></Paragraph>
    <Paragraph Type="Parenthetical"><Text>(quietly)</Text></Paragraph>
    <Paragraph Type="Dialogue"><Text>Who took it?</Text></Paragraph>
    <Paragraph>
      <DualDialogue>
        <Paragraph Type="Character"><Text>ABEL</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text>Not me.</Text></Paragraph>
        <Paragraph Type="Character"><Text>CORA</Text></Paragraph>
        <Paragraph Type="Dialogue"><Text Style="Italic">Not me either.</Text></Paragraph>
      </DualDialogue>
    </Paragraph>
    <Paragraph Type="Transition"><Text>CUT TO:</Text></Paragraph>
    <Paragraph Type="Shot"><Text Style="AllCaps">close on the water</Text></Paragraph>
    <Paragraph Type="Outline 1"><Text>A planning note</Text></Paragraph>
  </Content>
  <TitlePage>
    <Content>
      <Paragraph Alignment="Center"><Text>Low Tide</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>Written by</Text></Paragraph>
      <Paragraph Alignment="Center"><Text>J. Example</Text></Paragraph>
      <Paragraph Alignment="Left"><Text>j@example.com</Text></Paragraph>
      <Paragraph Alignment="Left"><Text>© 2027</Text></Paragraph>
    </Content>
  </TitlePage>
</FinalDraft>`;

test('parses elements, styles, numbers, dual dialogue and the title page', () => {
  const { paragraphs: p, titlePage, unknownTypes } = parseFDX(SAMPLE, parseXML);
  assert.deepEqual(p.map((x) => x.cls), ['sceneheading', 'action', 'character', 'parenthetical', 'dialog',
    'character', 'dialog', 'character', 'dialog', 'transition', 'shot', 'action']);
  assert.equal(p[0].scenestr, '7A');
  assert.equal(p[1].text, 'Oars rest against the wall. One is missing.');
  assert.deepEqual(p[1].runs.map((r) => [r.text, r.b, r.u]), [['Oars rest against the wall. ', false, false], ['One is missing.', true, true]]);
  assert.ok(p[5].dual && p[7].dual && !p[2].dual);
  assert.ok(p[8].runs[0].i);
  assert.equal(p[10].text, 'CLOSE ON THE WATER');
  assert.deepEqual(unknownTypes, { 'Outline 1': 1 });
  assert.deepEqual(titlePage, { title: 'Low Tide', byline: 'Written by\nJ. Example', contact: 'j@example.com', rights: '© 2027' });
});

test('export round-trips through import', () => {
  const first = parseFDX(SAMPLE, parseXML);
  const xml = toFDX(first.paragraphs, first.titlePage);
  const again = parseFDX(xml, parseXML);
  const strip = (ps) => ps.map(({ cls, text, scenestr, dual, runs }) => ({ cls, text, scenestr, dual: !!dual, runs }));
  // Unknown types became Action on import and stay Action.
  assert.deepEqual(strip(again.paragraphs), strip(first.paragraphs));
  assert.equal(again.titlePage.title, 'Low Tide');
  assert.equal(again.titlePage.contact, 'j@example.com');
  assert.match(xml, /<DualDialogue>/);
});

test('escapes text so it cannot break the XML', () => {
  const xml = toFDX([{ cls: 'action', text: 'A <b> & "quoted" thing' }], { title: 'Fish & <Chips>' });
  const back = parseFDX(xml, parseXML);
  assert.equal(back.paragraphs[0].text, 'A <b> & "quoted" thing');
  assert.equal(back.titlePage.title, 'Fish & <Chips>');
});

test('rejects files that are not FDX', () => {
  assert.throws(() => parseFDX('<html><body>nope</body></html>', parseXML), /not a Final Draft/);
});
