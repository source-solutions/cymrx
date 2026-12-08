/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * End-to-end smoke test: `npx electron test/smoke.js [project.celtx]`
 * Launches the real app, drives the screenplay editor, saves a copy of the
 * project, and verifies it re-opens. Exits non-zero on failure.
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const JSZip = require('jszip');

const fixture = process.argv.find((a) => a.endsWith('.celtx'));
const outFile = path.join(os.tmpdir(), `cymrx-smoke-${process.pid}.celtx`);
const errors = [];
const log = (...a) => console.log('[smoke]', ...a);

// Load the app normally (window, menus, IPC).
require('../src/main/main.js');

app.on('browser-window-created', (e, win) => {
  win.webContents.on('console-message', (ev, level, message, line, source) => {
    if (level >= 2) errors.push(`${message} (${source}:${line})`);
  });
  win.webContents.on('did-finish-load', () => run(win).catch((err) => fail(err)));
});

function fail(err) {
  console.error('[smoke] FAIL:', err && err.stack || err);
  app.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(win) {
  const js = async (code) => {
    const r = await win.webContents.executeJavaScript(
      `Promise.resolve().then(() => (${code})).then(v => ({ok: true, v}), e => ({ok: false, e: String(e && e.stack || e)}))`, true);
    if (!r.ok) throw new Error('renderer: ' + r.e);
    return r.v;
  };
  const key = async (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode.length === 1) win.webContents.sendInputEvent({ type: 'char', keyCode, modifiers });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(15);
  };
  const type = async (text) => { for (const ch of text) await key(ch); };
  await sleep(500);
  win.focus();

  if (fixture) {
    log('opening', fixture);
    await js(`import('./js/app.js').then(m => m.default.openProject(${JSON.stringify(fixture)}))`);
    await sleep(800);
    const tree = await js(`[...document.querySelectorAll('#tree li .name')].map(n => n.textContent)`);
    log('library:', tree.join(' | '));
    if (!tree.length) throw new Error('library is empty after opening fixture');
    const paras = await js(`document.querySelectorAll('.editor-host:not([hidden]) .script-page > p').length`);
    log('script paragraphs loaded:', paras);
  }

  // New film project and type a short scene through the flow rules.
  await js(`import('./js/app.js').then(m => { const a = m.default; a.closeProject(); return a.newProject({name:'Film', docs:[['ScriptDocument','Screenplay']]}); })`);
  await sleep(600);
  await js(`document.querySelector('.editor-host:not([hidden]) .script-page').focus()`);
  await type('int. kitchen - night');
  await key('Enter');                 // -> action
  await type('A kettle whistles.');
  await key('Tab');                   // action -> character (empty? no: Tab converts current)
  await sleep(50);
  const afterTab = await js(`document.querySelector('.script-page p[data-current]')?.className`);
  await key('Z', ['meta']);           // undo the Tab conversion
  await sleep(50);
  await key('Enter');                 // action -> action (new)
  await key('Tab');                   // empty action -> character
  await type('mara');
  await key('Enter');                 // character -> dialog (empty)
  await key('Tab');                   // empty dialog -> parenthetical, auto ()
  await type('beat');
  await key('Enter');                 // parenthetical -> dialog
  await type('Who left this on?');
  await key('Enter');                 // dialog -> character
  await key('Enter');                 // blank character -> action
  await key('Tab', ['shift']);        // blank action -> sceneheading
  await type('ext. garden - continuous');
  await sleep(400);

  const result = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) .script-page > p')].map(p => [p.className, p.textContent])`);
  log('typed script:');
  for (const [c, t] of result) log(`  ${c.padEnd(14)} ${t}`);
  const expect = [
    ['sceneheading', 'int. kitchen - night'],
    ['action', 'A kettle whistles.'],
    ['character', 'mara'],
    ['parenthetical', '(beat)'],
    ['dialog', 'Who left this on?'],
    ['sceneheading', 'ext. garden - continuous'],
  ];
  if (afterTab !== 'character') throw new Error(`Tab from action gave "${afterTab}"`);
  if (JSON.stringify(result) !== JSON.stringify(expect))
    throw new Error('typed script does not match expected element flow');

  // Save a copy and verify the archive.
  await js(`import('./js/app.js').then(async m => { const a = m.default; const api = window.cymrx;
    for (const {editor} of a.editors.values()) if (editor.dirty) await editor.save();
    await api.project.writeText(a.project.workdir, 'project.rdf', a.project.serialize());
    await api.project.save(a.project.workdir, ${JSON.stringify(outFile)}); })`);
  const zip = await JSZip.loadAsync(fs.readFileSync(outFile));
  const names = Object.keys(zip.files);
  log('saved archive:', names.join(', '));
  const scriptName = names.find((n) => /^script-.*\.html$/.test(n));
  if (!scriptName) throw new Error('saved archive has no script HTML');
  const html = await zip.file(scriptName).async('string');
  if (!html.includes('<p class="character"') || !html.includes('Who left this on?') || html.includes('data-current') || html.includes('page-break-marker'))
    throw new Error('saved script HTML is missing content');

  // Re-open the saved file.
  await js(`import('./js/app.js').then(m => m.default.openProject(${JSON.stringify(outFile)}))`);
  await sleep(700);
  const reopened = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) .script-page > p')].length`);
  if (reopened !== expect.length) throw new Error(`re-opened script has ${reopened} paragraphs`);

  await win.webContents.capturePage().then((img) =>
    fs.writeFileSync(path.join(os.tmpdir(), 'cymrx-smoke.png'), img.toPNG()));
  fs.unlinkSync(outFile);

  if (errors.length) throw new Error('console errors:\n  ' + errors.join('\n  '));
  log('PASS');
  app.exit(0);
}

setTimeout(() => fail(new Error('timed out')), 60000);
