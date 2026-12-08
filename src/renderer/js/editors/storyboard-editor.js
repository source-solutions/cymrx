/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Storyboards. The document file (storyboard.xml) holds
 *   <storyboard title><sequence title id><shot title shottype ratio
 *     imageres imageno setupres image thumbnail/>…</sequence></storyboard>
 * Images are cx:Image resources listed in the document's cx:media
 * sequence; a shot refers to its image by `imageres` (canonical) and
 * `imageno` (index into cx:media). Absolute `image` paths written by the
 * original application are not used, since they point at another machine.
 */
import { Media, IMAGE_EXTENSIONS } from '../media.js';
import { NS } from '../rdf.js';
import { History, editingText } from '../history.js';

export const SHOT_TYPES = ['', 'EXTREME WIDE SHOT', 'VERY WIDE SHOT', 'WIDE', 'MEDIUM WIDE', 'MEDIUM', 'MEDIUM CLOSE UP',
  'CLOSE UP', 'EXTREME CLOSE UP', 'TWO SHOT', 'OVER THE SHOULDER', 'POV', 'INSERT', 'ESTABLISHING', 'AERIAL', 'TRACKING'];
const RATIOS = ['4x3', '16x9', '2.39x1', '1x1'];

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const genId = () => Math.random().toString(36).slice(2, 10);

/** Parse storyboard.xml into a plain model. */
export function parseStoryboard(xml) {
  const doc = new DOMParser().parseFromString(xml || '<storyboard/>', 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'storyboard' || doc.getElementsByTagName('parsererror').length) {
    return { title: '', sequences: [] };
  }
  const attrs = (el) => Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value]));
  return {
    title: root.getAttribute('title') || '',
    sequences: Array.from(root.getElementsByTagName('sequence')).map((s) => ({
      ...attrs(s),
      id: s.getAttribute('id') || genId(),
      title: s.getAttribute('title') || '',
      shots: Array.from(s.getElementsByTagName('shot')).map((sh) => ({ ...attrs(sh), title: (sh.getAttribute('title') || '').trim() })),
    })),
  };
}

const xmlAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');

/** Serialize the model, keeping unknown attributes. */
export function serializeStoryboard(model) {
  const a = (obj, skip = []) => Object.entries(obj)
    .filter(([k, v]) => !skip.includes(k) && v != null && v !== '' && /^[A-Za-z_][\w.-]*$/.test(k))
    .map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', `<storyboard title="${xmlAttr(model.title || '')}">`];
  for (const s of model.sequences) {
    out.push(`  <sequence${a(s, ['shots'])}>`);
    for (const sh of s.shots) out.push(`    <shot${a(sh)}/>`);
    out.push('  </sequence>');
  }
  out.push('</storyboard>', '');
  return out.join('\n');
}

export class StoryboardEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.media = new Media(project);
    this.dirty = false;
    this.model = { title: '', sequences: [] };
    this.urls = new Map();
    this.el = h('div', 'sb-desk');
    this.history = new History(() => JSON.stringify(this.model), (s) => {
      this.model = JSON.parse(s);
      this.markDirty();
      this.render();
    });
  }

  async load() {
    const file = this.project.localFile(this.res);
    const xml = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    this.model = parseStoryboard(xml);
    if (!this.model.sequences.length) this.model.sequences.push({ id: genId(), title: 'Sequence 1', shots: [] });
    this.resolveImages();
    this.history.reset();
    await this.render();
  }

  /** Make imageres canonical, falling back to imageno, as the original did. */
  resolveImages() {
    const images = this.media.list(this.res);
    const known = new Set(images);
    for (const s of this.model.sequences) {
      for (const sh of s.shots) {
        if (sh.imageres && known.has(sh.imageres)) continue;
        const n = Number(sh.imageno);
        if (sh.imageno != null && sh.imageno !== '' && images[n]) sh.imageres = images[n];
        else if (sh.imageres && !this.project.g.has(sh.imageres)) delete sh.imageres;
      }
    }
  }

  /** Rebuild cx:media in shot order and renumber imageno. */
  syncMedia() {
    const order = [];
    for (const s of this.model.sequences) for (const sh of s.shots) if (sh.imageres && !order.includes(sh.imageres)) order.push(sh.imageres);
    const prev = this.media.list(this.res);
    if (prev.join(' ') !== order.join(' ')) this.media.setList(this.res, order);
    for (const s of this.model.sequences) {
      for (const sh of s.shots) {
        if (sh.imageres) {
          sh.imageno = String(order.indexOf(sh.imageres));
          sh.image = this.media.file(sh.imageres) || '';
          const t = this.media.thumbnail(sh.imageres);
          if (t) sh.thumbnail = t; else delete sh.thumbnail;
        } else { delete sh.imageno; delete sh.image; delete sh.thumbnail; }
      }
    }
  }

  serialize() {
    this.syncMedia();
    return serializeStoryboard({ ...this.model, title: this.project.docTitle(this.res) });
  }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) { file = this.project.uniqueFileName('storyboard', 'xml'); this.project.setLocalFile(this.res, file); }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  markDirty() {
    if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); }
    this.app.renderStats?.();
  }

  changed() {
    this.markDirty();
    this.history.commit();
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else this.history.undo(); }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else this.history.redo(); }


  async imageURL(r) {
    if (!r) return null;
    if (!this.urls.has(r)) this.urls.set(r, await this.media.url(r, true));
    return this.urls.get(r);
  }

  setups() {
    const p = this.project;
    return p.tree().filter((n) => p.doctype(n.res) === 'SingleShotDocument').map((n) => n.res);
  }

  /* ---------------- rendering ---------------- */

  async render() {
    const rows = [];
    for (const [si, seq] of this.model.sequences.entries()) rows.push(await this.renderSequence(seq, si));
    const add = h('button', 'sb-add-seq', '＋ Add Sequence');
    add.addEventListener('click', () => { this.model.sequences.push({ id: genId(), title: `Sequence ${this.model.sequences.length + 1}`, shots: [] }); this.changed(); this.render(); });
    this.el.replaceChildren(...rows, add);
  }

  async renderSequence(seq, si) {
    const sec = h('section', 'sb-seq');
    const head = h('header', 'sb-seq-head');
    const title = h('input', 'sb-seq-title');
    title.value = seq.title;
    title.addEventListener('change', () => { seq.title = title.value; this.changed(); });
    const up = h('button', 'icon', '↑'); up.title = 'Move sequence up'; up.disabled = si === 0;
    up.addEventListener('click', () => this.moveSequence(si, si - 1));
    const del = h('button', 'icon', '🗑'); del.title = 'Delete sequence';
    del.addEventListener('click', () => this.deleteSequence(si));
    head.append(title, h('span', 'sb-count', `${seq.shots.length} shot${seq.shots.length === 1 ? '' : 's'}`), up, del);
    const strip = h('div', 'sb-strip');
    strip.dataset.seq = si;
    for (const [i, sh] of seq.shots.entries()) strip.append(await this.renderShot(sh, si, i));
    const add = h('button', 'sb-add-shot', '＋\nAdd Shots');
    add.title = 'Add shots from image files (or an empty shot)';
    add.addEventListener('click', () => this.addShots(si));
    strip.append(add);
    // Drop at the end of a strip.
    strip.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-cymrx-shot')) e.preventDefault(); });
    strip.addEventListener('drop', (e) => {
      if (e.target !== strip && e.target !== add) return;
      e.preventDefault();
      const [fs, fi] = e.dataTransfer.getData('text/x-cymrx-shot').split(':').map(Number);
      this.moveShot(fs, fi, si, seq.shots.length);
    });
    sec.append(head, strip);
    return sec;
  }

  async renderShot(sh, si, i) {
    const card = h('article', 'sb-shot');
    card.draggable = true;
    card.dataset.ratio = sh.ratio || '4x3';
    const frame = h('div', 'sb-frame');
    const url = await this.imageURL(sh.imageres);
    if (url) { const img = document.createElement('img'); img.src = url; img.alt = sh.title || ''; frame.append(img); }
    else frame.append(h('span', 'sb-noimg', 'No image'));
    frame.title = 'Double-click to choose an image';
    frame.addEventListener('dblclick', () => this.chooseImage(sh));
    const num = h('span', 'sb-num', `${si + 1}.${i + 1}`);
    frame.append(num);

    const title = h('textarea', 'sb-title');
    title.rows = 2;
    title.value = sh.title || '';
    title.placeholder = 'Description';
    title.addEventListener('change', () => { sh.title = title.value; this.changed(); });

    const type = h('select', 'sb-type');
    const types = SHOT_TYPES.includes((sh.shottype || '').replace(/:$/, '')) ? SHOT_TYPES : [...SHOT_TYPES, sh.shottype];
    for (const t of types) type.append(new Option(t || 'Shot type…', t));
    type.value = (sh.shottype || '').replace(/:$/, '');
    type.addEventListener('change', () => { sh.shottype = type.value; this.changed(); });

    const ratio = h('select', 'sb-ratio');
    for (const r of RATIOS) ratio.append(new Option(r.replace('x', ':'), r));
    ratio.value = RATIOS.includes(sh.ratio) ? sh.ratio : '4x3';
    ratio.addEventListener('change', () => { sh.ratio = ratio.value; card.dataset.ratio = ratio.value; this.changed(); });

    const setup = h('select', 'sb-setup');
    setup.append(new Option('No setup', ''));
    for (const s of this.setups()) setup.append(new Option(this.project.docTitle(s), s));
    setup.value = sh.setupres && this.project.g.has(sh.setupres) ? sh.setupres : '';
    setup.addEventListener('change', () => { if (setup.value) sh.setupres = setup.value; else delete sh.setupres; this.changed(); });
    setup.title = 'Shot setup diagram';

    const tools = h('div', 'sb-tools');
    const del = h('button', 'icon', '🗑'); del.title = 'Delete shot';
    del.addEventListener('click', () => { this.model.sequences[si].shots.splice(i, 1); this.changed(); this.render(); });
    const img = h('button', 'icon', '🖼'); img.title = 'Choose image';
    img.addEventListener('click', () => this.chooseImage(sh));
    const go = h('button', 'icon', '◩'); go.title = 'Open shot setup'; go.disabled = !setup.value;
    go.addEventListener('click', () => setup.value && this.app.openDocument(setup.value));
    tools.append(type, ratio, setup, img, go, del);

    card.append(frame, title, tools);
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('textarea,select,button')) { e.preventDefault(); return; }
      e.dataTransfer.setData('text/x-cymrx-shot', `${si}:${i}`);
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-cymrx-shot')) { e.preventDefault(); card.classList.add('drop-target'); } });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation();
      card.classList.remove('drop-target');
      const [fs, fi] = e.dataTransfer.getData('text/x-cymrx-shot').split(':').map(Number);
      this.moveShot(fs, fi, si, i);
    });
    return card;
  }

  /* ---------------- operations ---------------- */

  moveShot(fs, fi, ts, ti) {
    const from = this.model.sequences[fs]?.shots;
    const to = this.model.sequences[ts]?.shots;
    if (!from || !to || !from[fi]) return;
    const [shot] = from.splice(fi, 1);
    if (fs === ts && fi < ti) ti -= 1;
    to.splice(Math.max(0, Math.min(ti, to.length)), 0, shot);
    this.changed();
    this.render();
  }

  moveSequence(a, b) {
    const s = this.model.sequences;
    if (b < 0 || b >= s.length) return;
    [s[a], s[b]] = [s[b], s[a]];
    this.changed();
    this.render();
  }

  async deleteSequence(si) {
    const seq = this.model.sequences[si];
    if (seq.shots.length) {
      const r = await window.cymrx.dialogs.confirm({ type: 'warning', message: `Delete “${seq.title || 'this sequence'}” and its ${seq.shots.length} shots?`, buttons: ['Delete', 'Cancel'] });
      if (r !== 0) return;
    }
    this.model.sequences.splice(si, 1);
    if (!this.model.sequences.length) this.model.sequences.push({ id: genId(), title: 'Sequence 1', shots: [] });
    this.changed();
    this.render();
  }

  async addShots(si, paths = null) {
    const files = paths || await window.cymrx.dialogs.openFiles([{ name: 'Images', extensions: IMAGE_EXTENSIONS }]);
    const seq = this.model.sequences[si];
    if (!files || !files.length) {
      if (paths) return;
      seq.shots.push({ ratio: '4x3', title: '' });
    } else {
      for (const f of files) {
        const r = await this.media.importImage(f);
        seq.shots.push({ ratio: '4x3', title: f.split(/[\\/]/).pop().replace(/\.\w+$/, ''), imageres: r });
      }
    }
    this.changed();
    this.render();
  }

  async chooseImage(sh) {
    const f = await window.cymrx.dialogs.openFile([{ name: 'Images', extensions: IMAGE_EXTENSIONS }]);
    if (!f) return;
    sh.imageres = await this.media.importImage(f);
    this.changed();
    this.render();
  }

  allShots() {
    return this.model.sequences.flatMap((s, si) => s.shots.map((sh, i) => ({ ...sh, seqTitle: s.title, label: `${si + 1}.${i + 1}` })));
  }

  stats() {
    const shots = this.model.sequences.reduce((n, s) => n + s.shots.length, 0);
    return { text: `${this.model.sequences.length} sequence${this.model.sequences.length === 1 ? '' : 's'} · ${shots} shot${shots === 1 ? '' : 's'}` };
  }

  /* ---------------- playback ---------------- */

  async play(start = 0) {
    const shots = this.allShots();
    if (!shots.length) return this.app.toast('This storyboard has no shots yet.');
    const ov = h('div', 'sb-player');
    ov.tabIndex = 0;
    const stage = h('div', 'sb-player-stage');
    const cap = h('div', 'sb-player-caption');
    const bar = h('div', 'sb-player-bar');
    const prev = h('button', null, '◀'); const playBtn = h('button', null, '▶ Play'); const next = h('button', null, '▶');
    const secs = h('select'); for (const s of [2, 3, 5, 8]) secs.append(new Option(`${s}s`, s)); secs.value = '3';
    const close = h('button', null, 'Close (Esc)');
    const counter = h('span', 'sb-player-count');
    bar.append(prev, playBtn, next, secs, counter, close);
    ov.append(stage, cap, bar);
    document.body.append(ov);
    let i = start;
    let timer = null;
    const show = async () => {
      const sh = shots[i];
      const url = await this.media.url(sh.imageres, false);
      stage.replaceChildren(url ? Object.assign(document.createElement('img'), { src: url, alt: sh.title || '' }) : h('div', 'sb-noimg', 'No image'));
      cap.replaceChildren(h('strong', null, `${sh.label}  ${sh.shottype || ''}`), h('div', null, sh.title || ''), h('div', 'muted', sh.seqTitle || ''));
      counter.textContent = `${i + 1} / ${shots.length}`;
    };
    const go = (d) => { i = (i + d + shots.length) % shots.length; show(); };
    const stop = () => { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play'; };
    const end = () => { stop(); ov.remove(); };
    prev.addEventListener('click', () => { stop(); go(-1); });
    next.addEventListener('click', () => { stop(); go(1); });
    playBtn.addEventListener('click', () => {
      if (timer) return stop();
      playBtn.textContent = '❚❚ Pause';
      timer = setInterval(() => { if (i === shots.length - 1) stop(); else go(1); }, Number(secs.value) * 1000);
    });
    close.addEventListener('click', end);
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); stop(); go(1); }
      else if (e.key === 'ArrowLeft') { stop(); go(-1); }
    });
    await show();
    ov.focus();
    this._player = { el: ov, end };
  }

  /* ---------------- printing ---------------- */

  async printDOM(projectTitle, paper = 'Letter') {
    const root = h('div', 'sb-print');
    // Landscape page height minus 0.5in margins (and a little slack).
    root.style.setProperty('--sb-page-h', paper === 'A4' ? '7.15in' : '7.4in');
    const shots = this.allShots();
    const PER = 6;
    for (let p = 0; p < Math.max(1, Math.ceil(shots.length / PER)); p++) {
      const page = h('section', 'sb-print-page');
      page.append(h('header', null, `${projectTitle} — ${this.project.docTitle(this.res)}`));
      const grid = h('div', 'sb-print-grid');
      for (const sh of shots.slice(p * PER, (p + 1) * PER)) {
        const cell = h('div', 'sb-print-cell');
        const frame = h('div', 'sb-print-frame');
        const url = await this.media.url(sh.imageres, false);
        if (url) {
          const img = document.createElement('img');
          img.src = url;
          await new Promise((r) => { img.onload = r; img.onerror = r; });
          frame.append(img);
        }
        cell.append(frame, h('div', 'sb-print-label', `${sh.label}  ${sh.shottype || ''}`), h('div', 'sb-print-desc', sh.title || ''));
        grid.append(cell);
      }
      page.append(grid, h('footer', null, `Page ${p + 1}`));
      root.append(page);
    }
    return root;
  }

  destroy() { this._player?.end(); }
}

export { NS };
