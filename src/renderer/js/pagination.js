/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Script pagination. Lays out script elements on fixed-pitch pages
 * (12pt Courier: 10 characters per inch, 6 lines per inch) following
 * standard screenplay conventions:
 *  - headings, shots and parentheticals never end a page;
 *  - dialogue splits only between lines, with at least two lines on each
 *    side, marked "(MORE)" and continued as "NAME (CONT'D)";
 *  - action splits only at the end of a sentence, two lines minimum each side;
 *  - dual dialogue is set side by side and never split.
 * The result drives both the PDF output and the on-screen page guides.
 */

export const PAPER = {
  USLetter: { name: 'US Letter', width: 8.5, height: 11, lines: 54, textChars: 60 },
  A4: { name: 'A4', width: 8.27, height: 11.69, lines: 58, textChars: 57 },
};

/* Element geometry in characters from the left text edge (1.5in from the
 * paper edge). `w` is the wrap width. Values mirror styles/script.css. */
const G = {
  film: {
    sceneheading: { x: 0, w: 'full', upper: true, keep: true },
    action: { x: 0, w: 'full', split: true },
    character: { x: 20, w: 38, upper: true },
    parenthetical: { x: 15, w: 25, hang: 1 },
    dialog: { x: 10, w: 35 },
    transition: { x: 0, w: 'full', upper: true, align: 'right' },
    shot: { x: 0, w: 'full', upper: true, keep: true },
    text: { x: 0, w: 'full', split: true },
  },
  theatre: {
    act: { x: 0, w: 'full', upper: true, align: 'center', keep: true, spaceBefore: 2 },
    sceneheading: { x: 0, w: 'full', upper: true, align: 'center', keep: true },
    action: { x: 25, w: 35, split: true },
    character: { x: 25, w: 35, upper: true },
    parenthetical: { x: 15, w: 25, hang: 1 },
    dialog: { x: 10, w: 45 },
    transition: { x: 0, w: 'full', upper: true, align: 'right' },
    text: { x: 0, w: 'full', split: true },
  },
  av: {
    sceneheading: { x: 0, w: 'full', upper: true, keep: true },
    shot: { x: 0, w: 27, upper: true, split: true },
    character: { x: 31, w: 29, upper: true },
    parenthetical: { x: 31, w: 29, hang: 1 },
    dialog: { x: 31, w: 29 },
  },
  radio: {
    sceneheading: { x: 0, w: 'full', upper: true, keep: true },
    action: { x: 0, w: 'full', split: true },
    character: { x: 0, w: 14, upper: true, inlineNext: true },
    parenthetical: { x: 15, w: 45, hang: 1 },
    dialog: { x: 15, w: 45 },
    sound: { x: 10, w: 50, upper: true },
    voice: { x: 10, w: 50, upper: true },
    music: { x: 10, w: 50, upper: true },
  },
  comic: {
    sceneheading: { x: 0, w: 'full', upper: true, keep: true, spaceBefore: 2 },
    shot: { x: 0, w: 'full', keep: true },
    caption: { x: 5, w: 55, split: true },
    character: { x: 5, w: 40, upper: true },
    parenthetical: { x: 15, w: 45, hang: 1 },
    dialog: { x: 10, w: 50 },
  },
};

const SPEECH = new Set(['parenthetical', 'dialog']);

export function geometry(mode, cls, paper = PAPER.USLetter) {
  const table = G[mode] || G.film;
  const g = table[cls] || table.action || table.sceneheading;
  return { ...g, w: g.w === 'full' ? paper.textChars : Math.min(g.w, paper.textChars - g.x) };
}

/** Word-wrap text into lines of at most `width` characters. */
export function wrap(text, width, hang = 0) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    const words = para.split(/(\s+)/).filter((w) => w !== '');
    for (const w of words) {
      const limit = out.length || line ? width - (out.length ? hang : 0) : width;
      if (/^\s+$/.test(w)) { if (line) line += w; continue; }
      if ((line + w).length <= limit) { line += w; continue; }
      if (line.trim()) { out.push(line.replace(/\s+$/, '')); line = ''; }
      let rest = w;
      while (rest.length > width - hang) { out.push(rest.slice(0, width - hang)); rest = rest.slice(width - hang); }
      line = rest;
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out;
}

/**
 * Like wrap(), but each line also carries its offset in `text`, so styled
 * ranges can be mapped onto printed lines. Lines are identical to wrap().
 */
export function wrapRanges(text, width, hang = 0) {
  const lines = wrap(text, width, hang);
  let cursor = 0;
  return lines.map((line) => {
    if (!line) {
      const nl = text.indexOf('\n', cursor);
      const start = cursor;
      if (nl >= 0) cursor = nl + 1;
      return { text: line, start };
    }
    const start = text.indexOf(line, cursor);
    const at = start >= 0 ? start : cursor;
    cursor = at + line.length;
    if (text[cursor] === '\n') cursor += 1;
    return { text: line, start: at };
  });
}

/** Upper-case without changing length (keeps ß etc. as is). */
export function upperSameLength(t) {
  return [...t].map((c) => { const u = c.toUpperCase(); return u.length === 1 ? u : c; }).join('');
}

const endsSentence = (s) => /[.!?]["'’”)]*$/.test(s.trim());

/**
 * @param {Array<{cls:string,text:string,dual?:boolean,omit?:boolean,
 *   scenestr?:string,revised?:boolean,index?:number}>} paras
 * @param {{mode?:string, paper?:object, contd?:boolean, more?:string,
 *   contdLabel?:string}} opts
 * @returns {{pages: Array<{number:number, items:Array}>,
 *   breaks: Array<{page:number, index:number, line:number}>}}
 */
const CONTD_LABEL = (opts) => opts.contdLabel || "(CONT'D)";

export function paginate(paras, opts = {}) {
  const mode = G[opts.mode] ? opts.mode : 'film';
  const paper = opts.paper || PAPER.USLetter;
  const MAX = paper.lines - (opts.sceneContinueds ? 1 : 0);
  const MORE = opts.moreLabel || '(MORE)';
  const allowMore = opts.more !== false;          // MORE/CONT'D splits of dialogue
  const sceneContd = !!opts.sceneContinueds;      // (CONTINUED) / CONTINUED: at breaks
  const sceneBreak = !!opts.pageBreakPerScene;    // each scene starts a page
  const charContd = !!opts.characterContinueds;   // NAME (CONT'D) when speaking again
  // Locked pages: Map(paragraph index -> page number | {n, line}). Each
  // locked page starts at the block containing its paragraph.
  const locked = new Map([...(opts.lockedBreaks || new Map())].map(([i, v]) => [i, typeof v === 'number' ? { n: v, line: 0 } : v]));
  let lastLocked = null;
  let suffix = 0;
  const usedLocks = new Set();
  const CONTD = opts.contdLabel || "(CONT'D)";

  /* 1. Turn paragraphs into laid-out items. */
  const items = [];
  let omitting = false;
  let lastSpeaker = null;
  let otherSince = false;
  const isHeading = new Set();
  paras.forEach((p, i) => {
    const index = p.index ?? i;
    if (p.cls === 'sceneheading') { omitting = !!p.omit; isHeading.add(index); lastSpeaker = null; otherSince = false; }
    else if (omitting) return;
    if (charContd && p.cls === 'character') {
      const name = p.text.replace(/\(.*?\)/g, '').trim().toUpperCase();
      if (name && name === lastSpeaker && !otherSince && !/CONT'?D/i.test(p.text)) p = { ...p, text: `${p.text.trim()} ${CONTD_LABEL(opts)}`, runs: null };
      lastSpeaker = name;
      otherSince = false;
    } else if (charContd && p.cls === 'transition') lastSpeaker = null;
    const g = geometry(mode, p.cls, paper);
    let text = p.cls === 'sceneheading' && p.omit ? 'OMITTED' : p.text;
    if (g.upper) text = upperSameLength(text);
    items.push({
      src: text, runs: p.runs && p.runs.length && !(p.cls === 'sceneheading' && p.omit) ? p.runs : null, hang: g.hang || 0,
      cls: p.cls, index, lines: wrap(text, g.w, g.hang || 0), x: g.x, w: g.w,
      align: g.align || 'left', revised: !!p.revised, scenestr: p.scenestr || null,
      dual: !!p.dual, g,
    });
  });

  /* 2. Group into blocks: speeches (character + parentheticals/dialogue),
   *    dual-dialogue pairs, and single elements. */
  const blocks = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (mode === 'av' && it.cls !== 'sceneheading') {
      // Audio-visual: a row pairs a shot (video) with the audio after it.
      const left = it.cls === 'shot' ? [it] : [];
      const right = it.cls === 'shot' ? [] : [it];
      while (items[i + 1] && !['shot', 'sceneheading'].includes(items[i + 1].cls)) right.push(items[++i]);
      blocks.push({ type: 'avrow', left, right });
      continue;
    }
    if (it.cls === 'character') {
      const speech = [it];
      while (items[i + 1] && SPEECH.has(items[i + 1].cls)) speech.push(items[++i]);
      const prev = blocks[blocks.length - 1];
      if (it.dual && prev && prev.type === 'speech' && prev.items[0].dual && !prev.pair) {
        blocks[blocks.length - 1] = { type: 'dual', left: prev.items, right: speech, pair: true };
      } else blocks.push({ type: 'speech', items: speech });
    } else blocks.push({ type: 'single', items: [it] });
  }

  const tight = (prev, cur) => (prev === 'character' && SPEECH.has(cur)) || (SPEECH.has(prev) && SPEECH.has(cur));
  const speechHeight = (sp) => {
    let h = 0;
    sp.forEach((it, k) => {
      if (k === 0 && it.g.inlineNext && sp[1]) return; // radio: name shares the first line
      h += it.lines.length;
    });
    return h;
  };
  const height = (b) => (b.type === 'avrow' ? Math.max(avColumnHeight(b.left), avColumnHeight(b.right), 1) : b.type === 'dual'
    ? Math.max(speechHeight(b.left), speechHeight(b.right))
    : b.type === 'speech' ? speechHeight(b.items) : b.items[0].lines.length);
  const spaceBefore = (b, prevCls) => {
    if (prevCls == null) return 0;
    if (b.type === 'avrow') return 1;
    const first = b.type === 'dual' ? b.left[0] : b.items[0];
    return first.g.spaceBefore || (tight(prevCls, first.cls) ? 0 : 1);
  };
  const lastCls = (b) => (b.type === 'dual' || b.type === 'avrow' ? 'dialog' : b.items[b.items.length - 1].cls);
  /** Smallest piece of a block that may start a page section. */
  const minHead = (b) => {
    if (b.type === 'dual' || b.type === 'avrow') return height(b);
    if (b.type === 'speech') return Math.min(height(b), 1 + 2 + (b.items[1]?.cls === 'parenthetical' ? b.items[1].lines.length : 0));
    const it = b.items[0];
    return it.g.split ? Math.min(it.lines.length, 2) : it.lines.length;
  };

  /* 3. Fill pages. */
  const pages = [];
  const breaks = [];
  let page = null;
  let used = 0;
  let prevCls = null;
  const newPage = (index, line = 0, forced = null) => {
    let label;
    if (forced != null) { label = String(forced); lastLocked = forced; suffix = 0; }
    else if (lastLocked != null) label = `${lastLocked}${letters(++suffix)}`;
    else label = String(pages.length + 1);
    // Scene continues across this break: close the old page, open the new.
    const continues = sceneContd && page && sceneStarted && !(line === 0 && isHeading.has(index));
    if (continues) page.items.push({ cls: 'scene-contd', lines: ['(CONTINUED)'], x: 0, w: paper.textChars, align: 'right', space: Math.max(0, MAX - used) });
    page = { number: pages.length + 1, label, items: [] };
    pages.push(page);
    used = 0;
    prevCls = null;
    breaks.push({ page: page.number, label, index, line });
    if (continues) { page.items.push({ cls: 'scene-contd', lines: ['CONTINUED:'], x: 0, w: paper.textChars, align: 'left', space: 0 }); used = 1; prevCls = 'scene-contd'; }
  };
  let sceneStarted = false;
  const place = (entry, space, h, cls) => {
    entry.space = space;
    page.items.push(entry);
    used += space + h;
    prevCls = cls;
  };
  const firstIndex = (b) => (b.type === 'dual' ? b.left[0].index : b.type === 'avrow' ? (b.left[0] || b.right[0]).index : b.items[0].index);
  newPage(blocks.length ? firstIndex(blocks[0]) : 0);
  if (locked.size) lastLocked = 1;

  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const isHead = b.type === 'single' && b.items[0].cls === 'sceneheading';
    if (isHead && sceneBreak && page.items.length) newPage(firstIndex(b));
    if (isHead) sceneStarted = true;
    // A locked page starts here: begin it even if the previous page has room.
    // Locked pages. A lock on any paragraph of this block starts that page
    // here; a lock recorded inside a paragraph reproduces the original split.
    const blockItems = b.type === 'dual' || b.type === 'avrow' ? [...b.left, ...b.right] : b.items;
    const hit = blockItems.find((x) => locked.has(x.index) && !usedLocks.has(locked.get(x.index).n));
    if (hit) {
      const lk = locked.get(hit.index);
      usedLocks.add(lk.n);
      if (lk.line > 0 && b.type !== 'dual' && b.type !== 'avrow' && splitAtLock(b, hit.index, lk.line, lk.n)) continue;
      if (page.items.length) newPage(firstIndex(b), 0, lk.n);
      else { page.label = String(lk.n); breaks[breaks.length - 1].label = page.label; lastLocked = lk.n; suffix = 0; }
    }
    let space = spaceBefore(b, prevCls);
    const h = height(b);
    const next = blocks[bi + 1];

    // Keep headings/shots with the start of what follows.
    const keep = b.type === 'single' && b.items[0].g.keep && next;
    const need = keep ? h + spaceBefore(next, b.items[0].cls) + minHead(next) : h;
    if (used + space + need <= MAX || (used === 0 && h >= MAX)) {
      if (used + space + h <= MAX) {
        placeBlock(b, space, h);
        continue;
      }
    }

    const room = MAX - used - space;
    // Try splitting.
    if (b.type === 'single' && b.items[0].g.split && !keep && room >= 2) {
      const it = b.items[0];
      let k = 0;
      for (let n = Math.min(room, it.lines.length - 2); n >= 2; n--) {
        if (endsSentence(it.lines[n - 1])) { k = n; break; }
      }
      if (used === 0 && !k) k = room; // taller than a page: hard split
      if (k) {
        place({ ...it, lines: it.lines.slice(0, k) }, space, k, it.cls);
        newPage(it.index, k);
        const rest = { ...it, lines: it.lines.slice(k), continued: true };
        place(rest, 0, rest.lines.length, it.cls);
        continue;
      }
    }
    if (b.type === 'speech' && allowMore && room >= 4) {
      const split = splitSpeech(b.items, room - 1);
      if (split) {
        const [a, c] = split;
        a.forEach((it, k) => placeItem(it, k === 0 ? space : 0));
        page.items.push({ cls: 'more', lines: [MORE], x: b.items[0].x, w: b.items[0].w, align: 'left', space: 0 });
        used += 1;
        newPage(c[0].index, c[0].lineOffset || 0);
        const name = b.items[0];
        const cont = { ...name, lines: [`${name.lines.join(' ')} ${CONTD}`.replace(/\s+/g, ' ')], contd: true };
        placeItem(cont, 0);
        c.forEach((it) => placeItem(it, 0));
        continue;
      }
    }
    if (used === 0) { placeBlock(b, 0, h); continue; } // nothing better possible
    // Move to a new page, taking any trailing headings/shots along so they
    // are never stranded at the bottom of the previous page.
    const carried = [];
    while (page.items.length > carried.length + 1 && page.items[page.items.length - 1].g?.keep) {
      carried.unshift(page.items.pop());
    }
    newPage(carried.length ? carried[0].index : firstIndex(b));
    carried.forEach((it, k) => placeItem(it, k === 0 ? 0 : it.space));
    placeBlock(b, spaceBefore(b, prevCls), h);
  }

  /** Break a block exactly where a mid-paragraph lock says the page began. */
  function splitAtLock(b, index, line, n) {
    let space = spaceBefore(b, prevCls);
    if (b.type === 'single') {
      const it = b.items[0];
      if (it.index !== index || line >= it.lines.length) return false;
      let head = it.lines.slice(0, line);
      while (head.length) {
        const room = MAX - used - space;
        if (room <= 0) { newPage(it.index, 0); space = 0; continue; }
        const chunk = head.slice(0, room);
        place({ ...it, lines: chunk }, space, chunk.length, it.cls);
        head = head.slice(chunk.length);
        space = 0;
        if (head.length) newPage(it.index, 0);
      }
      newPage(it.index, line, n);
      const rest = { ...it, lines: it.lines.slice(line), continued: true };
      place(rest, 0, rest.lines.length, it.cls);
      return true;
    }
    const k = b.items.findIndex((x) => x.index === index);
    if (k < 1 || line >= b.items[k].lines.length) return false;
    const a = [b.items[0], ...b.items.slice(1, k), { ...b.items[k], lines: b.items[k].lines.slice(0, line) }];
    const c = [{ ...b.items[k], lines: b.items[k].lines.slice(line), lineOffset: line }, ...b.items.slice(k + 1)];
    const aH = a.reduce((x, it) => x + it.lines.length, 0) + 1;
    if (used + space + aH > MAX && page.items.length) { newPage(firstIndex(b)); space = 0; }
    a.forEach((it, i) => placeItem(it, i === 0 ? space : 0));
    page.items.push({ cls: 'more', lines: [MORE], x: b.items[0].x, w: b.items[0].w, align: 'left', space: 0 });
    used += 1;
    newPage(index, line, n);
    const name = b.items[0];
    placeItem({ ...name, lines: [`${name.lines.join(' ')} ${CONTD}`.replace(/\s+/g, ' ')], contd: true }, 0);
    c.forEach((it) => placeItem(it, 0));
    return true;
  }

  function placeItem(it, space) {
    page.items.push({ ...it, space });
    used += space + it.lines.length;
    prevCls = it.cls;
  }

  function placeBlock(b, space, h) {
    if (b.type === 'avrow') {
      place({ cls: 'avrow', left: b.left, right: b.right, lines: new Array(h).fill(''), index: firstIndex(b) }, space, h, 'dialog');
    } else if (b.type === 'dual') {
      place({ cls: 'dual', left: b.left, right: b.right, lines: new Array(h).fill(''), index: b.left[0].index }, space, h, 'dialog');
    } else if (b.type === 'speech') {
      if (b.items[0].g.inlineNext && b.items[1]) {
        // Radio: character name sits on the first line of the speech.
        const [name, first, ...rest] = b.items;
        place({ ...first, inlineName: name.lines.join(' ') }, space, first.lines.length, first.cls);
        rest.forEach((it) => placeItem(it, 0));
      } else b.items.forEach((it, k) => placeItem(it, k === 0 ? space : 0));
    } else place({ ...b.items[0] }, space, h, b.items[0].cls);
  }

  /** Split a speech so the first part fits in `room` lines. */
  function splitSpeech(speech, room) {
    // Rows: [itemIndex, lineIndex] for every line after the character cue.
    const rows = [];
    speech.forEach((it, k) => { if (k > 0) it.lines.forEach((_, j) => rows.push([k, j])); });
    const total = rows.length;
    let best = -1;
    for (let n = Math.min(room - 1, total - 2); n >= 2; n--) {
      const [k, j] = rows[n - 1];
      const it = speech[k];
      if (it.cls !== 'dialog') continue; // never break after a parenthetical
      const dlgBefore = rows.slice(0, n).filter(([kk]) => speech[kk].cls === 'dialog').length;
      if (dlgBefore < 2) continue;
      if (best < 0) best = n;
      if (endsSentence(it.lines[j])) { best = n; break; }
    }
    if (best < 0) return null;
    const a = [speech[0]];
    const c = [];
    const [bk, bj] = rows[best - 1];
    speech.forEach((it, k) => {
      if (k === 0) return;
      if (k < bk) a.push(it);
      else if (k === bk) {
        a.push({ ...it, lines: it.lines.slice(0, bj + 1) });
        if (bj + 1 < it.lines.length) c.push({ ...it, lines: it.lines.slice(bj + 1), lineOffset: bj + 1 });
      } else c.push(it);
    });
    return c.length ? [a, c] : null;
  }

  return { pages, breaks };
}

/** Lines used by one AV column: items stacked, a blank line between speeches. */
export function avColumnHeight(items) {
  let h = 0;
  items.forEach((it, k) => { if (k > 0 && it.cls === 'character') h += 1; h += it.lines.length; });
  return h;
}

/** 1 → A, 2 → B, … 27 → AA */
function letters(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
