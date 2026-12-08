/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Cymrx renderer: project window controller.
 */
import { Project, DOCTYPES, DOCTYPE_BY_ID } from './project.js';
import { MODES, DOCTYPE_MODE, elementLabel } from './formats.js';
import { ScriptEditor, REVISION_COLOURS, paragraphText, formatRuns } from './editors/script-editor.js';
import { ScriptCards } from './editors/script-cards.js';
import { scriptReport, renderReport, renderShotList, formatEighths as formatEighthsShort } from './editors/script-report.js';
import { ScriptSidebar } from './editors/script-sidebar.js';
import { renderPrint } from './print.js';
import { RichTextEditor, OutlineCards } from './editors/rich-text-editor.js';
import { CharacterOutlineEditor, BookmarkEditor, ExternalFileEditor, isWebURL } from './editors/item-editors.js';
import { NS, lit } from './rdf.js';
import { initI18n, t, translateDOM, LOCALES } from './i18n.js';
import { Catalog, DEPARTMENTS, DEPT_BY_CLASS, DEPT_BY_ID, ITEM_DOCTYPES } from './catalog.js';
import { CatalogEditor, ItemDocumentEditor } from './editors/catalog-editor.js';
import { StoryboardEditor } from './editors/storyboard-editor.js';
import { ShotSetupEditor } from './editors/shot-setup-editor.js';
import { StripboardEditor } from './editors/stripboard-editor.js';
import { CalendarEditor } from './editors/calendar-editor.js';
import { parseHeading } from './editors/script-report.js';
import { ScriptBreakdown, tagSelection, removeTag, untagItem, autoBreakdown, renderBreakdownSheets, tagStyles } from './editors/script-breakdown.js';
import { PAPER } from './pagination.js';
import { parseFountain, toFountain } from './importer.js';
import { parseFDX, toFDX } from './fdx.js';

const api = window.cymrx;
const $ = (sel) => document.querySelector(sel);
const parseXML = (t) => new DOMParser().parseFromString(t, 'application/xml');

/** Labels for entities used by template/sample project.rdf files. */
const ENTITIES = {
  'project.film.label': 'Film Project', 'project.theatre.label': 'Theatre Project',
  'project.av.label': 'Audio-Visual Project', 'project.audio.label': 'Audio Play Project',
  'project.storyboard.label': 'Storyboard Project', 'project.comic.label': 'Comic Book Project',
  'project.text.label': 'Novel Project', 'filmScript.label': 'Screenplay', 'stageplay.label': 'Stage Play',
  'avScript.label': 'A/V Script', 'audioplay.label': 'Audio Play', 'comicBook.label': 'Comic Book',
  'storyboard.label': 'Storyboard', 'shotSetup.label': 'Shot Setup', 'novel.label': 'Text',
  'outline.label': 'Outline', 'masterCatalog.label': 'Master Catalog', 'catalog.label': 'Catalog',
  'schedule.label': 'Schedule', 'calendar.label': 'Calendar', 'charOutline.label': 'Character Outline',
};

const GLYPH = {
  folder: '▸', ScriptDocument: '✎', TheatreDocument: '✎', AVDocument: '✎', RadioDocument: '✎',
  ComicDocument: '✎', TextDocument: '¶', OutlineDocument: '≡', CharacterOutlineDocument: '☺',
  StoryboardDocument2: '▦', SingleShotDocument: '◩', ScheduleDocument: '▤', CalendarDocument: '▦',
  ScriptReportDocument: '▧', CatalogDocument: '☰', BookmarkDocument: '↗', ExternalDocument: '⎘',
};

/** New-project templates, built programmatically. */
const TEMPLATES = [
  { id: 'film', name: 'Film', desc: 'Screenplay', glyph: '🎬', docs: [['ScriptDocument', 'Screenplay']] },
  { id: 'theatre', name: 'Theatre', desc: 'Stage play', glyph: '🎭', docs: [['TheatreDocument', 'Stage Play']] },
  { id: 'av', name: 'Audio-Visual', desc: 'Documentary, commercials', glyph: '📺', docs: [['AVDocument', 'A/V Script']] },
  { id: 'radio', name: 'Audio Play', desc: 'Radio drama, podcast', glyph: '🎙', docs: [['RadioDocument', 'Audio Play']] },
  { id: 'comic', name: 'Comic Book', desc: 'Pages and panels', glyph: '💬', docs: [['ComicDocument', 'Comic Book']] },
  { id: 'storyboard', name: 'Storyboard', desc: 'Visual sequences', glyph: '▦', docs: [['StoryboardDocument2', 'Storyboard']] },
  { id: 'text', name: 'Novel', desc: 'Prose writing', glyph: '📖', docs: [['TextDocument', 'Manuscript']] },
];

/** Library label for a Celtx 2.x item document type. */
function itemDocLabel(type) {
  const t = ITEM_DOCTYPES[type];
  if (!t) return null;
  if (t === 'Cast') return 'Character';
  if (t === 'SceneDetails') return 'Scene Details';
  return DEPT_BY_ID[t]?.label || t;
}

class App {
  constructor() {
    this.project = null;
    this.editors = new Map(); // res -> {editor, host, tab}
    this.active = null;
    this.selected = null;
    document.body.classList.toggle('not-mac', api.platform !== 'darwin');
    const st = document.createElement('style');
    st.textContent = tagStyles();
    document.head.append(st);
    this.bind();
  }

  /* ------------------------------------------------------------------ */
  /* Startup                                                              */
  /* ------------------------------------------------------------------ */

  async start() {
    this.prefs = await api.prefs.get();
    await initI18n(this.prefs.locale);
    translateDOM();
    this.applyPrefs(this.prefs);
    api.prefs.onChange(async (p) => {
      const relang = p.locale !== this.prefs.locale;
      this.prefs = p;
      this.applyPrefs(p);
      if (relang) this.toast('Language changed — new windows and reopened documents use it.', 4000);
    });
    const open = new URLSearchParams(location.search).get('open');
    this.renderTemplates($('#template-grid'), (t) => this.newProject(t));
    if (open) await this.openProject(open);
    else this.showStart(true);
  }

  showStart(show) {
    $('#start-screen').hidden = !show;
    if (show) this.renderUserTemplates();
  }

  async renderUserTemplates() {
    const names = await api.templates.list();
    $('#user-templates-wrap').hidden = !names.length;
    $('#user-templates').replaceChildren(...names.map((name) => {
      const b = document.createElement('div');
      b.className = 'template user-template';
      b.tabIndex = 0;
      b.innerHTML = '<span class="t-glyph">★</span><span class="t-name"></span><span class="t-desc">Your template</span><button class="icon t-del" title="Delete template">×</button>';
      b.querySelector('.t-name').textContent = name;
      b.addEventListener('click', (e) => { if (!e.target.closest('.t-del')) this.newProjectFromTemplate(name); });
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.newProjectFromTemplate(name); });
      b.querySelector('.t-del').addEventListener('click', async () => {
        const r = await api.dialogs.confirm({ type: 'warning', message: `Delete the template “${name}”?`, detail: 'Projects started from it are not affected.', buttons: ['Delete', 'Cancel'] });
        if (r === 0) { await api.templates.remove(name); this.renderUserTemplates(); }
      });
      return b;
    }));
  }

  async saveAsTemplate() {
    const p = this.project;
    if (!p) return;
    const name = await this.prompt('Save Project as Template', 'Template name', p.title);
    if (!name) return;
    const existing = await api.templates.list();
    if (existing.includes(name)) {
      const r = await api.dialogs.confirm({ message: `Replace the template “${name}”?`, buttons: ['Replace', 'Cancel'] });
      if (r !== 0) return;
    }
    // Write current editor contents into the working copy, without marking anything saved.
    for (const { editor } of this.editors.values()) if (editor.dirty && editor.save) { await editor.save(); p.dirty = true; }
    await api.project.writeText(p.workdir, 'project.rdf', p.serialize());
    const saved = await api.templates.save(p.workdir, name);
    this.renderTitle();
    this.toast(`Saved template “${saved}”`);
  }

  async newProjectFromTemplate(name) {
    if (this.project && !(await this.confirmDiscard())) return;
    try {
      const r = await api.templates.open(name);
      const p = Project.parse(r.projectRdf, parseXML, { workdir: r.workdir, path: null }, ENTITIES);
      p.g.remove(p.res, NS.CX + 'template');
      this.closeProject();
      this.setProject(p);
      p.dirty = true;
      this.renderTitle();
      const first = p.scripts()[0] || p.tree().find((n) => !n.folder && n.res !== p.masterCatalog)?.res;
      if (first) await this.openDocument(first);
    } catch (e) {
      await api.dialogs.confirm({ type: 'error', message: 'Could not open the template.', detail: String(e.message || e), buttons: ['OK'], cancelId: 0 });
    }
  }

  /** Paper for non-script PDFs (scripts use their own page setup). */
  paperSize() { return this.prefs?.defaultPaper === 'A4' ? 'A4' : 'Letter'; }

  applyPrefs(p) {
    document.documentElement.style.setProperty('--script-font', `"${p.scriptFont}", "Courier Prime", "Courier New", Courier, monospace`);
    clearInterval(this._autosave);
    this._lastBackup = Date.now();
    if (p.autosaveMinutes > 0) {
      this._autosave = setInterval(() => this.autosave(p.autosaveMinutes), 30 * 1000);
    }
  }

  /** Write a backup copy of the working project; the user's file is untouched. */
  async autosave(minutes) {
    if (!this.project || !this.isDirty() || this._backingUp) return;
    if (Date.now() - this._lastBackup < minutes * 60 * 1000) return;
    this._backingUp = true;
    try {
      for (const { editor } of this.editors.values()) if (editor.dirty && editor.save) { await editor.save(); this.project.dirty = true; }
      await api.project.writeText(this.project.workdir, 'project.rdf', this.project.serialize());
      await api.backup(this.project.workdir, this.project.title);
      this._lastBackup = Date.now();
    } catch (e) {
      console.warn('autosave failed', e);
    } finally {
      this._backingUp = false;
      this.renderTitle();
    }
  }

  async preferencesDialog() {
    const p = this.prefs;
    const names = new Intl.DisplayNames([this.prefs.locale || 'en'], { type: 'language' });
    const langLabel = (l) => { try { return `${names.of(l)} (${l})`; } catch { return l; } };
    const langs = ['auto', ...LOCALES];
    const langLabels = langs.map((l) => (l === 'auto' ? `System (${p.systemLocale})` : langLabel(l)));
    const v = await this.formDialog(t('ui.preferences'), [
      ['language', 'Language', langLabels[Math.max(0, langs.indexOf(p.language))], langLabels],
      ['theme', 'Appearance', p.theme, ['system', 'light', 'dark']],
      ['scriptFont', 'Script font', p.scriptFont, ['Courier Prime', 'Courier New', 'Courier', 'Menlo']],
      ['defaultPaper', 'Paper size (new scripts and reports)', p.defaultPaper, ['USLetter', 'A4']],
      ['autosaveMinutes', 'Autosave backup every', String(p.autosaveMinutes), ['0', '1', '2', '5', '10', '15', '30']],
      ['spellcheck', 'Check spelling', p.spellcheck ? 'yes' : 'no', ['yes', 'no']],
      ['showTags', 'Show breakdown tags', p.showTags ? 'yes' : 'no', ['no', 'yes']],
    ]);
    if (!v) return;
    this.prefs = await api.prefs.set({
      language: langs[langLabels.indexOf(v.language)] || 'auto',
      theme: v.theme, scriptFont: v.scriptFont, defaultPaper: v.defaultPaper,
      autosaveMinutes: Number(v.autosaveMinutes), spellcheck: v.spellcheck === 'yes', showTags: v.showTags === 'yes',
    });
    this.applyPrefs(this.prefs);
  }

  renderTemplates(grid, onPick) {
    grid.replaceChildren(...TEMPLATES.map((t) => {
      const b = document.createElement('button');
      b.className = 'template';
      b.innerHTML = '<span class="t-glyph"></span><span class="t-name"></span><span class="t-desc"></span>';
      b.querySelector('.t-glyph').textContent = t.glyph;
      b.querySelector('.t-name').textContent = t.name;
      b.querySelector('.t-desc').textContent = t.desc;
      b.addEventListener('click', () => onPick(t));
      return b;
    }));
  }

  bind() {
    api.onMenu((cmd, ...args) => this.command(cmd, ...args));
    api.onRequestClose(() => this.confirmDiscard());
    $('#btn-save').addEventListener('click', () => this.save());
    $('#btn-add-doc').addEventListener('click', () => this.addDocumentDialog());
    $('#btn-add-folder').addEventListener('click', () => this.addFolder());
    $('#btn-delete-doc').addEventListener('click', () => this.deleteSelected());
    $('#start-open').addEventListener('click', () => this.openDialog());
    $('#project-title').addEventListener('dblclick', () => this.renameProject());
    const tree = $('#tree');
    const lib = $('#library');
    lib.addEventListener('dragover', (e) => {
      if (this.project && e.dataTransfer.types.includes('Files')) { e.preventDefault(); lib.classList.add('file-drop'); }
    });
    lib.addEventListener('dragleave', (e) => { if (!lib.contains(e.relatedTarget)) lib.classList.remove('file-drop'); });
    lib.addEventListener('drop', async (e) => {
      lib.classList.remove('file-drop');
      if (!this.project || !e.dataTransfer.files.length) return;
      e.preventDefault();
      for (const f of e.dataTransfer.files) {
        const path = api.pathForFile(f);
        if (path) await this.addFile(path, f.name);
      }
    });
    tree.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.selected) { e.preventDefault(); this.renameItem(this.selected); }
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.selected) { e.preventDefault(); this.deleteSelected(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...tree.querySelectorAll('li')];
        const i = items.findIndex((li) => li.dataset.res === this.selected);
        const n = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (n) this.select(n.dataset.res);
      }
    });
  }

  async command(cmd, ...args) {
    const ed = this.active?.editor;
    switch (cmd) {
      case 'new-project': return this.newProjectFromMenu();
      case 'open-project': return this.openDialog();
      case 'save': return this.save();
      case 'save-as': return this.save(true);
      case 'save-template': return this.saveAsTemplate();
      case 'add-document': return this.addDocumentDialog();
      case 'add-folder': return this.addFolder();
      case 'close-tab': return this.active && this.closeTab(this.active.res);
      case 'undo': return ed?.undo ? ed.undo() : document.execCommand('undo');

      case 'redo': return ed?.redo ? ed.redo() : document.execCommand('redo');
      case 'format': return ed instanceof ScriptEditor && ed.setFormatByIndex(args[0]);
      case 'scene-numbers': return ed instanceof ScriptEditor && this.sceneNumbersDialog(ed);
      case 'title-page': return ed instanceof ScriptEditor && this.titlePageDialog(ed);
      case 'print': return this.exportPDF();
      case 'bold': case 'italic': case 'underline':
        if (ed instanceof ScriptEditor) return ed.toggleInline(cmd);
        if (ed instanceof RichTextEditor) return ed.exec(cmd);
        return;
      case 'uppercase': case 'lowercase': return ed instanceof ScriptEditor && ed.changeCase(cmd === 'uppercase');
      case 'page-setup': return ed instanceof ScriptEditor && this.pageSetupDialog(ed);
      case 'dual': return ed instanceof ScriptEditor && ed.toggleDual();
      case 'note': return (ed instanceof ScriptEditor || ed instanceof RichTextEditor) && this.insertNoteDialog(ed);
      case 'omit': return ed instanceof ScriptEditor && ed.toggleOmit();
      case 'lock': return ed instanceof ScriptEditor && (ed.setLocked(!ed.isLocked), this.renderToolbar());
      case 'lock-pages':
        if (!(ed instanceof ScriptEditor)) return;
        if (ed.pagesLocked) { ed.unlockPages(); return this.toast('Pages unlocked — pagination flows freely again.'); }
        return this.toast(`Locked ${ed.lockPages()} pages. New material will go on A-pages.`, 3000);
      case 'revision-create': return ed instanceof ScriptEditor && this.createRevisionDialog(ed);
      case 'revision-marks': return ed instanceof ScriptEditor && ed.setRevisionMarksVisible(!!args[0]);
      case 'revision-clear': return ed instanceof ScriptEditor && this.clearRevisionMarks(ed);
      case 'revision-mode': return ed instanceof ScriptEditor && this.createRevisionDialog(ed);
      case 'revision-manage': return ed instanceof ScriptEditor && this.manageRevisionsDialog(ed);
      case 'cards':
        if (ed instanceof RichTextEditor && ed.kind === 'outline') return this.active.view === 'cards' ? this.showRichView(ed) : this.showOutlineCards(ed);
        return ed instanceof ScriptEditor && this.toggleCards(ed);
      case 'add-file': return this.addFile();
      case 'tag': return ed instanceof ScriptEditor && this.tagDialog(ed);
      case 'show-tags': if (ed instanceof ScriptEditor) { ed.page.classList.toggle('show-tags'); this.renderToolbar(); } return;
      case 'auto-breakdown': return ed instanceof ScriptEditor && this.runAutoBreakdown(ed);
      case 'breakdown': return ed instanceof ScriptEditor && (this.active.view === 'breakdown' ? this.showScriptView(ed) : this.showBreakdown(ed));
      case 'breakdown-sheets': return ed instanceof ScriptEditor && this.exportBreakdownSheets(ed);
      case 'catalog': return this.project && this.openDocument(this.project.masterCatalog);
      case 'play': return ed instanceof StoryboardEditor ? ed.play() : this.toast('Open a storyboard to play it.');
      case 'report': return ed instanceof ScriptEditor && this.showReport(ed);
      case 'import': return this.importScript();
      case 'export': return this.exportScript();
      case 'find': return this.findDialog();
      case 'toggle-library': return document.body.classList.toggle('hide-library');
      case 'toggle-sidebar': return ed instanceof ScriptEditor && this.toggleSidebar(ed);
      case 'print-preview': return this.printPreview();
      case 'preferences': return this.preferencesDialog();
      case 'about': return api.dialogs.confirm({ type: 'info', message: 'Cymrx', detail: 'A screenwriting and pre-production suite.\n\nDerived from the Celtx 2.9.7 source code, used under the Mozilla Public License 2.0. Cymrx is not affiliated with Celtx Inc.\nTranslations from the Celtx 2.9.7 locales (MPL 2.0).', buttons: ['OK'], cancelId: 0 });
      default: return this.toast(`“${cmd}” is not available yet.`);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Projects                                                             */
  /* ------------------------------------------------------------------ */

  async newProjectFromMenu() {
    if (this.project && !(await this.confirmDiscard())) return;
    this.closeProject();
    this.showStart(true);
  }

  async newProject(t) {
    const workdir = await api.project.createWorkdir();
    const p = Project.createEmpty({ workdir, path: null }, `Untitled ${t.name} Project`);
    for (const [type, title] of t.docs) p.addDocument(type, title);
    p.dirty = false;
    this.setProject(p);
    const first = p.tree().find((n) => n.res !== p.masterCatalog);
    if (first) this.openDocument(first.res);
  }

  async openDialog() {
    if (this.project && !(await this.confirmDiscard())) return;
    const file = await api.dialogs.openProject();
    if (file) await this.openProject(file);
  }

  async openProject(file) {
    try {
      const r = await api.project.open(file);
      const p = Project.parse(r.projectRdf, parseXML, { workdir: r.workdir, path: file }, ENTITIES);
      p.dirty = false;
      this.closeProject();
      this.setProject(p);
      const firstScript = p.scripts()[0] || p.tree().find((n) => !n.folder && n.res !== p.masterCatalog)?.res;
      if (firstScript) this.openDocument(firstScript);
    } catch (e) {
      console.error(e);
      await api.dialogs.confirm({ type: 'error', message: 'Could not open the project.', detail: String(e.message || e), buttons: ['OK'], cancelId: 0 });
      if (!this.project) this.showStart(true);
    }
  }

  setProject(p) {
    this.project = p;
    p.onChange(() => { this.renderTree(); this.renderTitle(); });
    this.showStart(false);
    this.renderTree();
    this.renderTitle();
  }

  closeProject() {
    for (const res of [...this.editors.keys()]) this.closeTab(res, true);
    this.project = null;
    this.selected = null;
    $('#tree').replaceChildren();
    $('#scene-nav').replaceChildren();
    this.renderTitle();
  }

  isDirty() {
    if (!this.project) return false;
    return this.project.dirty || [...this.editors.values()].some((e) => e.editor.dirty);
  }

  async confirmDiscard() {
    if (!this.isDirty()) return true;
    const r = await api.dialogs.confirm({
      message: `Save changes to “${this.project.title}”?`,
      detail: 'Your changes will be lost if you don’t save them.',
      buttons: ['Save', 'Don’t Save', 'Cancel'], cancelId: 2,
    });
    if (r === 2) return false;
    if (r === 0) return this.save();
    return true;
  }

  async save(saveAs = false) {
    const p = this.project;
    if (!p) return false;
    let file = p.path;
    if (!file || saveAs) {
      file = await api.dialogs.saveProject(`${p.title}.celtx`);
      if (!file) return false;
    }
    try {
      await this.pruneDeadTags();
      for (const { editor } of this.editors.values()) if (editor.dirty && editor.save) await editor.save();
      await api.project.writeText(p.workdir, 'project.rdf', p.serialize());
      await api.project.save(p.workdir, file);
      p.path = file;
      p.dirty = false;
      for (const e of this.editors.values()) e.tab.classList.remove('dirty');
      this.renderTitle();
      this.toast(t('ui.saved'));
      return true;
    } catch (e) {
      console.error(e);
      await api.dialogs.confirm({ type: 'error', message: 'The project could not be saved.', detail: String(e.message || e), buttons: ['OK'], cancelId: 0 });
      return false;
    }
  }

  renderTitle() {
    const t = $('#project-title');
    t.textContent = this.project ? this.project.title : '';
    t.classList.toggle('dirty', this.isDirty());
    document.title = this.project ? `${this.project.title} — Cymrx` : 'Cymrx';
  }

  async renameProject() {
    if (!this.project) return;
    const v = await this.prompt('Rename Project', 'Title', this.project.title);
    if (v) this.project.title = v;
  }

  /* ------------------------------------------------------------------ */
  /* Library tree                                                         */
  /* ------------------------------------------------------------------ */

  renderTree() {
    const p = this.project;
    const ul = $('#tree');
    if (!p) { ul.replaceChildren(); return; }
    ul.replaceChildren(...p.tree().map((n) => {
      const li = document.createElement('li');
      li.dataset.res = n.res;
      li.style.paddingLeft = `${8 + n.depth * 16}px`;
      li.draggable = n.res !== p.masterCatalog;
      const type = n.folder ? 'folder' : p.doctype(n.res);
      li.innerHTML = '<span class="glyph"></span><span class="name"></span>';
      li.querySelector('.glyph').textContent = GLYPH[type] || (ITEM_DOCTYPES[type] ? (type === 'CharacterDocument' ? '☺' : '◆') : '•');
      li.querySelector('.name').textContent = p.docTitle(n.res);
      li.title = n.folder ? 'Folder' : (DOCTYPE_BY_ID[type]?.title || itemDocLabel(type) || type);
      if (n.res === this.selected) li.classList.add('selected');
      li.addEventListener('click', () => this.select(n.res));
      li.addEventListener('dblclick', () => (n.folder ? this.renameItem(n.res) : this.openDocument(n.res)));
      this.bindDrag(li, n);
      return li;
    }));
  }

  bindDrag(li, n) {
    const p = this.project;
    li.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-cymrx-res', n.res); e.dataTransfer.effectAllowed = 'move'; });
    li.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/x-cymrx-res')) return;
      e.preventDefault();
      const into = n.folder && e.offsetY > li.offsetHeight * 0.3;
      li.classList.toggle('drop-into', into);
      li.classList.toggle('drop-before', !into);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-into', 'drop-before'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      const into = li.classList.contains('drop-into');
      li.classList.remove('drop-into', 'drop-before');
      const src = e.dataTransfer.getData('text/x-cymrx-res');
      if (!src || src === n.res) return;
      if (into) p.move(src, n.res, -1);
      else {
        const siblings = p.children(n.parent).filter((x) => x !== src);
        p.move(src, n.parent, Math.max(1, siblings.indexOf(n.res)));
      }
    });
  }

  select(res) {
    this.selected = res;
    for (const li of $('#tree').children) li.classList.toggle('selected', li.dataset.res === res);
  }

  async renameItem(res) {
    const v = await this.prompt('Rename', 'Title', this.project.docTitle(res));
    if (v) {
      this.renameDocument(res, v);
      const e = this.editors.get(res);
      if (e) { e.editor.renderTitlePage?.(); e.editor.markDirty?.(); }
    }
  }

  targetFolder() {
    const p = this.project;
    if (this.selected && p.isFolder(this.selected)) return this.selected;
    if (this.selected) return p.parentOf(this.selected) || p.root;
    return p.root;
  }

  async addFolder() {
    if (!this.project) return;
    const v = await this.prompt('Add Folder', 'Name', 'New Folder');
    if (v) this.select(this.project.addFolder(v, this.targetFolder()));
  }

  async addDocumentDialog() {
    if (!this.project) return;
    const dlg = $('#dlg-add');
    const grid = $('#add-grid');
    let chosen = DOCTYPES[0];
    const types = DOCTYPES.filter((d) => !['ScriptReportDocument', 'CatalogDocument'].includes(d.id));
    grid.replaceChildren(...types.map((d, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'template' + (i === 0 ? ' selected' : '');
      b.innerHTML = '<span class="t-glyph"></span><span class="t-name"></span><span class="t-desc"></span>';
      b.querySelector('.t-glyph').textContent = GLYPH[d.id] || '•';
      b.querySelector('.t-name').textContent = d.title;
      b.querySelector('.t-desc').textContent = d.group;
      b.addEventListener('click', () => {
        chosen = d;
        grid.querySelectorAll('.template').forEach((x) => x.classList.toggle('selected', x === b));
        $('#add-title').value = d.title;
      });
      return b;
    }));
    $('#add-title').value = chosen.title;
    dlg.showModal();
    const result = await new Promise((r) => dlg.addEventListener('close', () => r(dlg.returnValue), { once: true }));
    const title = $('#add-title').value.trim();
    if (result !== 'ok' || !title) return;
    if (chosen.id === 'ExternalDocument') return this.addFile(null, title);
    let url = null;
    if (chosen.id === 'BookmarkDocument') {
      url = await this.prompt('Add Bookmark', 'Address', 'https://');
      if (!url) return;
      if (!/^[a-z]+:/i.test(url)) url = 'https://' + url;
      if (!isWebURL(url)) return this.toast('Only http:// and https:// addresses can be bookmarked.');
    }
    const res = this.project.addDocument(chosen.id, title, this.targetFolder());
    if (url) this.project.g.set(res, NS.DC + 'source', lit(url));
    this.select(res);
    this.openDocument(res);
  }

  /** Attach a file to the project (from a path, or ask for one). */
  async addFile(srcPath, title) {
    const p = this.project;
    if (!p) return;
    const src = srcPath || await api.dialogs.openFile([]);
    if (!src) return;
    const name = await api.project.importFile(p.workdir, src);
    const res = p.addDocument('ExternalDocument', title || src.split(/[\\/]/).pop(), this.targetFolder());
    p.setLocalFile(res, name);
    this.select(res);
    this.openDocument(res);
  }

  renameDocument(res, title) {
    this.project.setDocTitle(res, title);
    const e = this.editors.get(res);
    if (e) e.tab.querySelector('.label').textContent = title;
  }

  async deleteSelected() {
    const p = this.project;
    const res = this.selected;
    if (!p || !res) return;
    if (res === p.masterCatalog) return this.toast('The master catalog cannot be deleted.');
    const r = await api.dialogs.confirm({
      type: 'warning', message: `Delete “${p.docTitle(res)}”?`,
      detail: p.isFolder(res) ? 'The folder and everything in it will be removed from the project.' : 'This item will be removed from the project.',
      buttons: ['Delete', 'Cancel'],
    });
    if (r !== 0) return;
    const doomed = [res, ...(p.isFolder(res) ? p.tree().filter((n) => this.isInside(n.res, res)).map((n) => n.res) : [])];
    for (const d of doomed) if (this.editors.has(d)) this.closeTab(d, true);
    const files = p.remove(res);
    for (const f of files) await api.project.removeFile(p.workdir, f);
    this.selected = null;
  }

  isInside(r, folder) {
    const p = this.project;
    let x = p.parentOf(r);
    while (x) { if (x === folder) return true; x = p.parentOf(x); }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Tabs and editors                                                     */
  /* ------------------------------------------------------------------ */

  async openDocument(res) {
    const p = this.project;
    if (this.editors.has(res)) return this.activate(res);
    if (p.isFolder(res)) return;
    const type = p.doctype(res);
    let editor;
    const args = { app: this, project: p, res };
    if (DOCTYPE_MODE[type]) editor = new ScriptEditor({ ...args, mode: DOCTYPE_MODE[type] });
    else if (type === 'TextDocument') editor = new RichTextEditor({ ...args, kind: 'text' });
    else if (type === 'OutlineDocument') editor = new RichTextEditor({ ...args, kind: 'outline' });
    else if (type === 'CharacterOutlineDocument') editor = new CharacterOutlineEditor(args);
    else if (type === 'BookmarkDocument') editor = new BookmarkEditor(args);
    else if (type === 'ExternalDocument') editor = new ExternalFileEditor(args);
    else if (type === 'CatalogDocument') editor = new CatalogEditor(args);
    else if (ITEM_DOCTYPES[type]) editor = new ItemDocumentEditor(args);
    else if (type === 'StoryboardDocument2') editor = new StoryboardEditor(args);
    else if (type === 'SingleShotDocument') editor = new ShotSetupEditor(args);
    else if (type === 'ScheduleDocument') editor = new StripboardEditor(args);
    else if (type === 'CalendarDocument') editor = new CalendarEditor(args);
    else editor = new PlaceholderEditor(p, res, type);

    const host = document.createElement('div');
    host.className = 'editor-host';
    host.append(editor.el);
    $('#editors').append(host);

    const tab = document.createElement('div');
    tab.className = 'tab';
    tab.setAttribute('role', 'tab');
    tab.innerHTML = '<span class="label"></span><button class="close" title="Close">×</button>';
    tab.querySelector('.label').textContent = p.docTitle(res);
    tab.addEventListener('mousedown', (e) => { if (!e.target.closest('.close')) this.activate(res); });
    tab.querySelector('.close').addEventListener('click', () => this.closeTab(res));
    $('#tabs').append(tab);

    this.editors.set(res, { res, editor, host, tab, view: 'script', cards: null });
    try {
      await editor.load();
    } catch (e) {
      console.error(e);
      this.toast(`Could not load “${p.docTitle(res)}”: ${e.message}`, 5000);
    }
    this.activate(res);
  }

  activate(res) {
    const entry = this.editors.get(res);
    if (!entry) return;
    for (const e of this.editors.values()) {
      e.host.hidden = e !== entry;
      e.tab.classList.toggle('active', e === entry);
      if (e.sidebar) e.sidebar.el.hidden = e !== entry || !e.host.classList.contains('with-sidebar');
    }
    this.active = entry;
    this.select(res);
    this.renderToolbar();
    this.renderSceneNav();
    if (entry.view === 'cards') entry.cards?.render();
    else if (entry.view === 'breakdown') entry.breakdown?.render();
    else if (entry.editor instanceof RichTextEditor) requestAnimationFrame(() => entry.editor.focus());
    else requestAnimationFrame(() => { entry.editor.focus?.(); entry.editor.paginate?.(); });
  }

  async closeTab(res, force = false) {
    const entry = this.editors.get(res);
    if (!entry) return;
    if (!force && entry.editor.dirty && entry.editor.save) {
      // Keep unsaved edits in the working copy; the project save writes them.
      await entry.editor.save();
      this.project.dirty = true;
      this.renderTitle();
    }
    entry.editor.destroy?.();
    entry.sidebar?.el.remove();
    entry.host.remove();
    entry.tab.remove();
    this.editors.delete(res);
    if (this.active === entry) {
      this.active = null;
      const next = [...this.editors.keys()].pop();
      if (next) this.activate(next);
      else { this.renderToolbar(); this.renderSceneNav(); }
    }
  }

  /* Editor callbacks */
  onEditorDirty(editor) {
    for (const e of this.editors.values()) if (e.editor === editor) e.tab.classList.add('dirty');
    this.renderTitle();
  }

  onScriptStructureChanged(editor) {
    if (this.active?.editor === editor) { this.renderSceneNav(); this.renderStats(); }
  }

  onElementChanged(editor, cls) {
    if (this.active?.editor !== editor) return;
    if (this.active.sidebar && !this.active.sidebar.el.hidden) this.active.sidebar.update();
    const sel = $('#element-select');
    if (sel && cls) sel.value = cls;
    const p = editor.currentParagraph?.();
    let heading = p;
    while (heading && !heading.classList?.contains('sceneheading')) heading = heading.previousElementSibling;
    for (const li of $('#scene-nav').children) li.classList.toggle('current', li._el === heading);
  }

  renderToolbar() {
    const bar = $('#editor-toolbar');
    bar.replaceChildren();
    const entry = this.active;
    const ed = entry?.editor;
    if (ed instanceof RichTextEditor) return this.renderRichToolbar(bar, entry);
    if (ed instanceof StoryboardEditor || ed instanceof ShotSetupEditor) return this.renderVisualToolbar(bar, ed);
    if (ed instanceof StripboardEditor || ed instanceof CalendarEditor) return this.renderScheduleToolbar(bar, ed);
    if (!(ed instanceof ScriptEditor)) return;
    const mk = (label, fn, title) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = title || label;
      b.addEventListener('click', fn);
      return b;
    };
    const seg = document.createElement('div');
    seg.className = 'segmented';
    const bScript = mk(t('ui.script'), () => this.showScriptView(ed));
    const bCards = mk(t('ui.cards'), () => this.showCards(ed), 'Index cards (scenes)');
    const bBreak = mk(t('ui.breakdown'), () => this.showBreakdown(ed), 'Scene breakdown');
    ({ cards: bCards, breakdown: bBreak }[entry.view] || bScript).classList.add('on');
    seg.append(bScript, bCards, bBreak);

    const sel = document.createElement('select');
    sel.id = 'element-select';
    sel.title = 'Element (⌘1–⌘9)';
    for (const [i, [cls, label]] of MODES[ed.mode].elements.entries()) {
      const o = document.createElement('option');
      o.value = cls;
      o.textContent = `${label}   ⌘${i + 1}`;
      sel.append(o);
    }
    sel.disabled = entry.view !== 'script' || ed.isLocked;
    sel.addEventListener('change', () => { ed.setFormat(sel.value); ed.focus(); });

    if (entry.view === 'breakdown') {
      const grow0 = document.createElement('span'); grow0.className = 'grow';
      bar.append(seg,
        mk('Auto Breakdown', () => this.runAutoBreakdown(ed), 'Add cast from character cues and locations from scene headings'),
        mk('Breakdown Sheets PDF', () => this.exportBreakdownSheets(ed)),
        mk('Open Catalog', () => this.openDocument(this.project.masterCatalog)),
        grow0);
      return;
    }
    const tag = document.createElement('select');
    tag.title = 'Tag the selected words as a production item (⇧⌘T)';
    tag.append(new Option(t('ui.tagAs'), ''));
    for (const d of DEPARTMENTS) tag.append(new Option(d.label, d.id));
    tag.disabled = entry.view !== 'script' || ed.isLocked;
    tag.addEventListener('mousedown', () => { this._tagRange = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).cloneRange() : null; });
    tag.addEventListener('change', () => {
      const id = tag.value; tag.value = '';
      if (!id) return;
      if (this._tagRange) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(this._tagRange); }
      this.tagWith(ed, id);
    });
    const showTags = mk(ed.page.classList.contains('show-tags') ? t('ui.hideTags') : t('ui.showTags'), () => {
      ed.page.classList.toggle('show-tags');
      this.renderToolbar();
    }, 'Highlight tagged production items');

    const grow = document.createElement('span'); grow.className = 'grow';
    const stat = document.createElement('span'); stat.className = 'stat'; stat.id = 'script-stats';
    const fmt = document.createElement('span');
    fmt.className = 'btn-group';
    for (const [label, cmd, cls, tip] of [['B', 'bold', 'fmt-b', 'Bold (⌘B)'], ['I', 'italic', 'fmt-i', 'Italic (⌘I)'], ['U', 'underline', 'fmt-u', 'Underline (⌘U)']]) {
      const b = mk(label, () => { ed.toggleInline(cmd); ed.focus(); }, tip);
      b.classList.add('fmt', cls);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.disabled = entry.view !== 'script' || ed.isLocked;
      fmt.append(b);
    }
    const items = [seg, sel, fmt, tag, showTags,
      mk(t('ui.titlePage'), () => this.titlePageDialog(ed)),
      mk('Scenes #', () => this.sceneNumbersDialog(ed), 'Scene numbering'),
      mk('Revise…', () => this.createRevisionDialog(ed), 'Start a new revision'),
      mk(t('ui.report'), () => this.showReport(ed), 'Scene, cast and location report'),
      mk('PDF', () => this.exportPDF(), 'Export PDF')];
    if (ed.revisionNumber > 0) {
      const rev = document.createElement('span');
      rev.className = 'rev-badge';
      rev.dataset.colour = ed.revisionColour;
      rev.textContent = `${ed.revisionLabel || 'Revision ' + ed.revisionNumber} · ${REVISION_COLOURS[ed.revisionColour]}`;
      items.push(rev);
    }
    if (ed.isLocked) {
      const lk = mk('🔒 Locked', () => this.command('lock'), 'Unlock script');
      lk.className = 'lock-badge';
      items.push(lk);
    }
    bar.append(...items, grow, stat);
    this.renderStats();
  }

  renderRichToolbar(bar, entry) {
    const ed = entry.editor;
    const mk = (label, fn, title) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = title || label;
      b.addEventListener('click', fn);
      return b;
    };
    if (ed.kind === 'outline') {
      const seg = document.createElement('div');
      seg.className = 'segmented';
      const bText = mk('Outline', () => this.showRichView(ed));
      const bCards = mk(t('ui.cards'), () => this.showOutlineCards(ed));
      (entry.view === 'cards' ? bCards : bText).classList.add('on');
      seg.append(bText, bCards);
      bar.append(seg);
    }
    if (entry.view !== 'cards') ed.buildToolbar(bar, mk);
    const grow = document.createElement('span'); grow.className = 'grow';
    const stat = document.createElement('span'); stat.className = 'stat'; stat.id = 'script-stats';
    bar.append(mk('Note', () => this.insertNoteDialog(ed), 'Insert note'), mk('PDF', () => this.exportPDF(), 'Export PDF'), grow, stat);
    this.renderStats();
    ed.syncToolbar?.();
  }

  renderVisualToolbar(bar, ed) {
    const mk = (label, fn, title) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = title || label;
      b.addEventListener('click', fn);
      return b;
    };
    if (ed instanceof StoryboardEditor) {
      bar.append(
        mk('＋ Sequence', () => { ed.model.sequences.push({ id: Math.random().toString(36).slice(2, 10), title: `Sequence ${ed.model.sequences.length + 1}`, shots: [] }); ed.changed(); ed.render(); }),
        mk('▶ Play', () => ed.play(), 'Play the storyboard as a slideshow'),
        mk('PDF', () => this.exportStoryboardPDF(ed), 'Export storyboard PDF'));
    } else ed.buildToolbar(bar, mk);
    const grow = document.createElement('span'); grow.className = 'grow';
    const stat = document.createElement('span'); stat.className = 'stat'; stat.id = 'script-stats';
    bar.append(grow, stat);
    this.renderStats();
  }

  renderScheduleToolbar(bar, ed) {
    const mk = (label, fn, title) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = title || label;
      b.addEventListener('click', fn);
      return b;
    };
    if (ed instanceof StripboardEditor) {
      bar.append(
        mk('Refresh Scenes', async () => { await ed.refreshScenes(); ed.render(); this.renderStats(); }, 'Re-read scenes from the scripts'),
        mk('Schedule Report PDF', () => this.exportHTMLToPDF(ed.reportDOM(), `${this.project.docTitle(ed.res)} - Schedule.pdf`, { landscape: true })),
        mk('Day Out of Days', () => this.showHTML(ed.reportDOM().querySelector('.sched-dood') || document.createTextNode('No cast scheduled yet.'), 'Cast Day Out of Days')));
    } else {
      bar.append(mk('Refresh Shoot Days', async () => { await ed.loadShootDays(); ed.render(); }));
    }
    const grow = document.createElement('span'); grow.className = 'grow';
    const stat = document.createElement('span'); stat.className = 'stat'; stat.id = 'script-stats';
    bar.append(grow, stat);
    this.renderStats();
  }

  /** Render an element into a PDF via the print root. */
  async exportHTMLToPDF(node, suggested, { landscape = false } = {}) {
    const file = await api.dialogs.saveFile(suggested, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!file) return null;
    const host = $('#print-root');
    host.replaceChildren(node);
    try {
      await api.printToPDF(file, { pageSize: this.paperSize(), landscape, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, printBackground: true });
      this.toast('PDF exported');
      return file;
    } finally { host.replaceChildren(); }
  }

  showHTML(node, title) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg report-dlg';
    const h = document.createElement('h2'); h.textContent = title;
    const close = document.createElement('button'); close.textContent = 'Close'; close.className = 'primary';
    close.addEventListener('click', () => dlg.close());
    const menu = document.createElement('menu'); menu.append(close);
    const wrap = document.createElement('div'); wrap.className = 'script-report'; wrap.append(node);
    dlg.append(h, wrap, menu);
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }

  /**
   * Scene facts for every script in the project, keyed by scene record:
   * {ordinal, heading, setting, intext, daynight, eighths, cast[], location, script}
   */
  async projectScenes() {
    const p = this.project;
    const catalog = new Catalog(p);
    const out = new Map();
    for (const res of p.scripts()) {
      let ed = this.editors.get(res)?.editor;
      let temp = false;
      if (!(ed instanceof ScriptEditor)) {
        ed = new ScriptEditor({ app: { onEditorDirty() {}, onScriptStructureChanged() {}, onElementChanged() {} }, project: p, res, mode: DOCTYPE_MODE[p.doctype(res)] });
        await ed.load();
        temp = true;
      }
      ed.syncScenes();
      const report = scriptReport(ed.paragraphData(), ed.layout(), ed.paperKey);
      const kids = [...ed.page.children];
      for (const head of ed.page.querySelectorAll(':scope > p.sceneheading')) {
        const scene = ed.sceneRecord(head);
        if (!scene) continue;
        const info = report.scenes.find((x) => x.index === kids.indexOf(head));
        if (info?.omit) continue;
        const hd = parseHeading(head.textContent);
        const cast = catalog.sceneBreakdown(scene).filter((g) => g.dept.id === 'Cast').flatMap((g) => g.items.map((i) => catalog.title(i)));
        const fromScript = [...(info?.characters || [])];
        out.set(scene, {
          ordinal: head.getAttribute('scenestr') || info?.number || '',
          heading: head.textContent.trim().toUpperCase(),
          setting: hd.location, intext: hd.ie, daynight: hd.time,
          eighths: info ? formatEighthsShort(info.eighths) : '',
          cast: [...new Set([...cast, ...fromScript])],
          location: p.g.str(scene, NS.CX + 'location'),
          script: p.docTitle(res),
        });
      }
      if (temp) ed.destroy();
    }
    return out;
  }

  onSetupSelection(ed) { if (this.active?.editor === ed) this.renderStats(); }

  async exportStoryboardPDF(ed) {
    const file = await api.dialogs.saveFile(`${this.project.docTitle(ed.res)}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!file) return;
    const host = $('#print-root');
    host.replaceChildren(await ed.printDOM(this.project.title, this.paperSize()));
    try {
      await api.printToPDF(file, { pageSize: this.paperSize(), landscape: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, printBackground: true });
      this.toast('Storyboard PDF exported');
    } finally { host.replaceChildren(); }
  }

  onRichSelectionChanged(ed) {
    if (this.active?.editor === ed) ed.syncToolbar();
  }

  showOutlineCards(ed) {
    const entry = this.active;
    if (!entry || entry.editor !== ed) return;
    if (!entry.cards) { entry.cards = new OutlineCards(ed); entry.host.append(entry.cards.el); }
    entry.cards.render();
    ed.el.hidden = true;
    entry.cards.el.hidden = false;
    entry.view = 'cards';
    this.renderToolbar();
  }

  showRichView(ed, target) {
    const entry = [...this.editors.values()].find((e) => e.editor === ed);
    if (!entry) return;
    if (entry.cards) entry.cards.el.hidden = true;
    ed.el.hidden = false;
    entry.view = 'text';
    if (this.active === entry) this.renderToolbar();
    requestAnimationFrame(() => { if (target) target.scrollIntoView({ block: 'center' }); ed.focus(); });
  }

  showBreakdown(ed) {
    const entry = this.active;
    if (!entry || entry.editor !== ed) return;
    if (!entry.breakdown) {
      entry.breakdown = new ScriptBreakdown(ed);
      entry.host.append(entry.breakdown.el);
    }
    entry.breakdown.render();
    ed.el.hidden = true;
    if (entry.cards) entry.cards.el.hidden = true;
    entry.breakdown.el.hidden = false;
    entry.view = 'breakdown';
    this.renderToolbar();
  }

  showCards(ed) {
    const entry = this.active;
    if (!entry || entry.editor !== ed) return;
    if (entry.breakdown) entry.breakdown.el.hidden = true;
    if (!entry.cards) {
      entry.cards = new ScriptCards(ed);
      entry.host.append(entry.cards.el);
    }
    entry.cards.render();
    ed.el.hidden = true;
    entry.cards.el.hidden = false;
    entry.view = 'cards';
    this.renderToolbar();
  }

  showScriptView(ed, heading) {
    const entry = [...this.editors.values()].find((e) => e.editor === ed);
    if (!entry) return;
    if (entry.cards) entry.cards.el.hidden = true;
    if (entry.breakdown) entry.breakdown.el.hidden = true;
    ed.el.hidden = false;
    entry.view = 'script';
    if (this.active === entry) this.renderToolbar();
    this.renderSceneNav();
    requestAnimationFrame(() => { ed.paginate(); if (heading) ed.goTo(heading); else ed.focus(); });
  }

  toggleCards(ed) {
    if (this.active?.view === 'cards') this.showScriptView(ed); else this.showCards(ed);
  }

  renderStats() {
    const ed = this.active?.editor;
    const el = $('#script-stats');
    if (el && (ed instanceof StoryboardEditor || ed instanceof ShotSetupEditor || ed instanceof StripboardEditor || ed instanceof CalendarEditor)) { el.textContent = ed.stats().text; return; }
    if (el && ed instanceof RichTextEditor) {
      const s = ed.stats();
      el.textContent = `${s.words} words · ${s.chars} characters`;
      return;
    }
    if (!el || !(ed instanceof ScriptEditor)) return;
    const s = ed.stats();
    el.textContent = `${MODES[ed.mode].name} · ${s.pages} page${s.pages === 1 ? '' : 's'} · ${s.scenes} scene${s.scenes === 1 ? '' : 's'} · ${s.words} words`;
  }

  renderSceneNav() {
    const ol = $('#scene-nav');
    const ed = this.active?.editor;
    if (!(ed instanceof ScriptEditor)) { ol.replaceChildren(); return; }
    ol.replaceChildren(...ed.scenes().map((s) => {
      const li = document.createElement('li');
      li.textContent = s.title;
      li.title = s.title;
      li._el = s.el;
      li.addEventListener('click', () => ed.goTo(s.el));
      return li;
    }));
  }

  /* ------------------------------------------------------------------ */
  /* Script dialogs                                                       */
  /* ------------------------------------------------------------------ */

  async titlePageDialog(ed) {
    const fields = [
      ['title', 'Title', this.project.docTitle(ed.res)],
      ['CX.byline', 'Credit / byline', ed.meta['CX.byline'] || ''],
      ['Author', 'Author', ed.meta.Author || ''],
      ['DC.source', 'Based on', ed.meta['DC.source'] || ''],
      ['CX.contact', 'Contact', ed.meta['CX.contact'] || ''],
      ['DC.rights', 'Copyright', ed.meta['DC.rights'] || ''],
    ];
    const values = await this.formDialog('Title Page', fields);
    if (!values) return;
    if (values.title && values.title !== this.project.docTitle(ed.res)) {
      this.project.setDocTitle(ed.res, values.title);
      this.active.tab.querySelector('.label').textContent = values.title;
    }
    for (const [k] of fields.slice(1)) if (values[k] !== (ed.meta[k] || '')) ed.setMeta(k, values[k]);
    ed.renderTitlePage();
  }

  async sceneNumbersDialog(ed) {
    const sc = ed.numberScheme;
    const locked = !!ed.page.querySelector('p.sceneheading[locked="true"]');
    const v = await this.formDialog('Scene Numbering', [
      ['where', 'Show numbers', ed.meta['CX.sceneNumbering'] || 'none', ['none', 'left', 'right', 'both']],
      ['style', 'Number with', sc.style === 'letter' ? 'Letters (A, B, C…)' : 'Numbers (1, 2, 3…)', ['Numbers (1, 2, 3…)', 'Letters (A, B, C…)']],
      ['prefix', 'Text before', sc.prefix],
      ['suffix', 'Text after', sc.suffix],
      ['lock', 'Locked numbers', locked ? 'Keep locked numbers' : 'Not locked', locked
        ? ['Keep locked numbers', 'Reset all numbers']
        : ['Not locked', 'Lock numbers now']],
    ]);
    if (!v) return;
    ed.setNumberScheme({ style: v.style.startsWith('Letters') ? 'letter' : 'number', prefix: v.prefix, suffix: v.suffix });
    const lock = v.lock === 'Reset all numbers' ? false : v.lock === 'Lock numbers now' ? true : null;
    ed.numberScenes(v.where === 'none' && lock === false ? 'none' : v.where, { lock });
  }

  async pageSetupDialog(ed) {
    const o = ed.pdfOptions();
    const yn = (b) => (b ? 'yes' : 'no');
    const v = await this.formDialog('Page Setup and PDF Options', [
      ['paper', 'Paper', ed.paperKey, Object.keys(PAPER)],
      ['titlepage', 'Print title page', ed.meta['CX.printTitlePage'] === 'false' ? 'no' : 'yes', ['yes', 'no']],
      ['firstnum', 'Number first page', yn(ed.meta['CX.showFirstPageNumber'] === 'true'), ['no', 'yes']],
      ['more', '(MORE) / (CONT\'D) at page breaks', yn(o.more), ['yes', 'no']],
      ['charcontd', 'CONT\'D when a character speaks again', yn(o.characterContinueds), ['no', 'yes']],
      ['scenecontd', 'CONTINUED at scene page breaks', yn(o.sceneContinueds), ['no', 'yes']],
      ['scenebreak', 'Start each scene on a new page', yn(o.pageBreakPerScene), ['no', 'yes']],
      ['header', 'Header on every page', ed.meta['CX.pdfHeader'] || ''],
      ...(ed.mode === 'radio' ? [
        ['audioFormat', 'Audio format', { default: 'Standard', bbc_cue: 'BBC Cue', bbc_scene: 'BBC Scene' }[ed.meta['CX.audioFormat'] || 'default'], ['Standard', 'BBC Cue', 'BBC Scene']],
        ['bbcShow', 'BBC: title of show', ed.meta['CX.bbcShowName'] || ''],
        ['bbcSketch', 'BBC: title of sketch', ed.meta['CX.bbcSketchName'] || ''],
        ['bbcContact', 'BBC: contact', ed.meta['CX.bbcContact'] || '', null, 'textarea'],
      ] : []),
    ]);
    if (!v) return;
    if (v.paper !== ed.paperKey) ed.setPaper(v.paper);
    ed.setMeta('CX.printTitlePage', v.titlepage === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.showFirstPageNumber', v.firstnum === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.pdfMoreContd', v.more === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.pdfCharContd', v.charcontd === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.pdfSceneContd', v.scenecontd === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.pdfSceneBreak', v.scenebreak === 'yes' ? 'true' : 'false');
    ed.setMeta('CX.pdfHeader', v.header.trim());
    if (ed.mode === 'radio') {
      ed.setMeta('CX.audioFormat', { Standard: 'default', 'BBC Cue': 'bbc_cue', 'BBC Scene': 'bbc_scene' }[v.audioFormat] || 'default');
      ed.setMeta('CX.bbcShowName', v.bbcShow.trim());
      ed.setMeta('CX.bbcSketchName', v.bbcSketch.trim());
      ed.setMeta('CX.bbcContact', v.bbcContact.trim());
    }
    ed.afterChange();
  }

  async createRevisionDialog(ed) {
    const next = ed.revisionNumber + 1;
    const v = await this.formDialog(ed.revisionNumber ? 'New Revision' : 'Start Revisions', [
      ['label', 'Revision name', `Revision ${next}`],
      ['colour', 'Colour', REVISION_COLOURS[(ed.revisionColour + 1) % 8], REVISION_COLOURS],
      ['lock', 'Lock scene numbers', 'yes', ['yes', 'no']],
    ]);
    if (!v) return;
    await ed.createRevision({ label: v.label, colour: REVISION_COLOURS.indexOf(v.colour), lockScenes: v.lock === 'yes' });
    this.renderToolbar();
    this.toast(`${v.label} started — new text is marked in ${v.colour.toLowerCase()}.`, 3000);
  }

  async manageRevisionsDialog(ed) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg revisions-dlg';
    const render = () => {
      dlg.replaceChildren();
      const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
      dlg.append(h('h2', null, 'Revisions'));
      // Current revision.
      const cur = h('section', 'rev-current');
      if (ed.revisionNumber > 0) {
        const name = h('input'); name.value = ed.revisionLabel;
        const col = h('select'); REVISION_COLOURS.forEach((c, i) => col.append(new Option(c, String(i)))); col.value = String(ed.revisionColour);
        const save = h('button', null, 'Update');
        save.addEventListener('click', () => {
          ed.setMeta('CX.revisionLabel', name.value.trim() || ed.revisionLabel);
          ed.setMeta('CX.revisionColour', col.value);
          this.renderToolbar(); this.toast('Revision updated');
        });
        cur.append(h('label', null, `Current revision (${ed.revisionNumber})`), name, col, save);
      } else cur.append(h('p', 'muted', 'No revision started yet. Starting one keeps a copy of the current draft.'));
      const start = h('button', 'primary', 'Start New Revision…');
      start.addEventListener('click', async () => { dlg.close(); await this.createRevisionDialog(ed); });
      cur.append(start);
      dlg.append(cur);
      // Archived drafts.
      const list = h('table', 'rev-list');
      const drafts = ed.revisions().slice().reverse();
      if (!drafts.length) dlg.append(h('p', 'muted', 'No earlier drafts are stored in this project.'));
      for (const d of drafts) {
        const tr = list.insertRow();
        tr.insertCell().textContent = d.title || '(untitled draft)';
        tr.insertCell().textContent = d.date ? new Date(d.date).toLocaleString() : '';
        const actions = tr.insertCell();
        const view = h('button', null, 'View'); view.addEventListener('click', () => this.viewDraft(ed, d));
        const restore = h('button', null, 'Restore…');
        restore.addEventListener('click', async () => {
          const r = await api.dialogs.confirm({ message: `Restore “${d.title}”?`, detail: 'The script is replaced by this draft. The current text is kept as another draft, so you can go back.', buttons: ['Restore', 'Cancel'] });
          if (r !== 0) return;
          try { await ed.restoreDraft(d.res); this.renderToolbar(); this.renderSceneNav(); this.toast('Draft restored'); render(); }
          catch (e) { this.toast(e.message, 4000); }
        });
        const del = h('button', 'danger', 'Delete…');
        del.addEventListener('click', async () => {
          const r = await api.dialogs.confirm({ type: 'warning', message: `Delete the draft “${d.title}”?`, detail: 'This cannot be undone.', buttons: ['Delete', 'Cancel'] });
          if (r === 0) { await ed.deleteDraft(d.res); render(); }
        });
        actions.append(view, restore, del);
      }
      if (drafts.length) dlg.append(h('h3', null, 'Earlier drafts'), list);
      const menu = h('menu'); const close = h('button', null, 'Close'); close.addEventListener('click', () => dlg.close()); menu.append(close);
      dlg.append(menu);
    };
    render();
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }

  /** Show an archived draft read-only. */
  async viewDraft(ed, d) {
    const html = d.file ? await api.project.readText(this.project.workdir, d.file) : null;
    if (html == null) return this.toast('That draft’s file is missing from the project.');
    const viewer = new ScriptEditor({ app: { onEditorDirty() {}, onScriptStructureChanged() {}, onElementChanged() {} }, project: this.project, res: ed.res, mode: ed.mode });
    viewer.loadHTML(html);
    viewer.page.contentEditable = 'false';
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg draft-view';
    const head = document.createElement('h2'); head.textContent = `${d.title} — read only`;
    const scroll = document.createElement('div'); scroll.className = 'draft-scroll'; scroll.append(viewer.el);
    const menu = document.createElement('menu'); const close = document.createElement('button'); close.textContent = 'Close'; close.className = 'primary';
    close.addEventListener('click', () => dlg.close()); menu.append(close);
    dlg.append(head, scroll, menu);
    document.body.append(dlg);
    dlg.addEventListener('close', () => { viewer.destroy(); dlg.remove(); });
    dlg.showModal();
    requestAnimationFrame(() => viewer.paginate());
  }

  async clearRevisionMarks(ed) {
    const r = await api.dialogs.confirm({ message: 'Clear all revision marks from this script?', detail: 'The text is kept; only the revision highlighting is removed.', buttons: ['Clear Marks', 'Cancel'] });
    if (r === 0) ed.clearRevisionMarks();
  }

  async insertNoteDialog(ed) {
    const inDoc = ed.currentParagraph ? ed.currentParagraph() : (window.getSelection().rangeCount && ed.page.contains(window.getSelection().anchorNode));
    if (!inDoc) return this.toast('Place the cursor in the document first.');
    const sel = window.getSelection();
    const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    const v = await this.formDialog('Script Note', [['text', 'Note', '', null, 'textarea']]);
    if (!v || !v.text.trim()) return;
    if (range) { sel.removeAllRanges(); sel.addRange(range); }
    ed.insertNote(v.text.trim());
  }

  async editNote(ed, span) {
    const v = await this.formDialog('Script Note', [['text', 'Note', span.getAttribute('text') || '', null, 'textarea'],
      ['delete', 'Delete this note', 'no', ['no', 'yes']]]);
    if (!v) return;
    ed.updateNote(span, v.delete === 'yes' ? null : v.text);
  }

  showReport(ed) {
    const data = scriptReport(ed.paragraphData(), ed.layout(), ed.paperKey);
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg report-dlg';
    dlg.append(renderReport(data, `${this.project.docTitle(ed.res)} — Script Report`));
    const menu = document.createElement('menu');
    if (data.shots.length) {
      const sl = document.createElement('button');
      sl.textContent = 'Shot List PDF…';
      sl.addEventListener('click', () => this.exportHTMLToPDF(renderShotList(data, this.project.docTitle(ed.res)), `${this.project.docTitle(ed.res)} - Shot List.pdf`));
      menu.append(sl);
    }
    const close = document.createElement('button');
    close.textContent = 'Close'; close.className = 'primary';
    close.addEventListener('click', () => dlg.close());
    menu.append(close);
    dlg.append(menu);
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }

  /** Show the typeset pages exactly as the PDF will print them. */
  printPreview() {
    const ed = this.active?.editor;
    if (!(ed instanceof ScriptEditor)) return this.toast('Open a script to preview it.');
    const opts = this.printOptions(ed);
    const { root, pageCount } = renderPrint(opts);
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg preview-dlg';
    const head = document.createElement('div'); head.className = 'preview-head';
    const title = document.createElement('h2');
    title.textContent = `${this.project.docTitle(ed.res)} — ${pageCount} page${pageCount === 1 ? '' : 's'}${opts.titlePage ? ' + title page' : ''}`;
    const zoom = document.createElement('select');
    for (const z of ['50', '75', '100']) zoom.append(new Option(`${z}%`, z));
    zoom.value = '75';
    const pdf = document.createElement('button'); pdf.textContent = 'Export PDF…'; pdf.className = 'primary';
    pdf.addEventListener('click', () => { dlg.close(); this.exportPDF(); });
    const close = document.createElement('button'); close.textContent = 'Close';
    close.addEventListener('click', () => dlg.close());
    head.append(title, zoom, pdf, close);
    const scroll = document.createElement('div'); scroll.className = 'preview-scroll';
    const stage = document.createElement('div'); stage.className = 'preview-stage';
    stage.append(root);
    scroll.append(stage);
    const apply = () => stage.style.setProperty('--preview-zoom', String(Number(zoom.value) / 100));
    zoom.addEventListener('change', apply);
    apply();
    dlg.append(head, scroll);
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
    return { dlg, pageCount, titlePage: !!opts.titlePage };
  }

  toggleSidebar(ed) {
    const entry = [...this.editors.values()].find((e) => e.editor === ed);
    if (!entry) return;
    if (!entry.sidebar) {
      entry.sidebar = new ScriptSidebar(ed);
      $('#editors').append(entry.sidebar.el);
      entry.sidebar.el.hidden = true;
    }
    const show = entry.sidebar.el.hidden;
    entry.sidebar.el.hidden = !show;
    entry.host.classList.toggle('with-sidebar', show);
    if (show) entry.sidebar.update(true);
  }

  tagWith(ed, deptId) {
    const r = tagSelection(ed, deptId);
    if (!r.startsWith('http') && !r.startsWith('rdf:')) return this.toast(r);
    ed.page.classList.add('show-tags');
    this.renderToolbar();
    const c = new Catalog(this.project);
    this.toast(`Tagged “${c.title(r)}” as ${DEPARTMENTS.find((d) => d.id === deptId).label}`);
  }

  async tagDialog(ed) {
    const sel = window.getSelection();
    const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    if (!range || range.collapsed) return this.toast('Select the words to tag first.');
    const v = await this.formDialog('Tag Production Item', [['dept', 'Department', 'Props', DEPARTMENTS.map((d) => d.label)]]);
    if (!v) return;
    sel.removeAllRanges(); sel.addRange(range);
    this.tagWith(ed, DEPARTMENTS.find((d) => d.label === v.dept).id);
  }

  async editTag(ed, span) {
    const c = new Catalog(this.project);
    const item = span.getAttribute('ref');
    const dept = DEPT_BY_CLASS[span.className];
    const known = this.project.g.has(item);
    const r = await api.dialogs.confirm({
      message: known ? `${c.title(item)}` : 'Unknown item',
      detail: known ? `${dept?.label || 'Item'} — tagged in this scene.` : 'This tag refers to an item that is no longer in the catalog.',
      buttons: known ? ['Open in Catalog', 'Remove Tag', 'Cancel'] : ['Remove Tag', 'Cancel'],
      cancelId: known ? 2 : 1,
    });
    if (known && r === 0) this.openCatalogItem(item);
    else if ((known && r === 1) || (!known && r === 0)) removeTag(ed, span);
  }

  async openCatalogItem(item) {
    await this.openDocument(this.project.masterCatalog);
    const e = this.editors.get(this.project.masterCatalog);
    e?.editor.select?.(item);
  }

  async runAutoBreakdown(ed) {
    const n = autoBreakdown(ed);
    this.toast(n ? `Added ${n} item${n === 1 ? '' : 's'} to scene breakdowns.` : 'Breakdowns already include all cast and locations.', 3000);
    if (this.active?.breakdown) this.active.breakdown.render();
  }

  async exportBreakdownSheets(ed) {
    const file = await api.dialogs.saveFile(`${this.project.docTitle(ed.res)} - Breakdown.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!file) return;
    const host = $('#print-root');
    host.replaceChildren(renderBreakdownSheets(ed, this.project.title));
    try {
      await api.printToPDF(file, { pageSize: this.paperSize(), margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }, printBackground: true });
      this.toast('Breakdown sheets exported');
    } finally { host.replaceChildren(); }
  }

  /** Before saving: unwrap script tags whose catalog item no longer exists. */
  async pruneDeadTags() {
    const p = this.project;
    const dead = (ref) => ref && !p.g.has(ref);
    for (const { editor } of this.editors.values()) {
      if (!(editor instanceof ScriptEditor)) continue;
      const spans = [...editor.page.querySelectorAll('span[ref]')].filter((sp) => dead(sp.getAttribute('ref')));
      if (!spans.length) continue;
      spans.forEach((sp) => sp.replaceWith(...sp.childNodes));
      editor.page.normalize();
      editor.markDirty();
    }
    const open = new Set([...this.editors.values()].map((e) => e.res));
    for (const r of p.scripts()) {
      if (open.has(r) || !p.localFile(r)) continue;
      const html = await api.project.readText(p.workdir, p.localFile(r));
      if (!html || !html.includes(' ref=')) continue;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const spans = [...doc.querySelectorAll('span[ref]')].filter((sp) => dead(sp.getAttribute('ref')));
      if (!spans.length) continue;
      spans.forEach((sp) => sp.replaceWith(...sp.childNodes));
      await api.project.writeText(p.workdir, p.localFile(r), '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">\n' + doc.documentElement.outerHTML);
    }
  }

  /** A catalog item was deleted: remove its tags from all scripts. */
  async untagEverywhere(item) {
    const p = this.project;
    for (const { editor } of this.editors.values()) if (editor instanceof ScriptEditor) untagItem(editor, item);
    const open = new Set([...this.editors.values()].map((e) => e.res));
    for (const r of p.scripts()) {
      if (open.has(r) || !p.localFile(r)) continue;
      const html = await api.project.readText(p.workdir, p.localFile(r));
      if (!html || !html.includes(item)) continue;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const spans = doc.querySelectorAll(`span[ref="${CSS.escape(item)}"]`);
      if (!spans.length) continue;
      spans.forEach((s) => s.replaceWith(...s.childNodes));
      const out = '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">\n' + doc.documentElement.outerHTML;
      await api.project.writeText(p.workdir, p.localFile(r), out);
      p.dirty = true;
    }
    this.renderTitle();
  }

  async findDialog() {
    const ed = this.active?.editor;
    if (!ed?.find) return;
    const v = await this.formDialog('Find and Replace', [['find', 'Find', ''], ['replace', 'Replace with (optional)', '']]);
    if (!v || !v.find) return;
    if (v.replace) this.toast(`Replaced ${ed.find(v.find, { replace: v.replace, all: true })} occurrence(s).`);
    else if (!ed.find(v.find)) this.toast('Not found.');
  }

  /* ------------------------------------------------------------------ */
  /* Import / export / print                                              */
  /* ------------------------------------------------------------------ */

  printOptions(ed) {
    const tpOn = ed.meta['CX.printTitlePage'] !== 'false';
    const paras = ed.paragraphData();
    return {
      paras,
      lockedBreaks: ed.lockedBreaks(paras),
      layout: ed.pdfOptions(),
      header: ed.meta['CX.pdfHeader'] || '',
      audioFormat: ed.meta['CX.audioFormat'] || 'default',
      bbcShowName: ed.meta['CX.bbcShowName'] || '',
      bbcSketchName: ed.meta['CX.bbcSketchName'] || '',
      mode: ed.mode,
      paperKey: ed.paperKey,
      numbering: ed.meta['CX.sceneNumbering'] || 'none',
      showFirstPageNumber: ed.meta['CX.showFirstPageNumber'] === 'true',
      revision: ed.revisionNumber > 0 ? { label: ed.revisionLabel, date: ed.meta['CX.revisionDate'] || '' } : null,
      titlePage: tpOn ? {
        title: this.project.docTitle(ed.res),
        byline: ed.meta['CX.byline'] || (ed.meta.Author ? `Written by\n\n${ed.meta.Author}` : ''),
        source: ed.meta['DC.source'] || '',
        contact: [ed.meta['CX.contact'], ed.mode === 'radio' && ed.meta['CX.audioFormat']?.startsWith('bbc') ? ed.meta['CX.bbcContact'] : ''].filter(Boolean).join('\n'),
        rights: ed.meta['DC.rights'] || '',
      } : null,
    };
  }

  async exportPDF() {
    const ed = this.active?.editor;
    if (ed instanceof RichTextEditor) return this.exportRichPDF(ed);
    if (!(ed instanceof ScriptEditor)) return this.toast('Open a script or text document to export it as PDF.');
    const file = await api.dialogs.saveFile(`${this.project.docTitle(ed.res)}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!file) return;
    const opts = this.printOptions(ed);
    const { root, pageCount } = renderPrint(opts);
    const host = $('#print-root');
    host.replaceChildren(root);
    try {
      await api.printToPDF(file, {
        pageSize: opts.paperKey === 'A4' ? 'A4' : 'Letter',
        margins: { marginType: 'none' },
        printBackground: true,
        preferCSSPageSize: false,
      });
      this.toast(`PDF exported (${pageCount} page${pageCount === 1 ? '' : 's'})`);
    } finally {
      host.replaceChildren();
    }
  }

  async exportRichPDF(ed) {
    const file = await api.dialogs.saveFile(`${this.project.docTitle(ed.res)}.pdf`, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!file) return;
    const wrap = document.createElement('div');
    wrap.className = `rich-print kind-${ed.kind}`;
    wrap.append(...ed.printHTML().childNodes);
    const host = $('#print-root');
    host.replaceChildren(wrap);
    try {
      await api.printToPDF(file, {
        pageSize: this.paperSize(),
        margins: { top: 1, bottom: 1, left: 1, right: 1 },
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate: '<div style="width:100%;text-align:center;font:9pt Georgia,serif;color:#555"><span class="pageNumber"></span></div>',
        printBackground: true,
      });
      this.toast('PDF exported');
    } finally { host.replaceChildren(); }
  }

  /**
   * Build Cymrx script HTML from imported paragraphs
   * ({cls, text, runs?: [{text,b,i,u}], dual?, scenestr?}) and title-page fields.
   */
  scriptHTML(paragraphs, tp = {}) {
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    const attr = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const metas = [['CX.byline', tp.byline], ['Author', tp.author], ['DC.source', tp.source], ['CX.contact', tp.contact], ['DC.rights', tp.rights],
      ...(paragraphs.some((x) => x.scenestr) ? [['CX.sceneNumbering', 'both']] : [])]
      .filter(([, v]) => v).map(([k, v]) => `<meta name="${k}" content="${attr(v)}">`).join('');
    const body = paragraphs.map((e) => {
      const runs = e.runs && e.runs.length ? e.runs : [{ text: e.text || '' }];
      const inner = runs.map((r) => {
        let h = esc(r.text);
        if (r.u) h = `<u>${h}</u>`;
        if (r.i) h = `<i>${h}</i>`;
        if (r.b) h = `<b>${h}</b>`;
        return h;
      }).join('');
      const extra = (e.dual ? ' dual="true"' : '') + (e.scenestr ? ` scenestr="${attr(e.scenestr)}"` : '');
      return `<p class="${e.cls}"${extra}>${inner || '<br>'}</p>`;
    }).join('');
    return `<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">${metas}</head><body>${body}</body></html>`;
  }

  async importScript(path = null) {
    if (!this.project) return;
    const file = path || await api.dialogs.openFile([
      { name: 'Scripts', extensions: ['fdx', 'fountain', 'spmd', 'txt'] },
      { name: 'Final Draft', extensions: ['fdx'] }, { name: 'Fountain / Text', extensions: ['fountain', 'spmd', 'txt'] }]);
    if (!file) return;
    const text = await api.files.readText(file);
    const name = file.split(/[\\/]/).pop().replace(/\.\w+$/, '');
    let paragraphs; let tp; let note = '';
    try {
      if (/\.fdx$/i.test(file)) {
        const r = parseFDX(text, parseXML);
        paragraphs = r.paragraphs;
        tp = r.titlePage;
        const unknown = Object.entries(r.unknownTypes);
        if (unknown.length) note = ` (${unknown.map(([t, n]) => `${n} “${t}”`).join(', ')} imported as Action)`;
      } else {
        const { meta, elements } = parseFountain(text, 'film');
        paragraphs = elements;
        tp = { title: meta.title, byline: meta.credit && meta.author ? `${meta.credit}\n${meta.author}` : meta.author, author: meta.author,
          source: meta.source, contact: meta.contact, rights: meta.copyright };
      }
    } catch (e) {
      return api.dialogs.confirm({ type: 'error', message: 'Could not import the script.', detail: String(e.message || e), buttons: ['OK'], cancelId: 0 });
    }
    const res = this.project.addDocument('ScriptDocument', tp.title || name, this.targetFolder());
    await api.project.writeText(this.project.workdir, this.project.localFile(res), this.scriptHTML(paragraphs, tp));
    await this.openDocument(res);
    this.toast(`Imported ${paragraphs.length} elements${note}`, note ? 5000 : 1800);
    return res;
  }

  /** Paragraphs of a script editor with formatting runs, for export. */
  exportParagraphs(ed) {
    return [...ed.page.querySelectorAll(':scope > p')].map((p) => {
      const text = paragraphText(p);
      const ranges = formatRuns(p);
      const runs = [];
      let pos = 0;
      for (const r of ranges) {
        if (r.start > pos) runs.push({ text: text.slice(pos, r.start), b: false, i: false, u: false });
        runs.push({ text: text.slice(r.start, r.end), b: r.b, i: r.i, u: r.u });
        pos = r.end;
      }
      if (pos < text.length) runs.push({ text: text.slice(pos), b: false, i: false, u: false });
      return { cls: p.className, text, runs: runs.filter((r) => r.text), dual: p.getAttribute('dual') === 'true', scenestr: p.getAttribute('scenestr') };
    });
  }

  async exportScript(path = null) {
    const ed = this.active?.editor;
    if (!(ed instanceof ScriptEditor)) return this.toast('Open a script to export it.');
    const file = path || await api.dialogs.saveFile(`${this.project.docTitle(ed.res)}.fdx`, [
      { name: 'Final Draft', extensions: ['fdx'] }, { name: 'Fountain', extensions: ['fountain'] }, { name: 'Plain Text', extensions: ['txt'] }]);
    if (!file) return;
    const tp = {
      title: this.project.docTitle(ed.res), byline: ed.meta['CX.byline'] || (ed.meta.Author ? `Written by\n${ed.meta.Author}` : ''),
      author: ed.meta.Author, source: ed.meta['DC.source'], contact: ed.meta['CX.contact'], rights: ed.meta['DC.rights'],
    };
    const paras = this.exportParagraphs(ed);
    if (/\.fdx$/i.test(file)) {
      await api.files.writeText(file, toFDX(paras, tp));
      if (ed.mode === 'av') this.toast('Exported. Final Draft has no two-column A/V layout, so shots and audio follow each other.', 5000);
      else this.toast('Exported to Final Draft');
      return file;
    }
    await api.files.writeText(file, toFountain(paras, tp));
    this.toast('Exported');
    return file;
  }

  /* ------------------------------------------------------------------ */
  /* Small UI helpers                                                     */
  /* ------------------------------------------------------------------ */

  async prompt(title, label, value) {
    const dlg = $('#dlg-prompt');
    $('#prompt-title').textContent = title;
    $('#prompt-label').textContent = label;
    const input = $('#prompt-input');
    input.value = value || '';
    dlg.showModal();
    input.select();
    const r = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }));
    return r === 'ok' ? input.value.trim() : null;
  }

  /** fields: [key, label, value, options?] → {key: value} or null */
  async formDialog(title, fields) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg';
    const form = document.createElement('form');
    form.method = 'dialog';
    const h = document.createElement('h2'); h.textContent = title; form.append(h);
    const inputs = {};
    for (const [key, label, value, options, kind] of fields) {
      const l = document.createElement('label');
      l.style.marginBottom = '8px';
      const span = document.createElement('span'); span.textContent = label; span.style.minWidth = '130px';
      let input;
      if (options) {
        input = document.createElement('select');
        for (const o of options) { const op = document.createElement('option'); op.value = o; op.textContent = o; input.append(op); }
      } else if (kind === 'textarea' || /contact|source|byline/i.test(key)) {
        input = document.createElement('textarea'); input.rows = 2; input.style.flex = '1';
      } else input = document.createElement('input');
      input.value = value;
      inputs[key] = input;
      l.append(span, input);
      form.append(l);
    }
    const menu = document.createElement('menu');
    menu.innerHTML = '<button value="cancel" formnovalidate>Cancel</button><button value="ok" class="primary">OK</button>';
    form.append(menu);
    dlg.append(form);
    document.body.append(dlg);
    dlg.showModal();
    const r = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue), { once: true }));
    dlg.remove();
    if (r !== 'ok') return null;
    return Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]));
  }

  toast(msg, ms = 1800) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toast);
    this._toast = setTimeout(() => t.classList.remove('show'), ms);
  }
}

/**
 * Editors that have not been ported yet. The document's file is left
 * untouched, so opening and saving a project never loses its content.
 */
class PlaceholderEditor {
  constructor(project, res, type) {
    this.dirty = false;
    this.el = document.createElement('div');
    this.el.className = 'placeholder';
    const title = DOCTYPE_BY_ID[type]?.title || type || 'This item';
    this.el.innerHTML = '<h2></h2><p></p>';
    this.el.querySelector('h2').textContent = project.docTitle(res);
    this.el.querySelector('p').textContent = `${title} editing is coming in a later Cymrx milestone. `
      + 'Its content is preserved and will be saved unchanged with the project.';
  }

  async load() {}
}

const app = new App();
window.addEventListener('DOMContentLoaded', () => app.start());
export default app;
export { elementLabel };
