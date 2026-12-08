/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Plain-text / Fountain-style script import and export.
 */

const HEADING_RE = /^(?:\.(?!\.)|(?:INT|EXT|EST|INT\.?\/EXT|I\/E)[.\s])/i;
const TRANSITION_RE = /^(?:>(?!.*<$)|[A-Z0-9 .'’-]+(?:TO:|OUT\.|IN:|CUT TO BLACK\.))\s*$/;

function isAllCaps(s) {
  return /[A-Z]/.test(s) && s === s.toUpperCase();
}

/**
 * Classify script text into elements. Recognises standard screenplay
 * conventions (and Fountain's forced-element prefixes):
 *   INT./EXT. headings, ALL-CAPS character cues followed by dialog,
 *   (parentheticals), TRANSITIONS TO:, and action otherwise.
 * Blank lines separate elements.
 */
export function classifyLines(text, mode = 'film') {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inDialog = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { inDialog = false; continue; }
    const prevBlank = i === 0 || !lines[i - 1].trim();
    const nextLine = (lines[i + 1] || '').trim();

    if (inDialog) {
      if (/^\(.*\)$/.test(line)) out.push({ cls: 'parenthetical', text: line });
      else out.push({ cls: 'dialog', text: line });
      continue;
    }
    if (prevBlank && HEADING_RE.test(line)) {
      out.push({ cls: mode === 'comic' ? 'sceneheading' : 'sceneheading', text: line.replace(/^\.(?!\.)/, '') });
      continue;
    }
    if (prevBlank && /^PAGE\s+\d+/i.test(line) && mode === 'comic') { out.push({ cls: 'sceneheading', text: line }); continue; }
    if (prevBlank && /^PANEL\s+\d+/i.test(line) && mode === 'comic') { out.push({ cls: 'shot', text: line }); continue; }
    if (prevBlank && /^ACT\s+\w+/i.test(line) && mode === 'theatre') { out.push({ cls: 'act', text: line }); continue; }
    if (prevBlank && TRANSITION_RE.test(line) && (!nextLine || i === lines.length - 1 || !lines[i + 1].trim())) {
      out.push({ cls: 'transition', text: line.replace(/^>\s*/, '') });
      continue;
    }
    if (/^>.*<$/.test(line)) { out.push({ cls: 'action', text: line.slice(1, -1).trim() }); continue; }
    if (/^!/.test(line)) { out.push({ cls: 'action', text: line.slice(1) }); continue; }
    if (/^@/.test(line) || (prevBlank && nextLine && isAllCaps(line.replace(/\(.*?\)/g, '').replace(/\^$/, '')) && line.length < 50 && !/[.!?]$/.test(line.replace(/\(.*?\)/g, '').trim()))) {
      out.push({ cls: 'character', text: line.replace(/^@/, '').replace(/\s*\^$/, '') });
      inDialog = true;
      continue;
    }
    // Consecutive action lines in one block become separate paragraphs only
    // at blank lines; join wrapped lines.
    const last = out[out.length - 1];
    if (!prevBlank && last && last.cls === 'action') last.text += '\n' + line;
    else out.push({ cls: mode === 'radio' && false ? 'action' : 'action', text: line });
  }
  return out;
}

/** Parse a Fountain document: title page keys + body elements. */
export function parseFountain(text, mode = 'film') {
  let body = text.replace(/\r\n?/g, '\n');
  // Strip boneyard /* */ and notes [[ ]].
  body = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[\[[\s\S]*?\]\]/g, '');
  const meta = {};
  const tp = body.match(/^((?:[A-Za-z ]+:.*\n(?:(?: {3,}|\t).*\n)*)+)\n/);
  if (tp && /^(Title|Credit|Author|Source|Draft date|Contact|Copyright|Notes):/im.test(tp[1])) {
    let key = null;
    for (const l of tp[1].split('\n')) {
      const m = l.match(/^([A-Za-z ]+):\s*(.*)$/);
      if (m) { key = m[1].toLowerCase(); meta[key] = m[2].trim(); } else if (key && l.trim()) meta[key] = (meta[key] ? meta[key] + '\n' : '') + l.trim();
    }
    body = body.slice(tp[0].length);
  }
  // Remove section/synopsis markers and page breaks.
  body = body.split('\n').filter((l) => !/^\s*(#|=(?!=)|===+\s*$)/.test(l)).join('\n');
  return { meta, elements: classifyLines(body, mode) };
}

/** Export script paragraphs as Fountain text. */
export function toFountain(paragraphs, meta = {}) {
  const out = [];
  const tp = [];
  if (meta.title) tp.push(`Title: ${meta.title}`);
  if (meta.author) tp.push(`Author: ${meta.author}`);
  if (meta.source) tp.push(`Source: ${meta.source.replace(/\n/g, '\n    ')}`);
  if (meta.contact) tp.push(`Contact:\n    ${meta.contact.replace(/\n/g, '\n    ')}`);
  if (meta.rights) tp.push(`Copyright: ${meta.rights}`);
  if (tp.length) out.push(tp.join('\n'), '');
  let prev = null;
  for (const { cls, text } of paragraphs) {
    const t = text.replace(/ /g, ' ');
    const tight = (cls === 'dialog' || cls === 'parenthetical') && ['character', 'dialog', 'parenthetical'].includes(prev);
    if (!tight && out.length) out.push('');
    switch (cls) {
      case 'sceneheading': out.push(HEADING_RE.test(t) ? t.toUpperCase() : '.' + t.toUpperCase()); break;
      case 'character': out.push(isAllCaps(t) ? t.toUpperCase() : '@' + t); break;
      case 'transition': out.push(/TO:$/.test(t.toUpperCase()) ? t.toUpperCase() : '> ' + t.toUpperCase()); break;
      case 'parenthetical': out.push(/^\(.*\)$/.test(t) ? t : `(${t})`); break;
      case 'shot': out.push(t.toUpperCase()); break;
      case 'act': out.push('# ' + t); break;
      case 'action': {
        // Keep ALL-CAPS action from being read as a character cue.
        out.push(isAllCaps(t) && t.length < 50 ? '!' + t : t);
        break;
      }
      default: out.push(t);
    }
    prev = cls;
  }
  return out.join('\n') + '\n';
}
