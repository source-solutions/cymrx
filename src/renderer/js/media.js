/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Project media: cx:Image resources (dc:title, cx:localFile, cx:thumbnail,
 * cx:width, cx:height) referenced from storyboards (cx:media on the
 * document) and catalog items (cx:media on the item).
 */
import { NS, res, lit, mintURI } from './rdf.js';

const CX = NS.CX;
const DC = NS.DC;

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];

/** Measure an image file (renderer only). */
function measure(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export class Media {
  constructor(project) {
    this.project = project;
    this.g = project.g;
  }

  /** Import a file from disk as a new cx:Image resource. */
  async importImage(srcPath) {
    const api = window.cymrx.project;
    const name = await api.importFile(this.project.workdir, srcPath);
    const r = mintURI();
    this.g.add(r, NS.RDF + 'type', res(CX + 'Image'));
    this.g.set(r, DC + 'title', lit(srcPath.split(/[\\/]/).pop()));
    this.g.set(r, CX + 'localFile', lit(name));
    const size = await measure(await api.fileURL(this.project.workdir, name));
    if (size) {
      this.g.set(r, CX + 'width', lit(String(size.w)));
      this.g.set(r, CX + 'height', lit(String(size.h)));
    }
    this.project.touch('media');
    return r;
  }

  file(imageRes) { return this.g.str(imageRes, CX + 'localFile') || null; }
  thumbnail(imageRes) { return this.g.str(imageRes, CX + 'thumbnail') || null; }
  title(imageRes) { return this.g.str(imageRes, DC + 'title'); }

  /** file:// URL for an image (thumbnail preferred when `thumb`). */
  async url(imageRes, thumb = false) {
    const f = (thumb && this.thumbnail(imageRes)) || this.file(imageRes);
    if (!f) return null;
    const st = await window.cymrx.project.stat(this.project.workdir, f);
    if (!st) return null;
    return window.cymrx.project.fileURL(this.project.workdir, f);
  }

  /* ---- cx:media lists (on a document or a catalog item) ---- */

  listSeq(owner, create = true) {
    let s = this.g.get(owner, CX + 'media')?.v;
    if (!s && create) { s = this.g.makeSeq(); this.g.set(owner, CX + 'media', res(s)); }
    return s;
  }

  list(owner) {
    const s = this.listSeq(owner, false);
    return s ? this.g.seq(s).map((o) => o.v) : [];
  }

  setList(owner, images) {
    this.g.setSeq(this.listSeq(owner, true), images.map((r) => res(r)));
    this.project.touch('media');
  }

  add(owner, imageRes) {
    const cur = this.list(owner);
    if (!cur.includes(imageRes)) this.setList(owner, [...cur, imageRes]);
  }

  remove(owner, imageRes) {
    this.setList(owner, this.list(owner).filter((r) => r !== imageRes));
  }
}

/* ------------------------------------------------------------------ */
/* SVG sanitizing (shot setups)                                         */
/* ------------------------------------------------------------------ */

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_ALLOWED = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'defs', 'marker', 'title', 'desc', 'lineargradient', 'radialgradient', 'stop', 'use', 'symbol']);
const SVG_ATTRS = /^(id|class|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|d|points|transform|fill|fill-opacity|stroke|stroke-width|stroke-opacity|stroke-dasharray|stroke-linecap|stroke-linejoin|opacity|font-family|font-size|font-weight|font-style|text-anchor|dominant-baseline|viewBox|preserveAspectRatio|markerWidth|markerHeight|refX|refY|orient|markerUnits|offset|stop-color|stop-opacity|gradientUnits|gradientTransform|x-cymrx-kind|style|version|xmlns|xmlns:xlink|xlink:href|href)$/;

/** Return a sanitized copy of an SVG document's root element. */
export function sanitizeSVG(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return null;
  const clean = (src) => {
    const name = src.localName.toLowerCase();
    if (!SVG_ALLOWED.has(name) || (src.namespaceURI && src.namespaceURI !== SVG_NS)) return null;
    const out = document.createElementNS(SVG_NS, src.localName);
    for (const a of Array.from(src.attributes)) {
      const n = a.name;
      if (/^on/i.test(n) || !SVG_ATTRS.test(n)) continue;
      if ((n === 'href' || n === 'xlink:href') && !/^#[\w-]+$/.test(a.value)) continue;
      if (n === 'style' && /url\s*\(|expression|@import|javascript:/i.test(a.value)) continue;
      if (/^(fill|stroke)$/.test(n) && /url\s*\(\s*(?!#)/i.test(a.value)) continue;
      if (n === 'xmlns' || n === 'xmlns:xlink') continue;
      if (n.includes(':') && n !== 'xlink:href') continue;
      out.setAttribute(n === 'xlink:href' ? 'href' : n, a.value);
    }
    for (const c of Array.from(src.childNodes)) {
      if (c.nodeType === 3) out.append(document.createTextNode(c.nodeValue));
      else if (c.nodeType === 1) { const k = clean(c); if (k) out.append(k); }
    }
    return out;
  };
  return clean(root);
}
