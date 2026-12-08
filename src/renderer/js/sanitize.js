/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Allow-list sanitizer for rich-text documents (text, outline) and pasted
 * HTML. Keeps structure and inline formatting; drops scripts, event
 * handlers, embedded content and anything else that can run or load.
 */

const BLOCK = ['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'hr',
  'table', 'thead', 'tbody', 'tr', 'td', 'th'];
const INLINE = ['br', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'sub', 'sup', 'a', 'font', 'code'];
const ALLOWED = new Set([...BLOCK, ...INLINE]);
/** Elements whose content is dropped entirely. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'frame', 'frameset', 'applet', 'noscript',
  'template', 'svg', 'math', 'video', 'audio', 'img', 'canvas', 'link', 'meta', 'base', 'form', 'input',
  'button', 'select', 'textarea', 'title', 'head']);

const STYLE_PROPS = new Set(['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'background-color',
  'text-decoration', 'text-decoration-line', 'text-align', 'margin-left', 'padding-left', 'text-indent', 'line-height']);
const KEEP_SPAN_ATTRS = new Set(['text', 'date', 'id', 'class', 'revision', 'ref', 'src']);

/** Filter a style attribute down to safe presentational properties. */
export function cleanStyle(style) {
  const out = [];
  for (const decl of String(style).split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!STYLE_PROPS.has(prop)) continue;
    if (/url\s*\(|expression|javascript:|@import|[<>\\]/i.test(val)) continue;
    if (val.length > 200) continue;
    out.push(`${prop}: ${val}`);
  }
  return out.join('; ');
}

function safeHref(href) {
  const h = String(href || '').trim();
  return /^(https?:|mailto:)/i.test(h) ? h : null;
}

/**
 * Copy `src`'s children into `dst` (in document `doc`), sanitized.
 * Notes and media markers (span.note / span.media) are kept as atoms.
 */
export function sanitizeInto(src, dst, doc = dst.ownerDocument) {
  for (const n of Array.from(src.childNodes)) {
    if (n.nodeType === 3) { dst.append(doc.createTextNode(n.nodeValue)); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName.toLowerCase();
    if (DROP.has(tag)) continue;
    if (!ALLOWED.has(tag)) { sanitizeInto(n, dst, doc); continue; } // unwrap
    // Links whose address is not allowed become plain text.
    if (tag === 'a' && !safeHref(n.getAttribute('href'))) { sanitizeInto(n, dst, doc); continue; }
    const out = doc.createElement(tag === 'font' ? 'span' : tag);
    if (tag === 'font') {
      const s = [];
      if (n.getAttribute('face')) s.push(`font-family: ${n.getAttribute('face')}`);
      if (n.getAttribute('color')) s.push(`color: ${n.getAttribute('color')}`);
      const st = cleanStyle(s.join(';'));
      if (st) out.setAttribute('style', st);
    }
    for (const a of Array.from(n.attributes)) {
      const name = a.name.toLowerCase();
      if (name === 'style') { const st = cleanStyle(a.value); if (st) out.setAttribute('style', st); }
      else if (name === 'class') out.setAttribute('class', a.value.replace(/[^\w\s-]/g, ''));
      else if (name === 'align' && /^(left|right|center|justify)$/i.test(a.value)) out.setAttribute('align', a.value);
      else if (name === 'href' && tag === 'a') { const h = safeHref(a.value); if (h) { out.setAttribute('href', h); out.setAttribute('rel', 'noopener noreferrer'); } }
      else if ((name === 'colspan' || name === 'rowspan') && /^\d{1,2}$/.test(a.value)) out.setAttribute(name, a.value);
      else if (tag === 'span' && KEEP_SPAN_ATTRS.has(name)) out.setAttribute(name, a.value);
      else if (name === 'id' && /^[\w-]{1,64}$/.test(a.value)) out.setAttribute('id', a.value);
    }
    if (tag === 'span' && (out.classList.contains('note') || out.classList.contains('media'))) {
      out.setAttribute('contenteditable', 'false');
      out.title = out.getAttribute('text') || '';
    } else sanitizeInto(n, out, doc);
    dst.append(out);
  }
  return dst;
}

/** Parse an HTML string and return sanitized body nodes in a fragment. */
export function sanitizeHTML(html, doc = document) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const frag = doc.createDocumentFragment();
  sanitizeInto(parsed.body, frag, doc);
  return frag;
}
