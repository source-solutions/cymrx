/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Renders paginated script pages into a print DOM. Every line is placed
 * on the fixed 6-lines-per-inch grid, so the PDF matches the paginator.
 */
import { paginate, PAPER, wrapRanges } from './pagination.js';

const IN = 96; // CSS px per inch
const LINE = IN / 6;
const CH = IN / 10;
const LEFT = 1.5 * IN;
const TOP = 1 * IN;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/**
 * Fill `d` with `text`, applying bold/italic/underline from `runs`
 * (offsets into the paragraph) for the slice starting at `start`.
 */
function styledLine(d, text, start, runs) {
  if (!runs || start == null) { d.textContent = text; return d; }
  const end = start + text.length;
  const cuts = new Set([start, end]);
  for (const r of runs) { if (r.end > start && r.start < end) { cuts.add(Math.max(r.start, start)); cuts.add(Math.min(r.end, end)); } }
  const pts = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]; const b = pts[i + 1];
    const piece = text.slice(a - start, b - start);
    const f = runs.find((r) => r.start <= a && r.end >= b);
    if (!f) { d.append(document.createTextNode(piece)); continue; }
    const sp = document.createElement('span');
    if (f.b) sp.style.fontWeight = 'bold';
    if (f.i) sp.style.fontStyle = 'italic';
    if (f.u) sp.style.textDecoration = 'underline';
    sp.textContent = piece;
    d.append(sp);
  }
  return d;
}

/** Offsets of an item's lines within its paragraph (null when unknown). */
function lineStarts(it) {
  if (!it.runs || it.contd || it.src == null) return null;
  const ranges = wrapRanges(it.src, it.w, it.hang || 0);
  const suffix = it.continued || it.lineOffset;
  const base = suffix ? ranges.length - it.lines.length : 0;
  if (base < 0) return null;
  const starts = it.lines.map((l, k) => (ranges[base + k] && ranges[base + k].text === l ? ranges[base + k].start : null));
  return starts.includes(null) ? null : starts;
}

function lineBox(text, x, y, w, align, start = null, runs = null) {
  const d = styledLine(el('div', 'pl'), text, start, runs);
  d.style.top = `${y}px`;
  d.style.left = `${LEFT + x * CH}px`;
  d.style.width = `${w * CH}px`;
  if (align !== 'left') d.style.textAlign = align;
  return d;
}

/**
 * @param {object} opts {paras, mode, paperKey, title, titlePage:{...}|null,
 *   numbering:'none'|'left'|'right'|'both', showFirstPageNumber, revision:{label,date}|null}
 * @returns {HTMLElement} root to insert into #print-root
 */
export function renderPrint(opts) {
  const paper = PAPER[opts.paperKey] || PAPER.USLetter;
  const { pages } = paginate(opts.paras, { mode: opts.mode, paper, lockedBreaks: opts.lockedBreaks, ...(opts.layout || {}) });
  const root = el('div', 'print-doc');
  root.style.setProperty('--paper-w', `${paper.width}in`);
  root.style.setProperty('--paper-h', `${paper.height}in`);

  if (opts.titlePage) root.append(renderTitlePage(opts.titlePage, paper));

  const numberLeft = opts.numbering === 'left' || opts.numbering === 'both';
  const numberRight = opts.numbering === 'right' || opts.numbering === 'both';

  // BBC audio formats: number speeches and cues, restarting on each page
  // (BBC Cue) or each scene (BBC Scene).
  const bbc = opts.mode === 'radio' && (opts.audioFormat === 'bbc_cue' || opts.audioFormat === 'bbc_scene') ? opts.audioFormat : null;
  let cue = 0;
  const header = [opts.header, bbc && [opts.bbcShowName, opts.bbcSketchName].filter(Boolean).join(' — ')].filter(Boolean).join('   ');

  for (const page of pages) {
    const pg = el('section', 'print-page');
    if (bbc === 'bbc_cue') cue = 0;
    const showNum = page.number > 1 || opts.showFirstPageNumber;
    if (showNum) {
      const n = el('div', 'pl page-number', `${page.label || page.number}.`);
      n.style.top = `${0.5 * IN}px`;
      n.style.right = `${1 * IN}px`;
      pg.append(n);
    }
    if (header) {
      const hd = el('div', 'pl script-header', header);
      hd.style.top = `${0.5 * IN}px`;
      hd.style.left = `${LEFT}px`;
      pg.append(hd);
    }
    const revisedPage = page.items.some((it) => it.revised || (it.left || []).concat(it.right || []).some((x) => x.revised));
    if (opts.revision && revisedPage) {
      const r = el('div', 'pl revision-header', `${opts.revision.label}${opts.revision.date ? ' — ' + opts.revision.date : ''}`);
      r.style.top = `${(header ? 0.5 + 1 / 6 : 0.5) * IN}px`;
      r.style.left = `${LEFT}px`;
      pg.append(r);
    }

    let row = 0;
    for (const it of page.items) {
      row += it.space || 0;
      const y0 = TOP + row * LINE;
      if (it.cls === 'dual') {
        const colW = Math.floor((paper.textChars - 2) / 2);
        const drawCol = (speech, x0) => {
          let r = 0;
          for (const s of speech) {
            const w = Math.min(colW - (s.cls === 'character' ? 6 : s.cls === 'parenthetical' ? 3 : 0), colW);
            const x = x0 + (s.cls === 'character' ? 6 : s.cls === 'parenthetical' ? 3 : 0);
            // Re-wrap to the narrower column.
            for (const line of rewrap(s.lines.join(' '), w)) {
              pg.append(lineBox(line, x, y0 + r * LINE, w, 'left'));
              r += 1;
            }
          }
        };
        drawCol(it.left, 0);
        drawCol(it.right, colW + 2);
        row += it.lines.length;
        continue;
      }
      if (it.cls === 'avrow') {
        const drawCol = (col) => {
          let r = 0;
          col.forEach((x, k) => {
            if (k > 0 && x.cls === 'character') r += 1;
            const st = lineStarts(x);
            x.lines.forEach((line, j) => { pg.append(lineBox(line, x.x, y0 + r * LINE, x.w, x.align, st?.[j], x.runs)); r += 1; });
          });
        };
        drawCol(it.left);
        drawCol(it.right);
        if ([...it.left, ...it.right].some((x) => x.revised)) {
          const star = el('div', 'pl rev-mark', '*');
          star.style.top = `${y0}px`;
          star.style.left = `${LEFT + paper.textChars * CH + 0.4 * IN}px`;
          pg.append(star);
        }
        row += it.lines.length;
        continue;
      }
      if (bbc) {
        if (it.cls === 'sceneheading' && bbc === 'bbc_scene') cue = 0;
        const isCue = it.inlineName || (it.cls === 'character' && !it.contd) || ['sound', 'music', 'voice'].includes(it.cls);
        if (isCue && !it.continued && !it.lineOffset) {
          cue += 1;
          pg.append(lineBox(`${cue}.`, -6, y0, 5, 'left'));
        }
      }
      const starts = lineStarts(it);
      it.lines.forEach((line, k) => {
        pg.append(lineBox(line, it.x, y0 + k * LINE, it.w, it.align, starts?.[k], it.runs));
        if (it.revised) {
          const star = el('div', 'pl rev-mark', '*');
          star.style.top = `${y0 + k * LINE}px`;
          star.style.left = `${LEFT + paper.textChars * CH + 0.4 * IN}px`;
          pg.append(star);
        }
      });
      if (it.inlineName) pg.append(lineBox(it.inlineName, 0, y0, 14, 'left'));
      if (it.cls === 'sceneheading' && it.scenestr && !it.continued) {
        if (numberLeft) { const n = lineBox(it.scenestr, -8, y0, 6, 'left'); pg.append(n); }
        if (numberRight) { const n = lineBox(it.scenestr, paper.textChars + 2, y0, 6, 'left'); pg.append(n); }
      }
      row += it.lines.length;
    }
    root.append(pg);
  }
  return { root, pageCount: pages.length };
}

function rewrap(text, w) {
  const out = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    if ((line ? line + ' ' + word : word).length <= w) line = line ? line + ' ' + word : word;
    else { if (line) out.push(line); line = word.slice(0, w); }
  }
  out.push(line);
  return out;
}

function renderTitlePage(tp, paper) {
  const pg = el('section', 'print-page title');
  const centre = (text, y, cls) => {
    const lines = String(text || '').split('\n');
    lines.forEach((l, k) => {
      const d = lineBox(l, 0, y + k * LINE, paper.textChars, 'center');
      if (cls) d.classList.add(cls);
      pg.append(d);
    });
    return lines.length;
  };
  let y = 3.5 * IN;
  y += (centre((tp.title || '').toUpperCase(), y, 'tp-title') + 2) * LINE;
  if (tp.byline) y += (centre(tp.byline, y) + 1) * LINE;
  if (tp.source) centre(tp.source, y + LINE);
  const bottom = (paper.height - 1) * IN;
  if (tp.contact) {
    const lines = tp.contact.split('\n');
    lines.forEach((l, k) => pg.append(lineBox(l, 0, bottom - (lines.length - k) * LINE, 30, 'left')));
  }
  if (tp.rights) {
    const lines = tp.rights.split('\n');
    lines.forEach((l, k) => pg.append(lineBox(l, paper.textChars - 30, bottom - (lines.length - k) * LINE, 30, 'right')));
  }
  return pg;
}
