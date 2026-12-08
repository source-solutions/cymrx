/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Script element formats and keyboard flow, per script mode. Paragraph
 * class names are shared across modes (e.g. a stage direction is stored as
 * class="action"), which keeps .celtx script HTML compatible.
 */

/** label: what the user sees; cls: the <p class> stored in the file. */
export const MODES = {
  film: {
    name: 'Screenplay',
    defaultElement: 'sceneheading',
    elements: [
      ['sceneheading', 'Scene Heading'], ['action', 'Action'],
      ['character', 'Character'], ['dialog', 'Dialog'],
      ['parenthetical', 'Parenthetical'], ['transition', 'Transition'],
      ['shot', 'Shot'], ['text', 'Text'],
    ],
    flow: {
      default: { tab: 'action', shifttab: 'action', enter: 'action', blankenter: 'action' },
      sceneheading: { tab: 'action', enter: 'action', blankenter: 'action' },
      action: { tab: 'character', shifttab: 'sceneheading', enter: 'action', blankenter: 'sceneheading' },
      character: { shifttab: 'action', enter: 'dialog', blankenter: 'action' },
      dialog: { tab: 'parenthetical', enter: 'character', blankenter: 'action' },
      parenthetical: { tab: 'dialog', shifttab: 'dialog', enter: 'dialog', blankenter: 'dialog' },
      transition: { enter: 'sceneheading', blankenter: 'action' },
      text: { enter: 'text', blankenter: 'text' },
    },
    autocomplete: { sceneheading: true, character: true },
  },
  theatre: {
    name: 'Stage Play',
    defaultElement: 'act',
    elements: [
      ['act', 'Act'], ['sceneheading', 'Scene Heading'], ['action', 'Stage Direction'],
      ['character', 'Character'], ['dialog', 'Dialog'],
      ['parenthetical', 'Parenthetical'], ['transition', 'Transition'], ['text', 'Text'],
    ],
    flow: {
      default: { tab: 'action', shifttab: 'character', enter: 'action', blankenter: 'action' },
      act: { enter: 'sceneheading', blankenter: 'act' },
      sceneheading: { tab: 'action', shifttab: 'character', enter: 'action', blankenter: 'action' },
      action: { tab: 'character', enter: 'action', blankenter: 'character' },
      character: { tab: 'parenthetical', enter: 'dialog', blankenter: 'action' },
      dialog: { tab: 'parenthetical', enter: 'character', blankenter: 'action' },
      parenthetical: { tab: 'dialog', enter: 'dialog', blankenter: 'dialog' },
    },
    autocomplete: { character: true },
  },
  av: {
    name: 'Audio-Visual',
    defaultElement: 'sceneheading',
    elements: [
      ['sceneheading', 'Scene Heading'], ['shot', 'Shot'], ['character', 'Character'],
      ['dialog', 'Dialog'], ['parenthetical', 'Parenthetical'],
    ],
    flow: {
      default: { tab: 'shot', shifttab: 'sceneheading', enter: 'shot', blankenter: 'shot' },
      sceneheading: { tab: 'shot', shifttab: 'dialog', enter: 'shot', blankenter: 'shot' },
      shot: { tab: 'character', shifttab: 'sceneheading', enter: 'character', blankenter: 'sceneheading' },
      character: { tab: 'parenthetical', shifttab: 'shot', enter: 'dialog', blankenter: 'shot' },
      dialog: { tab: 'sceneheading', shifttab: 'parenthetical', enter: 'character', blankenter: 'shot' },
      parenthetical: { tab: 'dialog', shifttab: 'character', enter: 'dialog', blankenter: 'dialog' },
    },
    autocomplete: { sceneheading: true, shot: true, character: true },
  },
  radio: {
    name: 'Audio Play',
    defaultElement: 'sceneheading',
    elements: [
      ['sceneheading', 'Scene Heading'], ['action', 'Production Note'],
      ['character', 'Character'], ['dialog', 'Dialog'], ['parenthetical', 'Parenthetical'],
      ['sound', 'Sound'], ['voice', 'Voice'], ['music', 'Music'],
    ],
    flow: {
      default: { tab: 'character', shifttab: 'character', enter: 'character', blankenter: 'character' },
      sceneheading: { tab: 'action', shifttab: 'music', enter: 'action', blankenter: 'character' },
      action: { tab: 'character', shifttab: 'sceneheading', enter: 'character', blankenter: 'character' },
      character: { tab: 'parenthetical', shifttab: 'action', enter: 'dialog', blankenter: 'sound' },
      dialog: { tab: 'sound', shifttab: 'parenthetical', enter: 'character', blankenter: 'character' },
      parenthetical: { tab: 'dialog', shifttab: 'character', enter: 'dialog', blankenter: 'dialog' },
      sound: { tab: 'voice', shifttab: 'dialog', enter: 'character', blankenter: 'character' },
      voice: { tab: 'music', shifttab: 'sound', enter: 'character', blankenter: 'character' },
      music: { tab: 'sceneheading', shifttab: 'voice', enter: 'character', blankenter: 'character' },
    },
    prefixes: { sound: 'SOUND: ', voice: 'VOICE: ', music: 'MUSIC: ' },
    autocomplete: { sceneheading: true, character: true, sound: true },
  },
  comic: {
    name: 'Comic Book',
    defaultElement: 'sceneheading',
    elements: [
      ['sceneheading', 'Page'], ['shot', 'Panel'], ['caption', 'Caption'],
      ['character', 'Character'], ['parenthetical', 'Balloon Type'], ['dialog', 'Balloon'],
    ],
    flow: {
      default: { tab: 'character', shifttab: 'character', enter: 'character', blankenter: 'character' },
      sceneheading: { tab: 'shot', shifttab: 'dialog', enter: 'shot' },
      shot: { tab: 'caption', shifttab: 'sceneheading', enter: 'caption', blankenter: 'sceneheading' },
      caption: { tab: 'character', shifttab: 'shot', enter: 'character', blankenter: 'character' },
      character: { tab: 'shot', shifttab: 'caption', enter: 'dialog', blankenter: 'shot' },
      parenthetical: { tab: 'dialog', shifttab: 'character', enter: 'dialog', blankenter: 'dialog' },
      dialog: { tab: 'parenthetical', shifttab: 'character', enter: 'character', blankenter: 'shot' },
    },
    autocomplete: { character: true },
  },
};

/**
 * Resolve the next element for a keystroke. Mirrors the original lookup:
 * a missing key for the element falls back to the mode's `default` entry,
 * and a blank Enter with no blankenter rule behaves like a normal Enter
 * (returning `ignoreBlank: true` so a fresh paragraph is created).
 */
export function nextElement(mode, current, key) {
  const m = MODES[mode] || MODES.film;
  const cur = current || 'text';
  const rules = m.flow[cur] || {};
  if (key === 'blankenter') {
    if (rules.blankenter) return { next: rules.blankenter, ignoreBlank: false };
    return { next: rules.enter || m.flow.default.enter, ignoreBlank: true };
  }
  return { next: rules[key] || m.flow.default[key], ignoreBlank: false };
}

export function elementLabel(mode, cls) {
  const e = (MODES[mode] || MODES.film).elements.find(([c]) => c === cls);
  return e ? e[1] : cls;
}

/** Maps a document type URI (local name) to its script mode. */
export const DOCTYPE_MODE = {
  ScriptDocument: 'film',
  TheatreDocument: 'theatre',
  AVDocument: 'av',
  RadioDocument: 'radio',
  ComicDocument: 'comic',
};
