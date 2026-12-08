/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Script statistics: scenes (page, length in eighths), cast and locations.
 */
import { PAPER } from '../pagination.js';

/** Format a page-eighths count the way production reports do: "1 3/8". */
export function formatEighths(e) {
  const whole = Math.floor(e / 8);
  const rest = e % 8;
  if (!whole) return `${rest}/8`;
  return rest ? `${whole} ${rest}/8` : String(whole);
}

const HEADING_RE = /^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s+(.*?)(?:\s+-+\s+(.*))?$/i;

export function parseHeading(text) {
  const m = text.trim().match(HEADING_RE);
  if (!m) return { ie: '', location: text.trim().toUpperCase(), time: '' };
  return { ie: m[1].toUpperCase(), location: m[2].trim().toUpperCase(), time: (m[3] || '').trim().toUpperCase() };
}

/** Compute report data from paragraph data and a pagination result. */
export function scriptReport(paras, layout, paperKey = 'USLetter') {
  const linesPerPage = (PAPER[paperKey] || PAPER.USLetter).lines;
  // Lines used per paragraph index, and the page on which each starts.
  const lines = new Map();
  const pageOf = new Map();
  for (const page of layout.pages) {
    for (const it of page.items) {
      const idxs = it.left ? [...it.left, ...it.right].map((x) => x.index) : [it.index];
      if (it.index == null) continue;
      lines.set(it.index, (lines.get(it.index) || 0) + (it.space || 0) + it.lines.length);
      for (const i of idxs) if (!pageOf.has(i)) pageOf.set(i, page.number);
    }
  }
  const scenes = [];
  const shots = [];
  const cast = new Map();
  const locations = new Map();
  let scene = null;
  let speaker = null;
  for (const p of paras) {
    if (p.cls === 'sceneheading') {
      const h = parseHeading(p.text);
      scene = { index: p.index, number: p.scenestr || String(scenes.length + 1), heading: p.text.toUpperCase(),
        ...h, page: pageOf.get(p.index) || 1, lines: 0, characters: new Set(), omit: p.omit };
      scenes.push(scene);
      if (!p.omit) {
        const loc = locations.get(h.location) || { location: h.location, scenes: 0, ie: new Set() };
        loc.scenes += 1;
        if (h.ie) loc.ie.add(h.ie);
        locations.set(h.location, loc);
      }
    }
    if (scene) scene.lines += lines.get(p.index) || 0;
    if (p.cls === 'shot') {
      const n = shots.filter((x) => x.sceneIndex === (scene ? scene.index : -1)).length + 1;
      const sn = scene ? scene.number : '0';
      shots.push({ sceneIndex: scene ? scene.index : -1, scene: sn, heading: scene ? scene.heading : '', number: `${sn}.${n}`, text: p.text, page: pageOf.get(p.index) || 1 });
    }
    if (p.cls === 'character') {
      const name = p.text.replace(/\(.*?\)/g, '').replace(/\^$/, '').trim().toUpperCase();
      if (name) {
        speaker = cast.get(name) || { name, speeches: 0, words: 0, scenes: new Set(), first: pageOf.get(p.index) || 1 };
        speaker.speeches += 1;
        if (scene) { speaker.scenes.add(scene.index); scene.characters.add(name); }
        cast.set(name, speaker);
      }
    } else if (p.cls === 'dialog' && speaker) {
      speaker.words += (p.text.match(/\S+/g) || []).length;
    } else if (p.cls !== 'parenthetical') speaker = null;
  }
  for (const s of scenes) s.eighths = s.omit ? 0 : Math.max(1, Math.round((s.lines / linesPerPage) * 8));
  return {
    pages: layout.pages.length,
    scenes,
    shots,
    cast: [...cast.values()].map((c) => ({ ...c, scenes: c.scenes.size })).sort((a, b) => b.speeches - a.speeches),
    locations: [...locations.values()].map((l) => ({ ...l, ie: [...l.ie].join(', ') })).sort((a, b) => b.scenes - a.scenes),
  };
}

/** Build the report DOM. */
export function renderReport(data, title) {
  const root = document.createElement('div');
  root.className = 'script-report';
  const h = document.createElement('h1');
  h.textContent = title;
  const sum = document.createElement('p');
  sum.className = 'report-summary';
  const totalE = data.scenes.reduce((n, s) => n + s.eighths, 0);
  sum.textContent = `${data.pages} pages · ${data.scenes.length} scenes (${formatEighths(totalE)} pages of scenes) · ${data.cast.length} speaking characters · ${data.locations.length} locations`;
  root.append(h, sum);

  const table = (caption, cols, rows) => {
    const t = document.createElement('table');
    const c = document.createElement('caption'); c.textContent = caption; t.append(c);
    const head = t.createTHead().insertRow();
    for (const [label, , num] of cols) { const th = document.createElement('th'); th.textContent = label; if (num) th.className = 'num'; head.append(th); }
    const body = t.createTBody();
    for (const r of rows) {
      const tr = body.insertRow();
      for (const [, fn, num] of cols) { const td = tr.insertCell(); td.textContent = fn(r); if (num) td.className = 'num'; }
    }
    return t;
  };
  root.append(
    table('Scenes', [['#', (s) => s.number], ['Heading', (s) => (s.omit ? 'OMITTED' : s.heading)], ['Page', (s) => s.page, true],
      ['Length', (s) => formatEighths(s.eighths), true], ['Characters', (s) => [...s.characters].join(', ')]], data.scenes),
    table('Cast', [['Character', (c) => c.name], ['Speeches', (c) => c.speeches, true], ['Words', (c) => c.words, true],
      ['Scenes', (c) => c.scenes, true], ['First page', (c) => c.first, true]], data.cast),
    table('Locations', [['Location', (l) => l.location], ['Int/Ext', (l) => l.ie], ['Scenes', (l) => l.scenes, true]], data.locations),
  );
  if (data.shots.length) root.append(table('Shots', SHOT_COLS, data.shots));
  return root;
}

const SHOT_COLS = [['Shot', (s) => s.number], ['Scene', (s) => s.heading], ['Description', (s) => s.text], ['Page', (s) => s.page, true]];

/** A printable shot list (scenes with their shots). */
export function renderShotList(data, title) {
  const root = document.createElement('div');
  root.className = 'script-report shot-list-print';
  const h = document.createElement('h1');
  h.textContent = `${title} — Shot List`;
  root.append(h);
  let current = null;
  let tbody = null;
  for (const s of data.shots) {
    if (s.sceneIndex !== current) {
      current = s.sceneIndex;
      const sec = document.createElement('h3');
      sec.textContent = s.heading ? `${s.scene}. ${s.heading}` : 'Before the first scene';
      const t = document.createElement('table');
      const hr = t.createTHead().insertRow();
      for (const c of ['Shot', 'Description', 'Page']) { const th = document.createElement('th'); th.textContent = c; hr.append(th); }
      tbody = t.createTBody();
      root.append(sec, t);
    }
    const tr = tbody.insertRow();
    tr.insertCell().textContent = s.number;
    tr.insertCell().textContent = s.text;
    const pg = tr.insertCell(); pg.textContent = String(s.page); pg.className = 'num';
  }
  if (!data.shots.length) { const p = document.createElement('p'); p.textContent = 'This script has no shots.'; root.append(p); }
  return root;
}
