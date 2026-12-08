/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * The project model: a typed view over project.rdf.
 */
import { Graph, NS, res, lit, mintURI, parseRDF, serializeRDF } from './rdf.js';

const T = (local) => NS.CX + local;
const P = {
  type: NS.RDF + 'type',
  title: NS.DC + 'title',
  description: NS.DC + 'description',
  modified: NS.DC + 'modified',
  components: T('components'),
  projectRoot: T('projectRoot'),
  doctype: T('doctype'),
  localFile: T('localFile'),
  fileVersion: T('fileVersion'),
  scriptMember: T('members'),
};

/** Document types users can add, in menu order. */
export const DOCTYPES = [
  { id: 'ScriptDocument', title: 'Screenplay', group: 'Scripts', file: 'script', ext: 'html' },
  { id: 'TheatreDocument', title: 'Stage Play', group: 'Scripts', file: 'script', ext: 'html' },
  { id: 'AVDocument', title: 'Audio-Visual', group: 'Scripts', file: 'script', ext: 'html' },
  { id: 'RadioDocument', title: 'Audio Play', group: 'Scripts', file: 'script', ext: 'html' },
  { id: 'ComicDocument', title: 'Comic Book', group: 'Scripts', file: 'script', ext: 'html' },
  { id: 'TextDocument', title: 'Text / Novel', group: 'Writing', file: 'text', ext: 'html' },
  { id: 'OutlineDocument', title: 'Outline', group: 'Writing', file: 'outline', ext: 'html' },
  { id: 'CharacterOutlineDocument', title: 'Character Outline', group: 'Writing', file: 'charoutline', ext: 'html' },
  { id: 'StoryboardDocument2', title: 'Storyboard', group: 'Production', file: 'storyboard', ext: 'xml' },
  { id: 'SingleShotDocument', title: 'Shot Setup', group: 'Production', file: 'setup', ext: 'svg' },
  { id: 'ScheduleDocument', title: 'Schedule', group: 'Production', file: 'schedule', ext: 'ics' },
  { id: 'CalendarDocument', title: 'Calendar', group: 'Production', file: 'calendar', ext: 'ics' },
  { id: 'ScriptReportDocument', title: 'Report', group: 'Production', file: null },
  { id: 'CatalogDocument', title: 'Catalog', group: 'Production', file: null },
  { id: 'BookmarkDocument', title: 'Bookmark', group: 'Other', file: null },
  { id: 'ExternalDocument', title: 'File', group: 'Other', file: null },
];

export const DOCTYPE_BY_ID = Object.fromEntries(DOCTYPES.map((d) => [d.id, d]));

export const FOLDER = 'folder';

export class Project {
  /**
   * @param {Graph} graph
   * @param {{workdir:string, path:string|null}} location
   */
  constructor(graph, location) {
    this.g = graph;
    this.workdir = location.workdir;
    this.path = location.path || null;
    this.dirty = false;
    this.listeners = new Set();
    this._init();
  }

  static parse(text, parseXML, location, entities) {
    return new Project(parseRDF(text, parseXML, entities), location);
  }

  static createEmpty(location, title = 'Untitled Project') {
    const g = new Graph();
    const p = 'http://celtx.com/project/' + mintURI('').slice(0, 12);
    g.add(p, P.type, res(T('Project')));
    g.set(p, P.title, lit(title));
    g.set(p, P.fileVersion, lit('1.4'));
    return new Project(g, location);
  }

  _init() {
    const g = this.g;
    this.res = g.sources(P.type, res(T('Project')))[0];
    if (!this.res) throw new Error('This project file has no cx:Project resource.');
    let comps = g.get(this.res, P.components)?.v;
    if (!comps) {
      comps = g.makeSeq();
      g.set(this.res, P.components, res(comps));
    }
    // Locate (or create) the single project-root pseudo-folder.
    const top = g.seq(comps);
    if (top.length === 1 && g.str(top[0].v, P.projectRoot) === 'true') {
      this.root = top[0].v;
    } else {
      // Older layout: components *is* the root. Wrap it, as Celtx did.
      this.root = comps;
      g.set(this.root, P.projectRoot, lit('true'));
      if (!g.str(this.root, P.title)) g.set(this.root, P.title, lit(this.title));
      const wrapper = g.makeSeq();
      g.setSeq(wrapper, [res(this.root)]);
      g.set(this.res, P.components, res(wrapper));
    }
    // Ensure there is a master catalog as the first root item.
    const first = g.seq(this.root)[0];
    if (!first || this.doctype(first.v) !== 'CatalogDocument') {
      const cat = this._newDocResource('CatalogDocument', 'Master Catalog');
      g.setSeq(this.root, [res(cat), ...g.seq(this.root)]);
    }
    this.masterCatalog = g.seq(this.root)[0].v;
  }

  /* ---- events ---- */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  touch(what = 'tree') {
    this.dirty = true;
    this.g.set(this.res, P.modified, lit(new Date().toISOString().replace(/\.\d+Z$/, 'Z')));
    for (const fn of this.listeners) fn(what);
  }

  /* ---- project properties ---- */
  get title() { return this.g.str(this.res, P.title) || 'Untitled Project'; }
  set title(v) {
    this.g.set(this.res, P.title, lit(v));
    this.g.set(this.root, P.title, lit(v));
    this.touch('title');
  }

  /* ---- tree ---- */
  /**
   * Celtx types folders cx:Folder; an empty folder is saved with only that
   * type (no RDF:Seq), so check both.
   */
  isFolder(r) {
    if (this.g.get(r, P.doctype)) return false;
    if (this.g.isa(r, NS.CX + 'Folder') || this.g.isa(r, NS.RDF + 'Seq')) return true;
    // Older Celtx releases wrote empty folders as a bare title: no type and
    // no file. Anything with a file is left alone (shown as unsupported).
    return !this.g.get(r, P.type) && !this.g.get(r, P.localFile);
  }
  doctype(r) {
    const d = this.g.get(r, P.doctype)?.v || '';
    return d.startsWith(NS.CX) ? d.slice(NS.CX.length) : d;
  }
  docTitle(r) { return this.g.str(r, P.title) || '(untitled)'; }
  setDocTitle(r, v) { this.g.set(r, P.title, lit(v)); this.touch('tree'); }
  localFile(r) { return this.g.str(r, P.localFile) || null; }
  setLocalFile(r, name) { this.g.set(r, P.localFile, lit(name)); this.touch('tree'); }
  children(folder) { return this.g.seq(folder).map((o) => o.v); }
  prop(r, local) { return this.g.str(r, T(local)); }
  setProp(r, local, v) {
    if (v == null || v === '') this.g.remove(r, T(local));
    else this.g.set(r, T(local), lit(v));
    this.touch('props');
  }

  /** Depth-first list of {res, depth, parent, folder} for the library tree. */
  tree() {
    const out = [];
    const walk = (folder, depth) => {
      for (const r of this.children(folder)) {
        const folderish = this.isFolder(r);
        out.push({ res: r, depth, parent: folder, folder: folderish });
        if (folderish) walk(r, depth + 1);
      }
    };
    walk(this.root, 0);
    return out;
  }

  parentOf(r) {
    for (const s of this.g.sources(NS.RDF + 'type', res(NS.RDF + 'Seq')))
      if (this.g.seq(s).some((o) => o.v === r) && s !== this.g.get(this.res, P.components)?.v) return s;
    return null;
  }

  _newDocResource(doctypeId, title) {
    const r = mintURI();
    this.g.add(r, P.type, res(T('Document')));
    this.g.set(r, P.title, lit(title));
    this.g.set(r, P.doctype, res(T(doctypeId)));
    return r;
  }

  /** Create a document; returns its resource URI. File content is separate. */
  addDocument(doctypeId, title, folder = this.root, index = -1) {
    const r = this._newDocResource(doctypeId, title);
    const dt = DOCTYPE_BY_ID[doctypeId];
    if (dt?.file) this.g.set(r, P.localFile, lit(this.uniqueFileName(dt.file, dt.ext)));
    this.insert(folder, r, index);
    return r;
  }

  addFolder(title, folder = this.root, index = -1) {
    const r = this.g.makeSeq();
    this.g.add(r, P.type, res(T('Folder')));
    this.g.set(r, P.title, lit(title));
    this.insert(folder, r, index);
    return r;
  }

  insert(folder, r, index = -1) {
    const items = this.g.seq(folder).filter((o) => o.v !== r);
    if (index < 0 || index > items.length) items.push(res(r));
    else items.splice(index, 0, res(r));
    this.g.setSeq(folder, items);
    this.touch('tree');
  }

  move(r, folder, index) {
    if (r === this.masterCatalog) return;
    if (r === folder || this._contains(r, folder)) return; // no cycles
    const from = this.parentOf(r);
    if (from) this.g.setSeq(from, this.g.seq(from).filter((o) => o.v !== r));
    this.insert(folder, r, index);
  }

  _contains(ancestor, r) {
    if (!this.isFolder(ancestor)) return false;
    return this.children(ancestor).some((c) => c === r || this._contains(c, r));
  }

  /** Detach from the tree. Returns local files that are no longer used. */
  remove(r) {
    if (r === this.masterCatalog) return [];
    const from = this.parentOf(r);
    if (from) this.g.setSeq(from, this.g.seq(from).filter((o) => o.v !== r));
    const files = [];
    const drop = (x) => {
      if (this.isFolder(x)) this.children(x).forEach(drop);
      const f = this.localFile(x);
      if (f) files.push(f);
      this.g.removeSubject(x);
    };
    drop(r);
    this.touch('tree');
    return files;
  }

  uniqueFileName(stem, ext) {
    const used = new Set();
    for (const props of this.g.subjects.values())
      for (const o of props.get(P.localFile) || []) used.add(o.v);
    for (;;) {
      const name = `${stem}-${mintURI('').slice(0, 3).toLowerCase()}.${ext}`;
      if (!used.has(name)) return name;
    }
  }

  /** Every script-like document, in tree order. */
  scripts() {
    return this.tree().filter((n) => ['ScriptDocument', 'TheatreDocument', 'AVDocument',
      'RadioDocument', 'ComicDocument'].includes(this.doctype(n.res))).map((n) => n.res);
  }

  serialize() { return serializeRDF(this.g); }
}

export { P as PROPS, T as cx };
