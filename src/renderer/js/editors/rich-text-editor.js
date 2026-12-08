/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Rich-text editor for Text/Novel and Outline documents. Files are HTML,
 * compatible with Celtx 2.x text (h1 + paragraphs) and outline (nested
 * <ul>) documents. Formatting is written as inline CSS, as the original
 * editor did.
 */
import { sanitizeInto, sanitizeHTML } from '../sanitize.js';

const FONTS = ['Default', 'Georgia', 'Times New Roman', 'Palatino', 'Helvetica', 'Arial', 'Verdana', 'Courier Prime', 'Courier New'];
const SIZES = [['1', '9pt'], ['2', '10pt'], ['3', '12pt'], ['4', '14pt'], ['5', '18pt'], ['6', '24pt'], ['7', '36pt']];
const BLOCKS = [['p', 'Paragraph'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['blockquote', 'Quote']];

export class RichTextEditor {
  constructor({ app, project, res, kind }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.kind = kind; // 'text' | 'outline'
    this.dirty = false;
    this.headHTML = '';

    this.el = document.createElement('div');
    this.el.className = `rich-desk kind-${kind}`;
    this.page = document.createElement('div');
    this.page.className = 'rich-page';
    this.page.contentEditable = 'true';
    this.page.spellcheck = true;
    this.el.append(this.page);

    this.page.addEventListener('input', () => this.changed());
    this.page.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.page.addEventListener('paste', (e) => this.onPaste(e));
    this.page.addEventListener('drop', (e) => e.preventDefault());
    this.page.addEventListener('click', (e) => {
      const note = e.target.closest?.('span.note');
      if (note) this.app.editNote?.(this, note);
      const a = e.target.closest?.('a[href]');
      if (a && (e.metaKey || e.ctrlKey)) { e.preventDefault(); window.cymrx.shell.openExternal(a.href); }
    });
    this._sel = () => this.app.onRichSelectionChanged?.(this);
    document.addEventListener('selectionchange', this._sel);
  }

  async load() {
    const file = this.project.localFile(this.res);
    let html = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    if (html == null) html = this.kind === 'outline' ? '<html><body><ul><li><br></li></ul></body></html>' : '<html><body><h1><br></h1></body></html>';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const head = document.createElement('head');
    for (const m of doc.head.querySelectorAll('meta[name], meta[http-equiv]')) head.append(m.cloneNode(true));
    this.headHTML = head.innerHTML;
    this.page.replaceChildren();
    sanitizeInto(doc.body, this.page, document);
    if (!this.page.firstChild) this.page.append(Object.assign(document.createElement(this.kind === 'outline' ? 'ul' : 'p'), { innerHTML: this.kind === 'outline' ? '<li><br></li>' : '<br>' }));
    document.execCommand('styleWithCSS', false, true);
    this.dirty = false;
  }

  serialize() {
    const clone = this.page.cloneNode(true);
    clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">\n<html>\n<head>\n'
      + `<title>${esc(this.project.docTitle(this.res))}</title>\n`
      + '<link href="chrome://celtx/content/editors/outliner.css" type="text/css" rel="stylesheet" id="outlinestyle">\n'
      + (this.headHTML.includes('Content-Type') ? '' : '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n')
      + `${this.headHTML}\n</head>\n<body>\n${clone.innerHTML}\n</body>\n</html>\n`;
  }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) {
      file = this.project.uniqueFileName(this.kind === 'outline' ? 'outline' : 'text', 'html');
      this.project.setLocalFile(this.res, file);
    }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  changed() {
    if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); }
    clearTimeout(this._statTimer);
    this._statTimer = setTimeout(() => this.app.renderStats?.(), 300);
  }

  /* ---- commands ---- */

  exec(cmd, value = null) {
    this.page.focus();
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(cmd, false, value);
    this.changed();
  }

  setBlock(tag) { this.exec('formatBlock', tag === 'p' ? 'P' : tag.toUpperCase()); }
  setFont(name) { this.exec('fontName', name === 'Default' ? 'inherit' : name); }
  setSize(n) { this.exec('fontSize', n); }
  setColour(c) { this.exec('foreColor', c); }

  onKeyDown(e) {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Tab' && !mod) {
      const li = this.closest('li');
      if (li || this.kind === 'outline') {
        e.preventDefault();
        this.exec(e.shiftKey ? 'outdent' : 'indent');
      } else {
        e.preventDefault();
        this.exec('insertText', '\t');
      }
      return;
    }
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); this.exec('bold'); }
      else if (k === 'i') { e.preventDefault(); this.exec('italic'); }
      else if (k === 'u') { e.preventDefault(); this.exec('underline'); }
    }
  }

  onPaste(e) {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    if (html) {
      const frag = sanitizeHTML(html);
      const box = document.createElement('div');
      box.append(frag);
      document.execCommand('insertHTML', false, box.innerHTML);
    } else {
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    }
    this.changed();
  }

  closest(sel) {
    const s = window.getSelection();
    if (!s.rangeCount) return null;
    let n = s.anchorNode;
    if (!n || !this.page.contains(n)) return null;
    if (n.nodeType === 3) n = n.parentNode;
    const el = n.closest(sel);
    return el && this.page.contains(el) ? el : null;
  }

  /** State for toolbar controls. */
  state() {
    const block = this.closest('h1,h2,h3,blockquote,p,li,div');
    return {
      block: block ? (block.tagName === 'LI' || block.tagName === 'DIV' ? 'p' : block.tagName.toLowerCase()) : 'p',
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
    };
  }

  insertNote(text) {
    const s = window.getSelection();
    if (!s.rangeCount || !this.page.contains(s.anchorNode)) return;
    const span = document.createElement('span');
    span.className = 'note';
    span.setAttribute('text', text);
    span.setAttribute('date', new Date().toLocaleString());
    span.contentEditable = 'false';
    span.title = text;
    const r = s.getRangeAt(0);
    r.collapse(false);
    r.insertNode(span);
    r.setStartAfter(span);
    s.removeAllRanges();
    s.addRange(r);
    this.changed();
  }

  updateNote(span, text) {
    if (text == null) span.remove();
    else { span.setAttribute('text', text); span.title = text; }
    this.changed();
  }

  undo() { document.execCommand('undo'); }
  redo() { document.execCommand('redo'); }
  focus() { this.page.focus(); }

  stats() {
    const text = this.page.innerText;
    return { words: (text.match(/\S+/g) || []).length, chars: text.replace(/\s/g, '').length };
  }

  find(term, { replace = null, all = false } = {}) {
    if (!term) return 0;
    if (replace != null && all) {
      const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      let count = 0;
      const w = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT);
      const nodes = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
      for (const n of nodes) {
        const v = n.nodeValue.replace(re, () => { count++; return replace; });
        if (v !== n.nodeValue) n.nodeValue = v;
      }
      if (count) this.changed();
      return count;
    }
    return window.find(term, false, false, true) ? 1 : 0;
  }

  /** HTML for printing (sanitized copy of the page). */
  printHTML() {
    const clone = this.page.cloneNode(true);
    clone.querySelectorAll('span.note, span.media').forEach((n) => n.remove());
    clone.removeAttribute('contenteditable');
    return clone;
  }

  destroy() { document.removeEventListener('selectionchange', this._sel); }

  /* ---- toolbar ---- */

  buildToolbar(bar, mk) {
    const sel = (opts, onChange, title) => {
      const s = document.createElement('select');
      s.title = title;
      for (const [v, l] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = l; s.append(o); }
      s.addEventListener('change', () => { onChange(s.value); });
      return s;
    };
    const block = sel(BLOCKS, (v) => this.setBlock(v), 'Paragraph style');
    block.id = 'rich-block';
    const font = sel(FONTS.map((f) => [f, f]), (v) => this.setFont(v), 'Font');
    const size = sel(SIZES, (v) => this.setSize(v), 'Size');
    size.value = '3';
    const colour = document.createElement('input');
    colour.type = 'color'; colour.title = 'Text colour'; colour.className = 'colour-input';
    colour.addEventListener('input', () => this.setColour(colour.value));
    const b = mk('B', () => this.exec('bold'), 'Bold (⌘B)'); b.className = 'fmt fmt-b';
    const i = mk('I', () => this.exec('italic'), 'Italic (⌘I)'); i.className = 'fmt fmt-i';
    const u = mk('U', () => this.exec('underline'), 'Underline (⌘U)'); u.className = 'fmt fmt-u';
    const group = (...els) => { const g = document.createElement('span'); g.className = 'btn-group'; g.append(...els); return g; };
    bar.append(block, font, size, group(b, i, u), colour,
      group(mk('•', () => this.exec('insertUnorderedList'), 'Bulleted list'), mk('1.', () => this.exec('insertOrderedList'), 'Numbered list')),
      group(mk('⇤', () => this.exec('outdent'), 'Outdent (⇧Tab)'), mk('⇥', () => this.exec('indent'), 'Indent (Tab)')),
      group(mk('⯇', () => this.exec('justifyLeft'), 'Align left'), mk('≡', () => this.exec('justifyCenter'), 'Centre'), mk('⯈', () => this.exec('justifyRight'), 'Align right')));
    // Keep editor selection when using toolbar buttons.
    bar.querySelectorAll('button').forEach((x) => x.addEventListener('mousedown', (e) => e.preventDefault()));
  }

  syncToolbar() {
    const st = this.state();
    const block = document.getElementById('rich-block');
    if (block) block.value = st.block;
    document.querySelector('#editor-toolbar .fmt-b')?.classList.toggle('on', st.bold);
    document.querySelector('#editor-toolbar .fmt-i')?.classList.toggle('on', st.italic);
    document.querySelector('#editor-toolbar .fmt-u')?.classList.toggle('on', st.underline);
  }
}

/** Card view for outlines: each top-level list item is a card. */
export class OutlineCards {
  constructor(editor) {
    this.editor = editor;
    this.el = document.createElement('div');
    this.el.className = 'cards-view';
  }

  topItems() {
    const list = this.editor.page.querySelector(':scope > ul, :scope > ol');
    return list ? [...list.children].filter((n) => n.tagName === 'LI') : [];
  }

  render() {
    const items = this.topItems();
    if (!items.length) {
      this.el.innerHTML = '<p class="cards-empty">Cards show the top-level items of the outline. Start a bulleted list to create cards.</p>';
      return;
    }
    this.el.replaceChildren(...items.map((li, i) => {
      const card = document.createElement('article');
      card.className = 'scene-card outline-card';
      card.draggable = true;
      card.dataset.index = i;
      const head = document.createElement('header');
      const num = document.createElement('span'); num.className = 'num'; num.textContent = String(i + 1);
      const title = document.createElement('span'); title.className = 'title';
      const firstLine = [...li.childNodes].filter((n) => !(n.nodeType === 1 && /^(UL|OL)$/.test(n.tagName))).map((n) => n.textContent).join('').trim();
      title.textContent = firstLine || '(empty)';
      head.append(num, title);
      const body = document.createElement('div');
      body.className = 'outline-card-body';
      const sub = li.querySelector(':scope > ul, :scope > ol');
      if (sub) body.append(sub.cloneNode(true));
      card.append(head, body);
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-cymrx-outline', String(i)); card.classList.add('dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
      card.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-cymrx-outline')) { e.preventDefault(); card.classList.add('drop-target'); } });
      card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        card.classList.remove('drop-target');
        const from = Number(e.dataTransfer.getData('text/x-cymrx-outline'));
        this.move(from, i);
      });
      card.addEventListener('dblclick', () => this.editor.app.showRichView(this.editor, li));
      return card;
    }));
  }

  move(from, to) {
    const items = this.topItems();
    if (from === to || !items[from] || !items[to]) return;
    if (from < to) items[to].after(items[from]); else items[to].before(items[from]);
    this.editor.changed();
    this.render();
  }
}
