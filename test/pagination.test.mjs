// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginate, wrap, PAPER } from '../src/renderer/js/pagination.js';

const sentence = (n) => `Sentence number ${n} goes on for a little while.`;
const action = (sentences) => ({ cls: 'action', text: Array.from({ length: sentences }, (_, i) => sentence(i)).join(' ') });
const lineCount = (page) => page.items.reduce((n, it) => n + it.space + it.lines.length, 0);

test('wrap respects width and explicit newlines', () => {
  assert.deepEqual(wrap('aaa bbb ccc', 7), ['aaa bbb', 'ccc']);
  assert.deepEqual(wrap('one\ntwo', 60), ['one', 'two']);
  assert.deepEqual(wrap('', 10), ['']);
  for (const l of wrap(action(20).text, 60)) assert.ok(l.length <= 60);
});

test('no page exceeds the line budget', () => {
  const paras = [];
  for (let s = 0; s < 30; s++) {
    paras.push({ cls: 'sceneheading', text: `INT. ROOM ${s} - DAY` }, action(3),
      { cls: 'character', text: 'ANNA' }, { cls: 'dialog', text: sentence(s).repeat(3) },
      { cls: 'transition', text: 'CUT TO:' });
  }
  for (const paper of [PAPER.USLetter, PAPER.A4]) {
    const { pages } = paginate(paras, { paper });
    assert.ok(pages.length > 3);
    for (const p of pages) assert.ok(lineCount(p) <= paper.lines, `page ${p.number} has ${lineCount(p)} lines`);
  }
});

test('scene headings never end a page', () => {
  const paras = [];
  for (let s = 0; s < 40; s++) paras.push({ cls: 'sceneheading', text: `EXT. FIELD ${s} - NIGHT` }, action(2 + (s % 4)));
  const { pages } = paginate(paras);
  for (const p of pages) assert.notEqual(p.items[p.items.length - 1].cls, 'sceneheading', `page ${p.number}`);
});

test('long dialogue splits with (MORE) and CONT\'D', () => {
  const paras = [action(45), { cls: 'character', text: 'Bo' },
    { cls: 'dialog', text: Array.from({ length: 12 }, (_, i) => sentence(i)).join(' ') }];
  const { pages } = paginate(paras);
  assert.equal(pages.length, 2);
  const p1 = pages[0].items, p2 = pages[1].items;
  assert.equal(p1[p1.length - 1].cls, 'more');
  assert.equal(p1[p1.length - 1].lines[0], '(MORE)');
  assert.equal(p2[0].cls, 'character');
  assert.equal(p2[0].lines[0], "BO (CONT'D)");
  const before = p1.filter((x) => x.cls === 'dialog').reduce((n, x) => n + x.lines.length, 0);
  const after = p2.filter((x) => x.cls === 'dialog').reduce((n, x) => n + x.lines.length, 0);
  assert.ok(before >= 2 && after >= 2);
});

test('a character cue never strands at the bottom of a page', () => {
  const paras = [action(52), { cls: 'character', text: 'CY' }, { cls: 'dialog', text: 'Short.' }];
  const { pages } = paginate(paras);
  for (const p of pages) assert.notEqual(p.items[p.items.length - 1].cls, 'character');
});

test('action splits only at a sentence end', () => {
  const paras = [action(30), action(30)];
  const { pages } = paginate(paras);
  const last = pages[0].items[pages[0].items.length - 1];
  assert.match(last.lines[last.lines.length - 1], /[.!?]$/);
});

test('dual dialogue is set side by side', () => {
  const paras = [
    { cls: 'character', text: 'A', dual: true }, { cls: 'dialog', text: 'Hi.' },
    { cls: 'character', text: 'B', dual: true }, { cls: 'dialog', text: 'Hello there, how are you?' },
  ];
  const { pages } = paginate(paras);
  assert.equal(pages[0].items.length, 1);
  assert.equal(pages[0].items[0].cls, 'dual');
  assert.equal(pages[0].items[0].right[0].lines[0], 'B');
});

test('omitted scenes print as OMITTED without their content', () => {
  const { pages } = paginate([
    { cls: 'sceneheading', text: 'INT. A', omit: true, scenestr: '4' }, action(2),
    { cls: 'sceneheading', text: 'INT. B' }]);
  const cls = pages[0].items.map((i) => i.lines[0]);
  assert.deepEqual(cls, ['OMITTED', 'INT. B']);
  assert.equal(pages[0].items[0].scenestr, '4');
});

test('page breaks map back to paragraphs', () => {
  const paras = Array.from({ length: 60 }, (_, i) => ({ cls: 'action', text: `Line ${i}.` }));
  const { pages, breaks } = paginate(paras);
  assert.equal(breaks.length, pages.length);
  assert.equal(breaks[0].index, 0);
  assert.ok(breaks[1].index > 20 && breaks[1].index < 30);
});
