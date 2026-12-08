/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Shot setup editor: an overhead diagram (SVG) of camera, actor, light and
 * set positions. Each placed symbol is a <g transform="translate() rotate()">
 * group; drawings from older files are kept (sanitized) and can be moved.
 */
import { sanitizeSVG } from '../media.js';
import { History, editingText } from '../history.js';

const SVG = 'http://www.w3.org/2000/svg';
const W = 800;
const H = 600;

/** Original symbol set, drawn around the origin. */
const SYMBOLS = {
  camera: { label: 'Camera', draw: (g) => {
    g.append(el('rect', { x: -22, y: -14, width: 36, height: 28, rx: 4, fill: '#2f6f62', stroke: '#173b34', 'stroke-width': 2 }));
    g.append(el('polygon', { points: '14,-9 34,-20 34,20 14,9', fill: '#4a9a88', stroke: '#173b34', 'stroke-width': 2 }));
    g.append(el('path', { d: 'M34,-20 L120,-70 M34,20 L120,70', stroke: '#2f6f62', 'stroke-width': 1.5, 'stroke-dasharray': '6 5', fill: 'none' }));
  } },
  actor: { label: 'Actor', draw: (g) => {
    g.append(el('circle', { cx: 0, cy: 0, r: 18, fill: '#d9774a', stroke: '#7a3517', 'stroke-width': 2 }));
    g.append(el('polygon', { points: '18,-7 30,0 18,7', fill: '#7a3517' }));
  } },
  light: { label: 'Light', draw: (g) => {
    g.append(el('circle', { cx: 0, cy: 0, r: 14, fill: '#f3d046', stroke: '#8a6d00', 'stroke-width': 2 }));
    g.append(el('path', { d: 'M14,-8 L70,-40 L70,40 L14,8 Z', fill: '#f3d046', 'fill-opacity': 0.25, stroke: '#c9a400', 'stroke-width': 1 }));
  } },
  prop: { label: 'Set piece', draw: (g) => {
    g.append(el('rect', { x: -40, y: -20, width: 80, height: 40, fill: '#b9b4a8', stroke: '#5c574c', 'stroke-width': 2 }));
  } },
  wall: { label: 'Wall', draw: (g) => {
    g.append(el('rect', { x: -100, y: -5, width: 200, height: 10, fill: '#555', stroke: '#222', 'stroke-width': 1 }));
  } },
  move: { label: 'Movement', draw: (g) => {
    g.append(el('path', { d: 'M-60,0 L50,0', stroke: '#1f4fd1', 'stroke-width': 3, fill: 'none', 'stroke-dasharray': '10 6' }));
    g.append(el('polygon', { points: '50,-10 70,0 50,10', fill: '#1f4fd1' }));
  } },
};

function el(name, attrs = {}) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function parseTransform(t) {
  const tr = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)/.exec(t || '');
  const ro = /rotate\(\s*([-\d.]+)/.exec(t || '');
  return { x: tr ? Number(tr[1]) : 0, y: tr ? Number(tr[2]) : 0, a: ro ? Number(ro[1]) : 0 };
}

export class ShotSetupEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.selected = null;
    this.el = document.createElement('div');
    this.el.className = 'setup-desk';
    this.el.tabIndex = 0;
    this.svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'setup-canvas' });
    this.el.append(this.svg);
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    this.svg.addEventListener('pointerdown', (e) => this.onDown(e));
    this.history = new History(() => this.snapshotLayer(), (s) => {
      this.layer.innerHTML = s;
      for (const g of this.layer.children) if (g.localName === 'g') g.classList.add('setup-item');
      this.selected = null;
      this.markDirty();
      this.app.onSetupSelection?.(this);
    });
  }

  snapshotLayer() {
    if (!this.layer) return '';
    const c = this.layer.cloneNode(true);
    c.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));
    return c.innerHTML;
  }

  async load() {
    const file = this.project.localFile(this.res);
    const text = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    const clean = text ? sanitizeSVG(text) : null;
    this.svg.replaceChildren(el('rect', { x: 0, y: 0, width: W, height: H, fill: '#fbfaf6', class: 'setup-bg' }));
    this.drawGrid();
    this.layer = el('g', { class: 'setup-layer' });
    this.svg.append(this.layer);
    if (clean) {
      // Keep the drawing's own coordinate system by nesting its content.
      for (const child of Array.from(clean.childNodes)) {
        if (child.nodeType !== 1) continue;
        if (child.getAttribute('class') === 'setup-bg' || child.getAttribute('class') === 'setup-grid') continue;
        if (child.getAttribute('class') === 'setup-layer') { for (const c of Array.from(child.childNodes)) this.layer.append(c); continue; }
        this.layer.append(child);
      }
    }
    for (const g of this.layer.children) if (g.localName === 'g') g.classList.add('setup-item');
    this.dirty = false;
    this.history.reset();
  }

  drawGrid() {
    const grid = el('g', { class: 'setup-grid', stroke: '#e6e2d8', 'stroke-width': 1 });
    for (let x = 50; x < W; x += 50) grid.append(el('line', { x1: x, y1: 0, x2: x, y2: H }));
    for (let y = 50; y < H; y += 50) grid.append(el('line', { x1: 0, y1: y, x2: W, y2: y }));
    this.svg.append(grid);
  }

  serialize() {
    const out = el('svg', { xmlns: SVG, viewBox: `0 0 ${W} ${H}`, width: W, height: H, version: '1.1' });
    const layer = this.layer.cloneNode(true);
    layer.querySelectorAll('.selected').forEach((n) => n.classList.remove('selected'));
    layer.querySelectorAll('.setup-item').forEach((n) => { n.classList.remove('setup-item'); if (!n.getAttribute('class')) n.removeAttribute('class'); });
    out.append(layer);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(out) + '\n';
  }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) { file = this.project.uniqueFileName('setup', 'svg'); this.project.setLocalFile(this.res, file); }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  markDirty() { if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); } }

  /** Record a history step (a drag records one step when it ends). */
  changed() {
    this.markDirty();
    if (!this._dragging) this.history.commit();
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else this.history.undo(); }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else this.history.redo(); }


  /* ---- editing ---- */

  add(kind, label = '') {
    const sym = SYMBOLS[kind];
    if (!sym) return null;
    const g = el('g', { 'x-cymrx-kind': kind, transform: `translate(${W / 2} ${H / 2}) rotate(0)`, class: 'setup-item' });
    sym.draw(g);
    const t = el('text', { x: 0, y: 40, 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif', 'font-size': 14, fill: '#222' });
    t.textContent = label || sym.label;
    g.append(t);
    this.layer.append(g);
    this.select(g);
    this.changed();
    return g;
  }

  addText(text) {
    const g = el('g', { 'x-cymrx-kind': 'text', transform: `translate(${W / 2} ${H / 2}) rotate(0)`, class: 'setup-item' });
    const t = el('text', { x: 0, y: 0, 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif', 'font-size': 18, fill: '#222' });
    t.textContent = text;
    g.append(t);
    this.layer.append(g);
    this.select(g);
    this.changed();
  }

  select(g) {
    this.selected?.classList.remove('selected');
    this.selected = g;
    g?.classList.add('selected');
    this.app.onSetupSelection?.(this);
  }

  transform(g, fn) {
    const t = parseTransform(g.getAttribute('transform'));
    fn(t);
    g.setAttribute('transform', `translate(${Math.round(t.x)} ${Math.round(t.y)}) rotate(${Math.round(t.a)})`);
    this.changed();
  }

  rotate(deg) { if (this.selected) this.transform(this.selected, (t) => { t.a = (t.a + deg + 360) % 360; }); }

  remove() {
    if (!this.selected) return;
    this.selected.remove();
    this.selected = null;
    this.changed();
    this.app.onSetupSelection?.(this);
  }

  duplicate() {
    if (!this.selected) return;
    const c = this.selected.cloneNode(true);
    this.layer.append(c);
    this.transform(c, (t) => { t.x += 30; t.y += 30; });
    this.select(c);
  }

  relabel(text) {
    if (!this.selected) return;
    let t = [...this.selected.children].reverse().find((n) => n.localName === 'text');
    if (!t) { t = el('text', { x: 0, y: 40, 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif', 'font-size': 14 }); this.selected.append(t); }
    t.textContent = text;
    this.changed();
  }

  label() {
    const t = this.selected && [...this.selected.children].reverse().find((n) => n.localName === 'text');
    return t ? t.textContent : '';
  }

  point(e) {
    const p = this.svg.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    return p.matrixTransform(this.svg.getScreenCTM().inverse());
  }

  onDown(e) {
    let g = e.target;
    while (g && g !== this.svg && !(g.parentNode === this.layer && g.localName === 'g')) g = g.parentNode;
    if (!g || g === this.svg) { this.select(null); return; }
    this.select(g);
    this.el.focus();
    const start = this.point(e);
    const t0 = parseTransform(g.getAttribute('transform'));
    this._dragging = true;
    const move = (ev) => {
      const p = this.point(ev);
      this.transform(g, (t) => { t.x = t0.x + p.x - start.x; t.y = t0.y + p.y - start.y; });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this._dragging = false;
      this.history.commit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  onKey(e) {
    if (!this.selected) return;
    const step = e.shiftKey ? 10 : 2;
    const k = e.key;
    if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); this.remove(); }
    else if (k === '[') this.rotate(-15);
    else if (k === ']') this.rotate(15);
    else if (k.startsWith('Arrow')) {
      e.preventDefault();
      this.transform(this.selected, (t) => {
        if (k === 'ArrowLeft') t.x -= step; if (k === 'ArrowRight') t.x += step;
        if (k === 'ArrowUp') t.y -= step; if (k === 'ArrowDown') t.y += step;
      });
    }
  }

  buildToolbar(bar, mk) {
    for (const [kind, s] of Object.entries(SYMBOLS)) bar.append(mk(`＋ ${s.label}`, () => this.add(kind)));
    bar.append(mk('＋ Text', async () => { const v = await this.app.prompt('Add Text', 'Text', ''); if (v) this.addText(v); }));
    const sep = document.createElement('span'); sep.className = 'tb-sep'; bar.append(sep);
    bar.append(mk('⟲', () => this.rotate(-15), 'Rotate left ([)'), mk('⟳', () => this.rotate(15), 'Rotate right (])'),
      mk('Label…', async () => { if (!this.selected) return; const v = await this.app.prompt('Label', 'Text', this.label()); if (v != null) this.relabel(v); }),
      mk('Duplicate', () => this.duplicate()), mk('Delete', () => this.remove()));
  }

  stats() { return { text: `${this.layer?.children.length || 0} items · drag to move, [ ] to rotate, arrows to nudge` }; }
  focus() { this.el.focus(); }
}

export { SYMBOLS };
