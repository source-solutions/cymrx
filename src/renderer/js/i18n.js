/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * UI translation. English strings live in locales/en.json; other locales
 * (imported from the Celtx 2.9.7 translations, see tools/import-locales.mjs)
 * provide whatever subset they cover, falling back to English.
 */
import { MODES } from './formats.js';
import { DEPARTMENTS } from './catalog.js';
import { DOCTYPES } from './project.js';

let strings = {};
let english = {};
export let currentLocale = 'en';

export const LOCALES = ['en', 'ar', 'bg', 'bn-IN', 'ca', 'cs', 'da', 'de', 'el', 'es-ES', 'fa', 'fi', 'fr', 'gl', 'he', 'hu', 'it', 'ja', 'ka',
  'ko', 'lv', 'mk', 'nb-NO', 'nl', 'nn-NO', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv-SE', 'tr', 'uk', 'zh-CN', 'zh-TW'];

/** Best available locale for a BCP 47 tag ("fr-CA" → "fr", "pt" → "pt-BR"). */
export function resolveLocale(tag) {
  if (!tag) return 'en';
  const t = tag.replace('_', '-');
  const exact = LOCALES.find((l) => l.toLowerCase() === t.toLowerCase());
  if (exact) return exact;
  const lang = t.split('-')[0].toLowerCase();
  return LOCALES.find((l) => l.toLowerCase() === lang) || LOCALES.find((l) => l.toLowerCase().startsWith(lang + '-')) || 'en';
}

async function loadJSON(name) {
  try {
    const r = await fetch(`locales/${name}.json`);
    return r.ok ? await r.json() : {};
  } catch { return {}; }
}

export async function initI18n(tag) {
  english = await loadJSON('en');
  currentLocale = resolveLocale(tag);
  strings = currentLocale === 'en' ? {} : await loadJSON(currentLocale);
  document.documentElement.lang = currentLocale;
  document.documentElement.dir = ['ar', 'fa', 'he'].includes(currentLocale) ? 'rtl' : 'ltr';
  applyToTables();
}

export function t(key, fallback) {
  return strings[key] || english[key] || fallback || key;
}

/** Element keys per mode/class where labels differ from the class name. */
const ELEMENT_KEYS = {
  theatre: { action: 'element.stagedir' },
  radio: { action: 'element.productionNote' },
  comic: { sceneheading: 'element.page', shot: 'element.panel', parenthetical: 'element.balloonType', dialog: 'element.balloon' },
};

function applyToTables() {
  for (const [mode, m] of Object.entries(MODES)) {
    for (const e of m.elements) {
      e[1] = t(ELEMENT_KEYS[mode]?.[e[0]] || `element.${e[0]}`, e[1]);
    }
  }
  for (const d of DEPARTMENTS) d.label = t(`dept.${d.id}`, d.label);
  for (const d of DOCTYPES) d.title = t(`doctype.${d.id}`, d.title);
}

/** Translate elements carrying data-i18n="key" (textContent) or data-i18n-title. */
export function translateDOM(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n, el.textContent); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle, el.title); });
}
