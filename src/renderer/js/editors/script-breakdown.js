/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Script breakdown: tagging script text with catalog items, the per-scene
 * breakdown view (scene details + items by department), automatic
 * breakdown from character cues and headings, and breakdown sheets.
 */
import { Catalog, DEPARTMENTS, DEPT_BY_ID, DEPT_BY_CLASS, FORMS } from '../catalog.js';
import { NS, lit } from '../rdf.js';
import { paragraphText } from './script-editor.js';
import { scriptReport, parseHeading, formatEighths } from './script-report.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/** CSS giving each department its colour when tags are shown. */
export function tagStyles() {
  return DEPARTMENTS.map((d) => `.script-page.show-tags span.${d.cls}[ref] { background: ${d.colour}26; box-shadow: inset 0 -2px 0 ${d.colour}; }`).join('\n')
    + '\n.script-page.show-tags span[ref] { cursor: pointer; border-radius: 2px; }';
}

/* ------------------------------------------------------------------ */
/* Tagging                                                              */
/* ------------------------------------------------------------------ */

/** Scene record for the heading containing `node` (syncing first). */
function sceneFor(ed, node) {
  let p = node;
  while (p && !(p.tagName === 'P' && p.parentNode === ed.page)) p = p.parentNode;
  while (p && p.className !== 'sceneheading') p = p.previousElementSibling;
  if (!p) return null;
  ed.syncScenes();
  return ed.sceneRecord(p);
}

/**
 * Tag the current selection as an item of department `deptId`.
 * Returns the item URI, or an error string.
 */
export function tagSelection(ed, deptId) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return 'Select the words to tag first.';
  const range = sel.getRangeAt(0);
  if (!ed.page.contains(range.commonAncestorContainer)) return 'Select text in the script.';
  const startP = (range.startContainer.nodeType === 3 ? range.startContainer.parentNode : range.startContainer).closest('p');
  const endP = (range.endContainer.nodeType === 3 ? range.endContainer.parentNode : range.endContainer).closest('p');
  if (startP !== endP) return 'Tags must stay within one paragraph.';
  const text = range.toString().replace(/\s+/g, ' ').trim();
  if (!text) return 'Select the words to tag first.';
  const dept = DEPT_BY_ID[deptId];
  const catalog = new Catalog(ed.project);
  const title = deptId === 'Cast' ? text.toUpperCase() : text;
  ed.snapshot();
  const item = catalog.findOrAdd(deptId, title);
  const span = document.createElement('span');
  span.className = dept.cls;
  span.setAttribute('ref', item);
  try {
    span.append(range.extractContents());
    range.insertNode(span);
  } catch {
    return 'That selection cannot be tagged.';
  }
  sel.removeAllRanges();
  const scene = sceneFor(ed, span);
  if (scene) catalog.addToScene(scene, item, { markup: true });
  ed.afterChange();
  return item;
}

/** Remove a tag span; drop the item from the scene if no longer tagged there. */
export function removeTag(ed, span) {
  const item = span.getAttribute('ref');
  const scene = sceneFor(ed, span);
  ed.snapshot();
  span.replaceWith(...span.childNodes);
  ed.page.normalize();
  if (scene && item) {
    const heading = [...ed.page.querySelectorAll(':scope > p.sceneheading')].find((x) => ed.sceneRecord(x) === scene);
    const stillTagged = heading && ed.sceneParagraphs(heading).some((p) => p.querySelector(`span[ref="${CSS.escape(item)}"]`));
    if (!stillTagged) new Catalog(ed.project).removeFromScene(scene, item);
  }
  ed.afterChange();
}

/** Unwrap every tag referring to `item` in an editor (item was deleted). */
export function untagItem(ed, item) {
  const spans = ed.page.querySelectorAll(`span[ref="${CSS.escape(item)}"]`);
  if (!spans.length) return;
  spans.forEach((s) => s.replaceWith(...s.childNodes));
  ed.page.normalize();
  ed.afterChange();
}

/**
 * Add cast (from character cues) and locations (from headings) to every
 * scene's breakdown. Returns the number of additions.
 */
export function autoBreakdown(ed) {
  const catalog = new Catalog(ed.project);
  ed.syncScenes();
  let added = 0;
  for (const head of ed.page.querySelectorAll(':scope > p.sceneheading')) {
    const scene = ed.sceneRecord(head);
    if (!scene) continue;
    const have = new Set(catalog.sceneItems(scene));
    const add = (type, title) => {
      if (!title) return;
      const item = catalog.findOrAdd(type, title);
      if (!have.has(item)) { catalog.addToScene(scene, item); have.add(item); added += 1; }
    };
    const loc = parseHeading(paragraphText(head)).location;
    if (ed.mode === 'film' || ed.mode === 'av') add('Location', loc);
    for (const p of ed.sceneParagraphs(head)) {
      if (p.className !== 'character') continue;
      add('Cast', paragraphText(p).replace(/\(.*?\)/g, '').replace(/\^$/, '').trim().toUpperCase());
    }
  }
  return added;
}

/* ------------------------------------------------------------------ */
/* Breakdown view                                                       */
/* ------------------------------------------------------------------ */

const SCENE_PROPS = [
  ['scriptday', 'Story day', NS.CX + 'scriptday'],
  ['location', 'Shooting location', NS.CX + 'location'],
  ['setting', 'Set', NS.CX + 'setting'],
];

export class ScriptBreakdown {
  constructor(editor) {
    this.ed = editor;
    this.catalog = new Catalog(editor.project);
    this.index = 0;
    this.el = h('div', 'breakdown-view');
    this.sceneList = h('ol', 'bd-scenes');
    this.detail = h('div', 'bd-detail');
    this.el.append(this.sceneList, this.detail);
  }

  heads() { return [...this.ed.page.querySelectorAll(':scope > p.sceneheading')]; }

  render() {
    this.ed.syncScenes();
    const heads = this.heads();
    if (this.index >= heads.length) this.index = Math.max(0, heads.length - 1);
    this.sceneList.replaceChildren(...heads.map((hd, i) => {
      const scene = this.ed.sceneRecord(hd);
      const li = h('li', i === this.index ? 'selected' : '');
      li.append(h('span', 'num', hd.getAttribute('scenestr') || String(i + 1)), h('span', 'title', paragraphText(hd).toUpperCase() || '(untitled)'));
      const n = scene ? this.catalog.sceneItems(scene).length : 0;
      if (n) li.append(h('span', 'count', String(n)));
      li.addEventListener('click', () => { this.index = i; this.render(); });
      return li;
    }));
    if (!heads.length) {
      this.detail.replaceChildren(h('p', 'catalog-empty', 'Add scene headings to the script to break it down.'));
      return;
    }
    this.renderDetail(heads[this.index]);
  }

  renderDetail(head) {
    const ed = this.ed;
    const g = ed.project.g;
    const c = this.catalog;
    const scene = ed.sceneRecord(head);
    const report = scriptReport(ed.paragraphData(), ed.layout(), ed.paperKey);
    const info = report.scenes.find((s) => s.index === [...ed.page.children].indexOf(head));
    const hd = parseHeading(paragraphText(head));

    const wrap = h('div', 'form-wrap');
    const title = h('header', 'bd-head');
    title.append(h('span', 'num', head.getAttribute('scenestr') || String(this.index + 1)), h('span', 'title', paragraphText(head).toUpperCase()));
    const go = h('button', null, 'Go to Scene');
    go.addEventListener('click', () => ed.app.showScriptView(ed, head));
    title.append(h('span', 'grow'), go);
    wrap.append(title);
    const facts = h('p', 'bd-facts', [hd.ie, hd.time, info ? `page ${info.page}` : '', info ? `${formatEighths(info.eighths)} pages` : ''].filter(Boolean).join(' · '));
    wrap.append(facts);

    const row = (label, value, onChange, area = false) => {
      const r = h('label', 'form-row');
      const input = area ? h('textarea') : h('input');
      if (area) input.rows = 3;
      input.value = value || '';
      input.addEventListener('change', () => onChange(input.value));
      r.append(h('span', null, label), input);
      return r;
    };
    const setProp = (p, v) => { if (v) g.set(scene, p, lit(v)); else g.remove(scene, p); ed.project.touch('props'); };
    wrap.append(row('Synopsis', g.str(scene, NS.DC + 'description'), (v) => setProp(NS.DC + 'description', v), true));
    for (const [, label, p] of SCENE_PROPS) wrap.append(row(label, g.str(scene, p), (v) => setProp(p, v)));
    const details = h('details', 'form-section');
    details.append(h('summary', null, 'Scene analysis'));
    for (const [field, label, kind] of FORMS.scene) {
      const p = c.predicate('scene', field);
      details.append(row(label, g.str(scene, p), (v) => setProp(p, v), kind === 'area'));
    }
    wrap.append(details);

    // Items by department.
    const items = h('section', 'bd-items');
    const addBar = h('div', 'bd-add');
    const dept = h('select');
    for (const d of DEPARTMENTS) dept.append(new Option(d.label, d.id));
    dept.value = 'Props';
    const name = h('input'); name.placeholder = 'Item name'; name.setAttribute('list', 'bd-item-names');
    const list = h('datalist'); list.id = 'bd-item-names';
    const refreshNames = () => list.replaceChildren(...c.items().filter((r) => c.typeOf(r) === dept.value).map((r) => new Option(c.title(r))));
    dept.addEventListener('change', refreshNames);
    refreshNames();
    const add = h('button', 'primary', 'Add to Scene');
    const doAdd = () => {
      const t = name.value.trim();
      if (!t) return;
      const item = c.findOrAdd(dept.value, dept.value === 'Cast' ? t.toUpperCase() : t);
      c.addToScene(scene, item);
      name.value = '';
      this.render();
    };
    add.addEventListener('click', doAdd);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    addBar.append(dept, name, list, add);
    items.append(h('h4', null, 'Breakdown'), addBar);
    const groups = c.sceneBreakdown(scene);
    if (!groups.length) items.append(h('p', 'catalog-empty', 'No items yet. Tag words in the script, add items here, or use Auto Breakdown.'));
    const grid = h('div', 'bd-groups');
    for (const { dept: d, items: its } of groups) {
      const box = h('div', 'bd-group');
      box.style.borderTopColor = d.colour;
      box.append(h('h5', null, d.label));
      const ul = h('ul');
      for (const it of its) {
        const li = h('li');
        const link = h('a', null, c.title(it)); link.href = '#';
        link.addEventListener('click', (e) => { e.preventDefault(); ed.app.openCatalogItem(it); });
        const x = h('button', 'icon', '×'); x.title = 'Remove from scene';
        x.addEventListener('click', () => { c.removeFromScene(scene, it); this.render(); });
        li.append(link, x);
        ul.append(li);
      }
      box.append(ul);
      grid.append(box);
    }
    items.append(grid);
    wrap.append(items);
    this.detail.replaceChildren(wrap);
  }
}

/* ------------------------------------------------------------------ */
/* Breakdown sheets (print)                                             */
/* ------------------------------------------------------------------ */

export function renderBreakdownSheets(ed, projectTitle) {
  const c = new Catalog(ed.project);
  const g = ed.project.g;
  ed.syncScenes();
  const report = scriptReport(ed.paragraphData(), ed.layout(), ed.paperKey);
  const root = h('div', 'bd-print');
  const kids = [...ed.page.children];
  for (const head of ed.page.querySelectorAll(':scope > p.sceneheading')) {
    const scene = ed.sceneRecord(head);
    const info = report.scenes.find((s) => s.index === kids.indexOf(head));
    if (info?.omit) continue;
    const hd = parseHeading(paragraphText(head));
    const sheet = h('section', 'bd-sheet');
    const top = h('header');
    top.append(h('div', 'bd-project', projectTitle), h('div', 'bd-title', 'BREAKDOWN SHEET'));
    const meta = h('table', 'bd-meta');
    const cells = [['Scene', head.getAttribute('scenestr') || info?.number || ''], ['Page', info?.page ?? ''],
      ['Length', info ? formatEighths(info.eighths) : ''], ['Int/Ext', hd.ie], ['Day/Night', hd.time],
      ['Story day', g.str(scene, NS.CX + 'scriptday')]];
    const tr1 = meta.insertRow(); const tr2 = meta.insertRow();
    for (const [k, v] of cells) { tr1.insertCell().textContent = k; tr2.insertCell().textContent = String(v); }
    sheet.append(top, meta);
    sheet.append(h('div', 'bd-heading', paragraphText(head).toUpperCase()));
    const syn = g.str(scene, NS.DC + 'description');
    if (syn) sheet.append(h('div', 'bd-synopsis', syn));
    const grid = h('div', 'bd-print-grid');
    const groups = new Map(c.sceneBreakdown(scene).map((x) => [x.dept.id, x.items]));
    for (const d of DEPARTMENTS.filter((x) => groups.has(x.id) || ['Cast', 'Extras', 'Props', 'Wardrobe', 'Vehicles', 'SpecialFX', 'Makeup', 'SetDressing'].includes(x.id))) {
      const box = h('div', 'bd-print-box');
      box.style.borderTopColor = d.colour;
      box.append(h('h5', null, d.label));
      const ul = h('ul');
      for (const it of groups.get(d.id) || []) ul.append(h('li', null, c.title(it)));
      box.append(ul);
      grid.append(box);
    }
    sheet.append(grid);
    root.append(sheet);
  }
  return root;
}

export { DEPT_BY_CLASS };
