/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Cymrx main process: windows, menus, and project file I/O.
 */
'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme } = require('electron');
const prefs = require('./prefs');
const path = require('path');
const fs = require('fs');
const archive = require('./archive');

const windows = new Set();

function createWindow(openPath) {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Cymrx',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  windows.add(win);
  win.webContents.session.setSpellCheckerEnabled(prefs.load().spellcheck);
  win.on('closed', () => windows.delete(win));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'),
    openPath ? { query: { open: openPath } } : undefined);

  // Never navigate the app window away; open external links in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Context menu with spelling suggestions.
  win.webContents.on('context-menu', (e, params) => {
    const items = [];
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 6)) {
        items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
      }
      if (!params.dictionarySuggestions.length) items.push({ label: 'No suggestions', enabled: false });
      items.push({ type: 'separator' },
        { label: 'Add to Dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) },
        { type: 'separator' });
    }
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' });
    else if (params.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  // Ask the renderer before closing with unsaved changes.
  let closingConfirmed = false;
  win.on('close', (e) => {
    if (closingConfirmed) return;
    e.preventDefault();
    win.webContents.send('app:request-close');
  });
  ipcMain.on(`app:close-ok:${win.webContents.id}`, () => {
    closingConfirmed = true;
    win.close();
  });
  return win;
}

function send(cmd, ...args) {
  const win = BrowserWindow.getFocusedWindow();
  if (win) win.webContents.send('menu', cmd, ...args);
}

/* ---------- translation for native menus ---------- */

const LOCALE_DIR = path.join(__dirname, '..', 'renderer', 'locales');
let menuStrings = {};

function resolveLocale(tag) {
  const files = fs.readdirSync(LOCALE_DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const t = String(tag || 'en').replace('_', '-');
  const exact = files.find((l) => l.toLowerCase() === t.toLowerCase());
  if (exact) return exact;
  const lang = t.split('-')[0].toLowerCase();
  return files.find((l) => l.toLowerCase() === lang) || files.find((l) => l.toLowerCase().startsWith(lang + '-')) || 'en';
}

function currentLocale() {
  const p = prefs.load();
  return resolveLocale(p.language === 'auto' ? app.getLocale() : p.language);
}

function loadMenuStrings() {
  const read = (l) => { try { return JSON.parse(fs.readFileSync(path.join(LOCALE_DIR, `${l}.json`), 'utf8')); } catch { return {}; } };
  const en = read('en');
  const loc = currentLocale();
  menuStrings = { ...en, ...(loc === 'en' ? {} : read(loc)) };
}

const tr = (key) => menuStrings[key] || key;

function buildMenu() {
  loadMenuStrings();
  const isMac = process.platform === 'darwin';
  const item = (key, cmd, accelerator, extra = {}) => ({ label: tr(key), ...(accelerator ? { accelerator } : {}), click: () => send(cmd), ...extra });
  const template = [
    ...(isMac ? [{
      label: 'Cymrx',
      submenu: [
        item('menu.about', 'about'),
        { type: 'separator' },
        item('menu.preferences', 'preferences', 'Cmd+,'),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `${tr('menu.quit')} Cymrx` },
      ],
    }] : []),
    {
      label: tr('menu.file'),
      submenu: [
        item('menu.newProject', 'new-project', 'CmdOrCtrl+N'),
        { label: tr('menu.newWindow'), accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() },
        item('menu.openProject', 'open-project', 'CmdOrCtrl+O'),
        ...(isMac || process.platform === 'win32' ? [{ role: 'recentDocuments', label: tr('menu.openRecent'), submenu: [{ role: 'clearRecentDocuments' }] }] : []),
        { type: 'separator' },
        item('menu.addItem', 'add-document', 'CmdOrCtrl+Shift+A'),
        item('menu.addFolder', 'add-folder'),
        item('menu.attachFile', 'add-file'),
        { type: 'separator' },
        item('menu.save', 'save', 'CmdOrCtrl+S'),
        item('menu.saveAs', 'save-as', 'CmdOrCtrl+Shift+S'),
        { label: 'Save Project as Template…', click: () => send('save-template') },
        { label: tr('menu.showBackups'), click: () => { fs.mkdirSync(backupDir(), { recursive: true }); shell.openPath(backupDir()); } },
        { type: 'separator' },
        item('menu.import', 'import'),
        item('menu.export', 'export'),
        { type: 'separator' },
        { label: 'Print Preview…', accelerator: 'CmdOrCtrl+Shift+P', click: () => send('print-preview') },
        item('menu.print', 'print', 'CmdOrCtrl+P'),
        { type: 'separator' },
        item('menu.closeTab', 'close-tab', 'CmdOrCtrl+W'),
        ...(isMac ? [] : [{ type: 'separator' }, item('menu.preferences', 'preferences', 'Ctrl+,'), { type: 'separator' }, { role: 'quit', label: tr('menu.quit') }]),
      ],
    },
    {
      label: tr('menu.edit'),
      submenu: [
        item('menu.undo', 'undo', 'CmdOrCtrl+Z'),
        item('menu.redo', 'redo', 'Shift+CmdOrCtrl+Z'),
        { type: 'separator' },
        { role: 'cut', label: tr('menu.cut') }, { role: 'copy', label: tr('menu.copy') }, { role: 'paste', label: tr('menu.paste') },
        { role: 'selectAll', label: tr('menu.selectAll') },
        { type: 'separator' },
        item('menu.find', 'find', 'CmdOrCtrl+F'),
      ],
    },
    {
      label: tr('menu.script'),
      submenu: [
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `${tr('menu.element')} ${n}`, accelerator: `CmdOrCtrl+${n}`, click: () => send('format', n - 1) })),
        { type: 'separator' },
        { label: 'Format', submenu: [
          { label: 'Bold', click: () => send('bold') },
          { label: 'Italic', click: () => send('italic') },
          { label: 'Underline', click: () => send('underline') },
          { type: 'separator' },
          { label: 'UPPERCASE', accelerator: 'CmdOrCtrl+Shift+U', click: () => send('uppercase') },
          { label: 'lowercase', accelerator: 'CmdOrCtrl+Shift+L', click: () => send('lowercase') },
        ] },
        item('menu.insertNote', 'note', 'CmdOrCtrl+Alt+N'),
        item('menu.dualDialog', 'dual', 'CmdOrCtrl+Alt+D'),
        item('menu.omitScene', 'omit'),
        { type: 'separator' },
        item('menu.sceneNumbers', 'scene-numbers'),
        item('menu.titlePage', 'title-page'),
        item('menu.pageSetup', 'page-setup'),
        { type: 'separator' },
        item('menu.indexCards', 'cards', 'CmdOrCtrl+Alt+C'),
        item('menu.breakdown', 'breakdown', 'CmdOrCtrl+Alt+B'),
        item('menu.scriptReport', 'report', 'CmdOrCtrl+Alt+R'),
        { type: 'separator' },
        {
          label: tr('menu.revisions'),
          submenu: [
            item('menu.newRevision', 'revision-create'),
            { label: 'Manage Revisions…', click: () => send('revision-manage') },
            { label: tr('menu.showRevisionMarks'), type: 'checkbox', checked: true, click: (mi) => send('revision-marks', mi.checked) },
            item('menu.clearRevisionMarks', 'revision-clear'),
          ],
        },
        item('menu.lockScript', 'lock'),
        item('menu.lockPages', 'lock-pages'),
      ],
    },
    {
      label: tr('menu.production'),
      submenu: [
        item('menu.tagSelection', 'tag', 'CmdOrCtrl+Shift+T'),
        item('menu.showTags', 'show-tags'),
        item('menu.autoBreakdown', 'auto-breakdown'),
        { type: 'separator' },
        item('menu.masterCatalog', 'catalog', 'CmdOrCtrl+Alt+K'),
        item('menu.breakdownSheets', 'breakdown-sheets'),
        { type: 'separator' },
        item('menu.playStoryboard', 'play', 'CmdOrCtrl+Alt+P'),
      ],
    },
    {
      label: tr('menu.view'),
      submenu: [
        item('menu.toggleLibrary', 'toggle-library', 'CmdOrCtrl+Alt+L'),
        { label: 'Script Sidebar', accelerator: 'CmdOrCtrl+Alt+S', click: () => send('toggle-sidebar') },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    { role: 'windowMenu', label: tr('menu.window') },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------- preferences ---------- */

function applyPrefs() {
  const p = prefs.load();
  nativeTheme.themeSource = p.theme;
  for (const w of BrowserWindow.getAllWindows()) w.webContents.session.setSpellCheckerEnabled(p.spellcheck);
}

ipcMain.handle('prefs:get', () => ({ ...prefs.load(), locale: currentLocale(), systemLocale: app.getLocale() }));
ipcMain.handle('prefs:set', (e, update) => {
  const before = prefs.load();
  const after = prefs.save(update);
  applyPrefs();
  if (after.language !== before.language) buildMenu();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('prefs:changed', { ...after, locale: currentLocale() });
  return { ...after, locale: currentLocale() };
});

/* ---------- user templates ---------- */

function templateDir() { return path.join(app.getPath('userData'), 'Templates'); }
function templateFile(name) {
  const clean = String(name || '').replace(/[^\w .()-]+/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80);
  if (!clean) throw new Error('A template needs a name.');
  return path.join(templateDir(), `${clean}.celtx`);
}

ipcMain.handle('templates:list', async () => {
  try {
    const files = await fs.promises.readdir(templateDir());
    return files.filter((f) => f.endsWith('.celtx')).map((f) => f.slice(0, -6)).sort((a, b) => a.localeCompare(b));
  } catch { return []; }
});
ipcMain.handle('templates:save', async (e, workdir, name) => {
  await fs.promises.mkdir(templateDir(), { recursive: true });
  const file = templateFile(name);
  await archive.pack(workdir, file);
  return path.basename(file, '.celtx');
});
// Opening a template gives an untitled copy: no file path, so saving asks for one.
ipcMain.handle('templates:open', async (e, name) => ({ ...(await archive.extract(templateFile(name))), path: null }));
ipcMain.handle('templates:delete', async (e, name) => { await fs.promises.unlink(templateFile(name)).catch(() => {}); return true; });

/* ---------- autosave backups ---------- */

function backupDir() { return path.join(app.getPath('userData'), 'Backups'); }

ipcMain.handle('backup:write', async (e, workdir, title) => {
  const dir = backupDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const base = String(title || 'Untitled').replace(/[^\w .-]+/g, '_').slice(0, 80) || 'Untitled';
  const stampStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `${base} ${stampStr}.celtx`);
  await archive.pack(workdir, file);
  // Keep the five most recent backups per project title.
  const mine = (await fs.promises.readdir(dir)).filter((f) => f.startsWith(base + ' ') && f.endsWith('.celtx')).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - 5))) await fs.promises.unlink(path.join(dir, old)).catch(() => {});
  return file;
});

/* ---------- IPC: project files ---------- */

ipcMain.handle('dialog:open-project', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Celtx / Cymrx Projects', extensions: ['celtx'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('dialog:save-project', async (e, suggested) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, {
    defaultPath: suggested || 'Untitled.celtx',
    filters: [{ name: 'Celtx / Cymrx Projects', extensions: ['celtx'] }],
  });
  if (r.canceled) return null;
  return r.filePath.endsWith('.celtx') ? r.filePath : r.filePath + '.celtx';
});

ipcMain.handle('dialog:open-file', async (e, filters) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('dialog:open-files', async (e, filters) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('dialog:save-file', async (e, suggested, filters) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: suggested, filters });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('dialog:confirm', async (e, opts) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showMessageBox(win, {
    type: opts.type || 'question',
    message: opts.message,
    detail: opts.detail,
    buttons: opts.buttons || ['OK', 'Cancel'],
    defaultId: 0,
    cancelId: opts.cancelId ?? 1,
  });
  return r.response;
});

ipcMain.handle('project:open', async (e, file) => {
  const result = await archive.extract(file);
  app.addRecentDocument(file);
  return result;
});

ipcMain.handle('project:create-workdir', async () => archive.createWorkdir());

ipcMain.handle('project:save', async (e, workdir, file) => {
  await archive.pack(workdir, file);
  app.addRecentDocument(file);
  return true;
});

ipcMain.handle('project:read-text', async (e, workdir, name) =>
  archive.readText(workdir, name));
ipcMain.handle('project:write-text', async (e, workdir, name, text) =>
  archive.writeText(workdir, name, text));
ipcMain.handle('project:read-binary', async (e, workdir, name) =>
  archive.readBinary(workdir, name));
ipcMain.handle('project:import-file', async (e, workdir, srcPath) =>
  archive.importFile(workdir, srcPath));
ipcMain.handle('project:remove-file', async (e, workdir, name) =>
  archive.removeFile(workdir, name));
ipcMain.handle('project:list', async (e, workdir) => archive.list(workdir));
ipcMain.handle('project:file-url', async (e, workdir, name) =>
  archive.fileURL(workdir, name));

ipcMain.handle('project:stat', async (e, workdir, name) => archive.stat(workdir, name));
ipcMain.handle('project:export-file', async (e, workdir, name, dest) => archive.exportFile(workdir, name, dest));
ipcMain.handle('project:open-default', async (e, workdir, name) => {
  if (!archive.canOpenExternally(name))
    return 'For safety, Cymrx does not open programs or scripts attached to a project. Export a copy instead.';
  const err = await shell.openPath(archive.resolveIn(workdir, name));
  return err || null;
});
ipcMain.handle('shell:open-external', async (e, url) => {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  await shell.openExternal(u.href);
  return true;
});

ipcMain.handle('file:read-text', async (e, p) => fs.promises.readFile(p, 'utf8'));
ipcMain.handle('file:write-text', async (e, p, text) => fs.promises.writeFile(p, text, 'utf8'));

ipcMain.handle('print:pdf', async (e, file, options) => {
  const data = await e.sender.printToPDF(options || {});
  await fs.promises.writeFile(file, data);
  return true;
});

ipcMain.handle('app:webcontents-id', (e) => e.sender.id);

ipcMain.handle('app:templates-dir', async () =>
  path.join(__dirname, '..', '..', 'templates'));

/* ---------- app lifecycle ---------- */

let pendingOpen = null;
app.on('open-file', (e, p) => {
  e.preventDefault();
  if (app.isReady()) createWindow(p);
  else pendingOpen = p;
});

const fileArg = (argv) => argv.slice(1).find((a) => /\.celtx$/i.test(a) && fs.existsSync(a));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Windows/Linux: a second launch (e.g. double-clicking a .celtx) hands
  // its arguments to this instance.
  app.on('second-instance', (e, argv) => {
    const f = fileArg(argv);
    if (f) createWindow(f);
    else {
      const w = BrowserWindow.getAllWindows()[0];
      if (w) { if (w.isMinimized()) w.restore(); w.focus(); } else createWindow();
    }
  });

  app.whenReady().then(() => {
    app.setName('Cymrx');
    applyPrefs();
    buildMenu();
    createWindow(pendingOpen || fileArg(process.argv) || null);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => archive.cleanupAll());
