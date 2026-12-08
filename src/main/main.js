/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Cymrx main process: windows, menus, and project file I/O.
 */
'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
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

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: 'Cymrx',
      submenu: [
        { label: 'About Cymrx', click: () => send('about') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => send('preferences') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Project…', accelerator: 'CmdOrCtrl+N', click: () => send('new-project') },
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: () => send('open-project') },
        { role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] },
        { type: 'separator' },
        { label: 'Add Item…', accelerator: 'CmdOrCtrl+Shift+A', click: () => send('add-document') },
        { label: 'Add Folder…', click: () => send('add-folder') },
        { label: 'Attach File…', click: () => send('add-file') },
        { type: 'separator' },
        { label: 'Save Project', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: 'Save Project As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('save-as') },
        { type: 'separator' },
        { label: 'Import Script…', click: () => send('import') },
        { label: 'Export Script…', click: () => send('export') },
        { type: 'separator' },
        { label: 'Print / Export PDF…', accelerator: 'CmdOrCtrl+P', click: () => send('print') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => send('close-tab') },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', click: () => send('redo') },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find and Replace…', accelerator: 'CmdOrCtrl+F', click: () => send('find') },
      ],
    },
    {
      label: 'Script',
      submenu: [
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
          label: `Element ${n}`,
          accelerator: `CmdOrCtrl+${n}`,
          click: () => send('format', n - 1),
        })),
        { type: 'separator' },
        { label: 'Insert Note…', accelerator: 'CmdOrCtrl+Alt+N', click: () => send('note') },
        { label: 'Toggle Dual Dialogue', accelerator: 'CmdOrCtrl+Alt+D', click: () => send('dual') },
        { label: 'Omit / Restore Scene', click: () => send('omit') },
        { type: 'separator' },
        { label: 'Scene Numbering…', click: () => send('scene-numbers') },
        { label: 'Title Page…', click: () => send('title-page') },
        { label: 'Page Setup…', click: () => send('page-setup') },
        { type: 'separator' },
        { label: 'Index Cards', accelerator: 'CmdOrCtrl+Alt+C', click: () => send('cards') },
        { label: 'Breakdown', accelerator: 'CmdOrCtrl+Alt+B', click: () => send('breakdown') },
        { label: 'Script Report', accelerator: 'CmdOrCtrl+Alt+R', click: () => send('report') },
        { type: 'separator' },
        {
          label: 'Revisions',
          submenu: [
            { label: 'New Revision…', click: () => send('revision-create') },
            { label: 'Show Revision Marks', type: 'checkbox', checked: true, click: (item) => send('revision-marks', item.checked) },
            { label: 'Clear Revision Marks…', click: () => send('revision-clear') },
          ],
        },
        { label: 'Lock / Unlock Script', click: () => send('lock') },
        { label: 'Lock / Unlock Pages', click: () => send('lock-pages') },
      ],
    },
    {
      label: 'Production',
      submenu: [
        { label: 'Tag Selection…', accelerator: 'CmdOrCtrl+Shift+T', click: () => send('tag') },
        { label: 'Show / Hide Tags', click: () => send('show-tags') },
        { label: 'Auto Breakdown', click: () => send('auto-breakdown') },
        { type: 'separator' },
        { label: 'Master Catalog', accelerator: 'CmdOrCtrl+Alt+K', click: () => send('catalog') },
        { label: 'Breakdown Sheets PDF…', click: () => send('breakdown-sheets') },
        { type: 'separator' },
        { label: 'Play Storyboard', accelerator: 'CmdOrCtrl+Alt+P', click: () => send('play') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Project Library', accelerator: 'CmdOrCtrl+Alt+L', click: () => send('toggle-library') },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+Alt+S', click: () => send('toggle-sidebar') },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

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

app.whenReady().then(() => {
  app.setName('Cymrx');
  buildMenu();
  const cliFile = process.argv.slice(1).find((a) => a.endsWith('.celtx'));
  createWindow(pendingOpen || cliFile || null);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => archive.cleanupAll());
