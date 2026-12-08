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

test('locked pages keep their numbers; overflow becomes A-pages', () => {
  const paras = Array.from({ length: 120 }, (_, i) => ({ cls: 'action', text: `Beat ${i}.` }));
  const base = paginate(paras);
  const lockedBreaks = new Map(base.breaks.slice(1).map((b) => [b.index, Number(b.label)]));
  // Same content: identical labels.
  assert.deepEqual(paginate(paras, { lockedBreaks }).pages.map((p) => p.label), base.pages.map((p) => p.label));
  // Insert 40 paragraphs on page 1: page 1 overflows into 1A, 1B; page 2 keeps its number.
  const grown = [...paras.slice(0, 5), ...Array.from({ length: 40 }, (_, i) => ({ cls: 'action', text: `New ${i}.` })), ...paras.slice(5)];
  const shift = new Map([...lockedBreaks].map(([i, n]) => [i + 40, n]));
  const labels = paginate(grown, { lockedBreaks: shift }).pages.map((p) => p.label);
  assert.equal(labels[0], '1');
  assert.ok(labels.includes('1A'));
  assert.ok(labels.indexOf('2') > labels.indexOf('1A'));
  assert.equal(labels[labels.length - 1], base.pages[base.pages.length - 1].label);
});

test('locking pages never changes the current layout', () => {
  const paras = [];
  for (let s = 0; s < 8; s++) {
    paras.push({ cls: 'sceneheading', text: `INT. ROOM ${s}` }, { cls: 'action', text: Array.from({ length: 12 }, (_, i) => `Thing ${i} happens here.`).join(' ') },
      { cls: 'character', text: 'DEE' }, { cls: 'dialog', text: Array.from({ length: 16 }, (_, i) => `Words ${i} keep coming.`).join(' ') });
  }
  const base = paginate(paras);
  assert.ok(base.breaks.some((b) => b.line > 0), 'fixture should include a mid-paragraph break');
  const lockedBreaks = new Map(base.breaks.slice(1).map((b) => [b.index, { n: Number(b.label), line: b.line }]));
  const lockedRun = paginate(paras, { lockedBreaks });
  assert.deepEqual(lockedRun.pages.map((p) => p.label), base.pages.map((p) => p.label));
  assert.deepEqual(lockedRun.breaks.map((b) => [b.index, b.line]), base.breaks.map((b) => [b.index, b.line]));
});

test('audio-visual scripts pair shots with their audio side by side', () => {
  const paras = [{ cls: 'sceneheading', text: 'OPENING' },
    { cls: 'character', text: 'VOICE' }, { cls: 'dialog', text: 'Audio before any shot.' }];
  for (let i = 0; i < 30; i++) {
    paras.push({ cls: 'shot', text: `Shot ${i}: harbour at dawn, boats moving out.` },
      { cls: 'character', text: 'NARRATOR' }, { cls: 'dialog', text: `Line ${i} of narration about the harbour and its history.` });
  }
  const { pages } = paginate(paras, { mode: 'av' });
  const rows = pages.flatMap((p) => p.items).filter((i) => i.cls === 'avrow');
  assert.equal(rows.length, 31);
  assert.equal(rows[0].left.length, 0, 'audio before the first shot gets an empty video column');
  assert.equal(rows[1].left[0].cls, 'shot');
  assert.deepEqual(rows[1].right.map((x) => x.cls), ['character', 'dialog']);
  // Side by side is shorter than stacking the same content.
  const stacked = paginate(paras.map((p) => p), { mode: 'film' });
  assert.ok(pages.length < stacked.pages.length);
  for (const p of pages) assert.ok(p.items.reduce((n, it) => n + (it.space || 0) + it.lines.length, 0) <= 54);
});

import { wrapRanges } from '../src/renderer/js/pagination.js';

test('wrapRanges matches wrap and points at the source text', () => {
  const samples = ['', 'one two three four five six seven', 'line one\nline  two with  spaces\n\nafter blank',
    'averyveryverylongwordthatmustbebrokenacrosslines and more', '  leading space and trailing   '];
  for (const t of samples) {
    for (const w of [7, 12, 25, 60]) {
      const r = wrapRanges(t, w);
      assert.deepEqual(r.map((x) => x.text), wrap(t, w));
      for (const x of r) if (x.text) assert.equal(t.slice(x.start, x.start + x.text.length), x.text);
    }
  }
});

test('formatting runs travel with paragraphs through pagination', () => {
  const runs = [{ start: 0, end: 4, b: true, i: false, u: false }];
  const { pages } = paginate([{ cls: 'action', text: 'Bold start then plain.', runs }]);
  assert.deepEqual(pages[0].items[0].runs, runs);
  assert.equal(pages[0].items[0].src, 'Bold start then plain.');
});

test('PDF options: MORE off, character continueds, scene continueds, page per scene', () => {
  const longSpeech = { cls: 'dialog', text: Array.from({ length: 14 }, (_, i) => `Sentence ${i} of the speech.`).join(' ') };
  const base = [{ cls: 'sceneheading', text: 'INT. HALL' }, ...Array.from({ length: 45 }, (_, i) => ({ cls: 'action', text: `Beat ${i}.` })),
    { cls: 'character', text: 'AL' }, longSpeech];
  // MORE off: the speech moves whole.
  const noMore = paginate(base, { more: false });
  assert.ok(!noMore.pages.some((p) => p.items.some((i) => i.cls === 'more')));
  assert.equal(noMore.pages[1].items.find((i) => i.cls === 'character').lines[0], 'AL');
  // Character continueds.
  const talk = [{ cls: 'sceneheading', text: 'INT. A' }, { cls: 'character', text: 'Bo' }, { cls: 'dialog', text: 'One.' },
    { cls: 'action', text: 'He waits.' }, { cls: 'character', text: 'Bo' }, { cls: 'dialog', text: 'Two.' },
    { cls: 'character', text: 'Cy' }, { cls: 'dialog', text: 'Three.' }, { cls: 'character', text: 'Bo' }, { cls: 'dialog', text: 'Four.' }];
  const cues = paginate(talk, { characterContinueds: true }).pages[0].items.filter((i) => i.cls === 'character').map((i) => i.lines[0]);
  assert.deepEqual(cues, ['BO', "BO (CONT'D)", 'CY', 'BO']);
  // Scene continueds: markers at a mid-scene break, never more than the page holds.
  const sc = paginate(base, { sceneContinueds: true });
  assert.equal(sc.pages[0].items.at(-1).lines[0], '(CONTINUED)');
  assert.equal(sc.pages[1].items[0].lines[0], 'CONTINUED:');
  for (const p of sc.pages) assert.ok(p.items.reduce((n, it) => n + (it.space || 0) + it.lines.length, 0) <= 54);
  // Page per scene.
  const scenes = [{ cls: 'sceneheading', text: 'INT. A' }, { cls: 'action', text: 'x.' }, { cls: 'sceneheading', text: 'INT. B' }, { cls: 'action', text: 'y.' }];
  assert.equal(paginate(scenes, { pageBreakPerScene: true }).pages.length, 2);
  assert.equal(paginate(scenes).pages.length, 1);
});
