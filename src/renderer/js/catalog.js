/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Catalog and breakdown model over project.rdf, compatible with the
 * Celtx 2.x layout:
 *  - items are typed resources (cx:Cast, cx:Props, …) with dc:title,
 *    dc:description, cx:tags, cx:comments; form-specific fields live at
 *    <project URI>/NS/<form>-<field>;
 *  - a catalog document lists items in cx:members (a Seq) and groups them
 *    in cx:departments (a Seq of cx:DepartmentList nodes, each also a Seq
 *    of items with cx:department and cx:size);
 *  - a scene record (cx:Scene) has the same per-department structure in
 *    cx:members, plus cx:markup listing items tagged in the script text;
 *  - in script HTML a tagged phrase is <span class="props" ref="item URI">.
 */
import { NS, res, lit, mintURI } from './rdf.js';

const CX = NS.CX;
const DC = NS.DC;
const RDF = NS.RDF;

/* Colour groups follow the original breakdown palette. */
const C = { green: '#3a9a00', brown: '#7a4a1c', blue: '#1f4fd1', violet: '#8a2be2', orange: '#e8650a', pink: '#d63bd6', red: '#d42020', yellow: '#c49a00' };

/** [type local name, span class, label, colour] */
export const DEPARTMENTS = [
  ['Cast', 'cast', 'Cast', C.red],
  ['Extras', 'extras', 'Extras', C.red],
  ['Actor', 'actor', 'Actors', C.red],
  ['Crew', 'crew', 'Crew', C.red],
  ['Location', 'location', 'Locations', C.yellow],
  ['Set', 'set', 'Sets', C.blue],
  ['SetDressing', 'setdressing', 'Set Dressing', C.blue],
  ['Props', 'props', 'Props', C.violet],
  ['Wardrobe', 'wardrobe', 'Wardrobe', C.violet],
  ['Makeup', 'makeup', 'Makeup', C.violet],
  ['Hair', 'hair', 'Hair', C.violet],
  ['Weapons', 'weapons', 'Weapons', C.violet],
  ['Vehicles', 'vehicles', 'Vehicles', C.pink],
  ['Animals', 'animals', 'Animals', C.pink],
  ['AnimalHandler', 'handler', 'Animal Handlers', C.pink],
  ['Livestock', 'livestock', 'Livestock', C.pink],
  ['Greenery', 'greenery', 'Greenery', C.pink],
  ['Misc', 'misc', 'Miscellaneous', C.pink],
  ['SpecialFX', 'specialfx', 'Special Effects', C.blue],
  ['MechFX', 'mechfx', 'Mechanical Effects', C.orange],
  ['OpticalFX', 'opticalfx', 'Optical Effects', C.green],
  ['CGI', 'cgi', 'CGI', C.blue],
  ['Stunts', 'stunts', 'Stunts', C.orange],
  ['SpecialEquipment', 'equip', 'Special Equipment', C.orange],
  ['Camera', 'camera', 'Camera', C.green],
  ['Lights', 'lights', 'Lighting', C.green],
  ['Electrics', 'electrics', 'Electrics', C.green],
  ['Sound', 'sound', 'Sound', C.brown],
  ['SoundFX', 'soundfx', 'Sound Effects', C.brown],
  ['Music', 'music', 'Music', C.brown],
  ['Construction', 'construction', 'Construction', C.blue],
  ['Painting', 'painting', 'Painting', C.blue],
  ['Security', 'security', 'Security', C.yellow],
  ['AdditionalLabour', 'addlabour', 'Additional Labour', C.yellow],
  ['ProductionNotes', 'prodnotes', 'Production Notes', C.yellow],
].map(([id, cls, label, colour]) => ({ id, uri: CX + id, cls, label, colour }));

export const DEPT_BY_ID = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, d]));
export const DEPT_BY_CLASS = Object.fromEntries(DEPARTMENTS.map((d) => [d.cls, d]));
export const DEPT_BY_URI = Object.fromEntries(DEPARTMENTS.map((d) => [d.uri, d]));

/* Form layouts per item type: [field, label, kind]. Field names match the
 * original forms so existing project data is shown. */
const CONTACT = [['contact-name', 'Contact', 'text'], ['contact-email', 'Email', 'text'], ['contact-phone', 'Phone', 'text'],
  ['contact-cell', 'Mobile', 'text'], ['contact-address', 'Address', 'area'], ['contact-comments', 'Contact notes', 'area']];
const SOURCING = [['size', 'Size', 'text'], ['color', 'Colour', 'text'], ['era', 'Period', 'text'], ['procure', 'Source (buy/rent/make/borrow)', 'text'],
  ['cost', 'Cost', 'text'], ['dateNeeded', 'Date needed', 'date'], ['dateReturn', 'Return date', 'date']];
export const FORMS = {
  actor: [['role', 'Role', 'text'], ['considered-for', 'Considered for', 'text'], ['selected-for', 'Cast as', 'text'],
    ['startDate', 'Start date', 'date'], ['endDate', 'End date', 'date'], ['height', 'Height', 'text'], ['weight', 'Weight', 'text'],
    ['eyes', 'Eyes', 'text'], ['hair', 'Hair', 'text'], ['dob', 'Date of birth', 'date'], ...CONTACT],
  character: [['full-name', 'Full name', 'text'], ['age', 'Age', 'text'], ['dist_feat', 'Distinguishing features', 'text'],
    ['hair', 'Hair', 'text'], ['eyes', 'Eyes', 'text'], ['height', 'Height', 'text'], ['weight', 'Weight', 'text'],
    ['traits', 'Traits', 'area'], ['princ_func', 'Role in story', 'area'], ['goal', 'Goal', 'area'], ['ach_goal', 'Does the character achieve it?', 'area'],
    ['fam_back', 'Family background', 'area'], ['habits', 'Habits', 'area'], ['education', 'Education', 'area'],
    ['person', 'Personality', 'area'], ['likes', 'Likes', 'area'], ['dislikes', 'Dislikes', 'area']],
  crew: [['crewFullName', 'Full name', 'text'], ['crewDepartment', 'Department', 'text'], ['crewJobTitle', 'Job title', 'text'],
    ['startDate', 'Start date', 'date'], ['endDate', 'End date', 'date'], ...CONTACT],
  location: [['address', 'Address', 'area'], ['scouted-for', 'Scouted for', 'text'], ['dates-available', 'Dates available', 'text'],
    ['square-footage', 'Size', 'text'], ['rental-cost', 'Rental cost', 'text'], ['elevator', 'Elevator', 'text'],
    ['power-capabilities', 'Power', 'text'], ['light-sources', 'Light sources', 'text'], ['noise-sources', 'Noise sources', 'text'],
    ['washroom-locations', 'Washrooms', 'text'], ['parking-information', 'Parking', 'text'], ['facility-comments', 'Facility notes', 'area'],
    ...CONTACT.filter(([f]) => f !== 'contact-address')],
  prop: [['charactersUsed', 'Used by', 'text'], ...SOURCING, ...CONTACT],
  wardrobe: [['character', 'Worn by', 'text'], ...SOURCING, ...CONTACT],
  scene: [['alter-name', 'Alternative title', 'text'], ['event', 'Event', 'area'], ['plot', 'Plot point', 'area'], ['chars', 'Characters', 'text'],
    ['set', 'Set', 'text'], ['when', 'When', 'text'], ['mood', 'Mood', 'text'], ['protagonist', 'Protagonist', 'text'],
    ['antagonist', 'Antagonist', 'text'], ['pro_goal', 'Protagonist’s goal', 'area'], ['an_goal', 'Antagonist’s goal', 'area'],
    ['pro_achieve', 'Protagonist succeeds?', 'text'], ['an_achieve', 'Antagonist succeeds?', 'text']],
  generic: [],
};

/**
 * Celtx 2.x "item documents": library items that open a form for one
 * production item. doctype → item type (the cx:category in doctypes.rdf).
 */
export const ITEM_DOCTYPES = {
  CharacterDocument: 'Cast', ActorDocument: 'Actor', CrewDocument: 'Crew', SceneDocument: 'SceneDetails',
  LocationDocument: 'Location', PropDocument: 'Props', WardrobeDocument: 'Wardrobe',
  AdditionalLabourDocument: 'AdditionalLabour', AnimalHandlerDocument: 'AnimalHandler', AnimalsDocument: 'Animals',
  CameraDocument: 'Camera', CGIDocument: 'CGI', ConstructionDocument: 'Construction', ElectricsDocument: 'Electrics',
  ExtrasDocument: 'Extras', GreeneryDocument: 'Greenery', HairDocument: 'Hair', LightsDocument: 'Lights',
  LivestockDocument: 'Livestock', MakeupDocument: 'Makeup', MechFXDocument: 'MechFX', MiscDocument: 'Misc',
  MusicDocument: 'Music', OpticalFXDocument: 'OpticalFX', PaintingDocument: 'Painting',
  ProductionNotesDocument: 'ProductionNotes', SecurityDocument: 'Security', SetDocument: 'Set',
  SetDressingDocument: 'SetDressing', SoundDocument: 'Sound', SoundFXDocument: 'SoundFX',
  SpecialEquipmentDocument: 'SpecialEquipment', SpecialFXDocument: 'SpecialFX', StoryboardDocument: 'Storyboard',
  StuntsDocument: 'Stunts', VehiclesDocument: 'Vehicles', WeaponsDocument: 'Weapons',
};

export function formNameForType(typeId) {
  switch (typeId) {
    case 'Actor': return 'actor';
    case 'Cast': return 'character';
    case 'Crew': return 'crew';
    case 'Location': return 'location';
    case 'Props': return 'prop';
    case 'Scene': case 'SceneDetails': return 'scene';
    case 'Wardrobe': return 'wardrobe';
    default: return 'generic';
  }
}

const STANDARD = {
  title: DC + 'title', description: DC + 'description', comments: CX + 'comments', tags: CX + 'tags',
  'script-name': CX + 'scriptName', actor: CX + 'actor', department: CX + 'department',
};

export class Catalog {
  /** @param {import('./project.js').Project} project */
  constructor(project) {
    this.project = project;
    this.g = project.g;
  }

  /* ---------------- items ---------------- */

  typeOf(item) {
    for (const o of this.g.all(item, RDF + 'type')) if (DEPT_BY_URI[o.v]) return DEPT_BY_URI[o.v].id;
    return null;
  }

  /** Item type including the non-catalog ones (SceneDetails, Storyboard). */
  anyTypeOf(item) {
    const t = this.typeOf(item);
    if (t) return t;
    for (const o of this.g.all(item, RDF + 'type')) {
      if (o.v === CX + 'SceneDetails') return 'SceneDetails';
      if (o.v === CX + 'Storyboard') return 'Storyboard';
    }
    return null;
  }

  formFor(item) { return formNameForType(this.anyTypeOf(item)); }

  /**
   * The production item behind an item document, as Celtx 2.9.7 resolved
   * it: the dc:source link if present; otherwise (with `create`) a new item
   * of the document's category, titled like the document and linked back.
   * Returns null for documents that are not item documents.
   */
  itemForDocument(doc, { create = false } = {}) {
    const linked = this.g.get(doc, DC + 'source')?.v;
    if (linked && this.g.has(linked)) return linked;
    const dt = this.g.get(doc, CX + 'doctype')?.v || '';
    const type = ITEM_DOCTYPES[dt.startsWith(CX) ? dt.slice(CX.length) : dt];
    if (!type) return null;
    if (!create) return null;
    const r = mintURI();
    this.g.add(r, RDF + 'type', res(CX + type));
    this.g.set(r, DC + 'title', lit(this.g.str(doc, DC + 'title') || 'Untitled'));
    this.g.set(doc, DC + 'source', res(r));
    if (DEPT_BY_ID[type]) this.listInCatalog(this.project.masterCatalog, r);
    this.project.touch('catalog');
    return r;
  }

  isItem(r) { return !!this.typeOf(r); }

  catalogMembersSeq(catalogDoc = this.project.masterCatalog) {
    let s = this.g.get(catalogDoc, CX + 'members')?.v;
    if (!s) { s = this.g.makeSeq(); this.g.set(catalogDoc, CX + 'members', res(s)); }
    return s;
  }

  /** Items listed in a catalog (master by default), in order. */
  items(catalogDoc = this.project.masterCatalog) {
    const seq = this.g.get(catalogDoc, CX + 'members')?.v;
    const listed = seq ? this.g.seq(seq).map((o) => o.v).filter((r) => this.isItem(r)) : [];
    if (catalogDoc !== this.project.masterCatalog) return listed;
    // The master catalog also shows any item present in the project.
    const seen = new Set(listed);
    for (const [s] of this.g.subjects) if (!seen.has(s) && this.isItem(s)) { listed.push(s); seen.add(s); }
    return listed;
  }

  title(item) { return this.g.str(item, DC + 'title'); }

  predicate(form, field) {
    if (STANDARD[field]) return STANDARD[field];
    return `${this.project.res}/NS/${form}-${field}`;
  }

  get(item, field, form = this.formFor(item)) {
    return this.g.str(item, this.predicate(form, field));
  }

  set(item, field, value, form = this.formFor(item)) {
    const p = this.predicate(form, field);
    if (value == null || value === '') this.g.remove(item, p);
    else this.g.set(item, p, lit(value));
    this.project.touch('catalog');
  }

  find(typeId, title) {
    const t = title.trim().toUpperCase();
    return this.items().find((r) => this.typeOf(r) === typeId && this.title(r).trim().toUpperCase() === t) || null;
  }

  /** Create an item and list it in the master catalog (and `catalogDoc`). */
  addItem(typeId, title, catalogDoc = null) {
    const r = mintURI();
    this.g.add(r, RDF + 'type', res(CX + typeId));
    this.g.set(r, DC + 'title', lit(title));
    for (const doc of new Set([this.project.masterCatalog, catalogDoc].filter(Boolean))) this.listInCatalog(doc, r);
    this.project.touch('catalog');
    return r;
  }

  findOrAdd(typeId, title) {
    return this.find(typeId, title) || this.addItem(typeId, title);
  }

  listInCatalog(doc, item) {
    const seq = this.catalogMembersSeq(doc);
    if (!this.g.seq(seq).some((o) => o.v === item)) this.g.setSeq(seq, [...this.g.seq(seq), res(item)]);
    this._addToDeptLists(doc, CX + 'departments', item);
  }

  /** Remove an item from the project entirely (catalogs, scenes). */
  removeItem(item) {
    for (const [s] of [...this.g.subjects]) {
      if (s === item) continue;
      const members = this.g.seq(s);
      if (members.some((o) => o.v === item)) {
        this.g.setSeq(s, members.filter((o) => o.v !== item));
        if (this.g.isa(s, CX + 'DepartmentList')) this.g.set(s, CX + 'size', lit(String(this.g.seq(s).length)));
      }
    }
    // Drop references such as cx:actor pointing at it.
    for (const [, props] of this.g.subjects) {
      for (const [p, arr] of props) {
        const kept = arr.filter((o) => !(o.t === 'r' && o.v === item));
        if (kept.length !== arr.length) { if (kept.length) props.set(p, kept); else props.delete(p); }
      }
    }
    this.g.removeSubject(item);
    this.project.touch('catalog');
  }

  /* ---------------- department lists ---------------- */

  _deptListsSeq(owner, prop, create = true) {
    let s = this.g.get(owner, prop)?.v;
    if (!s && create) { s = this.g.makeSeq(); this.g.set(owner, prop, res(s)); }
    return s;
  }

  _deptList(owner, prop, typeId, create = true) {
    const seq = this._deptListsSeq(owner, prop, create);
    if (!seq) return null;
    for (const o of this.g.seq(seq)) {
      if (this.g.get(o.v, CX + 'department')?.v === CX + typeId) return o.v;
    }
    if (!create) return null;
    const dl = this.g.makeSeq(mintURI('rdf:#$'));
    this.g.add(dl, RDF + 'type', res(CX + 'DepartmentList'));
    this.g.set(dl, CX + 'department', res(CX + typeId));
    this.g.set(dl, CX + 'size', lit('0'));
    this.g.setSeq(seq, [...this.g.seq(seq), res(dl)]);
    return dl;
  }

  _addToDeptLists(owner, prop, item) {
    const type = this.typeOf(item);
    if (!type) return;
    const dl = this._deptList(owner, prop, type, true);
    const members = this.g.seq(dl);
    if (!members.some((o) => o.v === item)) {
      this.g.setSeq(dl, [...members, res(item)]);
      this.g.set(dl, CX + 'size', lit(String(members.length + 1)));
    }
  }

  _removeFromDeptLists(owner, prop, item) {
    const seq = this._deptListsSeq(owner, prop, false);
    if (!seq) return;
    for (const o of this.g.seq(seq)) {
      const m = this.g.seq(o.v);
      if (m.some((x) => x.v === item)) {
        const kept = m.filter((x) => x.v !== item);
        this.g.setSeq(o.v, kept);
        this.g.set(o.v, CX + 'size', lit(String(kept.length)));
      }
    }
  }

  /* ---------------- scene breakdown ---------------- */

  /** Items in a scene's breakdown, grouped: [{dept, items:[uri]}]. */
  sceneBreakdown(scene) {
    const seq = this._deptListsSeq(scene, CX + 'members', false);
    const groups = new Map();
    if (seq) {
      for (const o of this.g.seq(seq)) {
        const dept = DEPT_BY_URI[this.g.get(o.v, CX + 'department')?.v];
        if (!dept) continue;
        const items = this.g.seq(o.v).map((x) => x.v).filter((r) => this.g.has(r));
        if (items.length) groups.set(dept.id, [...(groups.get(dept.id) || []), ...items]);
      }
    }
    return DEPARTMENTS.filter((d) => groups.has(d.id)).map((d) => ({ dept: d, items: [...new Set(groups.get(d.id))] }));
  }

  sceneItems(scene) { return this.sceneBreakdown(scene).flatMap((g) => g.items); }

  addToScene(scene, item, { markup = false } = {}) {
    this._addToDeptLists(scene, CX + 'members', item);
    if (markup) {
      const m = this._deptListsSeq(scene, CX + 'markup', true);
      if (!this.g.seq(m).some((o) => o.v === item)) this.g.setSeq(m, [...this.g.seq(m), res(item)]);
    }
    this.project.touch('catalog');
  }

  removeFromScene(scene, item) {
    this._removeFromDeptLists(scene, CX + 'members', item);
    const m = this.g.get(scene, CX + 'markup')?.v;
    if (m) this.g.setSeq(m, this.g.seq(m).filter((o) => o.v !== item));
    this.project.touch('catalog');
  }

  /** Scene records (across all scripts) whose breakdown includes item. */
  scenesUsing(item) {
    const out = [];
    for (const [s] of this.g.subjects) {
      if (!this.g.isa(s, CX + 'Scene') && !this.g.str(s, CX + 'sceneid')) continue;
      if (this.sceneItems(s).includes(item)) out.push(s);
    }
    return out.sort((a, b) => Number(this.g.str(a, CX + 'ordinal')) - Number(this.g.str(b, CX + 'ordinal')));
  }
}
