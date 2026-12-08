/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Editors for project items stored mainly in project.rdf:
 * character outlines, bookmarks, and attached (external) files.
 */
import { NS, res as rres, lit, mintURI } from '../rdf.js';

const api = () => window.cymrx;
const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|flac)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv)$/i;
const TEXT_EXT = /\.(txt|md|fountain|csv|json|xml|html?|rtf)$/i;

/* ------------------------------------------------------------------ */
/* Character outline                                                    */
/* ------------------------------------------------------------------ */

export class CharacterOutlineEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.el = h('div', 'item-desk');
  }

  get g() { return this.project.g; }

  seq() {
    let s = this.g.get(this.res, NS.CX + 'characters')?.v;
    if (!s) { s = this.g.makeSeq(); this.g.set(this.res, NS.CX + 'characters', rres(s)); }
    return s;
  }

  characters() { return this.g.seq(this.seq()).map((o) => o.v); }

  async load() { await this.render(); }

  async render() {
    const wrap = h('div', 'char-grid');
    for (const c of this.characters()) wrap.append(await this.card(c));
    const add = h('button', 'char-add', '＋ Add Character');
    add.addEventListener('click', () => this.add());
    wrap.append(add);
    const intro = h('p', 'item-intro', 'Character profiles for this project. Click a portrait to set an image.');
    this.el.replaceChildren(intro, wrap);
  }

  async card(c) {
    const g = this.g;
    const card = h('article', 'char-card');
    const img = h('div', 'char-portrait');
    const file = g.str(c, NS.CX + 'image');
    if (file && !/^[a-z]+:/i.test(file)) {
      try {
        const url = await api().project.fileURL(this.project.workdir, file);
        const im = document.createElement('img');
        im.src = url; im.alt = '';
        img.append(im);
      } catch { img.textContent = '☺'; }
    } else img.textContent = '☺';
    img.title = 'Choose image…';
    img.addEventListener('click', () => this.chooseImage(c));

    const name = h('input', 'char-name');
    name.value = g.str(c, NS.DC + 'title');
    name.placeholder = 'Name';
    name.addEventListener('change', () => { g.set(c, NS.DC + 'title', lit(name.value)); this.project.touch('props'); });
    const desc = h('textarea', 'char-desc');
    desc.value = g.str(c, NS.DC + 'description');
    desc.placeholder = 'Description, background, arc…';
    desc.addEventListener('change', () => {
      if (desc.value) g.set(c, NS.DC + 'description', lit(desc.value)); else g.remove(c, NS.DC + 'description');
      this.project.touch('props');
    });
    const del = h('button', 'char-del', 'Remove');
    del.addEventListener('click', () => this.remove(c));
    const details = h('button', 'char-details', 'Details…');
    details.title = 'Open the full character form';
    details.addEventListener('click', () => this.app.openDocument(c));
    const actions = h('div', 'char-actions');
    actions.append(details, del);
    card.append(img, name, desc, actions);
    return card;
  }

  add() {
    const c = mintURI();
    this.g.add(c, NS.RDF + 'type', rres(NS.CX + 'Document'));
    this.g.set(c, NS.CX + 'doctype', rres(NS.CX + 'CharacterDocument'));
    this.g.set(c, NS.DC + 'title', lit('New Character'));
    this.g.setSeq(this.seq(), [...this.g.seq(this.seq()), rres(c)]);
    this.project.touch('props');
    this.render().then(() => {
      const names = this.el.querySelectorAll('.char-name');
      names[names.length - 1]?.select();
    });
  }

  async remove(c) {
    const r = await api().dialogs.confirm({ type: 'warning', message: `Remove “${this.g.str(c, NS.DC + 'title')}”?`, buttons: ['Remove', 'Cancel'] });
    if (r !== 0) return;
    this.g.setSeq(this.seq(), this.g.seq(this.seq()).filter((o) => o.v !== c));
    this.g.removeSubject(c);
    this.project.touch('props');
    this.render();
  }

  async chooseImage(c) {
    const src = await api().dialogs.openFile([{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]);
    if (!src) return;
    const name = await api().project.importFile(this.project.workdir, src);
    this.g.set(c, NS.CX + 'image', lit(name));
    this.project.touch('props');
    this.render();
  }

  stats() { return { words: 0 }; }
}

/* ------------------------------------------------------------------ */
/* Bookmark                                                             */
/* ------------------------------------------------------------------ */

export function isWebURL(u) {
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:'; } catch { return false; }
}

export class BookmarkEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.el = h('div', 'item-desk');
  }

  async load() {
    const g = this.project.g;
    const box = h('div', 'item-panel');
    box.append(h('h2', null, '↗ Bookmark'));
    const title = h('input'); title.value = this.project.docTitle(this.res);
    const url = h('input'); url.value = g.str(this.res, NS.DC + 'source'); url.placeholder = 'https://…'; url.type = 'url';
    const desc = h('textarea'); desc.value = g.str(this.res, NS.DC + 'description'); desc.rows = 4; desc.placeholder = 'Notes about this link';
    const row = (label, input) => { const l = h('label', 'item-row'); l.append(h('span', null, label), input); return l; };
    const status = h('p', 'item-status');
    const open = h('button', 'primary', 'Open in Browser');
    const check = () => {
      const ok = isWebURL(url.value.trim());
      open.disabled = !ok;
      status.textContent = url.value.trim() && !ok ? 'Only http:// and https:// links can be opened.' : '';
    };
    title.addEventListener('change', () => this.app.renameDocument(this.res, title.value.trim() || 'Bookmark'));
    url.addEventListener('input', check);
    url.addEventListener('change', () => { g.set(this.res, NS.DC + 'source', lit(url.value.trim())); this.project.touch('props'); });
    desc.addEventListener('change', () => {
      if (desc.value) g.set(this.res, NS.DC + 'description', lit(desc.value)); else g.remove(this.res, NS.DC + 'description');
      this.project.touch('props');
    });
    open.addEventListener('click', () => { if (isWebURL(url.value.trim())) api().shell.openExternal(url.value.trim()); });
    check();
    const actions = h('div', 'item-actions'); actions.append(open);
    box.append(row('Title', title), row('Address', url), row('Notes', desc), status, actions);
    this.el.replaceChildren(box);
  }

  stats() { return { words: 0 }; }
}

/* ------------------------------------------------------------------ */
/* Attached files (ExternalDocument) and media                          */
/* ------------------------------------------------------------------ */

export class ExternalFileEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.el = h('div', 'item-desk');
  }

  async load() {
    const p = this.project;
    const file = p.localFile(this.res);
    const box = h('div', 'item-panel wide');
    box.append(h('h2', null, `⎘ ${p.docTitle(this.res)}`));
    if (!file) {
      box.append(h('p', 'item-status', 'This item has no file attached.'));
      this.el.replaceChildren(box);
      return;
    }
    const info = await api().project.stat(p.workdir, file);
    if (!info) {
      box.append(h('p', 'item-status', `The file “${file}” is missing from this project.`));
      this.el.replaceChildren(box);
      return;
    }
    box.append(h('p', 'item-meta', `${file} · ${formatBytes(info.size)}`));
    const preview = h('div', 'file-preview');
    const url = await api().project.fileURL(p.workdir, file);
    if (IMAGE_EXT.test(file) && !/\.svg$/i.test(file)) {
      const img = document.createElement('img'); img.src = url; img.alt = p.docTitle(this.res); preview.append(img);
    } else if (AUDIO_EXT.test(file)) {
      const a = document.createElement('audio'); a.controls = true; a.src = url; preview.append(a);
    } else if (VIDEO_EXT.test(file)) {
      const v = document.createElement('video'); v.controls = true; v.src = url; preview.append(v);
    } else if (TEXT_EXT.test(file) && info.size < 512 * 1024) {
      const t = await api().project.readText(p.workdir, file);
      const pre = h('pre', 'text-preview', t ?? ''); // shown as plain text, never rendered as HTML
      preview.append(pre);
    } else {
      preview.append(h('p', 'item-status', 'No preview is available for this kind of file.'));
    }
    const actions = h('div', 'item-actions');
    const open = h('button', 'primary', 'Open with Default App');
    open.addEventListener('click', async () => {
      const r = await api().project.openWithDefaultApp(p.workdir, file);
      if (r) this.app.toast(r, 4000);
    });
    const exp = h('button', null, 'Export Copy…');
    exp.addEventListener('click', async () => {
      const dest = await api().dialogs.saveFile(file, []);
      if (dest) { await api().project.exportFile(p.workdir, file, dest); this.app.toast('Exported'); }
    });
    const rep = h('button', null, 'Replace File…');
    rep.addEventListener('click', async () => {
      const src = await api().dialogs.openFile([]);
      if (!src) return;
      const name = await api().project.importFile(p.workdir, src);
      await api().project.removeFile(p.workdir, file);
      p.setLocalFile(this.res, name);
      this.load();
    });
    actions.append(open, exp, rep);
    box.append(preview, actions);
    this.el.replaceChildren(box);
  }

  stats() { return { words: 0 }; }
}

function formatBytes(n) {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
