/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('cymrx', {
  platform: process.platform,
  dialogs: {
    openProject: invoke('dialog:open-project'),
    saveProject: invoke('dialog:save-project'),
    openFile: invoke('dialog:open-file'),
    openFiles: invoke('dialog:open-files'),
    saveFile: invoke('dialog:save-file'),
    confirm: invoke('dialog:confirm'),
  },
  project: {
    open: invoke('project:open'),
    createWorkdir: invoke('project:create-workdir'),
    save: invoke('project:save'),
    readText: invoke('project:read-text'),
    writeText: invoke('project:write-text'),
    readBinary: invoke('project:read-binary'),
    importFile: invoke('project:import-file'),
    removeFile: invoke('project:remove-file'),
    list: invoke('project:list'),
    fileURL: invoke('project:file-url'),
    stat: invoke('project:stat'),
    exportFile: invoke('project:export-file'),
    openWithDefaultApp: invoke('project:open-default'),
  },
  shell: {
    openExternal: invoke('shell:open-external'),
  },
  files: {
    readText: invoke('file:read-text'),
    writeText: invoke('file:write-text'),
  },
  printToPDF: invoke('print:pdf'),
  prefs: {
    get: invoke('prefs:get'),
    set: invoke('prefs:set'),
    onChange(fn) { ipcRenderer.on('prefs:changed', (e, p) => fn(p)); },
  },
  backup: invoke('backup:write'),
  templates: {
    list: invoke('templates:list'),
    save: invoke('templates:save'),
    open: invoke('templates:open'),
    remove: invoke('templates:delete'),
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
  onMenu(fn) {
    ipcRenderer.on('menu', (e, cmd, ...args) => fn(cmd, ...args));
  },
  onRequestClose(fn) {
    ipcRenderer.on('app:request-close', async () => {
      if (await fn()) ipcRenderer.send(`app:close-ok:${await webContentsId()}`);
    });
  },
});

// The renderer cannot see its own webContents id; ask the main process.
let cachedId = null;
async function webContentsId() {
  if (cachedId == null) cachedId = await ipcRenderer.invoke('app:webcontents-id');
  return cachedId;
}
