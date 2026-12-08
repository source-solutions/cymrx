/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Script sidebar: the current scene's breakdown items, notes and media.
 */
import { Catalog, DEPARTMENTS } from '../catalog.js';
import { Media, IMAGE_EXTENSIONS } from '../media.js';
import { paragraphText } from './script-editor.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export class ScriptSidebar {
  constructor(editor) {
    this.ed = editor;
    this.catalog = new Catalog(editor.project);
    this.media = new Media(editor.project);
    this.tab = 'breakdown';
    this.heading = undefined;
    this.el = h('aside', 'script-sidebar');
  }

  /** Re-render if the caret moved to another scene (or `force`). */
  update(force = false) {
    const head = this.ed.currentScene();
    if (!force && head === this.heading) return;
    this.heading = head;
    this.render();
  }

  render() {
    const tabs = h('div', 'segmented sb-tabs');
    for (const [id, label] of [['breakdown', 'Breakdown'], ['notes', 'Notes'], ['media', 'Media']]) {
      const b = h('button', this.tab === id ? 'on' : '', label);
      b.addEventListener('click', () => { this.tab = id; this.render(); });
      tabs.append(b);
    }
    const head = this.heading;
    const title = h('div', 'ss-scene', head ? `${head.getAttribute('scenestr') ? head.getAttribute('scenestr') + '. ' : ''}${paragraphText(head).toUpperCase() || '(untitled scene)'}` : 'Before the first scene');
    const body = h('div', 'ss-body');
    if (!head) body.append(h('p', 'muted', 'Place the cursor in a scene to see its details.'));
    else {
      this.ed.syncScenes();
      const scene = this.ed.sceneRecord(head);
      if (this.tab === 'breakdown') this.renderBreakdown(body, scene);
      else if (this.tab === 'notes') this.renderNotes(body, head);
      else this.renderMedia(body, scene);
    }
    this.el.replaceChildren(tabs, title, body);
  }

  renderBreakdown(body, scene) {
    const c = this.catalog;
    const groups = c.sceneBreakdown(scene);
    if (!groups.length) body.append(h('p', 'muted', 'No items in this scene yet.'));
    for (const { dept, items } of groups) {
      const sec = h('section', 'ss-group');
      const t = h('h4', null, dept.label);
      t.style.borderLeftColor = dept.colour;
      sec.append(t);
      for (const it of items) {
        const row = h('div', 'ss-item');
        const name = h('a', null, c.title(it)); name.href = '#';
        name.addEventListener('click', (e) => { e.preventDefault(); this.ed.app.openCatalogItem(it); });
        const x = h('button', 'icon', '×'); x.title = 'Remove from scene';
        x.addEventListener('click', () => { c.removeFromScene(scene, it); this.render(); });
        row.append(name, x);
        sec.append(row);
      }
      body.append(sec);
    }
    const add = h('form', 'ss-add');
    const dept = h('select');
    for (const d of DEPARTMENTS) dept.append(new Option(d.label, d.id));
    dept.value = 'Props';
    const name = h('input'); name.placeholder = 'Add item';
    add.append(dept, name);
    add.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = name.value.trim();
      if (!t) return;
      c.addToScene(scene, c.findOrAdd(dept.value, dept.value === 'Cast' ? t.toUpperCase() : t));
      this.render();
    });
    body.append(add);
  }

  renderNotes(body, head) {
    const notes = this.ed.sceneParagraphs(head).flatMap((p) => [...p.querySelectorAll('span.note')]);
    if (!notes.length) body.append(h('p', 'muted', 'No notes in this scene.'));
    for (const n of notes) {
      const row = h('div', 'ss-note');
      row.append(h('div', 'ss-note-text', n.getAttribute('text') || ''), h('div', 'ss-note-date', n.getAttribute('date') || ''));
      row.addEventListener('click', () => { n.scrollIntoView({ block: 'center' }); this.ed.app.editNote(this.ed, n).then(() => this.render()); });
      body.append(row);
    }
    const add = h('button', null, '＋ Note at cursor');
    add.addEventListener('mousedown', (e) => e.preventDefault());
    add.addEventListener('click', async () => { await this.ed.app.insertNoteDialog(this.ed); this.render(); });
    body.append(add);
  }

  async renderMedia(body, scene) {
    const m = this.media;
    const grid = h('div', 'ss-media');
    body.append(grid);
    const images = m.list(scene);
    if (!images.length) grid.append(h('p', 'muted', 'No images for this scene.'));
    for (const img of images) {
      const fig = h('figure', 'media-cell');
      const url = await m.url(img, true);
      if (url) { const i = document.createElement('img'); i.src = url; i.alt = m.title(img); fig.append(i); }
      const x = h('button', 'icon', '×'); x.title = 'Remove image';
      x.addEventListener('click', () => { m.remove(scene, img); this.render(); });
      fig.append(h('figcaption', null, m.title(img)), x);
      grid.append(fig);
    }
    const add = h('button', null, '＋ Add Images');
    add.addEventListener('click', async () => {
      const files = await window.cymrx.dialogs.openFiles([{ name: 'Images', extensions: IMAGE_EXTENSIONS }]);
      for (const f of files || []) m.add(scene, await m.importImage(f));
      this.render();
    });
    body.append(add);
  }
}
