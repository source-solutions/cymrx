/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * A small RDF graph with an RDF/XML reader and writer, sufficient for the
 * project.rdf / local.rdf files used by Celtx 2.x projects.
 */

export const NS = {
  RDF: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  RDFS: 'http://www.w3.org/2000/01/rdf-schema#',
  DC: 'http://purl.org/dc/elements/1.1/',
  CX: 'http://celtx.com/NS/v1/',
  NC: 'http://home.netscape.com/NC-rdf#',
};

const PREFIXES = [
  ['RDF', NS.RDF], ['NC', NS.NC], ['dc', NS.DC], ['cx', NS.CX], ['rdfs', NS.RDFS],
];

const RES_BASE = 'http://celtx.com/res/';
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function mintURI(base = RES_BASE) {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let id = '';
  for (const b of bytes) id += ID_CHARS[b % ID_CHARS.length];
  return base + id;
}

export const res = (v) => ({ t: 'r', v });
export const lit = (v) => ({ t: 'l', v: String(v) });

export class Graph {
  constructor() {
    /** @type {Map<string, Map<string, Array<{t:string,v:string}>>>} */
    this.subjects = new Map();
    this._blank = 0;
  }

  _props(s, create) {
    let m = this.subjects.get(s);
    if (!m && create) { m = new Map(); this.subjects.set(s, m); }
    return m;
  }

  blank() { return `_:b${++this._blank}`; }

  add(s, p, o) {
    const props = this._props(s, true);
    const arr = props.get(p) || [];
    if (!arr.some((x) => x.t === o.t && x.v === o.v)) arr.push(o);
    props.set(p, arr);
  }

  set(s, p, o) {
    const props = this._props(s, true);
    if (o == null) props.delete(p);
    else props.set(p, [typeof o === 'string' ? lit(o) : o]);
  }

  remove(s, p, o) {
    const props = this._props(s, false);
    if (!props) return;
    if (o === undefined) { props.delete(p); return; }
    const arr = (props.get(p) || []).filter((x) => !(x.t === o.t && x.v === o.v));
    if (arr.length) props.set(p, arr); else props.delete(p);
  }

  removeSubject(s) { this.subjects.delete(s); }

  all(s, p) { return this._props(s, false)?.get(p) || []; }
  get(s, p) { return this.all(s, p)[0] || null; }
  /** Literal string value (or resource URI) of the first target, or ''. */
  str(s, p) { return this.get(s, p)?.v ?? ''; }

  has(s) { return this.subjects.has(s); }

  /** Subjects having predicate p with object o. */
  sources(p, o) {
    const out = [];
    for (const [s, props] of this.subjects) {
      if ((props.get(p) || []).some((x) => x.t === o.t && x.v === o.v)) out.push(s);
    }
    return out;
  }

  isa(s, typeURI) {
    return this.all(s, NS.RDF + 'type').some((o) => o.v === typeURI);
  }

  /* ---- containers (rdf:Seq) ---- */

  seq(s) {
    const props = this._props(s, false);
    if (!props) return [];
    const items = [];
    for (const [p, arr] of props) {
      const m = p.startsWith(NS.RDF + '_') && /^\d+$/.test(p.slice(NS.RDF.length + 1));
      if (m) for (const o of arr) items.push([Number(p.slice(NS.RDF.length + 1)), o]);
    }
    return items.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }

  setSeq(s, items) {
    const props = this._props(s, true);
    for (const p of [...props.keys()]) {
      if (p.startsWith(NS.RDF + '_') && /^\d+$/.test(p.slice(NS.RDF.length + 1))) props.delete(p);
    }
    if (!this.isa(s, NS.RDF + 'Seq')) this.add(s, NS.RDF + 'type', res(NS.RDF + 'Seq'));
    items.forEach((o, i) => props.set(`${NS.RDF}_${i + 1}`, [o]));
  }

  makeSeq(s = mintURI()) {
    this.setSeq(s, []);
    return s;
  }

  /** Every subject reachable from `root` via resource links. */
  reachable(roots) {
    const seen = new Set();
    const stack = [...roots];
    while (stack.length) {
      const s = stack.pop();
      if (seen.has(s)) continue;
      seen.add(s);
      const props = this.subjects.get(s);
      if (!props) continue;
      for (const arr of props.values())
        for (const o of arr) if (o.t === 'r' && this.subjects.has(o.v)) stack.push(o.v);
    }
    return seen;
  }
}

/* ------------------------------------------------------------------ */
/* Reading                                                              */
/* ------------------------------------------------------------------ */

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

/**
 * Older project and template files declare a DOCTYPE pointing at a chrome://
 * DTD and use its entities (e.g. &filmScript.label;). Strip the DOCTYPE and
 * resolve those entities from `entities`, falling back to the entity name.
 */
export function preprocessRDF(text, entities = {}) {
  let t = text.replace(/^﻿/, '');
  t = t.replace(/<!DOCTYPE[\s\S]*?\]>\s*/i, '').replace(/<!DOCTYPE[^>]*>\s*/i, '');
  t = t.replace(/&([A-Za-z_][\w.-]*);/g, (m, name) => {
    if (XML_ENTITIES.has(name)) return m;
    const v = entities[name] ?? humanizeEntity(name);
    return escapeXML(v);
  });
  return t;
}

function humanizeEntity(name) {
  return name.replace(/\.label$/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[._]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Parse RDF/XML text into a Graph. `parseXML` turns a string into a DOM
 * Document (DOMParser in the browser, xmldom in tests).
 */
export function parseRDF(text, parseXML, entities) {
  const doc = parseXML(preprocessRDF(text, entities));
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error('Invalid RDF/XML: ' + err.textContent.slice(0, 200));
  const root = doc.documentElement;
  const g = new Graph();
  if (!root || root.namespaceURI !== NS.RDF || root.localName !== 'RDF')
    throw new Error('Not an RDF/XML document');
  for (const el of elementChildren(root)) readNode(g, el);
  return g;
}

function elementChildren(el) {
  const out = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n);
  return out;
}

function rdfAttr(el, name) {
  if (el.hasAttributeNS(NS.RDF, name)) return el.getAttributeNS(NS.RDF, name);
  return null;
}

function readNode(g, el) {
  let s = rdfAttr(el, 'about');
  if (s == null) {
    const id = rdfAttr(el, 'ID');
    if (id != null) s = '#' + id;
    else {
      const nid = rdfAttr(el, 'nodeID');
      s = nid != null ? `_:${nid}` : g.blank();
    }
  }
  const type = (el.namespaceURI || '') + el.localName;
  if (type !== NS.RDF + 'Description') g.add(s, NS.RDF + 'type', res(type));

  // Property attributes.
  for (const a of Array.from(el.attributes)) {
    if (!a.namespaceURI || a.namespaceURI === NS.RDF) continue;
    if (a.namespaceURI === 'http://www.w3.org/2000/xmlns/') continue;
    g.add(s, a.namespaceURI + a.localName, lit(a.value));
  }

  // Property elements.
  let li = 0;
  for (const pe of elementChildren(el)) {
    let p = (pe.namespaceURI || '') + pe.localName;
    if (p === NS.RDF + 'li') p = `${NS.RDF}_${++li}`;
    const resource = rdfAttr(pe, 'resource');
    const nodeID = rdfAttr(pe, 'nodeID');
    if (resource != null) { g.add(s, p, res(resource)); continue; }
    if (nodeID != null) { g.add(s, p, res(`_:${nodeID}`)); continue; }
    const kids = elementChildren(pe);
    if (rdfAttr(pe, 'parseType') === 'Resource') {
      const b = g.blank();
      g.add(s, p, res(b));
      for (const k of kids) readPropertyInto(g, b, k);
      continue;
    }
    if (kids.length) {
      g.add(s, p, res(readNode(g, kids[0])));
      continue;
    }
    g.add(s, p, lit(pe.textContent));
  }
  return s;
}

function readPropertyInto(g, s, pe) {
  const p = (pe.namespaceURI || '') + pe.localName;
  const resource = rdfAttr(pe, 'resource');
  if (resource != null) g.add(s, p, res(resource));
  else g.add(s, p, lit(pe.textContent));
}

/* ------------------------------------------------------------------ */
/* Writing                                                              */
/* ------------------------------------------------------------------ */

export function escapeXML(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function qname(uri, prefixes) {
  for (const [pfx, ns] of prefixes) {
    if (uri.startsWith(ns)) {
      const local = uri.slice(ns.length);
      if (/^[A-Za-z_][\w.-]*$/.test(local)) return `${pfx}:${local}`;
    }
  }
  return null;
}

function splitURI(uri) {
  const m = uri.match(/^(.*[#/])([A-Za-z_][\w.-]*)$/);
  return m ? [m[1], m[2]] : null;
}

/** Serialize a graph as RDF/XML, in the style Mozilla's serializer used. */
export function serializeRDF(g) {
  const prefixes = PREFIXES.slice();
  const ensurePrefix = (uri) => {
    if (qname(uri, prefixes)) return;
    const parts = splitURI(uri);
    if (!parts) throw new Error(`Cannot serialize predicate URI ${uri}`);
    prefixes.push([`ns${prefixes.length}`, parts[0]]);
  };
  for (const props of g.subjects.values()) {
    for (const [p, arr] of props) {
      if (!/^.*_\d+$/.test(p) || !p.startsWith(NS.RDF)) ensurePrefix(p);
      if (p === NS.RDF + 'type') for (const o of arr) ensurePrefix(o.v);
    }
  }

  const lines = ['<?xml version="1.0"?>', ''];
  const nsDecls = prefixes.map(([p, ns]) => `xmlns:${p}="${escapeXML(ns)}"`);
  lines.push(`<RDF:RDF ${nsDecls.join('\n         ')}>`);

  const subjAttr = (s) => s.startsWith('_:')
    ? `RDF:nodeID="${escapeXML(s.slice(2))}"`
    : `RDF:about="${escapeXML(s)}"`;
  const objAttr = (o) => o.v.startsWith('_:')
    ? `RDF:nodeID="${escapeXML(o.v.slice(2))}"`
    : `RDF:resource="${escapeXML(o.v)}"`;

  for (const [s, props] of g.subjects) {
    if (props.size === 0) continue;
    const types = (props.get(NS.RDF + 'type') || []).filter((o) => o.t === 'r');
    const tag = types.length ? qname(types[0].v, prefixes) : 'RDF:Description';
    const extraTypes = types.slice(1);
    const isSeq = types.length && types[0].v === NS.RDF + 'Seq';

    const attrs = [subjAttr(s)];
    const children = [];
    for (const [p, arr] of props) {
      if (p === NS.RDF + 'type') continue;
      const ord = p.startsWith(NS.RDF + '_') ? p.slice(NS.RDF.length + 1) : null;
      if (ord && /^\d+$/.test(ord)) continue; // container members below
      const q = qname(p, prefixes);
      for (const o of arr) {
        if (o.t === 'r') children.push(`    <${q} ${objAttr(o)}/>`);
        else if (/[\n<>&"]/.test(o.v) || arr.length > 1 || o.v.length > 80)
          children.push(`    <${q}>${escapeXML(o.v)}</${q}>`);
        else attrs.push(`${q}="${escapeXML(o.v)}"`);
      }
    }
    for (const t of extraTypes)
      children.push(`    <RDF:type RDF:resource="${escapeXML(t.v)}"/>`);
    const members = g.seq(s);
    for (const o of members) {
      if (o.t === 'r') children.push(`    <RDF:li ${objAttr(o)}/>`);
      else children.push(`    <RDF:li>${escapeXML(o.v)}</RDF:li>`);
    }
    if (!isSeq && members.length && tag === 'RDF:Description') {
      // members on a non-Seq node: keep them as explicit ordinals
      children.splice(children.length - members.length, members.length,
        ...members.map((o, i) => (o.t === 'r'
          ? `    <RDF:_${i + 1} ${objAttr(o)}/>`
          : `    <RDF:_${i + 1}>${escapeXML(o.v)}</RDF:_${i + 1}>`)));
    }

    const indent = ' '.repeat(tag.length + 3);
    const open = `  <${tag} ${attrs.join('\n' + indent)}`;
    if (children.length) lines.push(`${open}>`, ...children, `  </${tag}>`);
    else lines.push(`${open}/>`);
  }
  lines.push('</RDF:RDF>', '');
  return lines.join('\n');
}
