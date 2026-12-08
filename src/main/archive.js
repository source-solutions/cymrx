/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * .celtx project archives. A project is a flat zip of project.rdf,
 * local.rdf, one HTML/XML file per document, and media files. While a
 * project is open it lives unpacked in a private working directory, as it
 * did in the original application.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const JSZip = require('jszip');

const workdirs = new Set();

/** Reject anything that is not a plain file name inside the workdir. */
function safeName(name) {
  const base = path.basename(String(name));
  if (!base || base === '.' || base === '..' || base !== String(name).replace(/^.*[\\/]/, ''))
    throw new Error(`Invalid project file name: ${name}`);
  if (/[\0]/.test(base)) throw new Error(`Invalid project file name: ${name}`);
  return base;
}

function resolveIn(workdir, name) {
  if (!workdirs.has(workdir)) throw new Error('Unknown project working directory');
  return path.join(workdir, safeName(name));
}

async function createWorkdir() {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cymrx-'));
  workdirs.add(dir);
  return dir;
}

async function extract(file) {
  const data = await fs.promises.readFile(file);
  const zip = await JSZip.loadAsync(data);
  const workdir = await createWorkdir();
  const files = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    // Original archives are flat; flatten anything else defensively.
    const name = path.basename(entry.name.replace(/\\/g, '/'));
    if (!name || name.startsWith('.') || name === '__MACOSX') continue;
    const buf = await entry.async('nodebuffer');
    await fs.promises.writeFile(path.join(workdir, safeName(name)), buf);
    files.push(name);
  }
  if (!files.includes('project.rdf'))
    throw new Error('This file is not a Celtx project (no project.rdf found).');
  const projectRdf = await fs.promises.readFile(path.join(workdir, 'project.rdf'), 'utf8');
  let localRdf = null;
  if (files.includes('local.rdf'))
    localRdf = await fs.promises.readFile(path.join(workdir, 'local.rdf'), 'utf8');
  return { workdir, files, projectRdf, localRdf, path: file };
}

async function pack(workdir, file) {
  if (!workdirs.has(workdir)) throw new Error('Unknown project working directory');
  const zip = new JSZip();
  for (const name of await fs.promises.readdir(workdir)) {
    if (name.startsWith('.')) continue;
    const p = path.join(workdir, name);
    const st = await fs.promises.stat(p);
    if (!st.isFile()) continue;
    zip.file(name, await fs.promises.readFile(p), { date: st.mtime });
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  // Write to a temp file and verify before replacing the user's project.
  const tmp = `${file}.cymrx-tmp`;
  await fs.promises.writeFile(tmp, buf);
  const check = await JSZip.loadAsync(await fs.promises.readFile(tmp));
  if (!check.file('project.rdf')) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw new Error('Save verification failed; the original file was left unchanged.');
  }
  await fs.promises.rename(tmp, file);
}

async function readText(workdir, name) {
  try {
    return await fs.promises.readFile(resolveIn(workdir, name), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function writeText(workdir, name, text) {
  await fs.promises.writeFile(resolveIn(workdir, name), text, 'utf8');
}

async function readBinary(workdir, name) {
  return fs.promises.readFile(resolveIn(workdir, name));
}

/** Copy an external file into the project, returning its (unique) name. */
async function importFile(workdir, srcPath) {
  const ext = path.extname(srcPath);
  const stem = path.basename(srcPath, ext).replace(/[^\w.-]+/g, '_') || 'file';
  let name = stem + ext;
  for (let i = 1; fs.existsSync(path.join(workdir, name)); i++) name = `${stem}-${i}${ext}`;
  await fs.promises.copyFile(srcPath, resolveIn(workdir, name));
  return name;
}

async function removeFile(workdir, name) {
  await fs.promises.unlink(resolveIn(workdir, name)).catch(() => {});
}

async function list(workdir) {
  if (!workdirs.has(workdir)) throw new Error('Unknown project working directory');
  return fs.promises.readdir(workdir);
}

function fileURL(workdir, name) {
  return pathToFileURL(resolveIn(workdir, name)).href;
}

async function stat(workdir, name) {
  try {
    const st = await fs.promises.stat(resolveIn(workdir, name));
    return st.isFile() ? { size: st.size, mtime: st.mtimeMs } : null;
  } catch { return null; }
}

async function exportFile(workdir, name, dest) {
  await fs.promises.copyFile(resolveIn(workdir, name), dest);
}

/* Files that would run code if handed to the OS "open" action. */
const UNSAFE_OPEN = /\.(app|command|tool|sh|bash|zsh|csh|ksh|py|pl|rb|js|jar|exe|com|bat|cmd|msi|ps1|vbs|scr|pif|lnk|scpt|applescript|workflow|terminal|pkg|mpkg|action|dylib|so|bundle|plugin|kext|prefpane|webloc|inetloc|fileloc|url|desktop)$/i;

function canOpenExternally(name) {
  return !UNSAFE_OPEN.test(name);
}

function cleanupAll() {
  for (const d of workdirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  workdirs.clear();
}

module.exports = {
  extract, pack, createWorkdir, readText, writeText, readBinary,
  importFile, removeFile, list, fileURL, cleanupAll, safeName,
  stat, exportFile, canOpenExternally, resolveIn,
};
