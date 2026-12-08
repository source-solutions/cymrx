/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * The script editor: screenplay, stage play, AV, audio play and comic
 * scripts. Documents are HTML files of <p class="element"> paragraphs,
 * compatible with Celtx 2.x script files.
 */
import { MODES, nextElement, elementLabel } from '../formats.js';
import { mintURI } from '../rdf.js';
import { classifyLines } from '../importer.js';

const ALLOWED_SPAN_ATTRS = new Set(['class', 'id', 'text', 'date', 'revision', 'token', 'ref', 'src', 'title']);
const ALLOWED_P_ATTRS = new Set(['class', 'id', 'scenestr', 'omit', 'locked', 'dual', 'revision']);
const PAGE_LINES = 54;

export class ScriptEditor {
  constructor({ app, project, res, mode }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.mode = MODES[mode] ? mode : 'film';
    this.cfg = MODES[this.mode];
    this.dirty = false;
    this.headHTML = '';
    this.docTitle = '';
    this.undoStack = [];
    this.redoStack = [];
    this._typingTimer = null;

    this.el = document.createElement('div');
    this.el.className = 'script-desk';
    this.page = document.createElement('div');
    this.page.className = `script-page mode-${this.mode}`;
    this.page.contentEditable = 'true';
    this.page.spellcheck = true;
    this.titlePage = document.createElement('div');
    this.titlePage.className = 'title-page';
    this.el.append(this.titlePage, this.page);

    this.page.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.page.addEventListener('beforeinput', (e) => this.onBeforeInput(e));
    this.page.addEventListener('input', () => this.onInput());
    this.page.addEventListener('paste', (e) => this.onPaste(e));
    this.page.addEventListener('drop', (e) => e.preventDefault());
    this._selHandler = () => this.onSelectionChange();
    document.addEventListener('selectionchange', this._selHandler);
  }

  /* ------------------------------------------------------------------ */
  /* Loading and saving                                                   */
  /* ------------------------------------------------------------------ */

  async load() {
    const file = this.project.localFile(this.res);
    let html = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    if (html == null) html = this.emptyDocument();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    this.docTitle = doc.title || this.project.docTitle(this.res);
    // Preserve head metadata (page setup, title-page fields, numbering).
    const head = doc.head.cloneNode(true);
    head.querySelectorAll('title').forEach((t) => t.remove());
    this.headHTML = head.innerHTML.trim();
    this.meta = {};
    for (const m of doc.head.querySelectorAll('meta[name]')) this.meta[m.getAttribute('name')] = m.getAttribute('content') || '';
    this.page.replaceChildren(...this.importBody(doc.body));
    this.ensureContent();
    this.applyMetaDisplay();
    this.renderTitlePage();
    this.snapshot(true);
    this.dirty = false;
    this.afterChange(false);
  }

  emptyDocument() {
    return `<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head>`
      + `<body><p class="${this.cfg.defaultElement}"><br></p></body></html>`;
  }

  /** Copy script content into the editor, keeping only known structure. */
  importBody(body) {
    const out = [];
    const walk = (node, into) => {
      for (const n of Array.from(node.childNodes)) {
        if (n.nodeType === Node.TEXT_NODE) { into.append(n.textContent); continue; }
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = n.tagName.toLowerCase();
        if (tag === 'br') { into.append(document.createElement('br')); continue; }
        if (tag === 'span' || tag === 'font' || tag === 'b' || tag === 'i' || tag === 'u') {
          if (tag !== 'span') { walk(n, into); continue; }
          const s = document.createElement('span');
          for (const a of Array.from(n.attributes)) if (ALLOWED_SPAN_ATTRS.has(a.name)) s.setAttribute(a.name, a.value);
          if (s.classList.contains('note') || s.classList.contains('media')) s.contentEditable = 'false';
          walk(n, s);
          into.append(s);
          continue;
        }
        walk(n, into);
      }
    };
    for (const n of Array.from(body.children)) {
      if (n.tagName !== 'P') {
        // Page-break divs and stray markup from older files: keep their text.
        if (n.classList.contains('softbreak') || n.classList.contains('hardbreak')) continue;
        if (!n.textContent.trim()) continue;
      }
      const p = document.createElement('p');
      for (const a of Array.from(n.attributes)) if (ALLOWED_P_ATTRS.has(a.name)) p.setAttribute(a.name, a.value);
      if (!p.className) p.className = 'action';
      walk(n, p);
      if (!p.firstChild) p.append(document.createElement('br'));
      out.push(p);
    }
    return out;
  }

  serialize() {
    const clone = this.page.cloneNode(true);
    clone.querySelectorAll('p').forEach((p) => {
      p.removeAttribute('data-current');
      if (!p.getAttribute('class')) p.removeAttribute('class');
    });
    clone.querySelectorAll('.page-break-marker').forEach((m) => m.remove());
    clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const body = Array.from(clone.children).map((p) => p.outerHTML).join('\n');
    return '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">\n'
      + `<html>\n<head>\n<title>${esc(this.project.docTitle(this.res))}</title>\n${this.headHTML}\n</head>\n`
      + `<body>\n${body}\n</body>\n</html>\n`;
  }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) {
      file = this.project.uniqueFileName('script', 'html');
      this.project.setLocalFile(this.res, file);
    }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  /* ------------------------------------------------------------------ */
  /* Metadata (title page, scene numbering)                               */
  /* ------------------------------------------------------------------ */

  setMeta(name, value) {
    this.meta[name] = value;
    const head = document.createElement('head');
    head.innerHTML = this.headHTML;
    let m = head.querySelector(`meta[name="${CSS.escape(name)}"]`);
    if (!m) { m = document.createElement('meta'); m.setAttribute('name', name); head.append(m); }
    m.setAttribute('content', value);
    this.headHTML = head.innerHTML;
    this.markDirty();
    this.applyMetaDisplay();
    this.renderTitlePage();
  }

  applyMetaDisplay() {
    const numbering = this.meta['CX.sceneNumbering'] || 'none';
    this.page.classList.toggle('hide-left-numbers', !(numbering === 'left' || numbering === 'both'));
    this.page.classList.toggle('hide-right-numbers', !(numbering === 'right' || numbering === 'both'));
  }

  renderTitlePage() {
    const t = this.titlePage;
    t.replaceChildren();
    const add = (cls, text) => {
      const d = document.createElement('div'); d.className = cls; d.textContent = text || ''; t.append(d);
    };
    add('tp-title', this.project.docTitle(this.res));
    add('tp-byline', this.meta['CX.byline'] || (this.meta.Author ? `by\n\n${this.meta.Author}` : ''));
    add('tp-source', this.meta['DC.source'] || '');
    add('tp-contact', this.meta['CX.contact'] || '');
    add('tp-rights', this.meta['DC.rights'] || '');
    t.classList.toggle('enabled', this.meta['CX.printTitlePage'] !== 'false');
  }

  /** Number scene headings sequentially ("1", "2", …). */
  numberScenes(where = 'both') {
    this.snapshot();
    let n = 0;
    for (const p of this.page.querySelectorAll('p.sceneheading')) {
      if (where === 'none') p.removeAttribute('scenestr');
      else p.setAttribute('scenestr', String(++n));
    }
    this.setMeta('CX.sceneNumbering', where);
    this.afterChange();
  }

  /* ------------------------------------------------------------------ */
  /* Selection helpers                                                    */
  /* ------------------------------------------------------------------ */

  currentParagraph() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    let n = sel.anchorNode;
    if (!n || !this.page.contains(n)) return null;
    while (n && n !== this.page) {
      if (n.nodeType === 1 && n.tagName === 'P' && n.parentNode === this.page) return n;
      n = n.parentNode;
    }
    return null;
  }

  placeCaret(node, offset = 0) {
    const r = document.createRange();
    if (node.nodeType === 1 && node.tagName === 'P' && offset === 0) {
      r.setStart(node, 0);
    } else if (node.nodeType === 1 && node.tagName === 'P' && offset === 'end') {
      r.selectNodeContents(node); r.collapse(false);
    } else {
      r.setStart(node, Math.min(offset, node.length ?? node.childNodes.length));
    }
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    this.scrollIntoView(node.nodeType === 1 ? node : node.parentNode);
  }

  scrollIntoView(el) {
    const host = this.el.parentElement;
    if (!host || !el?.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (r.bottom > h.bottom - 60) host.scrollTop += r.bottom - h.bottom + 120;
    else if (r.top < h.top + 20) host.scrollTop -= h.top - r.top + 60;
  }

  /** Caret offset within paragraph text. */
  caretInfo(p) {
    const sel = window.getSelection();
    const r = sel.getRangeAt(0);
    const pre = document.createRange();
    pre.selectNodeContents(p);
    pre.setEnd(r.startContainer, r.startOffset);
    const before = pre.toString().length;
    return { before, total: p.textContent.length, collapsed: r.collapsed };
  }

  /** Split paragraph at the caret; returns the new right-hand paragraph. */
  splitAtCaret(p) {
    const sel = window.getSelection();
    const r = sel.getRangeAt(0);
    const tail = document.createRange();
    tail.setStart(r.startContainer, r.startOffset);
    tail.setEnd(p, p.childNodes.length);
    const frag = tail.extractContents();
    const np = document.createElement('p');
    np.append(frag);
    // Remove empty inline wrappers left by extraction.
    for (const x of [p, np]) {
      x.querySelectorAll('span').forEach((s) => { if (!s.textContent && !s.classList.contains('note') && !s.classList.contains('media')) s.remove(); });
      if (!x.textContent && !x.querySelector('span.note,span.media')) x.replaceChildren(document.createElement('br'));
    }
    p.after(np);
    return np;
  }

  newParagraph(cls, after) {
    const p = document.createElement('p');
    this.applyFormat(p, cls, true);
    if (!p.firstChild) p.append(document.createElement('br'));
    after.after(p);
    return p;
  }

  isBlank(p) {
    const t = p.textContent.trim();
    if (!t) return true;
    const pre = this.cfg.prefixes?.[p.className];
    if (pre && t === pre.trim()) return true;
    if (p.className === 'parenthetical' && t === '()') return true;
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Formatting                                                           */
  /* ------------------------------------------------------------------ */

  /** Change a paragraph's element; handles () and audio prefixes. */
  applyFormat(p, cls, fresh = false) {
    const old = p.className;
    const text = p.textContent;
    // Leaving a parenthetical: strip an empty "()" wrapper.
    if (old === 'parenthetical' && cls !== 'parenthetical' && text.trim() === '()') p.replaceChildren(document.createElement('br'));
    const oldPre = this.cfg.prefixes?.[old];
    if (oldPre && text.trim() === oldPre.trim()) p.replaceChildren(document.createElement('br'));

    p.className = cls;
    if (cls === 'sceneheading' && !p.id) p.id = mintURI('');
    const empty = !p.textContent.trim();
    if (empty && cls === 'parenthetical') {
      p.replaceChildren(document.createTextNode('()'));
      if (!fresh || true) return { caret: [p.firstChild, 1] };
    }
    const pre = this.cfg.prefixes?.[cls];
    if (empty && pre) {
      p.replaceChildren(document.createTextNode(pre));
      return { caret: [p.firstChild, pre.length] };
    }
    return { caret: null };
  }

  setFormat(cls) {
    const p = this.currentParagraph() || this.page.lastElementChild;
    if (!p) return;
    this.snapshot();
    const r = this.applyFormat(p, cls);
    if (r.caret) this.placeCaret(...r.caret);
    this.afterChange();
  }

  setFormatByIndex(i) {
    const e = this.cfg.elements[i];
    if (e) this.setFormat(e[0]);
  }

  /* ------------------------------------------------------------------ */
  /* Keyboard                                                             */
  /* ------------------------------------------------------------------ */

  onKeyDown(e) {
    if (this.ac && this.ac.handleKey(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      this.handleTab(e.shiftKey);
    } else if (e.key === 'Enter' && !mod && !e.altKey && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      this.handleEnter();
    } else if (e.key === 'Enter' && e.shiftKey && !mod) {
      // Soft line break within an element.
      e.preventDefault();
      this.snapshot();
      document.execCommand('insertLineBreak');
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !mod) {
      this.maybeSnapshotForDelete();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault(); this.undo();
    } else if (mod && (e.shiftKey && e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault(); this.redo();
    } else if (mod && /^[1-9]$/.test(e.key)) {
      e.preventDefault(); this.setFormatByIndex(Number(e.key) - 1);
    } else if (mod && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
      e.preventDefault(); // script formats are plain text
    }
  }

  onBeforeInput(e) {
    // Group typing into undo steps: snapshot at the start of a burst.
    if (e.inputType.startsWith('insert') || e.inputType.startsWith('delete')) {
      if (!this._typingTimer) this.snapshot();
      clearTimeout(this._typingTimer);
      this._typingTimer = setTimeout(() => { this._typingTimer = null; }, 800);
    }
    if (e.inputType === 'insertParagraph') { e.preventDefault(); this.handleEnter(); }
    if (e.inputType === 'formatBold' || e.inputType === 'formatItalic' || e.inputType === 'formatUnderline') e.preventDefault();
  }

  maybeSnapshotForDelete() {
    if (!this._typingTimer) this.snapshot();
  }

  handleTab(reverse) {
    const p = this.currentParagraph();
    if (!p) return;
    const sel = window.getSelection();
    if (!sel.isCollapsed) return;
    const cur = p.className || 'text';
    const { next } = nextElement(this.mode, cur, reverse ? 'shifttab' : 'tab');
    if (!next) return;
    this.snapshot();
    const r = this.applyFormat(p, next);
    if (r.caret) this.placeCaret(...r.caret);
    this.afterChange();
  }

  handleEnter() {
    let p = this.currentParagraph();
    if (!p) { this.ensureContent(); p = this.page.lastElementChild; }
    const sel = window.getSelection();
    if (!sel.isCollapsed) sel.collapseToEnd();
    this.snapshot();
    const cur = p.className || 'text';

    if (this.isBlank(p)) {
      const { next, ignoreBlank } = nextElement(this.mode, cur, 'blankenter');
      if (next === cur || ignoreBlank) {
        const np = this.newParagraph(next, p);
        this.placeAfterFormat(np);
      } else {
        const r = this.applyFormat(p, next);
        if (r.caret) this.placeCaret(...r.caret); else this.placeCaret(p, 0);
      }
      this.afterChange();
      return;
    }

    const { next } = nextElement(this.mode, cur, 'enter');
    const { before, total } = this.caretInfo(p);
    const text = p.textContent;
    if (before === 0 && total > 0) {
      // Caret at start: open an empty element of the same kind above.
      if (cur === 'parenthetical') return;
      const np = document.createElement('p');
      np.className = cur;
      if (cur === 'sceneheading') np.id = mintURI('');
      np.append(document.createElement('br'));
      p.before(np);
      this.placeCaret(p, 0);
    } else if (before >= total || (cur === 'parenthetical' && text.slice(before).trim() === ')')) {
      const np = this.newParagraph(next, p);
      this.placeAfterFormat(np);
    } else {
      const np = this.splitAtCaret(p);
      np.className = next;
      if (next === 'sceneheading') np.id = mintURI('');
      this.placeCaret(np, 0);
    }
    this.afterChange();
  }

  placeAfterFormat(p) {
    const t = p.textContent;
    if (p.className === 'parenthetical' && t === '()') this.placeCaret(p.firstChild, 1);
    else if (t && this.cfg.prefixes?.[p.className] === t) this.placeCaret(p.firstChild, t.length);
    else this.placeCaret(p, 0);
  }

  ensureContent() {
    if (!this.page.querySelector('p')) {
      this.page.replaceChildren();
      const p = document.createElement('p');
      p.className = this.cfg.defaultElement;
      if (p.className === 'sceneheading') p.id = mintURI('');
      p.append(document.createElement('br'));
      this.page.append(p);
    }
    // Stray text or divs created by the browser get folded into paragraphs.
    for (const n of Array.from(this.page.childNodes)) {
      if (n.nodeType === 1 && n.tagName === 'P') continue;
      if (n.nodeType === 3 && !n.textContent.trim()) { n.remove(); continue; }
      const p = document.createElement('p');
      p.className = 'action';
      n.replaceWith(p);
      p.append(n.nodeType === 1 ? n.textContent : n);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Paste                                                                */
  /* ------------------------------------------------------------------ */

  onPaste(e) {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    this.snapshot();
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const sel = window.getSelection();
    if (!sel.isCollapsed) sel.deleteFromDocument();
    if (lines.length === 1) {
      document.execCommand('insertText', false, lines[0]);
      this.afterChange();
      return;
    }
    // Multi-line: first line joins the current element; the rest become
    // elements classified from screenplay conventions.
    let p = this.currentParagraph();
    const classified = classifyLines(lines.slice(1).join('\n'), this.mode);
    document.execCommand('insertText', false, lines[0]);
    let tail = null;
    if (p) {
      const { before, total } = this.caretInfo(p);
      if (before < total) tail = this.splitAtCaret(p);
    }
    let last = p;
    for (const { cls, text: t } of classified) {
      const np = document.createElement('p');
      np.className = cls;
      if (cls === 'sceneheading') np.id = mintURI('');
      np.textContent = t;
      if (!t) np.append(document.createElement('br'));
      if (last) last.after(np); else this.page.append(np);
      last = np;
    }
    if (tail) { last.append(...tail.childNodes); tail.remove(); }
    if (last) this.placeCaret(last, 'end');
    this.afterChange();
  }

  /* ------------------------------------------------------------------ */
  /* Undo                                                                 */
  /* ------------------------------------------------------------------ */

  _state() {
    let caret = null;
    const sel = window.getSelection();
    if (sel.rangeCount && this.page.contains(sel.anchorNode)) {
      const p = this.currentParagraph();
      if (p) caret = [Array.prototype.indexOf.call(this.page.children, p), this.caretInfo(p).before];
    }
    const clone = this.page.cloneNode(true);
    clone.querySelectorAll('.page-break-marker').forEach((m) => m.remove());
    clone.querySelectorAll('[data-current]').forEach((n) => n.removeAttribute('data-current'));
    return { html: clone.innerHTML, caret };
  }

  snapshot(reset = false) {
    if (reset) { this.undoStack = []; this.redoStack = []; }
    const s = this._state();
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.html === s.html) return;
    this.undoStack.push(s);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }

  _restore(s) {
    this.page.innerHTML = s.html;
    this._current = null;
    if (s.caret) {
      const p = this.page.children[s.caret[0]];
      if (p) this.setCaretOffset(p, s.caret[1]);
    }
    this.afterChange();
  }

  setCaretOffset(p, offset) {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let left = offset;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (left <= n.length) { this.placeCaret(n, left); return; }
      left -= n.length;
    }
    this.placeCaret(p, 'end');
  }

  undo() {
    clearTimeout(this._typingTimer); this._typingTimer = null;
    const cur = this._state();
    let s = this.undoStack.pop();
    while (s && s.html === cur.html) s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(cur);
    this._restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this._state());
    this._restore(s);
  }

  /* ------------------------------------------------------------------ */
  /* Change tracking, autocomplete, pagination                            */
  /* ------------------------------------------------------------------ */

  markDirty() {
    if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); }
  }

  onInput() {
    this.ensureContent();
    this.afterChange();
    this.updateAutocomplete();
  }

  afterChange(dirty = true) {
    if (dirty) this.markDirty();
    clearTimeout(this._layoutTimer);
    this._layoutTimer = setTimeout(() => {
      this.paginate();
      this.app.onScriptStructureChanged(this);
    }, 250);
    this.onSelectionChange();
  }

  onSelectionChange() {
    if (!this.page.isConnected) return;
    const p = this.currentParagraph();
    if (p === this._current) return;
    this._current?.removeAttribute('data-current');
    this._current = p;
    if (p) p.setAttribute('data-current', '');
    if (!p?.className.match(/character|sceneheading|sound|shot/)) this.ac?.close();
    this.app.onElementChanged(this, p ? p.className : null);
  }

  scenes() {
    return Array.from(this.page.querySelectorAll('p.sceneheading')).map((p) => ({
      id: p.id, title: p.textContent.trim() || '(untitled scene)', el: p, number: p.getAttribute('scenestr'),
    }));
  }

  characters() {
    const names = new Map();
    for (const p of this.page.querySelectorAll('p.character')) {
      const n = p.textContent.replace(/\(.*?\)/g, '').trim().toUpperCase();
      if (n && p !== this._current) names.set(n, (names.get(n) || 0) + 1);
    }
    return [...names.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  candidates(cls, text) {
    const t = text.toUpperCase();
    if (cls === 'character') return this.characters();
    if (cls === 'sceneheading') {
      const intro = ['INT. ', 'EXT. ', 'INT./EXT. ', 'I/E. '];
      if (!/[.]/.test(t)) return intro;
      const prefix = t.match(/^(INT\.\/EXT\.|INT\.|EXT\.|I\/E\.)\s*/);
      if (!prefix) return [];
      const locs = new Set();
      for (const p of this.page.querySelectorAll('p.sceneheading')) {
        if (p === this._current) continue;
        const m = p.textContent.toUpperCase().match(/^(?:INT\.\/EXT\.|INT\.|EXT\.|I\/E\.)\s*(.+?)(?:\s+-\s+.*)?$/);
        if (m) locs.add(prefix[0].trim() + ' ' + m[1]);
      }
      if (/ - /.test(t)) {
        const base = t.slice(0, t.lastIndexOf(' - ') + 3);
        return ['DAY', 'NIGHT', 'MORNING', 'EVENING', 'CONTINUOUS', 'LATER'].map((x) => base + x);
      }
      return [...locs];
    }
    return [];
  }

  updateAutocomplete() {
    const p = this._current;
    if (!p || !this.cfg.autocomplete?.[p.className]) { this.ac?.close(); return; }
    const cls = p.className;
    const text = p.textContent;
    const { before, total } = this.caretInfo(p);
    if (!text.trim() || before !== total) { this.ac?.close(); return; }
    const up = text.toUpperCase();
    const list = this.candidates(cls, text).filter((c) => c.startsWith(up) && c !== up).slice(0, 12);
    if (!list.length) { this.ac?.close(); return; }
    if (!this.ac) this.ac = new AutoComplete((choice) => {
      const para = this._current;
      if (!para) return;
      this.snapshot();
      para.textContent = choice;
      this.placeCaret(para, 'end');
      this.afterChange();
    });
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    this.ac.show(list, rect);
  }

  /** Draw page-break guides every 54 lines of content. */
  paginate() {
    this.page.querySelectorAll('.page-break-marker').forEach((m) => m.remove());
    const paras = Array.from(this.page.children).filter((n) => n.tagName === 'P');
    if (!paras.length) return;
    const lineH = parseFloat(getComputedStyle(paras[0]).lineHeight) || 16;
    const pageH = lineH * PAGE_LINES;
    const top0 = paras[0].offsetTop;
    let pageStart = top0;
    let page = 1;
    const markers = [];
    for (const p of paras) {
      const style = getComputedStyle(p);
      const top = p.offsetTop - parseFloat(style.marginTop || 0);
      const bottom = p.offsetTop + p.offsetHeight;
      if (bottom - pageStart > pageH && top > pageStart) {
        page += 1;
        pageStart = top;
        markers.push([top - lineH / 2, page]);
      }
    }
    this.pageCount = page;
    for (const [y, n] of markers) {
      const m = document.createElement('div');
      m.className = 'page-break-marker';
      m.contentEditable = 'false';
      m.style.top = `${y}px`;
      const label = document.createElement('span');
      label.textContent = `${n}.`;
      m.append(label);
      this.page.append(m);
    }
  }

  stats() {
    const words = (this.page.innerText.match(/\S+/g) || []).length;
    return { pages: this.pageCount || 1, scenes: this.page.querySelectorAll('p.sceneheading').length, words };
  }

  focus() { this.page.focus(); }

  goTo(el) {
    el.scrollIntoView({ block: 'center' });
    this.placeCaret(el, 0);
    this.page.focus();
  }

  /* Find / replace across the script text. */
  find(term, { replace = null, all = false, caseSensitive = false } = {}) {
    if (!term) return 0;
    const flags = caseSensitive ? 'g' : 'gi';
    const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    if (replace != null && all) {
      this.snapshot();
      let count = 0;
      const walker = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT);
      const nodes = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
      for (const n of nodes) {
        const v = n.nodeValue.replace(re, () => { count++; return replace; });
        if (v !== n.nodeValue) n.nodeValue = v;
      }
      if (count) this.afterChange();
      return count;
    }
    // Find next from the caret using the browser's find.
    return window.find(term, caseSensitive, false, true) ? 1 : 0;
  }

  destroy() {
    document.removeEventListener('selectionchange', this._selHandler);
    this.ac?.close();
    clearTimeout(this._layoutTimer);
  }

  get label() { return elementLabel; }
}

/** A small popup list for character / heading completion. */
class AutoComplete {
  constructor(onPick) {
    this.onPick = onPick;
    this.el = document.createElement('div');
    this.el.className = 'ac-popup';
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const d = e.target.closest('div[data-v]');
      if (d) { this.onPick(d.dataset.v); this.close(); }
    });
    this.items = [];
    this.index = 0;
  }

  show(items, rect) {
    this.items = items;
    this.index = 0;
    this.el.replaceChildren(...items.map((v, i) => {
      const d = document.createElement('div');
      d.dataset.v = v; d.textContent = v;
      if (i === 0) d.className = 'active';
      return d;
    }));
    this.el.style.left = `${rect.left}px`;
    this.el.style.top = `${rect.bottom + 4}px`;
    if (!this.el.isConnected) document.body.append(this.el);
  }

  get open() { return this.el.isConnected; }

  close() { this.el.remove(); }

  handleKey(e) {
    if (!this.open) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.index = (this.index + (e.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
      Array.from(this.el.children).forEach((d, i) => d.classList.toggle('active', i === this.index));
      return true;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      // Accept, then let Enter continue to the next element as usual.
      const v = this.items[this.index];
      this.close();
      this.onPick(v);
      if (e.key === 'Tab') { e.preventDefault(); return true; }
      return false;
    }
    if (e.key === 'Escape') { e.preventDefault(); this.close(); return true; }
    return false;
  }
}
