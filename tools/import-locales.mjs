#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Builds src/renderer/locales/<lang>.json from the Celtx 2.9.7 locale
 * files (MPL 2.0). For every Cymrx English string, finds the upstream
 * en-US entity/property with the same text and takes that entry's
 * translation from each locale. Unmatched strings fall back to English.
 *
 * Usage: node tools/import-locales.mjs <celtx checkout>/celtx/base/resources/locale
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2];
if (!root || !fs.existsSync(path.join(root, 'en-US'))) {
  console.error('usage: node tools/import-locales.mjs <path to celtx/base/resources/locale>');
  process.exit(1);
}
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'locales');
const en = JSON.parse(fs.readFileSync(path.join(outDir, 'en.json'), 'utf8'));

function decodeEntities(s) {
  return s.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** All key → string pairs in a locale directory (DTD + .properties). */
function readLocale(dir) {
  const out = new Map();
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (!fs.statSync(p).isFile()) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (f.endsWith('.dtd')) {
      for (const m of text.matchAll(/<!ENTITY\s+([\w.-]+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) out.set(`${f}:${m[1]}`, decodeEntities(m[2] ?? m[3]));
    } else if (f.endsWith('.properties')) {
      for (const line of text.split(/\r?\n/)) {
        const m = /^\s*([\w.-]+)\s*[=:]\s*(.*)$/.exec(line);
        if (m && !line.trim().startsWith('#')) {
          out.set(`${f}:${m[1]}`, m[2].replace(/\\u([0-9a-fA-F]{4})/g, (x, h) => String.fromCharCode(parseInt(h, 16))));
        }
      }
    }
  }
  return out;
}

const norm = (s) => s.toLowerCase().replace(/&/g, '').replace(/(\.\.\.|…)\s*$/, '').replace(/\s+/g, ' ').trim();

const PREFER = [
  ['dept.', /:bdc\./],
  ['element.', /:format\w*\.label$/i],
  ['doctype.', /:(filmScript|stageplay|avScript|audioplay|comicBook|novel|outline|charOutline|storyboard|shotSetup|schedule|calendar|catalog|bookmark|scriptReport|file|external)\w*\.label$/i],
  ['menu.', /(Cmd|Menu|menu|Item)?\.label$/],
];

const enUS = readLocale(path.join(root, 'en-US'));
// For each Cymrx key, candidate upstream keys whose English matches.
const matches = {};
for (const [key, text] of Object.entries(en)) {
  const want = norm(text);
  const hits = [...enUS].filter(([, v]) => norm(v) === want).map(([k]) => k);
  // Prefer entries from the same context, then .label entities, then short keys.
  const ctx = PREFER.find(([prefix]) => key.startsWith(prefix))?.[1];
  const inCtx = ctx ? hits.filter((h) => ctx.test(h)) : [];
  const pool = inCtx.length ? inCtx : hits;
  pool.sort((a, b) => (b.endsWith('.label') - a.endsWith('.label')) || a.length - b.length);
  if (pool.length) matches[key] = pool;
}

const locales = fs.readdirSync(root).filter((d) => d !== 'en-US' && fs.existsSync(path.join(root, d, 'celtx.dtd')));
const summary = [];
for (const loc of locales) {
  const data = readLocale(path.join(root, loc));
  const out = {};
  for (const [key, cands] of Object.entries(matches)) {
    const hit = cands.map((c) => data.get(c)).find((v) => v && v.trim());
    if (!hit) continue;
    // Keep the trailing ellipsis style of the English string.
    let v = hit.trim().replace(/&/g, '');
    if (/…$/.test(en[key]) && !/(\.\.\.|…)$/.test(v)) v += '…';
    v = v.replace(/\.\.\.$/, '…');
    if (v !== en[key]) out[key] = v;
  }
  const lang = loc.replace(/-.*/, '') === loc ? loc : loc;
  const file = { _source: `Translated strings from the Celtx 2.9.7 ${loc} locale (MPL 2.0).`, ...out };
  fs.writeFileSync(path.join(outDir, `${lang}.json`), JSON.stringify(file, null, 1) + '\n');
  summary.push(`${loc}:${Object.keys(out).length}`);
}
console.log(`matched ${Object.keys(matches).length}/${Object.keys(en).length} English strings`);
console.log(summary.join(' '));
