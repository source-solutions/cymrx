/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Catalog editor: production items by department, with per-type forms.
 */
import { Catalog, DEPARTMENTS, DEPT_BY_ID, FORMS, formNameForType } from '../catalog.js';
import { NS, res as rres } from '../rdf.js';
import { Media, IMAGE_EXTENSIONS } from '../media.js';
import { GraphHistory, editingText } from '../history.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export class CatalogEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.catalog = new Catalog(project);
    this.isMaster = res === project.masterCatalog;
    this.dirty = false;
    this.selected = null;
    this.filter = '';
    this.dept = '';
    this.el = h('div', 'catalog-desk');
    this.history = new GraphHistory(project.g);
    this.listPane = h('div', 'catalog-list');
    this.formPane = h('div', 'catalog-form');
    this.el.append(this.listPane, this.formPane);
    this._off = project.onChange((what) => { if (what === 'catalog' && !this._editing) this.renderList(); });
  }

  async load() { this.render(); }

  render() {
    const top = h('div', 'catalog-top');
    const search = h('input'); search.type = 'search'; search.placeholder = 'Search items'; search.value = this.filter;
    search.addEventListener('input', () => { this.filter = search.value; this.renderList(); });
    const dept = h('select');
    dept.append(new Option('All departments', ''));
    for (const d of DEPARTMENTS) dept.append(new Option(d.label, d.id));
    dept.value = this.dept;
    dept.addEventListener('change', () => { this.dept = dept.value; this.renderList(); });
    const add = h('button', 'primary', '＋ Item');
    add.addEventListener('click', () => this.addDialog());
    top.append(search, dept, add);
    if (!this.isMaster) {
      const existing = h('button', null, 'Add Existing…');
      existing.addEventListener('click', () => this.addExistingDialog());
      top.append(existing);
    }
    this.listBody = h('div', 'catalog-groups');
    this.listPane.replaceChildren(top, this.listBody);
    this.renderList();
    this.renderForm();
  }

  renderList() {
    if (!this.listBody) return;
    const c = this.catalog;
    const q = this.filter.trim().toLowerCase();
    const items = c.items(this.res).filter((r) => (!this.dept || c.typeOf(r) === this.dept)
      && (!q || c.title(r).toLowerCase().includes(q) || c.get(r, 'tags').toLowerCase().includes(q)));
    const groups = new Map();
    for (const r of items) {
      const t = c.typeOf(r);
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(r);
    }
    const out = [];
    for (const d of DEPARTMENTS) {
      const list = groups.get(d.id);
      if (!list) continue;
      const sec = h('section', 'catalog-group');
      const head = h('h3');
      const chip = h('span', 'dept-chip'); chip.style.background = d.colour;
      head.append(chip, document.createTextNode(` ${d.label} `), h('span', 'count', String(list.length)));
      sec.append(head);
      for (const r of list.sort((a, b) => c.title(a).localeCompare(c.title(b)))) {
        const row = h('div', 'catalog-item', c.title(r) || '(untitled)');
        row.dataset.res = r;
        if (r === this.selected) row.classList.add('selected');
        row.addEventListener('click', () => { this.selected = r; this.renderList(); this.renderForm(); });
        sec.append(row);
      }
      out.push(sec);
    }
    if (!out.length) out.push(h('p', 'catalog-empty', items.length || q || this.dept ? 'No matching items.' : 'No items yet. Add one, or tag items in a script’s Breakdown.'));
    this.listBody.replaceChildren(...out);
  }

  renderForm() {
    const r = this.selected;
    if (!r || !this.project.g.has(r)) {
      this.formPane.replaceChildren(h('p', 'catalog-empty', 'Select an item to see its details.'));
      return;
    }
    this.formPane.replaceChildren(buildItemForm({
      project: this.project,
      item: r,
      op: (fn) => this.op(fn),
      onEditing: (on) => { this._editing = on; },
      onTitle: () => this.renderList(),
      onDelete: () => this.deleteItem(r),
    }));
  }

  async addDialog() {
    const v = await this.app.formDialog('Add Catalog Item', [
      ['dept', 'Department', this.dept ? DEPT_BY_ID[this.dept].label : 'Props', DEPARTMENTS.map((d) => d.label)],
      ['title', 'Name', ''],
    ]);
    if (!v || !v.title.trim()) return;
    const d = DEPARTMENTS.find((x) => x.label === v.dept);
    const title = d.id === 'Cast' ? v.title.trim().toUpperCase() : v.title.trim();
    const existing = this.catalog.find(d.id, title);
    const r = this.op(() => {
      const item = existing || this.catalog.addItem(d.id, title, this.isMaster ? null : this.res);
      if (existing && !this.isMaster) this.catalog.listInCatalog(this.res, existing);
      return item;
    });
    this.selected = r;
    this.renderList();
    this.renderForm();
  }

  async addExistingDialog() {
    const c = this.catalog;
    const mine = new Set(c.items(this.res));
    const choices = c.items().filter((r) => !mine.has(r));
    if (!choices.length) return this.app.toast('Every item in the master catalog is already here.');
    const labels = choices.map((r) => `${DEPT_BY_ID[c.typeOf(r)].label}: ${c.title(r)}`);
    const v = await this.app.formDialog('Add Existing Item', [['item', 'Item', labels[0], labels]]);
    if (!v) return;
    const r = choices[labels.indexOf(v.item)];
    this.op(() => c.listInCatalog(this.res, r));
    this.selected = r;
    this.renderList();
    this.renderForm();
  }

  async deleteItem(r) {
    const c = this.catalog;
    const scenes = c.scenesUsing(r).length;
    const resp = await window.cymrx.dialogs.confirm({
      type: 'warning',
      message: this.isMaster ? `Delete “${c.title(r)}” from the project?` : `Remove “${c.title(r)}” from this catalog?`,
      detail: this.isMaster ? `It will be removed from every catalog${scenes ? ` and from ${scenes} scene breakdown${scenes === 1 ? '' : 's'}` : ''}. Tagged words in scripts become plain text when the project is saved. Edit ▸ Undo restores it.` : 'It stays in the master catalog.',
      buttons: [this.isMaster ? 'Delete' : 'Remove', 'Cancel'],
    });
    if (resp !== 0) return;
    // Tags in scripts are kept until the project is saved, so undo can bring
    // the item back with its tags; saving removes tags of deleted items.
    this.op(() => {
      if (this.isMaster) c.removeItem(r);
      else {
        const seq = c.catalogMembersSeq(this.res);
        this.project.g.setSeq(seq, this.project.g.seq(seq).filter((o) => o.v !== r));
        c._removeFromDeptLists(this.res, NS.CX + 'departments', r);
      }
    });
    this.selected = null;
    this.renderList();
    this.renderForm();
  }

  /** Run a catalog change as one undoable step. */
  op(fn) {
    const result = this.history.record(fn);
    this.project.touch('catalog');
    return result;
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else if (this.history.undo()) this.afterHistory(); }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else if (this.history.redo()) this.afterHistory(); }

  afterHistory() {
    if (this.selected && !this.project.g.has(this.selected)) this.selected = null;
    this.project.touch('catalog');
    this.renderList();
    this.renderForm();
  }

  select(r) { this.selected = r; this.renderList(); this.renderForm(); }
  stats() { return { words: 0 }; }
  destroy() { this._off?.(); }
}

/* ------------------------------------------------------------------ */
/* Shared item form                                                     */
/* ------------------------------------------------------------------ */

const ITEM_LABELS = { SceneDetails: 'Scene Details', Storyboard: 'Storyboard' };

/**
 * The form for one production item: name, tags, description, the
 * type-specific fields, notes, images and the scenes that use it.
 * opts: {project, item, op(fn), onEditing(bool)?, onTitle(title)?, onDelete()?}
 */
export function buildItemForm({ project, item: r, op, onEditing, onTitle, onDelete }) {
  const c = new Catalog(project);
  const g = project.g;
  const type = c.anyTypeOf(r);
  const dept = DEPT_BY_ID[type];
  const form = c.formFor(r);
  const wrap = h('div', 'form-wrap');
  const head = h('header', 'form-head');
  const chip = h('span', 'dept-chip'); chip.style.background = dept?.colour || '#999';
  head.append(chip, h('span', 'form-type', dept?.label || ITEM_LABELS[type] || type || 'Item'));
  if (onDelete) {
    const del = h('button', 'danger', 'Delete Item');
    del.addEventListener('click', onDelete);
    head.append(h('span', 'grow'), del);
  }
  wrap.append(head);

  const field = (name, label, kind = 'text') => {
    const row = h('label', 'form-row');
    let input;
    if (kind === 'area') { input = h('textarea'); input.rows = 3; } else { input = h('input'); input.type = kind === 'date' ? 'date' : 'text'; }
    input.value = c.get(r, name, form);
    input.dataset.field = name;
    input.addEventListener('focus', () => onEditing?.(true));
    input.addEventListener('blur', () => onEditing?.(false));
    input.addEventListener('change', () => {
      op(() => c.set(r, name, input.value, form));
      if (name === 'title') onTitle?.(input.value);
    });
    row.append(h('span', null, label), input);
    return row;
  };
  wrap.append(field('title', 'Name'), field('tags', 'Tags'), field('description', 'Description', 'area'));
  if (type === 'Cast') wrap.append(actorField(c, g, r, op));
  const extra = FORMS[form] || [];
  if (extra.length) {
    const sec = h('fieldset', 'form-section');
    sec.append(h('legend', null, `${dept?.label || ITEM_LABELS[type] || 'Item'} details`));
    for (const [name, label, kind] of extra) sec.append(field(name, label, kind));
    wrap.append(sec);
  }
  wrap.append(field('comments', 'Notes', 'area'));
  wrap.append(mediaStrip(project, r, op));

  const scenes = c.scenesUsing(r);
  const used = h('div', 'form-used');
  used.append(h('h4', null, `Used in ${scenes.length} scene${scenes.length === 1 ? '' : 's'}`));
  const ul = h('ul');
  for (const s of scenes) ul.append(h('li', null, `${g.str(s, NS.CX + 'ordinal') || '?'}. ${g.str(s, NS.DC + 'title')}`));
  used.append(ul);
  wrap.append(used);
  return wrap;
}

function mediaStrip(project, r, op) {
  const media = new Media(project);
  const box = h('div', 'form-media');
  box.append(h('h4', null, 'Images'));
  const strip = h('div', 'media-strip');
  const fill = async () => {
    const cells = [];
    for (const img of media.list(r)) {
      const cell = h('figure', 'media-cell');
      const url = await media.url(img, true);
      if (url) { const im = document.createElement('img'); im.src = url; im.alt = media.title(img); cell.append(im); }
      else cell.append(h('span', 'sb-noimg', 'Missing'));
      const x = h('button', 'icon', '×'); x.title = 'Remove image';
      x.addEventListener('click', () => { op(() => media.remove(r, img)); fill(); });
      cell.append(h('figcaption', null, media.title(img)), x);
      cells.push(cell);
    }
    const add = h('button', 'media-add', '＋ Add Images');
    add.addEventListener('click', async () => {
      const files = await window.cymrx.dialogs.openFiles([{ name: 'Images', extensions: IMAGE_EXTENSIONS }]);
      for (const f of files || []) { const img = await media.importImage(f); op(() => media.add(r, img)); }
      fill();
    });
    strip.replaceChildren(...cells, add);
  };
  fill();
  box.append(strip);
  return box;
}

function actorField(c, g, r, op) {
  const row = h('label', 'form-row');
  const sel = h('select');
  sel.append(new Option('— not cast —', ''));
  for (const a of c.items().filter((x) => c.typeOf(x) === 'Actor')) sel.append(new Option(c.title(a), a));
  sel.value = g.get(r, NS.CX + 'actor')?.v || '';
  sel.addEventListener('change', () => {
    op(() => { if (sel.value) g.set(r, NS.CX + 'actor', rres(sel.value)); else g.remove(r, NS.CX + 'actor'); });
  });
  row.append(h('span', null, 'Played by'), sel);
  return row;
}

/* ------------------------------------------------------------------ */
/* Item documents (Celtx 2.x CharacterDocument, PropDocument, …)        */
/* ------------------------------------------------------------------ */

export class ItemDocumentEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.catalog = new Catalog(project);
    this.history = new GraphHistory(project.g);
    this.dirty = false;
    this.el = h('div', 'item-doc-desk');
  }

  async load() {
    // Linking a new item is a real change to the project, as in Celtx.
    this.item = this.catalog.itemForDocument(this.res, { create: true }) || this.res;
    this.render();
  }

  render() {
    this.el.replaceChildren(buildItemForm({
      project: this.project,
      item: this.item,
      op: (fn) => this.op(fn),
      onTitle: (t) => { if (t.trim()) this.app.renameDocument(this.res, t.trim()); },
    }));
  }

  op(fn) {
    const r = this.history.record(fn);
    this.project.touch('catalog');
    return r;
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else if (this.history.undo()) { this.project.touch('catalog'); this.render(); } }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else if (this.history.redo()) { this.project.touch('catalog'); this.render(); } }

  stats() { return { words: 0 }; }
}
