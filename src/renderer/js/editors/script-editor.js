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
import { paginate as layoutPages, PAPER } from '../pagination.js';
import { NS, res as rres, lit, mintURI as mint } from '../rdf.js';
import { cleanStyle } from '../sanitize.js';

export const REVISION_COLOURS = ['White', 'Blue', 'Pink', 'Yellow', 'Green', 'Gold', 'Salmon', 'Cherry'];
const ALLOWED_SPAN_ATTRS = new Set(['class', 'id', 'text', 'date', 'revision', 'token', 'ref', 'src', 'title', 'style']);
/** Inline formatting kept in scripts (Celtx wrote <b>, <i>, <u>). */
const INLINE_TAGS = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u' };
const ALLOWED_P_ATTRS = new Set(['class', 'id', 'scenestr', 'omit', 'locked', 'dual', 'revision']);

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
    this.page.addEventListener('click', (e) => {
      const note = e.target.closest?.('span.note');
      if (note) { this.app.editNote?.(this, note); return; }
      const tag = e.target.closest?.('span[ref]');
      if (tag && this.page.classList.contains('show-tags') && window.getSelection().isCollapsed) this.app.editTag?.(this, tag);
    });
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
    this.loadHTML(html);
  }

  /** Load script HTML (the document's file, or an archived draft). */
  loadHTML(html) {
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
    this.page.classList.toggle('paper-A4', this.paperKey === 'A4');
    if (this.app.prefs?.showTags) this.page.classList.add('show-tags');
    this.page.contentEditable = this.isLocked ? 'false' : 'true';
    this.el.classList.toggle('locked', this.isLocked);
    this.page.querySelectorAll('span.note').forEach((n) => { n.title = n.getAttribute('text') || ''; });
    this.applyMetaDisplay();
    this.renderTitlePage();
    this.snapshot(true);
    this.dirty = false;
    this.afterChange(false);
  }

  emptyDocument() {
    const paper = this.app.prefs?.defaultPaper === 'A4' ? 'A4' : 'USLetter';
    return `<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">`
      + `<link rel="stylesheet" type="text/css" href="chrome://celtx/content/style/${this.mode}/${paper}/Normal.css"></head>`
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
        if (INLINE_TAGS[tag]) {
          const f = document.createElement(INLINE_TAGS[tag]);
          walk(n, f);
          if (f.firstChild) into.append(f);
          continue;
        }
        if (tag === 'span' || tag === 'font') {
          if (tag !== 'span') { walk(n, into); continue; }
          const s = document.createElement('span');
          for (const a of Array.from(n.attributes)) {
            if (!ALLOWED_SPAN_ATTRS.has(a.name)) continue;
            if (a.name === 'style') { const st = cleanStyle(a.value); if (st) s.setAttribute('style', st); }
            else s.setAttribute(a.name, a.value);
          }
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
    this.syncScenes();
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

  /**
   * Number scene headings. Locked headings keep their numbers; new scenes
   * after a locked scene 12 become 12A, 12B, … (Hollywood style).
   */
  /** Numbering scheme: {style: 'number'|'letter', prefix, suffix}. */
  get numberScheme() {
    const [style, prefix, suffix] = (this.meta?.['CX.sceneNumberScheme'] || 'number||').split('|');
    return { style: style === 'letter' ? 'letter' : 'number', prefix: prefix || '', suffix: suffix || '' };
  }

  setNumberScheme(scheme) {
    const clean = (t) => String(t || '').replace(/\|/g, '').slice(0, 12);
    this.setMeta('CX.sceneNumberScheme', `${scheme.style === 'letter' ? 'letter' : 'number'}|${clean(scheme.prefix)}|${clean(scheme.suffix)}`);
  }

  /**
   * Number scene headings with the current scheme. Locked headings keep
   * their numbers; scenes added after a locked scene get suffixes
   * (12A, 12B for numbers; C1, C2 for letters). `lock`: true locks all,
   * false resets (unlocks and renumbers).
   */
  numberScenes(where = 'both', { lock = null } = {}) {
    this.snapshot();
    const { style, prefix, suffix } = this.numberScheme;
    const fmt = (n) => `${prefix}${style === 'letter' ? letterSuffix(n) : n}${suffix}`;
    const heads = [...this.page.querySelectorAll(':scope > p.sceneheading')];
    if (lock === false) heads.forEach((h) => h.removeAttribute('locked'));
    const anyLocked = heads.some((h) => h.getAttribute('locked') === 'true' && h.getAttribute('scenestr'));
    if (where === 'none') heads.forEach((h) => { if (h.getAttribute('locked') !== 'true') h.removeAttribute('scenestr'); });
    else if (!anyLocked) {
      heads.forEach((h, i) => h.setAttribute('scenestr', fmt(i + 1)));
    } else {
      let base = null;
      let n = 0;
      for (const h of heads) {
        if (h.getAttribute('locked') === 'true' && h.getAttribute('scenestr')) {
          base = h.getAttribute('scenestr');
          n = 0;
          continue;
        }
        n += 1;
        // Insert suffix goes before the scheme's own suffix text.
        const core = base && suffix && base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
        const tail = base && suffix && base.endsWith(suffix) ? suffix : '';
        const ins = style === 'letter' ? String(n) : letterSuffix(n);
        h.setAttribute('scenestr', base == null ? fmt(0).replace(/0/, '') + ins : `${core}${ins}${tail}`);
      }
    }
    if (lock === true) heads.forEach((h) => h.setAttribute('locked', 'true'));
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

  /** Bold / italic / underline as <b>/<i>/<u>, like the original editor. */
  toggleInline(cmd) {
    if (this.isLocked) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !this.page.contains(sel.anchorNode)) return;
    this.snapshot();
    this._formatting = true;
    try {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand(cmd);
    } finally { this._formatting = false; }
    this.afterChange();
  }

  inlineState() {
    return { bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), underline: document.queryCommandState('underline') };
  }

  /** Change the case of the selected text (keeps formatting and tags). */
  changeCase(upper) {
    if (this.isLocked) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0);
    if (!this.page.contains(r.commonAncestorContainer)) return;
    this.snapshot();
    const walker = document.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    const conv = (t) => [...t].map((c) => { const x = upper ? c.toUpperCase() : c.toLowerCase(); return x.length === 1 ? x : c; }).join('');
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!r.intersectsNode(n)) continue;
      const start = n === r.startContainer ? r.startOffset : 0;
      const end = n === r.endContainer ? r.endOffset : n.length;
      n.nodeValue = n.nodeValue.slice(0, start) + conv(n.nodeValue.slice(start, end)) + n.nodeValue.slice(end);
    }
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
    } else if (mod && !e.altKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      this.toggleInline({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]);
    }
  }

  onBeforeInput(e) {
    // Group typing into undo steps: snapshot at the start of a burst.
    if (e.inputType.startsWith('insert') || e.inputType.startsWith('delete')) {
      if (!this._typingTimer) this.snapshot();
      clearTimeout(this._typingTimer);
      this._typingTimer = setTimeout(() => { this._typingTimer = null; }, 800);
    }
    if (e.inputType === 'insertParagraph') { e.preventDefault(); this.handleEnter(); return; }
    if (this.revisionNumber > 0 && e.inputType === 'insertText' && e.data && !e.isComposing) {
      e.preventDefault();
      this.insertRevisedText(e.data);
      this.onInput();
    }
    // Native formatting shortcuts are handled by toggleInline().
    if (!this._formatting && /^format(Bold|Italic|Underline)$/.test(e.inputType)) e.preventDefault();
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
      if (this.revisionNumber > 0) this.insertRevisedText(lines[0]);
      else document.execCommand('insertText', false, lines[0]);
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

  /* ------------------------------------------------------------------ */
  /* Pagination                                                           */
  /* ------------------------------------------------------------------ */

  get paperKey() {
    const m = this.headHTML.match(/style\/\w+\/(USLetter|A4)\//);
    return m ? m[1] : 'USLetter';
  }

  setPaper(key) {
    if (!PAPER[key]) return;
    const head = document.createElement('head');
    head.innerHTML = this.headHTML;
    const href = `chrome://celtx/content/style/${this.mode}/${key}/Normal.css`;
    let link = [...head.querySelectorAll('link[rel="stylesheet"]')].find((l) => /\/style\//.test(l.getAttribute('href')));
    if (!link) { link = document.createElement('link'); link.setAttribute('rel', 'stylesheet'); link.setAttribute('type', 'text/css'); head.append(link); }
    link.setAttribute('href', href);
    this.headHTML = head.innerHTML;
    this.page.classList.toggle('paper-A4', key === 'A4');
    this.markDirty();
    this.afterChange();
  }

  /** Paragraph data for the paginator and reports. */
  paragraphData() {
    const rev = String(this.revisionNumber);
    return Array.from(this.page.children).filter((n) => n.tagName === 'P').map((p, index) => ({
      index,
      cls: p.className || 'action',
      text: paragraphText(p),
      runs: formatRuns(p),
      dual: p.getAttribute('dual') === 'true',
      omit: p.getAttribute('omit') === 'true',
      scenestr: p.getAttribute('scenestr'),
      revised: this.revisionNumber > 0 && !!p.querySelector(`span[revision~="${rev}"]`),
      el: p,
    }));
  }

  /** Locked page starts: Map(paragraph index -> page number). */
  lockedBreaks(data = this.paragraphData()) {
    const spec = this.meta?.['CX.lockedPages'];
    const out = new Map();
    if (!spec) return out;
    const index = new Map(data.map((d) => [d.el.id, d.index]).filter(([id]) => id));
    for (const part of spec.split(/\s+/)) {
      const [id, n, line] = part.split(':');
      if (index.has(id) && Number(n)) out.set(index.get(id), { n: Number(n), line: Number(line) || 0 });
    }
    return out;
  }

  get pagesLocked() { return !!this.meta?.['CX.lockedPages']; }

  /** Lock current page breaks so later edits create A-pages. */
  lockPages() {
    const data = this.paragraphData();
    const { breaks } = layoutPages(data, { mode: this.mode, paper: PAPER[this.paperKey], lockedBreaks: this.lockedBreaks(data) });
    const parts = [];
    for (const br of breaks.slice(1)) {
      if (!/^\d+$/.test(br.label)) continue; // A-pages are not re-locked
      const p = data[br.index]?.el;
      if (!p) continue;
      if (!p.id) p.id = mintURI('');
      parts.push(br.line ? `${p.id}:${br.label}:${br.line}` : `${p.id}:${br.label}`);
    }
    this.setMeta('CX.lockedPages', parts.join(' '));
    this.afterChange();
    return parts.length + 1;
  }

  unlockPages() {
    const head = document.createElement('head');
    head.innerHTML = this.headHTML;
    head.querySelector('meta[name="CX.lockedPages"]')?.remove();
    this.headHTML = head.innerHTML;
    delete this.meta['CX.lockedPages'];
    this.markDirty();
    this.afterChange();
  }

  /** Print/layout options stored in the script's metadata. */
  pdfOptions() {
    const m = this.meta || {};
    return {
      more: m['CX.pdfMoreContd'] !== 'false',
      characterContinueds: m['CX.pdfCharContd'] === 'true',
      sceneContinueds: m['CX.pdfSceneContd'] === 'true',
      pageBreakPerScene: m['CX.pdfSceneBreak'] === 'true',
    };
  }

  layout() {
    const data = this.paragraphData();
    return layoutPages(data, { mode: this.mode, paper: PAPER[this.paperKey], lockedBreaks: this.lockedBreaks(data), ...this.pdfOptions() });
  }

  /** Draw page-break guides where the paginator breaks pages. */
  paginate() {
    this.page.querySelectorAll('.page-break-marker').forEach((m) => m.remove());
    const data = this.paragraphData();
    if (!data.length) return;
    const { pages, breaks } = layoutPages(data, { mode: this.mode, paper: PAPER[this.paperKey], lockedBreaks: this.lockedBreaks(data), ...this.pdfOptions() });
    this.pageCount = pages.length;
    this.lastLayout = { pages, breaks };
    const lineH = parseFloat(getComputedStyle(data[0].el).lineHeight) || 16;
    for (const br of breaks.slice(1)) {
      const p = data[br.index]?.el;
      if (!p) continue;
      const y = br.line ? p.offsetTop + br.line * lineH : p.offsetTop - lineH / 2;
      const m = document.createElement('div');
      m.className = 'page-break-marker';
      m.contentEditable = 'false';
      m.style.top = `${y}px`;
      const label = document.createElement('span');
      label.textContent = `${br.label || br.page}.`;
      m.append(label);
      this.page.append(m);
    }
  }

  stats() {
    const words = (this.page.innerText.match(/\S+/g) || []).length;
    return { pages: this.pageCount || 1, scenes: this.page.querySelectorAll('p.sceneheading').length, words };
  }

  /* ------------------------------------------------------------------ */
  /* Revisions                                                            */
  /* ------------------------------------------------------------------ */

  get revisionNumber() { return Number(this.meta?.['CX.revisionNumber']) || 0; }
  get revisionColour() { return Number(this.meta?.['CX.revisionColour']) || 0; }
  get revisionLabel() { return this.meta?.['CX.revisionLabel'] || ''; }
  get isLocked() { return this.meta?.['CX.locked'] === 'true'; }

  revisionAttr() { return `${this.revisionNumber} colour${this.revisionColour}`; }

  /** Insert typed text, marking it with the current revision. */
  insertRevisedText(text) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    if (!sel.isCollapsed) sel.deleteFromDocument();
    const r = sel.getRangeAt(0);
    const attr = this.revisionAttr();
    let node = r.startContainer;
    const span = (node.nodeType === 3 ? node.parentNode : node).closest?.('span[revision]');
    if (span && span.getAttribute('revision') === attr && this.page.contains(span)) {
      // Already inside a span for this revision: plain insert.
      const t = document.createTextNode(text);
      r.insertNode(t);
      r.setStartAfter(t);
    } else {
      // Split out of any older revision span and add a new one.
      const s = document.createElement('span');
      s.setAttribute('revision', attr);
      s.textContent = text;
      if (span && this.page.contains(span)) {
        const after = document.createRange();
        after.setStart(r.startContainer, r.startOffset);
        after.setEnd(span, span.childNodes.length);
        const tail = after.extractContents();
        span.after(s);
        if (tail.textContent) {
          const ts = span.cloneNode(false);
          ts.append(tail);
          s.after(ts);
        }
        if (!span.textContent) span.remove();
      } else {
        r.insertNode(s);
      }
      // Remove a placeholder <br> in an otherwise empty paragraph.
      const p = s.closest('p');
      if (p && p.lastChild?.nodeName === 'BR' && p.textContent === text) p.lastChild.remove();
      r.setStart(s.firstChild, text.length);
    }
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /**
   * Start a new revision: keep a copy of the current draft in the project,
   * then bump the revision number. opts: {label, colour, lockScenes}
   */
  /** Keep a copy of the current text as an archived draft. */
  async archiveDraft(title) {
    const p = this.project;
    const g = p.g;
    const file = p.uniqueFileName('revision', 'html');
    await window.cymrx.project.writeText(p.workdir, file, this.serialize());
    let seq = g.get(this.res, NS.CX + 'revisions')?.v;
    if (!seq) { seq = g.makeSeq(); g.set(this.res, NS.CX + 'revisions', rres(seq)); }
    const rev = mint();
    g.set(rev, NS.DC + 'title', lit(title || this.revisionLabel || p.docTitle(this.res)));
    g.set(rev, NS.CX + 'localFile', lit(file));
    g.set(rev, NS.DC + 'date', lit(new Date().toISOString()));
    g.setSeq(seq, [...g.seq(seq), rres(rev)]);
    p.touch('props');
    return rev;
  }

  /** Replace the script with an archived draft; the current text is archived first. */
  async restoreDraft(rev) {
    const p = this.project;
    const file = p.g.str(rev, NS.CX + 'localFile');
    const html = file ? await window.cymrx.project.readText(p.workdir, file) : null;
    if (html == null) throw new Error('That draft’s file is missing from the project.');
    await this.archiveDraft(`Before restoring “${p.g.str(rev, NS.DC + 'title') || 'draft'}”`);
    this.loadHTML(html);
    this.markDirty();
    this.afterChange();
  }

  async deleteDraft(rev) {
    const p = this.project;
    const g = p.g;
    const seq = g.get(this.res, NS.CX + 'revisions')?.v;
    if (seq) g.setSeq(seq, g.seq(seq).filter((o) => o.v !== rev));
    const file = g.str(rev, NS.CX + 'localFile');
    g.removeSubject(rev);
    if (file) await window.cymrx.project.removeFile(p.workdir, file);
    p.touch('props');
  }

  async createRevision({ label, colour, lockScenes }) {
    // 1. Archive the current draft.
    await this.archiveDraft();
    // 2. New revision settings.
    this.snapshot();
    const first = this.revisionNumber === 0;
    if (lockScenes) {
      if (!this.page.querySelector('p.sceneheading[scenestr]')) this.numberScenes(this.meta['CX.sceneNumbering'] && this.meta['CX.sceneNumbering'] !== 'none' ? this.meta['CX.sceneNumbering'] : 'right');
      this.page.querySelectorAll('p.sceneheading').forEach((h) => h.setAttribute('locked', 'true'));
    }
    this.setMeta('CX.revisionNumber', String(this.revisionNumber + 1));
    this.setMeta('CX.revisionLabel', label || `Revision ${this.revisionNumber}`);
    this.setMeta('CX.revisionColour', String(colour ?? (this.revisionColour + 1) % 8));
    this.setMeta('CX.revisionDate', new Date().toLocaleDateString());
    if (this.isLocked) this.setLocked(false);
    if (first && (!this.meta['CX.sceneNumbering'] || this.meta['CX.sceneNumbering'] === 'none')) this.numberScenes('right');
    this.afterChange();
  }

  revisions() {
    const g = this.project.g;
    const seq = g.get(this.res, NS.CX + 'revisions')?.v;
    return seq ? g.seq(seq).map((o) => ({ res: o.v, title: g.str(o.v, NS.DC + 'title'), file: g.str(o.v, NS.CX + 'localFile'), date: g.str(o.v, NS.DC + 'date') })) : [];
  }

  clearRevisionMarks() {
    this.snapshot();
    this.page.querySelectorAll('span[revision]').forEach((s) => s.replaceWith(...s.childNodes));
    this.page.normalize();
    this.afterChange();
  }

  setRevisionMarksVisible(show) {
    this.page.classList.toggle('hide-revisions', !show);
  }

  /* ------------------------------------------------------------------ */
  /* Locking, dual dialogue, notes, omitted scenes                        */
  /* ------------------------------------------------------------------ */

  setLocked(locked) {
    this.setMeta('CX.locked', locked ? 'true' : 'false');
    this.page.contentEditable = locked ? 'false' : 'true';
    this.el.classList.toggle('locked', locked);
  }

  toggleDual() {
    const p = this.currentParagraph();
    if (!p) return;
    // Find the speech the caret is in, and the next speech.
    let cue = p;
    while (cue && cue.className !== 'character') {
      if (!['dialog', 'parenthetical'].includes(cue.className)) return this.app.toast?.('Place the cursor in a character’s dialogue first.');
      cue = cue.previousElementSibling;
    }
    if (!cue) return;
    let other = cue.nextElementSibling;
    while (other && ['dialog', 'parenthetical'].includes(other.className)) other = other.nextElementSibling;
    if (!other || other.className !== 'character') {
      // Maybe the caret speech is the second of a pair.
      other = cue.previousElementSibling;
      while (other && ['dialog', 'parenthetical'].includes(other.className)) other = other.previousElementSibling;
      if (!other || other.className !== 'character') return this.app.toast?.('Dual dialogue needs two consecutive speeches.');
    }
    this.snapshot();
    const on = cue.getAttribute('dual') !== 'true';
    for (const c of [cue, other]) { if (on) c.setAttribute('dual', 'true'); else c.removeAttribute('dual'); }
    this.afterChange();
  }

  insertNote(text) {
    const p = this.currentParagraph();
    if (!p) return;
    this.snapshot();
    const span = document.createElement('span');
    span.className = 'note';
    span.id = mintURI('');
    span.setAttribute('text', text);
    span.setAttribute('date', new Date().toLocaleString());
    span.contentEditable = 'false';
    span.title = text;
    const sel = window.getSelection();
    const r = sel.getRangeAt(0);
    r.collapse(false);
    r.insertNode(span);
    r.setStartAfter(span);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    this.afterChange();
  }

  updateNote(span, text) {
    this.snapshot();
    if (text == null) span.remove();
    else { span.setAttribute('text', text); span.title = text; }
    this.afterChange();
  }

  notes() {
    return [...this.page.querySelectorAll('span.note')].map((n) => ({ el: n, text: n.getAttribute('text') || '', date: n.getAttribute('date') || '' }));
  }

  currentScene() {
    let p = this.currentParagraph();
    while (p && p.className !== 'sceneheading') p = p.previousElementSibling;
    return p;
  }

  toggleOmit() {
    const h = this.currentScene();
    if (!h) return;
    this.snapshot();
    if (h.getAttribute('omit') === 'true') h.removeAttribute('omit'); else h.setAttribute('omit', 'true');
    this.afterChange();
  }

  /** Paragraphs from a heading up to (not including) the next heading. */
  sceneParagraphs(h) {
    const out = [h];
    for (let n = h.nextElementSibling; n && n.className !== 'sceneheading'; n = n.nextElementSibling) {
      if (n.tagName === 'P') out.push(n);
    }
    return out;
  }

  /** Move scene `from` to position `to` (indices into scenes()). */
  moveScene(from, to) {
    const heads = [...this.page.querySelectorAll(':scope > p.sceneheading')];
    if (from === to || !heads[from] || to < 0 || to >= heads.length) return;
    this.snapshot();
    const block = this.sceneParagraphs(heads[from]);
    const frag = document.createDocumentFragment();
    block.forEach((n) => frag.append(n));
    const rest = heads.filter((_, i) => i !== from);
    if (to >= rest.length) {
      const lastBlock = this.sceneParagraphs(rest[rest.length - 1]);
      lastBlock[lastBlock.length - 1].after(frag);
    } else rest[to].before(frag);
    this.afterChange();
  }

  /* ------------------------------------------------------------------ */
  /* Scene records in project.rdf (synopsis, card colour, breakdown)      */
  /* ------------------------------------------------------------------ */

  /** Bring the document's cx:scenes sequence in line with the script. */
  syncScenes() {
    const g = this.project.g;
    const CX = NS.CX;
    let seq = g.get(this.res, CX + 'scenes')?.v;
    if (!seq) { seq = g.makeSeq(); g.set(this.res, CX + 'scenes', rres(seq)); }
    const byId = new Map();
    for (const o of g.seq(seq)) {
      const id = g.str(o.v, CX + 'sceneid');
      if (id) byId.set(id, o.v);
    }
    const items = [];
    let n = 0;
    for (const h of this.page.querySelectorAll(':scope > p.sceneheading')) {
      if (!h.id) h.id = mintURI('');
      let r = byId.get(h.id);
      if (!r) {
        r = mint();
        g.add(r, NS.RDF + 'type', rres(CX + 'Scene'));
        g.set(r, CX + 'sceneid', lit(h.id));
      }
      n += 1;
      const title = h.textContent.trim().toUpperCase();
      if (g.str(r, NS.DC + 'title') !== title) g.set(r, NS.DC + 'title', lit(title));
      if (g.str(r, CX + 'ordinal') !== String(n)) g.set(r, CX + 'ordinal', lit(String(n)));
      items.push(rres(r));
    }
    const before = g.seq(seq).map((o) => o.v).join(' ');
    if (before !== items.map((o) => o.v).join(' ')) g.setSeq(seq, items);
    return items.map((o) => o.v);
  }

  sceneRecord(h) {
    const g = this.project.g;
    const seq = g.get(this.res, NS.CX + 'scenes')?.v;
    if (!seq) return null;
    return g.seq(seq).map((o) => o.v).find((r) => g.str(r, NS.CX + 'sceneid') === h.id) || null;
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

/** Paragraph text with <br> as newlines; notes and media markers dropped. */
export function paragraphText(p) {
  let out = '';
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) out += c.nodeValue;
      else if (c.nodeName === 'BR') out += '\n';
      else if (c.nodeType === 1 && !c.classList.contains('note') && !c.classList.contains('media')) walk(c);
    }
  };
  walk(p);
  return out.replace(/\n$/, '').replace(/ /g, ' ');
}

/**
 * Bold/italic/underline ranges of a paragraph, as offsets into
 * paragraphText(p): [{start, end, b, i, u}].
 */
export function formatRuns(p) {
  const runs = [];
  let pos = 0;
  const walk = (n, f) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        const len = c.nodeValue.length;
        if (len && (f.b || f.i || f.u)) runs.push({ start: pos, end: pos + len, ...f });
        pos += len;
      } else if (c.nodeName === 'BR') pos += 1;
      else if (c.nodeType === 1 && !c.classList.contains('note') && !c.classList.contains('media')) {
        const st = c.getAttribute('style') || '';
        walk(c, {
          b: f.b || c.nodeName === 'B' || c.nodeName === 'STRONG' || /font-weight:\s*(bold|[6-9]00)/.test(st),
          i: f.i || c.nodeName === 'I' || c.nodeName === 'EM' || /font-style:\s*italic/.test(st),
          u: f.u || c.nodeName === 'U' || /text-decoration[^;]*underline/.test(st),
        });
      }
    }
  };
  walk(p, { b: false, i: false, u: false });
  return runs;
}

/** 1 → A, 2 → B, … 26 → Z, 27 → AA */
function letterSuffix(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
