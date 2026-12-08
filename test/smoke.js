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

// Isolate preferences and backups from the user's real profile.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cymrx-smoke-profile-'));
app.setPath('userData', userData);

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
    let r;
    try {
      r = await win.webContents.executeJavaScript(
        `Promise.resolve().then(() => (${code})).then(v => ({ok: true, v}), e => ({ok: false, e: String(e && e.stack || e)}))`, true);
    } catch (err) {
      try { new Function(`return (${code})`); } catch (syn) { throw new Error(`syntax error in snippet: ${syn.message}\n${code.slice(0, 300)}`); }
      throw new Error(`snippet failed: ${code.slice(0, 300)}`);
    }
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
    // Formatting from the original file survives loading and re-serializing.
    const fmtKept = await js(`import('./js/app.js').then(async m => { const a = m.default; const scr = a.project.scripts()[0]; if (!scr) return null;
      const raw = await window.cymrx.project.readText(a.project.workdir, a.project.localFile(scr));
      // Styled text inside paragraphs (empty leftover spans outside paragraphs carry nothing).
      const count = (h) => { const d = new DOMParser().parseFromString(h, 'text/html'); return { b: d.querySelectorAll('body b').length,
        styled: [...d.querySelectorAll('body p span[style]')].filter(x => x.textContent.trim()).length,
        chars: [...d.querySelectorAll('body b')].reduce((n, x) => n + x.textContent.length, 0) }; };
      const ed = a.editors.get(scr).editor; return { before: count(raw), after: count(ed.serialize()) }; })`);
    log('formatting kept:', JSON.stringify(fmtKept));
    if (fmtKept && (fmtKept.after.chars < fmtKept.before.chars || fmtKept.after.styled < fmtKept.before.styled)) throw new Error('script formatting lost on load');
    const fx = await js(`import('./js/app.js').then(async m => { const a = m.default; const scriptRes = a.active && a.active.res;
      await a.openDocument(a.project.masterCatalog); await new Promise(r => setTimeout(r, 200));
      const items = document.querySelectorAll('.editor-host:not([hidden]) .catalog-item').length;
      const first = document.querySelector('.editor-host:not([hidden]) .catalog-item'); if (first) first.click();
      const fields = document.querySelectorAll('.editor-host:not([hidden]) .form-row').length;
      let groups = 0;
      if (scriptRes && a.editors.get(scriptRes).editor.mode) { a.activate(scriptRes); a.showBreakdown(a.active.editor);
        groups = document.querySelectorAll('.editor-host:not([hidden]) .bd-scenes li').length; a.showScriptView(a.active.editor); }
      return { items, fields, breakdownScenes: groups }; })`);
    log('fixture catalog:', JSON.stringify(fx));
    const fxFdx = path.join(os.tmpdir(), `cymrx-fixture-${process.pid}.fdx`);
    const ff = await js(`import('./js/app.js').then(async m => { const a = m.default; const scr = a.project.scripts()[0]; if (!scr) return null;
      await a.openDocument(scr); const ed = a.active.editor; const n = ed.page.querySelectorAll(':scope > p').length;
      await a.exportScript(${JSON.stringify(fxFdx)}); const { parseFDX } = await import('./js/fdx.js');
      const back = parseFDX(await window.cymrx.files.readText(${JSON.stringify(fxFdx)}), (t) => new DOMParser().parseFromString(t, 'application/xml'));
      return { mode: ed.mode, paragraphs: n, exported: back.paragraphs.length }; })`);
    if (fs.existsSync(fxFdx)) fs.unlinkSync(fxFdx);
    log('fixture to fdx:', JSON.stringify(ff));
    if (ff && ff.paragraphs !== ff.exported) throw new Error('fixture FDX export lost paragraphs');
    const fsb = await js(`import('./js/app.js').then(async m => { const a = m.default; const sb = a.project.tree().find(n => a.project.doctype(n.res) === 'StoryboardDocument2');
      if (!sb) return null; await a.openDocument(sb.res); await new Promise(r => setTimeout(r, 500));
      return { shots: a.active.editor.allShots().length, images: [...document.querySelectorAll('.editor-host:not([hidden]) .sb-frame img')].length }; })`);
    log('fixture storyboard:', JSON.stringify(fsb));
    const fsc = await js(`import('./js/app.js').then(async m => { const a = m.default; const sc = a.project.tree().find(n => a.project.doctype(n.res) === 'ScheduleDocument');
      if (!sc) return null; await a.openDocument(sc.res); await new Promise(r => setTimeout(r, 300)); const ed = a.active.editor;
      return { days: ed.schedule.shootDays().length, scheduled: ed.schedule.sceneEvents().length, strips: document.querySelectorAll('.editor-host:not([hidden]) .strip').length }; })`);
    log('fixture schedule:', JSON.stringify(fsc));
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

  /* ---------------- milestone 2 ---------------- */
  const E = `import('./js/app.js').then(m => m.default)`;
  // Build a long script programmatically (original filler text).
  await js(`${E}.then(a => { const ed = a.active.editor;
    const add = (cls, text, attrs={}) => { const p = document.createElement('p'); p.className = cls; p.textContent = text;
      for (const k in attrs) p.setAttribute(k, attrs[k]); ed.page.append(p); return p; };
    for (let i = 0; i < 6; i++) {
      add('sceneheading', 'INT. WORKSHOP ' + i + ' - DAY');
      add('action', 'Tools hang in neat rows along the wall. A radio hums somewhere in the back. '.repeat(3));
      add('character', 'TESS');
      add('dialog', Array.from({length: 14}, (_, k) => 'This is line ' + k + ' of a speech that keeps going.').join(' '));
    }
    ed.afterChange(); })`);
  await sleep(500);
  // Lock scene numbers, then insert a new scene after scene 1.
  await js(`${E}.then(a => a.active.editor.numberScenes('both', {lock: true}))`);
  await js(`${E}.then(a => { const ed = a.active.editor; const h = ed.page.querySelectorAll('p.sceneheading')[1];
    const p = document.createElement('p'); p.className = 'sceneheading'; p.textContent = 'EXT. YARD - DAY'; h.before(p);
    ed.numberScenes('both'); })`);
  const nums = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) p.sceneheading')].map(h => h.getAttribute('scenestr'))`);
  log('scene numbers after insert:', nums.join(' '));
  if (nums.slice(0, 4).join(' ') !== '1 2 3 4' && nums.slice(0, 3).join(' ') !== '1 1A 2')
    throw new Error('locked scene numbering wrong: ' + nums.join(' '));
  if (nums[1] !== 'A' && nums[1] !== '1A') throw new Error('inserted scene should be 1A, got ' + nums[1]);

  // Start a revision and type: new text must be marked.
  await js(`${E}.then(a => a.active.editor.createRevision({label: 'Blue Draft', colour: 1, lockScenes: false}))`);
  await js(`${E}.then(a => { const ed = a.active.editor; const last = ed.page.querySelector('p.action'); ed.placeCaret(last, 'end'); ed.page.focus(); })`);
  await type(' Rev!');
  await sleep(100);
  const revSpan = await js(`(() => { const s = document.querySelector('.editor-host:not([hidden]) span[revision]'); return s ? [s.getAttribute('revision'), s.textContent] : null })()`);
  log('revision span:', JSON.stringify(revSpan));
  if (!revSpan || revSpan[0] !== '1 colour1' || revSpan[1] !== ' Rev!') throw new Error('typed text not revision-marked');
  const revs = await js(`${E}.then(a => a.active.editor.revisions().length)`);
  if (revs !== 1) throw new Error('revision snapshot not recorded');

  // Dual dialogue on the first two speeches: make two adjacent speeches.
  await js(`${E}.then(a => { const ed = a.active.editor; const d = ed.page.querySelector('p.dialog');
    const c2 = document.createElement('p'); c2.className = 'character'; c2.textContent = 'RAY';
    const d2 = document.createElement('p'); d2.className = 'dialog'; d2.textContent = 'Same time.';
    d.after(c2, d2); ed.placeCaret(d, 0); ed.toggleDual(); })`);
  const dual = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) p.character[dual="true"]')].length`);
  if (dual !== 2) throw new Error('dual dialogue not applied to both cues');

  // Note.
  await js(`${E}.then(a => { const ed = a.active.editor; ed.placeCaret(ed.page.querySelector('p.action'), 'end'); ed.insertNote('Check the prop list'); })`);
  // Cards view renders one card per scene.
  await js(`${E}.then(a => a.showCards(a.active.editor))`);
  const cards = await js(`document.querySelectorAll('.scene-card').length`);
  log('cards:', cards);
  if (cards !== nums.length) throw new Error('card count mismatch');
  await js(`${E}.then(a => a.showScriptView(a.active.editor))`);

  // Pagination: dialogue split with MORE/CONT'D.
  const layout = await js(`${E}.then(a => { const l = a.active.editor.layout(); return { pages: l.pages.length,
    more: l.pages.some(p => p.items.some(i => i.cls === 'more')),
    contd: l.pages.some(p => p.items.some(i => i.contd)) }; })`);
  log('layout:', JSON.stringify(layout));
  if (!layout.more || !layout.contd || layout.pages < 3) throw new Error('expected split dialogue across pages');

  // Report.
  const report = await js(`${E}.then(a => { a.showReport(a.active.editor); const d = document.querySelector('.report-dlg');
    const rows = d.querySelectorAll('tbody tr').length; const s = d.querySelector('.report-summary').textContent; d.close(); return {rows, s}; })`);
  log('report:', report.s);

  // PDF export through the print renderer.
  const pdf = path.join(os.tmpdir(), `cymrx-smoke-${process.pid}.pdf`);
  await js(`${E}.then(async a => { const ed = a.active.editor; const { renderPrint } = await import('./js/print.js');
    const { root } = renderPrint(a.printOptions(ed)); document.getElementById('print-root').replaceChildren(root);
    await window.cymrx.printToPDF(${JSON.stringify(pdf)}, { pageSize: 'Letter', margins: { marginType: 'none' }, printBackground: true });
    document.getElementById('print-root').replaceChildren(); })`);
  const pdfData = fs.readFileSync(pdf);
  const pdfPages = (pdfData.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  log('pdf pages:', pdfPages, 'expected', layout.pages + 1, '(incl. title page)');
  if (pdfPages !== layout.pages + 1) throw new Error('PDF page count does not match pagination');
  fs.copyFileSync(pdf, path.join(os.tmpdir(), 'cymrx-smoke.pdf'));
  fs.unlinkSync(pdf);

  /* ---------------- milestone 3 ---------------- */
  const scriptRes = await js(`${E}.then(a => a.active.res)`);
  // Text document: type, bold, sanitized paste.
  const textRes = await js(`${E}.then(async a => { const r = a.project.addDocument('TextDocument', 'Notes'); await a.openDocument(r); return r; })`);
  await sleep(300);
  await js(`${E}.then(a => { const ed = a.active.editor; ed.page.innerHTML = '<h1>Draft notes</h1><p><br></p>'; ed.page.focus();
    const p = ed.page.querySelector('p'); const r = document.createRange(); r.setStart(p, 0); r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); })`);
  await type('Plain words ');
  await key('B', ['meta']);
  await type('bold words');
  await key('B', ['meta']);
  await sleep(100);
  // Simulate pasting hostile HTML through the paste handler.
  await js(`${E}.then(a => { const ed = a.active.editor; const dt = new DataTransfer();
    dt.setData('text/html', '<p style="color: red; position: fixed; background: url(http://x/y)">Pasted <b>ok</b></p><script>window.__pwned=1<\/script><img src=x onerror="window.__pwned=2"><iframe src="https://example.com"></iframe><a href="javascript:alert(1)">bad link</a><a href="https://example.com">good link</a>');
    ed.page.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })`);
  await sleep(200);
  const rich = await js(`${E}.then(a => { const pg = a.active.editor.page; return {
    html: pg.innerHTML, pwned: window.__pwned || 0,
    bold: !!pg.querySelector('[style*="font-weight: bold"], b, strong'),
    scripts: pg.querySelectorAll('script,iframe,img,[onerror]').length,
    jsLinks: [...pg.querySelectorAll('a')].filter(x => /^javascript/i.test(x.getAttribute('href') || '')).length,
    goodLinks: pg.querySelectorAll('a[href^="https://example.com"]').length,
    badStyle: /position|url[(]/.test(pg.innerHTML) }; })`);
  log('rich text:', JSON.stringify({ bold: rich.bold, scripts: rich.scripts, jsLinks: rich.jsLinks, goodLinks: rich.goodLinks, badStyle: rich.badStyle, pwned: rich.pwned }));
  if (!rich.bold) throw new Error('bold formatting not applied');
  if (rich.scripts || rich.jsLinks || rich.badStyle || rich.pwned) throw new Error('sanitizer let unsafe content through: ' + rich.html);
  if (rich.goodLinks !== 1) throw new Error('safe link was dropped');
  if (!rich.html.includes('Plain words')) throw new Error('typed text missing');

  // Outline with cards; reorder first card to last.
  await js(`${E}.then(async a => { const r = a.project.addDocument('OutlineDocument', 'Beat Outline'); await a.openDocument(r);
    a.active.editor.page.innerHTML = '<ul><li>Opening<ul><li>meet the crew</li></ul></li><li>Middle</li><li>Ending</li></ul>';
    a.active.editor.changed(); a.showOutlineCards(a.active.editor); a.active.cards.move(0, 2); })`);
  const order = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) .outline-card .title')].map(t => t.textContent)`);
  log('outline cards:', order.join(' | '));
  if (order.join('|') !== 'Middle|Ending|Opening') throw new Error('outline card reorder failed');

  // Character outline.
  await js(`${E}.then(async a => { const r = a.project.addDocument('CharacterOutlineDocument', 'Characters'); await a.openDocument(r);
    a.active.editor.add(); })`);
  await sleep(200);
  await js(`${E}.then(a => { const n = document.querySelector('.editor-host:not([hidden]) .char-name'); n.value = 'Tess Marlow'; n.dispatchEvent(new Event('change'));
    const d = document.querySelector('.editor-host:not([hidden]) .char-desc'); d.value = 'Runs the workshop.'; d.dispatchEvent(new Event('change')); })`);

  // Bookmark.
  await js(`${E}.then(async a => { const r = a.project.addDocument('BookmarkDocument', 'Reference'); a.project.g.set(r, 'http://purl.org/dc/elements/1.1/source', {t:'l', v:'https://example.com/ref'}); await a.openDocument(r); })`);
  const bm = await js(`!document.querySelector('.editor-host:not([hidden]) .item-actions button.primary').disabled`);
  if (!bm) throw new Error('bookmark open button disabled for https URL');

  // Attached files: a text file (previewed as text, not HTML) and an .app-like name.
  const att = path.join(os.tmpdir(), `cymrx-attach-${process.pid}.txt`);
  fs.writeFileSync(att, 'Location notes <b>not html</b>\n');
  await js(`${E}.then(a => a.addFile(${JSON.stringify(att)}, 'Location notes'))`);
  await sleep(400);
  const pre = await js(`(() => { const p = document.querySelector('.editor-host:not([hidden]) .text-preview'); return p ? [p.textContent, p.querySelector('b') ? 1 : 0] : null })()`);
  log('attachment preview:', JSON.stringify(pre));
  if (!pre || !pre[0].includes('<b>not html</b>') || pre[1]) throw new Error('text attachment preview wrong');
  const guard2 = await js(`${E}.then(a => window.cymrx.project.openWithDefaultApp(a.project.workdir, 'Evil.app'))`);
  if (!/does not open programs/.test(guard2 || '')) throw new Error('executable guard did not block .app');
  fs.unlinkSync(att);
  await js(`${E}.then(a => a.activate(arguments[0]))`.replace('arguments[0]', JSON.stringify(scriptRes)));
  await sleep(200);

  /* ---------------- milestone 4 ---------------- */
  // Tag the word "kettle" in the first action as a prop.
  const tagged = await js(`${E}.then(a => { const ed = a.active.editor; const p = ed.page.querySelector('p.action');
    const t = [...p.childNodes].find(n => n.nodeType === 3 && n.nodeValue.includes('kettle')); const i = t.nodeValue.indexOf('kettle');
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 6); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    a.tagWith(ed, 'Props'); const span = ed.page.querySelector('span.props[ref]');
    return span ? { text: span.textContent, ref: span.getAttribute('ref') } : null; })`);
  log('tagged:', JSON.stringify(tagged && tagged.text));
  if (!tagged || tagged.text !== 'kettle') throw new Error('tagging failed');
  const sceneBd = await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const ed = a.active.editor; const c = new Catalog(a.project);
    const scene = ed.sceneRecord(ed.page.querySelector('p.sceneheading'));
    return c.sceneBreakdown(scene).map(g => g.dept.id + ':' + g.items.map(i => c.title(i)).join(',')); })`);
  log('scene 1 breakdown:', sceneBd.join(' | '));
  if (!sceneBd.includes('Props:kettle')) throw new Error('tagged item not in scene breakdown');

  // Auto breakdown adds cast and locations.
  await js(`${E}.then(a => a.runAutoBreakdown(a.active.editor))`);
  const cast = await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(a.project);
    return { cast: c.items().filter(r => c.typeOf(r) === 'Cast').map(r => c.title(r)).sort(), locs: c.items().filter(r => c.typeOf(r) === 'Location').length,
      tessScenes: c.scenesUsing(c.find('Cast', 'TESS')).length }; })`);
  log('catalog after auto breakdown:', JSON.stringify(cast));
  if (cast.cast.join(',') !== 'MARA,RAY,TESS' || cast.locs < 3 || cast.tessScenes !== 6) throw new Error('auto breakdown wrong');

  // Breakdown view renders.
  await js(`${E}.then(a => a.showBreakdown(a.active.editor))`);
  const bdGroups = await js(`document.querySelectorAll('.editor-host:not([hidden]) .bd-group').length`);
  if (bdGroups < 2) throw new Error('breakdown view shows no groups');
  await js(`${E}.then(a => a.showScriptView(a.active.editor))`);

  // Catalog editor: open, set a custom field via the form.
  const scriptRes4 = await js(`${E}.then(a => a.active.res)`);
  await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); await a.openCatalogItem(new Catalog(a.project).find('Props', 'kettle')); })`);
  await sleep(200);
  const formOk = await js(`(() => { const rows = [...document.querySelectorAll('.editor-host:not([hidden]) .form-row')];
    const cost = rows.find(r => r.querySelector('span').textContent === 'Cost').querySelector('input');
    cost.value = '8.00'; cost.dispatchEvent(new Event('change'));
    return { items: document.querySelectorAll('.editor-host:not([hidden]) .catalog-item').length,
      used: document.querySelector('.editor-host:not([hidden]) .form-used h4').textContent }; })()`);
  log('catalog:', JSON.stringify(formOk));
  if (formOk.items < 7 || formOk.used !== 'Used in 1 scene') throw new Error('catalog editor wrong');
  const costPred = await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(a.project); const k = c.find('Props', 'kettle');
    return [...a.project.g.subjects.get(k).keys()].find(x => x.endsWith('/NS/prop-cost')) ? c.get(k, 'cost') : null; })`);
  if (costPred !== '8.00') throw new Error('custom field not stored as <project>/NS/prop-cost');

  // Delete RAY from the catalog: removed from scenes.
  await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(a.project); const ray = c.find('Cast', 'RAY');
    c.removeItem(ray); await a.untagEverywhere(ray); })`);

  // Breakdown sheets PDF: one page per (non-omitted) scene.
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode); a.activate(r); })`);
  const bdPdf = path.join(os.tmpdir(), `cymrx-bd-${process.pid}.pdf`);
  const nScenes = await js(`${E}.then(async a => { const { renderBreakdownSheets } = await import('./js/editors/script-breakdown.js'); const ed = a.active.editor;
    const root = renderBreakdownSheets(ed, 'Smoke'); document.getElementById('print-root').replaceChildren(root);
    await window.cymrx.printToPDF(${JSON.stringify(bdPdf)}, { pageSize: 'Letter', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }, printBackground: true });
    document.getElementById('print-root').replaceChildren(); return root.querySelectorAll('.bd-sheet').length; })`);
  const bdPages = (fs.readFileSync(bdPdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  log('breakdown sheets:', nScenes, 'scenes,', bdPages, 'pages');
  if (bdPages !== nScenes) throw new Error('breakdown sheet pages != scenes');
  fs.copyFileSync(bdPdf, path.join(os.tmpdir(), 'cymrx-smoke-breakdown.pdf'));
  fs.unlinkSync(bdPdf);

  /* ---------------- milestone 5 ---------------- */
  // Generate three original test images in the renderer.
  const imgs = [];
  for (let n = 1; n <= 3; n++) {
    const b64 = await js(`(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d');
      x.fillStyle = ['#c0392b', '#2980b9', '#27ae60'][${n - 1}]; x.fillRect(0, 0, 320, 240); x.fillStyle = '#fff'; x.font = 'bold 120px sans-serif';
      x.fillText('${n}', 120, 165); return c.toDataURL('image/png').split(',')[1]; })()`);
    const f = path.join(os.tmpdir(), `cymrx-shot-${process.pid}-${n}.png`);
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
    imgs.push(f);
  }
  const sb = await js(`${E}.then(async a => { const r = a.project.addDocument('StoryboardDocument2', 'Boards'); await a.openDocument(r);
    const ed = a.active.editor; await ed.addShots(0, ${JSON.stringify(imgs)});
    ed.model.sequences.push({ id: 'x2', title: 'Second', shots: [] }); ed.moveShot(0, 0, 1, 0);
    ed.model.sequences[0].shots[0].shottype = 'CLOSE UP'; ed.changed(); await ed.render(); ed.syncMedia();
    return { seqs: ed.model.sequences.map(s => s.shots.length), media: ed.media.list(r).length,
      imagenos: ed.model.sequences.flatMap(s => s.shots.map(x => x.imageno)), imgsShown: document.querySelectorAll('.editor-host:not([hidden]) .sb-frame img').length }; })`);
  log('storyboard:', JSON.stringify(sb));
  if (sb.seqs.join(',') !== '2,1' || sb.media !== 3 || sb.imagenos.join(',') !== '0,1,2' || sb.imgsShown !== 3) throw new Error('storyboard model wrong');
  // Shot setup with symbols, linked from the first shot.
  const setup = await js(`${E}.then(async a => { const sbRes = a.active.res; const r = a.project.addDocument('SingleShotDocument', 'Setup A'); await a.openDocument(r);
    const ed = a.active.editor; const cam = ed.add('camera'); ed.add('actor', 'NELL'); ed.transform(cam, t => { t.x = 200; t.y = 150; t.a = 45; });
    const sbEd = a.editors.get(sbRes).editor; sbEd.model.sequences[0].shots[0].setupres = r; sbEd.changed();
    return { items: ed.layer.children.length, t: cam.getAttribute('transform'), res: r }; })`);
  log('setup:', JSON.stringify({ items: setup.items, t: setup.t }));
  if (setup.items !== 2 || setup.t !== 'translate(200 150) rotate(45)') throw new Error('shot setup editing failed');
  // Hostile SVG loaded into a setup document is sanitized.
  const evil = await js(`${E}.then(async a => { const r = a.project.addDocument('SingleShotDocument', 'Imported');
    await window.cymrx.project.writeText(a.project.workdir, a.project.localFile(r), '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="window.__svgpwn=1"><script>window.__svgpwn=2</script><g transform="translate(10 10)"><circle r="5" onclick="window.__svgpwn=3"/></g><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><image href="https://example.com/a.png"/><use xlink:href="https://example.com/x.svg#a"/><rect style="fill:url(https://example.com/p)"/></svg>');
    await a.openDocument(r); const html = a.active.editor.layer.innerHTML;
    return { pwn: window.__svgpwn || 0, script: /script|foreignObject|onload|onclick|image|example\\.com/i.test(html), circle: !!a.active.editor.layer.querySelector('circle') }; })`);
  log('svg sanitize:', JSON.stringify(evil));
  if (evil.pwn || evil.script || !evil.circle) throw new Error('SVG sanitizer failed');
  // Player.
  const player = await js(`${E}.then(async a => { const r = a.project.tree().find(n => a.project.doctype(n.res) === 'StoryboardDocument2').res; await a.openDocument(r);
    await a.active.editor.play(); await new Promise(r => setTimeout(r, 300)); const p = document.querySelector('.sb-player');
    const ok = { img: !!p.querySelector('.sb-player-stage img'), count: p.querySelector('.sb-player-count').textContent };
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); ok.closed = !document.querySelector('.sb-player'); return ok; })`);
  log('player:', JSON.stringify(player));
  if (!player.img || player.count !== '1 / 3' || !player.closed) throw new Error('storyboard player failed');
  // Storyboard PDF.
  const sbPdf = path.join(os.tmpdir(), `cymrx-sb-${process.pid}.pdf`);
  await js(`${E}.then(async a => { const root = await a.active.editor.printDOM('Smoke'); document.getElementById('print-root').replaceChildren(root);
    await window.cymrx.printToPDF(${JSON.stringify(sbPdf)}, { pageSize: 'Letter', landscape: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, printBackground: true });
    document.getElementById('print-root').replaceChildren(); })`);
  const sbPages = (fs.readFileSync(sbPdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  log('storyboard pdf pages:', sbPages);
  if (sbPages !== 1) throw new Error('storyboard PDF page count wrong');
  fs.copyFileSync(sbPdf, path.join(os.tmpdir(), 'cymrx-smoke-storyboard.pdf')); fs.unlinkSync(sbPdf);
  // Catalog item media.
  await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const { Media } = await import('./js/media.js');
    const c = new Catalog(a.project); const m = new Media(a.project); const k = c.find('Props', 'kettle'); m.add(k, await m.importImage(${JSON.stringify(imgs[2])})); })`);
  imgs.forEach((f) => fs.unlinkSync(f));
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode); a.activate(r); })`);

  /* ---------------- milestone 6 ---------------- */
  // Locked pages: lock, then add material to scene 1 -> A-pages appear.
  const lockInfo = await js(`${E}.then(a => { const ed = a.active.editor; const n = ed.lockPages(); const before = ed.layout().pages.map(p => p.label);
    const h = ed.page.querySelectorAll('p.sceneheading')[0];
    for (let i = 0; i < 70; i++) { const p = document.createElement('p'); p.className = 'action'; p.textContent = 'Added beat ' + i + '.'; h.after(p); }
    const after = ed.layout().pages.map(p => p.label); return { n, before, after }; })`);
  log('locked pages:', lockInfo.before.join(','), '->', lockInfo.after.join(','));
  if (!lockInfo.after.includes('1A') || lockInfo.after[lockInfo.after.length - 1] !== lockInfo.before[lockInfo.before.length - 1]) throw new Error('locked pages did not produce A-pages');
  // Remove the added beats again (keep the script as before), but keep pages locked.
  await js(`${E}.then(a => { const ed = a.active.editor; [...ed.page.querySelectorAll('p.action')].filter(p => /^Added beat/.test(p.textContent)).forEach(p => p.remove()); ed.afterChange(); })`);

  // Schedule.
  const sched = await js(`${E}.then(async a => { const r = a.project.addDocument('ScheduleDocument', 'Shoot'); await a.openDocument(r); const ed = a.active.editor;
    const s = ed.schedule; s.setRange('20270405', '20270409');
    const scenes = [...ed.scenes.keys()];
    s.place(scenes[0], '20270405', 0, ed.scenes.get(scenes[0])); s.place(scenes[1], '20270405', 1, ed.scenes.get(scenes[1]));
    s.place(scenes[2], '20270406', 0, ed.scenes.get(scenes[2])); s.place(scenes[3], '20270408', 0, ed.scenes.get(scenes[3]));
    s.toggleFlag('X-CELTX-DAYOFF', '20270407', 'Day off'); s.setCompleted(scenes[0], true); ed.changed(); ed.render();
    const days = s.shootDays();
    const cs = ed.callSheetDOM(days[0]);
    const report = ed.reportDOM();
    return { pool: ed.scenes.size, strips: document.querySelectorAll('.editor-host:not([hidden]) .strip').length,
      dayNums: days.map(d => d.number), d1: s.dayEighths('20270405'),
      csScenes: cs.querySelectorAll('table')[0].tBodies[0].rows.length, csCast: cs.querySelectorAll('table')[1].tBodies[0].rows.length,
      advance: /Advance schedule/.test(cs.textContent), doodRows: report.querySelectorAll('.dood tbody tr').length,
      done: document.querySelectorAll('.editor-host:not([hidden]) .strip.done').length }; })`);
  log('schedule:', JSON.stringify(sched));
  if (sched.pool !== 9 || sched.strips !== 9 || sched.dayNums.join(',') !== '1,2,,3,4' || sched.csScenes !== 2 || sched.csCast < 1 || !sched.advance || sched.doodRows < 2 || sched.done !== 1)
    throw new Error('schedule wrong');
  const schedPdf = path.join(os.tmpdir(), `cymrx-sched-${process.pid}.pdf`);
  await js(`${E}.then(async a => { const ed = a.active.editor; document.getElementById('print-root').replaceChildren(ed.callSheetDOM(ed.schedule.shootDays()[0]), ed.reportDOM());
    await window.cymrx.printToPDF(${JSON.stringify(schedPdf)}, { pageSize: 'Letter', margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, printBackground: true });
    document.getElementById('print-root').replaceChildren(); })`);
  log('schedule pdf bytes:', fs.statSync(schedPdf).size);
  fs.copyFileSync(schedPdf, path.join(os.tmpdir(), 'cymrx-smoke-schedule.pdf')); fs.unlinkSync(schedPdf);

  // Calendar with an event and shoot-day overlay.
  const cal = await js(`${E}.then(async a => { const r = a.project.addDocument('CalendarDocument', 'Production Calendar'); await a.openDocument(r); const ed = a.active.editor;
    const { Component } = await import('./js/ical.js'); const e = new Component('VEVENT'); e.set('UID', 'test-1'); e.setText('SUMMARY', 'Location scout, harbour'); e.set('DTSTART', '20270402T100000'); e.set('DTEND', '20270402T120000');
    ed.cal.children.push(e); ed.changed(); await ed.loadShootDays(); ed.month = new Date(2027, 3, 1); ed.render();
    return { events: document.querySelectorAll('.editor-host:not([hidden]) .cal-event').length, shoot: document.querySelectorAll('.editor-host:not([hidden]) .cal-shoot').length }; })`);
  log('calendar:', JSON.stringify(cal));
  if (cal.events !== 1 || cal.shoot !== 5) throw new Error('calendar wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode); a.activate(r); })`);

  /* ---------------- undo in visual editors ---------------- */
  const undoCheck = await js(`${E}.then(async a => {
    const p = a.project; const t = p.tree(); const find = (title) => t.find(n => p.docTitle(n.res) === title).res;
    const count = (ed) => ed.model.sequences.map(s => s.shots.length).join(',');
    const out = {};
    // Storyboard: delete a shot, undo, redo, undo.
    await a.openDocument(find('Boards')); let ed = a.active.editor;
    const before = count(ed);
    ed.model.sequences[0].shots.splice(0, 1); ed.changed(); await ed.render();
    out.sbDeleted = count(ed);
    a.command('undo'); out.sbUndo = count(ed);
    a.command('redo'); out.sbRedo = count(ed);
    a.command('undo'); out.sbFinal = count(ed); out.sbBefore = before;
    // Text-field guard: undo while a description is focused leaves the model alone.
    const ta = document.querySelector('.editor-host:not([hidden]) .sb-title'); ta.focus();
    a.command('undo'); out.sbGuard = count(ed); ta.blur();
    // Shot setup: add a symbol, undo; a drag is one step.
    await a.openDocument(find('Setup A')); ed = a.active.editor;
    const items0 = ed.layer.children.length;
    ed.add('light'); out.setupAdded = ed.layer.children.length;
    a.command('undo'); out.setupUndo = ed.layer.children.length; out.setupItems0 = items0;
    const g = ed.layer.children[0]; const t0 = g.getAttribute('transform');
    ed._dragging = true; for (let i = 1; i <= 5; i++) ed.transform(g, tt => { tt.x += 10; });
    ed._dragging = false; ed.history.commit();
    const moved = ed.layer.children[0].getAttribute('transform');
    a.command('undo'); out.dragUndo = ed.layer.children[0].getAttribute('transform') === t0 && moved !== t0;
    // Stripboard: unschedule a scene, undo.
    await a.openDocument(find('Shoot')); ed = a.active.editor;
    const n0 = ed.schedule.sceneEvents().length;
    ed.schedule.unschedule(ed.schedule.sceneEvents()[0].value('X-CELTX-SCENE')); ed.changed(); ed.render();
    out.schedRemoved = ed.schedule.sceneEvents().length;
    a.command('undo'); out.schedUndo = ed.schedule.sceneEvents().length; out.sched0 = n0;
    out.stripsShown = document.querySelectorAll('.editor-host:not([hidden]) .strip').length;
    return out; })`);
  log('undo:', JSON.stringify(undoCheck));
  const u = undoCheck;
  if (u.sbUndo !== u.sbBefore || u.sbRedo !== u.sbDeleted || u.sbFinal !== u.sbBefore || u.sbGuard !== u.sbBefore) throw new Error('storyboard undo wrong');
  if (u.setupAdded !== u.setupItems0 + 1 || u.setupUndo !== u.setupItems0 || !u.dragUndo) throw new Error('shot setup undo wrong');
  if (u.schedRemoved !== u.sched0 - 1 || u.schedUndo !== u.sched0 || u.stripsShown !== 9) throw new Error('stripboard undo wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode); a.activate(r); })`);

  /* ---------------- script formatting ---------------- */
  const fmt = await js(`${E}.then(async a => { const ed = a.editors.get(a.project.scripts()[0]).editor; a.activate(ed.res);
    const p = ed.page.querySelector('p.action'); const t = [...p.childNodes].find(n => n.nodeType === 3 && n.nodeValue.includes('whistles'));
    const i = t.nodeValue.indexOf('whistles'); const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 8);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); ed.page.focus(); a.command('bold');
    const bold = p.querySelector('b')?.textContent;
    const r2 = document.createRange(); r2.selectNodeContents(p.querySelector('b')); s.removeAllRanges(); s.addRange(r2); a.command('uppercase');
    const upper = p.querySelector('b')?.textContent;
    const { renderPrint } = await import('./js/print.js'); const { root } = renderPrint(a.printOptions(ed));
    const printedBold = [...root.querySelectorAll('.pl span')].filter(x => x.style.fontWeight === 'bold').map(x => x.textContent).join('|');
    ed.undo(); ed.undo(); const p2 = ed.page.querySelector('p.action'); const undone = !p2.querySelector('b') && p2.textContent.includes('whistles');
    return { bold, upper, printedBold, undone }; })`);
  log('script formatting:', JSON.stringify(fmt));
  if (fmt.bold !== 'whistles' || fmt.upper !== 'WHISTLES' || fmt.printedBold !== 'WHISTLES' || !fmt.undone) throw new Error('script formatting wrong');

  /* ---------------- managing revisions ---------------- */
  const revInfo = await js(`${E}.then(async a => { const ed = a.editors.get(a.project.scripts()[0]).editor; a.activate(ed.res);
    const sig = () => [...ed.page.querySelectorAll(':scope > p')].map(p => p.className + ':' + p.textContent).join('|');
    const notes = () => ed.page.querySelectorAll('span.note').length;
    const original = sig(); const notes0 = notes(); const out = { drafts0: ed.revisions().length };
    const first = ed.revisions()[0];
    await a.viewDraft(ed, first); const view = document.querySelector('dialog.draft-view');
    out.viewParas = view.querySelectorAll('.script-page > p').length; out.viewReadOnly = view.querySelector('.script-page').contentEditable === 'false';
    view.close();
    await ed.restoreDraft(first.res); out.changed = sig() !== original; out.drafts1 = ed.revisions().length;
    const backup = ed.revisions().at(-1); out.backupTitle = backup.title;
    await ed.restoreDraft(backup.res); out.back = sig() === original && notes() === notes0; out.drafts2 = ed.revisions().length;
    const victim = ed.revisions().at(-1); const file = victim.file;
    await ed.deleteDraft(victim.res); out.drafts3 = ed.revisions().length;
    out.fileGone = !(await window.cymrx.project.stat(a.project.workdir, file));
    a.manageRevisionsDialog(ed); const dlg = document.querySelector('dialog.revisions-dlg');
    out.listed = dlg.querySelectorAll('.rev-list tr').length; dlg.close();
    return out; })`);
  log('revisions:', JSON.stringify(revInfo));
  if (revInfo.drafts0 < 1 || revInfo.viewParas < 1 || !revInfo.viewReadOnly || !revInfo.changed || revInfo.drafts1 !== revInfo.drafts0 + 1 || !/^Before restoring/.test(revInfo.backupTitle)
    || !revInfo.back || revInfo.drafts2 !== revInfo.drafts1 + 1 || revInfo.drafts3 !== revInfo.drafts2 - 1 || !revInfo.fileGone || revInfo.listed !== revInfo.drafts3) throw new Error('managing revisions wrong');

  /* ---------------- user templates ---------------- */
  const tpl = await js(`${E}.then(async a => {
    for (const { editor } of a.editors.values()) if (editor.dirty && editor.save) await editor.save();
    await window.cymrx.project.writeText(a.project.workdir, 'project.rdf', a.project.serialize());
    const name = await window.cymrx.templates.save(a.project.workdir, 'Smoke: Doc/Template?');
    const list = await window.cymrx.templates.list();
    // Open it the way the start screen does, on a separate project object (leave the app's project alone).
    const r = await window.cymrx.templates.open(name);
    const { Project } = await import('./js/project.js');
    const p = Project.parse(r.projectRdf, (t) => new DOMParser().parseFromString(t, 'application/xml'), { workdir: r.workdir, path: r.path });
    a.showStart(true); await new Promise(res => setTimeout(res, 200));
    const cards = document.querySelectorAll('#user-templates .user-template').length; a.showStart(false);
    const out = { name, listed: list.includes(name), path: r.path, docs: p.tree().length, sameDocs: p.tree().length === a.project.tree().length, cards };
    await window.cymrx.templates.remove(name); out.removed = !(await window.cymrx.templates.list()).includes(name);
    return out; })`);
  log('templates:', JSON.stringify(tpl));
  if (!tpl.listed || tpl.path !== null || !tpl.sameDocs || tpl.cards < 1 || !tpl.removed || /[\/:?]/.test(tpl.name)) throw new Error('templates wrong');

  /* ---------------- calendar views, repeats, to-dos ---------------- */
  const calv = await js(`${E}.then(async a => { const calRes = a.project.tree().find(n => a.project.doctype(n.res) === 'CalendarDocument').res;
    await a.openDocument(calRes); const ed = a.active.editor; const out = {};
    const n0 = ed.events().length;
    // Weekly on Mondays (5 Apr 2027 is a Monday) until 19 Apr: three occurrences in April.
    ed.applyEventForm(null, { summary: 'Production meeting', date: '2027-04-05', time: '09:30', duration: '90', repeat: 'WEEKLY', until: '2027-04-19', location: 'Office', description: '' });
    ed.view = 'month'; ed.cursor = '20270401'; ed.render();
    out.monthHits = [...document.querySelectorAll('.editor-host:not([hidden]) .cal-event')].filter(x => x.textContent.includes('Production meeting')).length;
    ed.view = 'week'; ed.cursor = '20270412'; ed.render();
    const col = document.querySelector('.editor-host:not([hidden]) .cal-time-col[data-day="20270412"]');
    const chip = col && [...col.querySelectorAll('.cal-event')].find(x => x.textContent.includes('Production meeting'));
    out.weekCols = document.querySelectorAll('.editor-host:not([hidden]) .cal-time-col').length;
    out.weekTop = chip ? chip.style.top : null; out.weekHeight = chip ? chip.style.height : null;
    ed.view = 'day'; ed.render(); out.dayCols = document.querySelectorAll('.editor-host:not([hidden]) .cal-time-col').length;
    // To-dos.
    const t = ed.addTodo('Book the crane', '20270402'); ed.setTodoDone(t, true);
    out.todoDone = ed.todos().filter(x => x.value('STATUS') === 'COMPLETED').length;
    a.command('undo'); out.todoUndone = ed.todos().filter(x => x.value('STATUS') === 'COMPLETED').length;
    a.command('undo'); out.todosLeft = ed.todos().length;
    a.command('undo'); out.eventsBack = ed.events().length - n0;
    ed.view = 'month'; ed.render();
    return out; })`);
  log('calendar views:', JSON.stringify(calv));
  // 9:30 is 3.5 hours after 6:00 at 40px/hour = 140px; 90 minutes = 60px - 2px border.
  if (calv.monthHits !== 3 || calv.weekCols !== 7 || calv.weekTop !== '140px' || calv.weekHeight !== '58px' || calv.dayCols !== 1
    || calv.todoDone !== 1 || calv.todoUndone !== 0 || calv.todosLeft !== 0 || calv.eventsBack !== 0) throw new Error('calendar views wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode === 'film'); a.activate(r); })`);

  /* ---------------- Final Draft import / export ---------------- */
  const fdxIn = path.join(os.tmpdir(), `cymrx-in-${process.pid}.fdx`);
  const fdxOut = path.join(os.tmpdir(), `cymrx-out-${process.pid}.fdx`);
  const fountainOut = path.join(os.tmpdir(), `cymrx-out-${process.pid}.fountain`);
  fs.writeFileSync(fdxIn, `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5"><Content>
<Paragraph Type="Scene Heading" Number="3"><Text>EXT. PIER - NIGHT</Text></Paragraph>
<Paragraph Type="Action"><Text>Rain. </Text><Text Style="Bold+Underline">A lantern swings.</Text></Paragraph>
<Paragraph><DualDialogue><Paragraph Type="Character"><Text>IDA</Text></Paragraph><Paragraph Type="Dialogue"><Text>Now?</Text></Paragraph>
<Paragraph Type="Character"><Text>OTTO</Text></Paragraph><Paragraph Type="Dialogue"><Text Style="Italic">Now.</Text></Paragraph></DualDialogue></Paragraph>
<Paragraph Type="Transition"><Text>FADE OUT.</Text></Paragraph>
</Content><TitlePage><Content><Paragraph Alignment="Center"><Text>Pier Lights</Text></Paragraph><Paragraph Alignment="Center"><Text>by Test Writer</Text></Paragraph>
<Paragraph Alignment="Left"><Text>agent@example.com</Text></Paragraph></Content></TitlePage></FinalDraft>`);
  const fdx = await js(`${E}.then(async a => { const r = await a.importScript(${JSON.stringify(fdxIn)}); const ed = a.editors.get(r).editor;
    const ps = [...ed.page.querySelectorAll(':scope > p')];
    const out = { title: a.project.docTitle(r), classes: ps.map(p => p.className).join(','), bold: ps[1].querySelector('b u, b > u, u')?.textContent,
      italic: ps[5].querySelector('i')?.textContent, dual: ps.filter(p => p.getAttribute('dual') === 'true').length, scene: ps[0].getAttribute('scenestr'),
      byline: ed.meta['CX.byline'], contact: ed.meta['CX.contact'] };
    await a.exportScript(${JSON.stringify(fdxOut)}); await a.exportScript(${JSON.stringify(fountainOut)});
    const { parseFDX } = await import('./js/fdx.js'); const xml = await window.cymrx.files.readText(${JSON.stringify(fdxOut)});
    const back = parseFDX(xml, (t) => new DOMParser().parseFromString(t, 'application/xml'));
    out.roundTrip = back.paragraphs.map(p => p.cls + ':' + p.text + (p.dual ? '*' : '') + (p.scenestr ? '#' + p.scenestr : '')).join('|');
    out.roundRuns = back.paragraphs[1].runs.map(x => (x.b ? 'B' : '') + (x.u ? 'U' : '') + ':' + x.text).join('|');
    out.roundTitle = back.titlePage.title;
    const r2 = await a.importScript(${JSON.stringify(fdxOut)}); out.reimported = a.editors.get(r2).editor.page.querySelectorAll(':scope > p').length;
    return out; })`);
  log('final draft:', JSON.stringify(fdx));
  const fountainText = fs.readFileSync(fountainOut, 'utf8');
  [fdxIn, fdxOut, fountainOut].forEach((f) => fs.unlinkSync(f));
  if (fdx.title !== 'Pier Lights' || fdx.classes !== 'sceneheading,action,character,dialog,character,dialog,transition' || fdx.bold !== 'A lantern swings.'
    || fdx.italic !== 'Now.' || fdx.dual !== 2 || fdx.scene !== '3' || fdx.byline !== 'by Test Writer' || fdx.contact !== 'agent@example.com')
    throw new Error('FDX import wrong');
  if (fdx.roundTrip !== 'sceneheading:EXT. PIER - NIGHT#3|action:Rain. A lantern swings.|character:IDA*|dialog:Now?|character:OTTO*|dialog:Now.|transition:FADE OUT.'
    || fdx.roundRuns !== ':Rain. |BU:A lantern swings.' || fdx.roundTitle !== 'Pier Lights' || fdx.reimported !== 7) throw new Error('FDX export wrong');
  if (!/EXT\. PIER - NIGHT/.test(fountainText) || !/Title: Pier Lights/.test(fountainText)) throw new Error('Fountain export broke');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode === 'film' && a.project.docTitle(k) === 'Screenplay'); if (r) a.activate(r); })`);

  /* ---------------- BBC formats, shot list, preview, sidebar ---------------- */
  const rem = await js(`${E}.then(async a => { const out = {};
    // Audio play with two scenes; enough speeches to cross a page.
    const r = a.project.addDocument('RadioDocument', 'Radio Test'); await a.openDocument(r); const ed = a.active.editor;
    ed.page.innerHTML = ''; const add = (cls, text) => { const p = document.createElement('p'); p.className = cls; p.textContent = text; ed.page.append(p); };
    for (const sc of ['STUDIO', 'GARDEN']) { add('sceneheading', sc); add('sound', 'SOUND: A door opens');
      for (let i = 0; i < 14; i++) { add('character', i % 2 ? 'MAY' : 'TOM'); add('dialog', 'Line ' + i + ' in the ' + sc.toLowerCase() + ', spoken clearly and not too fast.'); } }
    ed.afterChange();
    const { renderPrint } = await import('./js/print.js');
    const nums = (fmt) => { ed.setMeta('CX.audioFormat', fmt); ed.setMeta('CX.bbcShowName', 'Test Hour'); ed.setMeta('CX.bbcSketchName', 'Door');
      const o = a.printOptions(ed); o.titlePage = null; const { root } = renderPrint(o);
      return [...root.querySelectorAll('.print-page')].map(pg => [...pg.querySelectorAll('.pl')].filter(l => /^\\d+\\.$/.test(l.textContent) && parseFloat(l.style.left) < 144).map(l => Number(l.textContent.slice(0, -1)))); };
    const cuePages = nums('bbc_cue'); const scenePages = nums('bbc_scene');
    out.pages = cuePages.length; out.cueRestarts = cuePages.every(p => !p.length || p[0] === 1);
    out.cueTotal = cuePages.flat().length;
    out.sceneMax = Math.max(...scenePages.flat()); out.sceneRestartsOnPage2 = scenePages[1] && scenePages[1][0] !== 1;
    const o = a.printOptions(ed); o.titlePage = null; out.header = renderPrint(o).root.textContent.includes('Test Hour — Door');
    ed.setMeta('CX.audioFormat', 'default'); const o2 = a.printOptions(ed); o2.titlePage = null;
    out.standardNoNumbers = ![...renderPrint(o2).root.querySelectorAll('.pl')].some(l => /^\\d+\\.$/.test(l.textContent) && parseFloat(l.style.left) < 144);
    // Shot list in a film script.
    const r2 = a.project.addDocument('ScriptDocument', 'Shots Test'); await a.openDocument(r2); const fe = a.active.editor; fe.page.innerHTML = '';
    const fadd = (cls, text) => { const p = document.createElement('p'); p.className = cls; p.textContent = text; fe.page.append(p); return p; };
    const h1 = fadd('sceneheading', 'INT. MILL - DAY'); fadd('shot', 'WIDE ON THE WHEEL'); fadd('action', 'Water turns it.'); fadd('shot', 'CLOSE ON GEARS');
    const h2 = fadd('sceneheading', 'EXT. RIVER - DAY'); fadd('shot', 'AERIAL OVER THE RIVER'); fe.afterChange();
    const { scriptReport } = await import('./js/editors/script-report.js');
    out.shots = scriptReport(fe.paragraphData(), fe.layout(), fe.paperKey).shots.map(x => x.number).join(',');
    // Print preview page count matches the PDF renderer.
    a.activate(r); const pv = a.printPreview(); out.previewPages = pv.dlg.querySelectorAll('.print-page').length; out.previewCount = pv.pageCount + (pv.titlePage ? 1 : 0);
    out.previewTitle = pv.dlg.querySelector('h2').textContent; pv.dlg.close();
    // Sidebar follows the cursor and shows breakdown, notes, media.
    a.activate(r2); a.toggleSidebar(fe); const sb = a.active.sidebar;
    fe.placeCaret(h2, 0); sb.update(); out.sidebarScene = sb.el.querySelector('.ss-scene').textContent;
    fe.placeCaret(h1.nextElementSibling, 0); sb.update(); out.sidebarScene1 = sb.el.querySelector('.ss-scene').textContent;
    sb.el.querySelector('.ss-add input').value = 'Water wheel'; sb.el.querySelector('.ss-add').dispatchEvent(new Event('submit', { cancelable: true }));
    out.sidebarItems = [...sb.el.querySelectorAll('.ss-item a')].map(x => x.textContent).join(',');
    fe.placeCaret(h1.nextElementSibling, 'end'); fe.insertNote('Check the flow rate'); sb.tab = 'notes'; sb.update(true);
    out.sidebarNotes = [...sb.el.querySelectorAll('.ss-note-text')].map(x => x.textContent).join(',');
    sb.tab = 'media'; sb.update(true); await new Promise(res => setTimeout(res, 200));
    const { Media } = await import('./js/media.js'); const m = new Media(a.project); fe.syncScenes();
    out.sceneMediaBefore = m.list(fe.sceneRecord(h1)).length;
    out.sidebarVisible = !sb.el.hidden && a.active.host.classList.contains('with-sidebar');
    a.toggleSidebar(fe); out.sidebarHidden = sb.el.hidden;
    return out; })`);
  log('remaining:', JSON.stringify(rem));
  if (!(rem.pages >= 2) || !rem.cueRestarts || rem.cueTotal !== 30 || rem.sceneMax !== 15 || !rem.sceneRestartsOnPage2 || !rem.header || !rem.standardNoNumbers) throw new Error('BBC formats wrong');
  if (rem.shots !== '1.1,1.2,2.1') throw new Error('shot list wrong');
  if (rem.previewPages !== rem.previewCount) throw new Error('print preview page count wrong');
  if (rem.sidebarScene !== 'EXT. RIVER - DAY' || rem.sidebarScene1 !== 'INT. MILL - DAY' || rem.sidebarItems !== 'Water wheel' || rem.sidebarNotes !== 'Check the flow rate' || !rem.sidebarVisible || !rem.sidebarHidden)
    throw new Error('script sidebar wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode === 'film' && a.project.docTitle(k) === 'Screenplay'); if (r) a.activate(r); })`);

  /* ---------------- numbering schemes and PDF options ---------------- */
  const np = await js(`${E}.then(async a => { const r = a.project.addDocument('ScriptDocument', 'Numbering Test'); await a.openDocument(r); const ed = a.active.editor;
    ed.page.innerHTML = ''; const add = (cls, text) => { const p = document.createElement('p'); p.className = cls; p.textContent = text; ed.page.append(p); return p; };
    for (const n of ['ONE', 'TWO', 'THREE']) { add('sceneheading', 'INT. ROOM ' + n + ' - DAY'); for (let i = 0; i < 22; i++) add('action', 'Beat ' + i + ' in room ' + n.toLowerCase() + '.');
      add('character', 'JO'); add('dialog', Array.from({ length: 30 }, (_, i) => 'Words ' + i + ' go on.').join(' ')); }
    ed.setNumberScheme({ style: 'letter', prefix: 'Sc. ', suffix: '' }); ed.numberScenes('both', { lock: true });
    const nums = () => [...ed.page.querySelectorAll('p.sceneheading')].map(h => h.getAttribute('scenestr'));
    const out = { lettered: nums() };
    const h2 = ed.page.querySelectorAll('p.sceneheading')[1]; const extra = document.createElement('p'); extra.className = 'sceneheading'; extra.textContent = 'EXT. YARD - DAY';
    ed.sceneParagraphs(h2).at(-1).after(extra); ed.numberScenes('both'); out.inserted = nums();
    ed.numberScenes('both', { lock: false }); out.reset = nums();
    extra.remove(); ed.numberScenes('both', { lock: false });
    // PDF options.
    const { renderPrint } = await import('./js/print.js'); const text = (o) => renderPrint(o).root.textContent;
    const pages = (o) => renderPrint(o).pageCount;
    const base = a.printOptions(ed); base.titlePage = null;
    out.defaultMore = /\(MORE\)/.test(text(base)); out.defaultContinued = /CONTINUED:/.test(text(base));
    ed.setMeta('CX.pdfSceneContd', 'true'); ed.setMeta('CX.pdfMoreContd', 'false'); ed.setMeta('CX.pdfHeader', 'BLUE DRAFT 2027');
    let o = a.printOptions(ed); o.titlePage = null; const t = text(o);
    out.continued = /\(CONTINUED\)/.test(t) && /CONTINUED:/.test(t); out.noMore = !/\(MORE\)/.test(t);
    out.header = (t.match(/BLUE DRAFT 2027/g) || []).length === pages(o);
    ed.setMeta('CX.pdfSceneBreak', 'true'); o = a.printOptions(ed); o.titlePage = null; out.perScene = pages(o) >= 3;
    return out; })`);
  log('numbering/pdf options:', JSON.stringify(np));
  if (np.lettered.join() !== 'Sc. A,Sc. B,Sc. C' || np.inserted.join() !== 'Sc. A,Sc. B,Sc. B1,Sc. C' || np.reset.join() !== 'Sc. A,Sc. B,Sc. C,Sc. D')
    throw new Error('numbering scheme wrong');
  if (!np.defaultMore || np.defaultContinued || !np.continued || !np.noMore || !np.header || !np.perScene) throw new Error('PDF options wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode === 'film'); a.activate(r); })`);

  /* ---------------- known-gap fixes ---------------- */
  const gaps = await js(`${E}.then(async a => {
    const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(a.project); const out = {};
    const k = c.find('Props', 'kettle'); const scriptRes = a.project.scripts()[0];
    await a.openCatalogItem(k); const cat = a.active.editor;
    // Field edit + undo.
    cat.op(() => c.set(k, 'cost', '9.50')); a.command('undo'); out.costAfterUndo = c.get(k, 'cost');
    // Delete while tagged, tag survives, undo restores item.
    cat.op(() => c.removeItem(k)); out.deleted = !a.project.g.has(k);
    const page = a.editors.get(scriptRes).editor.page;
    out.tagKept = !!page.querySelector('span[ref="' + k + '"]');
    a.command('undo'); out.restored = a.project.g.has(k) && c.title(k) === 'kettle' && c.scenesUsing(k).length === 1;
    a.command('redo'); out.redone = !a.project.g.has(k); a.command('undo');
    // Saving prunes tags whose item is gone.
    const p0 = page.querySelector('p.action'); const ghost = document.createElement('span'); ghost.className = 'props';
    ghost.setAttribute('ref', 'http://celtx.com/res/doesnotexist'); ghost.textContent = 'ghost'; p0.append(ghost);
    await a.pruneDeadTags(); out.ghostPruned = !page.querySelector('span[ref$="doesnotexist"]') && p0.textContent.includes('ghost');
    p0.lastChild.remove ? null : null;
    // Calendar undo.
    const calRes = a.project.tree().find(n => a.project.doctype(n.res) === 'CalendarDocument').res; await a.openDocument(calRes);
    const cal = a.active.editor; const n0 = cal.events().length; const { Component } = await import('./js/ical.js');
    const ev = new Component('VEVENT'); ev.set('UID', 'undo-test'); ev.setText('SUMMARY', 'Temp'); ev.set('DTSTART', '20270403', [['VALUE', 'DATE']]);
    cal.cal.children.push(ev); cal.changed(); out.calAdded = cal.events().length - n0;
    a.command('undo'); out.calUndo = cal.events().length - n0;
    return out; })`);
  log('gap fixes:', JSON.stringify(gaps));
  if (gaps.costAfterUndo !== '8.00' || !gaps.deleted || !gaps.tagKept || !gaps.restored || !gaps.redone || !gaps.ghostPruned || gaps.calAdded !== 1 || gaps.calUndo !== 0)
    throw new Error('catalog/calendar undo or tag pruning wrong');
  // Remove the leftover plain "ghost" text so later content checks are unaffected.
  await js(`${E}.then(a => { const ed = a.editors.get(a.project.scripts()[0]).editor; const p0 = ed.page.querySelector('p.action');
    const t = [...p0.childNodes].reverse().find(n => n.nodeType === 3 && n.nodeValue.endsWith('ghost')); if (t) t.nodeValue = t.nodeValue.slice(0, -5); })`);

  // AV script prints shots and audio side by side.
  const av = await js(`${E}.then(async a => { const r = a.project.addDocument('AVDocument', 'Promo'); 
    await window.cymrx.project.writeText(a.project.workdir, a.project.localFile(r), '<html><head></head><body><p class="sceneheading">OPEN</p><p class="shot">Wide of the quay at first light</p><p class="character">NARRATOR</p><p class="dialog">Every morning the boats go out.</p><p class="shot">Close on a coiled rope</p><p class="character">NARRATOR</p><p class="dialog">Some come back heavier.</p></body></html>');
    await a.openDocument(r); const ed = a.active.editor; const { renderPrint } = await import('./js/print.js');
    const { root } = renderPrint(a.printOptions(ed)); const lines = [...root.querySelectorAll('.print-page:not(.title) .pl')];
    const top = (txt) => lines.find(l => l.textContent.includes(txt))?.style.top;
    const left = (txt) => parseFloat(lines.find(l => l.textContent.includes(txt))?.style.left);
    return { sameRow: top('WIDE OF THE QUAY') === top('NARRATOR'), audioRight: left('Every morning') > left('WIDE OF THE QUAY') }; })`);
  log('av print:', JSON.stringify(av));
  if (!av.sameRow || !av.audioRight) throw new Error('AV side-by-side printing wrong');

  // Non-script PDFs follow the paper preference.
  const a4pdf = path.join(os.tmpdir(), `cymrx-a4-${process.pid}.pdf`);
  await js(`${E}.then(async a => { a.prefs = await window.cymrx.prefs.set({ defaultPaper: 'A4' });
    const sbRes = a.project.tree().find(n => a.project.doctype(n.res) === 'StoryboardDocument2').res; await a.openDocument(sbRes);
    const root = await a.active.editor.printDOM('Smoke', a.paperSize()); document.getElementById('print-root').replaceChildren(root);
    await window.cymrx.printToPDF(${JSON.stringify(a4pdf)}, { pageSize: a.paperSize(), landscape: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, printBackground: true });
    document.getElementById('print-root').replaceChildren(); a.prefs = await window.cymrx.prefs.set({ defaultPaper: 'USLetter' }); })`);
  const mb = (fs.readFileSync(a4pdf).toString('latin1').match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/) || []).slice(1).map(Number);
  log('A4 storyboard MediaBox:', mb.join(' x '));
  fs.unlinkSync(a4pdf);
  if (!(Math.abs(mb[0] - 841.9) < 2 && Math.abs(mb[1] - 595.3) < 2)) throw new Error('storyboard PDF not A4 landscape');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.editors.get(k).editor.mode === 'film'); a.activate(r); })`);

  /* ---------------- Celtx 2.x item documents ---------------- */
  const itemDocs = await js(`${E}.then(async a => { const p = a.project; const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(p);
    const { NS, lit, res } = await import('./js/rdf.js'); const out = {};
    // An old-style character document linked (dc:source) to a Cast item with saved fields.
    const doc = p.addDocument('CharacterDocument', 'HARLAN');
    const item = 'http://celtx.com/res/oldHarlanItem'; p.g.add(item, NS.RDF + 'type', res(NS.CX + 'Cast'));
    p.g.set(item, NS.DC + 'title', lit('HARLAN')); p.g.set(item, p.res + '/NS/character-age', lit('52')); p.g.set(item, p.res + '/NS/character-goal', lit('Keep the mill running'));
    p.g.set(doc, NS.DC + 'source', res(item));
    await a.openDocument(doc); const ed = a.active.editor;
    const val = (f) => a.active.host.querySelector('[data-field="' + f + '"]')?.value;
    out.editor = ed.constructor.name; out.age = val('age'); out.goal = val('goal'); out.formType = a.active.host.querySelector('.form-type')?.textContent;
    const age = a.active.host.querySelector('[data-field="age"]'); age.value = '53'; age.dispatchEvent(new Event('change'));
    out.saved = c.get(item, 'age'); a.command('undo'); out.undone = c.get(item, 'age');
    const name = a.active.host.querySelector('[data-field="title"]'); name.value = 'HARLAN REEVE'; name.dispatchEvent(new Event('change'));
    out.docRenamed = p.docTitle(doc); out.tab = a.active.tab.querySelector('.label').textContent;
    // A character document without a linked item gets one, listed in the catalog.
    const doc2 = p.addDocument('CharacterDocument', 'ODILE'); await a.openDocument(doc2);
    const linked = p.g.get(doc2, NS.DC + 'source')?.v; out.created = !!linked && c.typeOf(linked) === 'Cast' && c.title(linked) === 'ODILE' && c.items().includes(linked);
    // Library shows it as a character, not an unknown placeholder.
    const li = [...document.querySelectorAll('#tree li')].find(x => x.dataset.res === doc2); out.libraryTitle = li?.title; out.placeholder = !!a.active.host.querySelector('.placeholder');
    // Character Outline card "Details…" opens the character form.
    const coRes = p.tree().find(n => p.doctype(n.res) === 'CharacterOutlineDocument').res; await a.openDocument(coRes);
    a.active.host.querySelector('.char-details').click(); await new Promise(r => setTimeout(r, 300));
    out.detailsEditor = a.active.editor.constructor.name; out.detailsName = a.active.host.querySelector('[data-field="title"]')?.value;
    out.detailsFields = a.active.host.querySelectorAll('.form-section .form-row').length;
    return out; })`);
  log('item documents:', JSON.stringify(itemDocs));
  const idoc = itemDocs;
  if (idoc.editor !== 'ItemDocumentEditor' || idoc.age !== '52' || idoc.goal !== 'Keep the mill running' || idoc.formType !== 'Cast' || idoc.saved !== '53' || idoc.undone !== '52'
    || idoc.docRenamed !== 'HARLAN REEVE' || idoc.tab !== 'HARLAN REEVE' || !idoc.created || idoc.libraryTitle !== 'Character' || idoc.placeholder
    || idoc.detailsEditor !== 'ItemDocumentEditor' || idoc.detailsName !== 'Tess Marlow' || idoc.detailsFields < 10) throw new Error('item documents wrong');
  await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.project.docTitle(k) === 'Screenplay'); if (r) a.activate(r); })`);

  /* ---------------- milestone 7 ---------------- */
  const prefs = await js(`(async () => { const a = await window.cymrx.prefs.set({ theme: 'dark', autosaveMinutes: 1, defaultPaper: 'A4' });
    const b = await window.cymrx.prefs.set({ theme: 'neon', autosaveMinutes: 7 }); const c = await window.cymrx.prefs.get();
    await window.cymrx.prefs.set({ theme: 'system', autosaveMinutes: 5, defaultPaper: 'USLetter' });
    return { a: [a.theme, a.autosaveMinutes, a.defaultPaper], b: [b.theme, b.autosaveMinutes], c: c.theme }; })()`);
  log('prefs:', JSON.stringify(prefs));
  if (prefs.a.join() !== 'dark,1,A4' || prefs.b.join() !== 'dark,1' || prefs.c !== 'dark') throw new Error('preferences not stored/validated');
  const fr = await js(`(async () => { const i = await import('./js/i18n.js'); const { MODES } = await import('./js/formats.js'); const { DEPT_BY_ID } = await import('./js/catalog.js');
    await i.initI18n('fr-CA'); const out = { locale: i.currentLocale, heading: MODES.film.elements[0][1], props: DEPT_BY_ID.Props.label, save: i.t('menu.save') };
    await i.initI18n('en'); out.back = MODES.film.elements[0][1]; return out; })()`);
  log('french:', JSON.stringify(fr));
  if (fr.locale !== 'fr' || fr.heading !== 'En-tête' || fr.props !== 'Accessoires' || fr.back !== 'Scene Heading') throw new Error('i18n failed');
  // Run the real autosave path seven times (it writes project.rdf, then backs up).
  const backupTitle = await js(`${E}.then(async a => { for (let i = 0; i < 7; i++) { a.project.dirty = true; a._lastBackup = 0; await a.autosave(0); await new Promise(r => setTimeout(r, 1100)); }
    return a.project.title; })`);
  const bdir = path.join(userData, 'Backups');
  const kept = fs.readdirSync(bdir).filter((f) => f.startsWith(backupTitle + ' ')).sort();
  const bzip = await JSZip.loadAsync(fs.readFileSync(path.join(bdir, kept[kept.length - 1])));
  log('backups kept:', kept.length, 'last has project.rdf:', !!bzip.file('project.rdf'));
  if (kept.length !== 5 || !bzip.file('project.rdf')) throw new Error('autosave backups wrong');

  // Count the screenplay's paragraphs from its editor (not whatever is on screen).
  const beforeSave = await js(`${E}.then(a => { const r = [...a.editors.keys()].find(k => a.project.docTitle(k) === 'Screenplay');
    a.activate(r); return a.editors.get(r).editor.page.querySelectorAll(':scope > p').length; })`);
  // Save a copy and verify the archive.
  await js(`import('./js/app.js').then(async m => { const a = m.default; const api = window.cymrx;
    for (const {editor} of a.editors.values()) if (editor.dirty) await editor.save();
    await api.project.writeText(a.project.workdir, 'project.rdf', a.project.serialize());
    await api.project.save(a.project.workdir, ${JSON.stringify(outFile)}); })`);
  const zip = await JSZip.loadAsync(fs.readFileSync(outFile));
  const names = Object.keys(zip.files);
  log('saved archive:', names.join(', '));
  // The project holds several scripts; check the screenplay typed above.
  const scriptNames = names.filter((n) => /^script-.*\.html$/.test(n));
  if (!scriptNames.length) throw new Error('saved archive has no script HTML');
  const htmls = await Promise.all(scriptNames.map((n) => zip.file(n).async('string')));
  const html = htmls.find((h) => h.includes('Who left this on?')) || htmls[0];
  if (!html.includes('<p class="character"') || !html.includes('Who left this on?') || html.includes('data-current') || html.includes('page-break-marker'))
    throw new Error('saved script HTML is missing content');

  // Re-open the saved file.
  await js(`import('./js/app.js').then(m => m.default.openProject(${JSON.stringify(outFile)}))`);
  await sleep(700);
  const reopened = await js(`[...document.querySelectorAll('.editor-host:not([hidden]) .script-page > p')].length`);
  if (reopened !== beforeSave) throw new Error(`re-opened script has ${reopened} paragraphs, expected ${beforeSave}`);
  const reNotes = await js(`document.querySelectorAll('.editor-host:not([hidden]) span.note').length`);
  const reRev = await js(`document.querySelectorAll('.editor-host:not([hidden]) span[revision]').length`);
  if (reNotes !== 1 || reRev < 1) throw new Error('notes/revisions lost on save');
  const m3check = await js(`${E}.then(async a => { const p = a.project; const t = p.tree();
    const find = (type) => t.find(n => p.doctype(n.res) === type)?.res;
    const text = find('TextDocument'); await a.openDocument(text); await new Promise(r => setTimeout(r, 300));
    const th = a.active.editor.page.innerHTML;
    const textOk = th.includes('bold words') && a.active.editor.page.querySelectorAll('a').length === 1;
    const chars = find('CharacterOutlineDocument'); await a.openDocument(chars); await new Promise(r => setTimeout(r, 300));
    const charOk = [...document.querySelectorAll('.editor-host:not([hidden]) .char-name')].some(n => n.value === 'Tess Marlow');
    const bm = find('BookmarkDocument');
    const ext = find('ExternalDocument');
    return { textOk, charOk, bookmark: p.g.str(bm, 'http://purl.org/dc/elements/1.1/source'), extFile: p.localFile(ext) }; })`);
  log('after reopen:', JSON.stringify(m3check));
  const m4check = await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const c = new Catalog(a.project);
    const k = c.find('Props', 'kettle'); const tess = c.find('Cast', 'TESS');
    const scriptRes = a.project.scripts()[0]; await a.openDocument(scriptRes); await new Promise(r => setTimeout(r, 300));
    const span = a.editors.get(scriptRes).editor.page.querySelector('span.props[ref]');
    return { kettle: !!k, cost: k && c.get(k, 'cost'), tessScenes: tess ? c.scenesUsing(tess).length : 0, ray: !!c.find('Cast', 'RAY'),
      spanRef: span && span.getAttribute('ref') === k }; })`);
  log('M4 after reopen:', JSON.stringify(m4check));
  const m5check = await js(`${E}.then(async a => { const { Catalog } = await import('./js/catalog.js'); const { Media } = await import('./js/media.js');
    const p = a.project; const t = p.tree(); const sbRes = t.find(n => p.doctype(n.res) === 'StoryboardDocument2').res;
    await a.openDocument(sbRes); await new Promise(r => setTimeout(r, 400)); const ed = a.active.editor;
    const setupRes = t.find(n => p.docTitle(n.res) === 'Setup A').res; await a.openDocument(setupRes); await new Promise(r => setTimeout(r, 200));
    const c = new Catalog(p); const m = new Media(p);
    return { shots: ed.model.sequences.map(s => s.shots.length).join(','), type: ed.model.sequences[0].shots[0].shottype,
      linked: ed.model.sequences[0].shots[0].setupres === setupRes, imgs: document.querySelectorAll('.sb-frame img').length,
      setupItems: a.active.editor.layer.children.length, itemMedia: m.list(c.find('Props', 'kettle')).length }; })`);
  log('M5 after reopen:', JSON.stringify(m5check));
  const m6check = await js(`${E}.then(async a => { const p = a.project; const t = p.tree();
    const sr = t.find(n => p.doctype(n.res) === 'ScheduleDocument').res; await a.openDocument(sr); const s = a.active.editor.schedule;
    const cr = t.find(n => p.doctype(n.res) === 'CalendarDocument').res; await a.openDocument(cr); const calEvents = a.active.editor.events().length;
    const scr = p.scripts()[0]; await a.openDocument(scr); const ed = a.editors.get(scr).editor;
    return { scheduled: s.sceneEvents().length, off: s.daysOff().size, done: s.sceneEvents().filter(e => e.value('X-CELTX-COMPLETED')).length, calEvents, locked: ed.pagesLocked }; })`);
  log('M6 after reopen:', JSON.stringify(m6check));
  if (m6check.scheduled !== 4 || m6check.off !== 1 || m6check.done !== 1 || m6check.calEvents !== 1 || !m6check.locked) throw new Error('M6 data lost on save');
  if (m5check.shots !== '2,1' || m5check.type !== 'CLOSE UP' || !m5check.linked || m5check.imgs < 3 || m5check.setupItems !== 2 || m5check.itemMedia !== 1) throw new Error('M5 data lost on save');
  if (!m4check.kettle || m4check.cost !== '8.00' || m4check.tessScenes !== 6 || m4check.ray || !m4check.spanRef) throw new Error('M4 data lost on save');
  if (!m3check.textOk || !m3check.charOk || m3check.bookmark !== 'https://example.com/ref' || !m3check.extFile) throw new Error('M3 content lost on save');

  await win.webContents.capturePage().then((img) =>
    fs.writeFileSync(path.join(os.tmpdir(), 'cymrx-smoke.png'), img.toPNG()));
  fs.unlinkSync(outFile);

  if (errors.length) throw new Error('console errors:\n  ' + errors.join('\n  '));
  fs.rmSync(userData, { recursive: true, force: true });
  log('PASS');
  app.exit(0);
}

setTimeout(() => fail(new Error('timed out')), 60000);
