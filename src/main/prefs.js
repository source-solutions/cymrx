/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Application preferences, stored as JSON in the user data folder.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  language: 'auto',          // 'auto' or a locale code
  theme: 'system',           // 'system' | 'light' | 'dark'
  scriptFont: 'Courier Prime',
  defaultPaper: 'USLetter',  // 'USLetter' | 'A4'
  autosaveMinutes: 5,        // 0 disables autosave backups
  spellcheck: true,
  showTags: false,
};

const VALID = {
  theme: ['system', 'light', 'dark'],
  scriptFont: ['Courier Prime', 'Courier New', 'Courier', 'Menlo'],
  defaultPaper: ['USLetter', 'A4'],
  autosaveMinutes: [0, 1, 2, 5, 10, 15, 30],
};

let cache = null;

function file() { return path.join(app.getPath('userData'), 'preferences.json'); }

function load() {
  if (cache) return cache;
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* first run or unreadable */ }
  cache = sanitize({ ...DEFAULTS, ...stored });
  return cache;
}

/** Validate `p` field by field; invalid values fall back to `base`. */
function sanitize(p, base = DEFAULTS) {
  const out = { ...base };
  for (const k of Object.keys(DEFAULTS)) {
    const v = p[k];
    if (VALID[k]) { if (VALID[k].includes(v)) out[k] = v; }
    else if (typeof v === typeof DEFAULTS[k]) out[k] = v;
  }
  if (typeof out.language !== 'string' || !/^(auto|[a-z]{2}(-[A-Z]{2})?)$/.test(out.language)) out.language = base.language || 'auto';
  return out;
}

function save(update) {
  const current = load();
  cache = sanitize({ ...current, ...update }, current);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  return cache;
}

module.exports = { load, save, DEFAULTS, VALID };
