/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Final Draft (.fdx) import and export. An FDX file is XML:
 *   <FinalDraft DocumentType="Script" Version="…">
 *     <Content>
 *       <Paragraph Type="Scene Heading" Number="12"><Text>INT. …</Text></Paragraph>
 *       <Paragraph Type="Dialogue"><Text Style="Bold+Underline">…</Text>…</Paragraph>
 *       <Paragraph><DualDialogue><Paragraph Type="Character">…</Paragraph>…</DualDialogue></Paragraph>
 *     </Content>
 *     <TitlePage><Content><Paragraph Alignment="Center">…</Paragraph>…</Content></TitlePage>
 *   </FinalDraft>
 * Text runs carry Style="Bold+Italic+Underline+AllCaps+Strikeout".
 */

/** FDX paragraph type → Cymrx element class (screenplay). */
const FROM_FDX = {
  'scene heading': 'sceneheading',
  action: 'action',
  character: 'character',
  parenthetical: 'parenthetical',
  dialogue: 'dialog',
  transition: 'transition',
  shot: 'shot',
  general: 'text',
  'new act': 'text',
  'end of act': 'text',
  'act break': 'text',
  'cast list': 'text',
  lyrics: 'dialog',
};

/** Cymrx element class → FDX paragraph type. */
const TO_FDX = {
  sceneheading: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialog: 'Dialogue',
  transition: 'Transition',
  shot: 'Shot',
  text: 'General',
  act: 'New Act',
  caption: 'Action',
  sound: 'Action',
  voice: 'Action',
  music: 'Action',
};

const childElements = (el, name) => {
  const out = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && (!name || n.nodeName === name)) out.push(n);
  return out;
};

/** Text runs of an FDX <Paragraph>: [{text, b, i, u}]. */
function readRuns(p) {
  const runs = [];
  for (const t of childElements(p, 'Text')) {
    const style = (t.getAttribute('Style') || '').toLowerCase().split('+');
    let text = t.textContent.replace(/\r\n?/g, '\n');
    if (style.includes('allcaps')) text = text.toUpperCase();
    runs.push({ text, b: style.includes('bold'), i: style.includes('italic'), u: style.includes('underline') });
  }
  // Merge neighbours with identical style.
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.b === r.b && last.i === r.i && last.u === r.u) last.text += r.text;
    else if (r.text) merged.push({ ...r });
  }
  return merged;
}

/**
 * Parse FDX text. `parseXML(string)` returns a DOM Document.
 * Returns {paragraphs: [{cls, runs, text, scenestr?, dual?}], titlePage: {...}, unknownTypes: {}}.
 */
export function parseFDX(xml, parseXML) {
  const doc = parseXML(String(xml).replace(/^﻿/, ''));
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'FinalDraft' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('This is not a Final Draft (.fdx) file.');
  }
  const content = childElements(root, 'Content')[0];
  const paragraphs = [];
  const unknownTypes = {};
  const add = (p, dual = false) => {
    const type = (p.getAttribute('Type') || 'Action').trim();
    let cls = FROM_FDX[type.toLowerCase()];
    if (!cls) { unknownTypes[type] = (unknownTypes[type] || 0) + 1; cls = 'action'; }
    const runs = readRuns(p);
    const out = { cls, runs, text: runs.map((r) => r.text).join('') };
    const num = p.getAttribute('Number');
    if (cls === 'sceneheading' && num) out.scenestr = num;
    if (dual && cls === 'character') out.dual = true;
    paragraphs.push(out);
  };
  for (const p of content ? childElements(content, 'Paragraph') : []) {
    const dd = childElements(p, 'DualDialogue')[0];
    if (dd) { for (const q of childElements(dd, 'Paragraph')) add(q, true); continue; }
    add(p);
  }
  return { paragraphs, titlePage: readTitlePage(root), unknownTypes };
}

function readTitlePage(root) {
  const tp = childElements(root, 'TitlePage')[0];
  const content = tp && childElements(tp, 'Content')[0];
  if (!content) return {};
  const lines = childElements(content, 'Paragraph').map((p) => ({
    align: (p.getAttribute('Alignment') || 'Left').toLowerCase(),
    text: readRuns(p).map((r) => r.text).join('').trim(),
  }));
  const centred = lines.filter((l) => l.align === 'center' && l.text);
  const left = lines.filter((l) => l.align !== 'center' && l.text);
  const out = {};
  if (centred.length) out.title = centred[0].text;
  const rest = centred.slice(1).map((l) => l.text);
  const basedOn = rest.findIndex((t) => /^based on/i.test(t));
  if (basedOn >= 0) { out.source = rest.slice(basedOn).join('\n'); rest.splice(basedOn); }
  if (rest.length) out.byline = rest.join('\n');
  const rights = left.filter((l) => /©|copyright|\(c\)/i.test(l.text));
  if (rights.length) out.rights = rights.map((l) => l.text).join('\n');
  const contact = left.filter((l) => !rights.includes(l));
  if (contact.length) out.contact = contact.map((l) => l.text).join('\n');
  return out;
}

/* ------------------------------------------------------------------ */
/* Export                                                               */
/* ------------------------------------------------------------------ */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function textRuns(runs, text) {
  const list = runs && runs.length ? runs : [{ text, b: false, i: false, u: false }];
  return list.map((r) => {
    const style = [r.b && 'Bold', r.i && 'Italic', r.u && 'Underline'].filter(Boolean).join('+');
    return `<Text${style ? ` Style="${style}"` : ''}>${esc(r.text)}</Text>`;
  }).join('');
}

function paragraphXML(p, indent) {
  const type = TO_FDX[p.cls] || 'Action';
  const num = p.cls === 'sceneheading' && p.scenestr ? ` Number="${esc(p.scenestr)}"` : '';
  return `${indent}<Paragraph Type="${type}"${num}>${textRuns(p.runs, p.text)}</Paragraph>`;
}

/**
 * paragraphs: [{cls, text, runs?: [{text,b,i,u}], scenestr?, dual?}]
 * titlePage: {title, byline, source, contact, rights}
 */
export function toFDX(paragraphs, titlePage = {}) {
  const out = ['<?xml version="1.0" encoding="UTF-8" standalone="no" ?>',
    '<FinalDraft DocumentType="Script" Template="No" Version="5">', '  <Content>'];
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    // Two consecutive dual speeches → one DualDialogue block.
    if (p.cls === 'character' && p.dual) {
      const speech = (k) => { const s = [paragraphs[k]]; let j = k + 1; while (paragraphs[j] && ['dialog', 'parenthetical'].includes(paragraphs[j].cls)) s.push(paragraphs[j++]); return [s, j]; };
      const [first, next] = speech(i);
      if (paragraphs[next]?.cls === 'character' && paragraphs[next].dual) {
        const [second, after] = speech(next);
        out.push('    <Paragraph>', '      <DualDialogue>');
        for (const q of [...first, ...second]) out.push(paragraphXML(q, '        '));
        out.push('      </DualDialogue>', '    </Paragraph>');
        i = after - 1;
        continue;
      }
    }
    out.push(paragraphXML(p, '    '));
  }
  out.push('  </Content>');
  const tp = [];
  const centre = (t) => String(t || '').split('\n').forEach((l) => tp.push(`      <Paragraph Alignment="Center"><Text>${esc(l)}</Text></Paragraph>`));
  const left = (t) => String(t || '').split('\n').forEach((l) => tp.push(`      <Paragraph Alignment="Left"><Text>${esc(l)}</Text></Paragraph>`));
  const blank = () => tp.push('      <Paragraph Alignment="Center"><Text></Text></Paragraph>');
  if (titlePage.title) {
    for (let k = 0; k < 8; k++) blank();
    centre(titlePage.title);
    if (titlePage.byline) { blank(); centre(titlePage.byline); }
    if (titlePage.source) { blank(); centre(titlePage.source); }
    if (titlePage.contact || titlePage.rights) { for (let k = 0; k < 12; k++) blank(); }
    if (titlePage.contact) left(titlePage.contact);
    if (titlePage.rights) left(titlePage.rights);
    out.push('  <TitlePage>', '    <Content>', ...tp, '    </Content>', '  </TitlePage>');
  }
  out.push('</FinalDraft>', '');
  return out.join('\n');
}
