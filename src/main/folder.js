'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { looksLikePdf } = require('./files.js');

const MAX_FILES = 5000;
const MAX_DEPTH = 12;
const MAX_BYTES = 300 * 1024 * 1024;

/**
 * A file that OneDrive or the like keeps only online has a size but takes no room on the disk. Reading it would
 * download it. Very small files take no room either, as Windows keeps them in its index, so those don't count.
 */
const onlineOnly = (stats) => stats.blocks === 0 && stats.size > 4096;

const hidden = (name) => name.startsWith('.') || name.startsWith('$') || name.toLowerCase() === 'node_modules';
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The PDF files in this folder and the folders in it, in the order a person would count them. */
async function listFolder(root, { maxFiles = MAX_FILES, maxDepth = MAX_DEPTH, readdir = fs.readdir, stat = fs.lstat } = {}) {
  const top = path.resolve(root);
  const found = { folder: top, name: path.basename(top) || top, files: [], unreadable: [], online: [], capped: false };

  async function walk(dir, relative, depth) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (!relative) found.missing = true;
      else if (error.code !== 'ENOENT') found.unreadable.push(relative);
      return;
    }
    entries.sort((a, b) => natural.compare(a.name, b.name));
    const folders = [];
    for (const entry of entries) {
      if (hidden(entry.name)) continue;
      const full = path.join(dir, entry.name);
      let folder = entry.isDirectory();
      let file = entry.isFile();
      let stats = null;
      // Windows calls a file of OneDrive a link too. Looking at it tells the two apart.
      if (entry.isSymbolicLink()) {
        stats = await stat(full).catch(() => null);
        if (!stats || stats.isSymbolicLink()) continue;
        [folder, file] = [stats.isDirectory(), stats.isFile()];
      }
      if (folder) folders.push(entry.name);
      if (!file || !/\.pdf$/i.test(entry.name)) continue;
      stats ??= await stat(full).catch(() => null);
      if (!stats) continue;
      if (onlineOnly(stats)) found.online.push(path.join(relative, entry.name));
      else if (found.files.length >= maxFiles) found.capped = true;
      else found.files.push({ name: entry.name, folder: relative, path: full, size: stats.size, mtimeMs: stats.mtimeMs });
    }
    if (depth >= maxDepth) return;
    for (const name of folders) {
      if (found.capped) return;
      await walk(path.join(dir, name), path.join(relative, name), depth + 1);
    }
  }

  await walk(top, '', 0);
  return found;
}

/** Whether `file` lies in `folder`, going by the names. */
function isInside(folder, file) {
  const prefix = folder.endsWith(path.sep) ? folder : folder + path.sep;
  return file.toLowerCase().startsWith(prefix.toLowerCase());
}

/** The bytes of one PDF in the folder, and of nothing outside it. Says why when it can't. */
async function readInFolder(root, file) {
  const no = (reason) => ({ ok: false, reason });
  if (!root || typeof file !== 'string' || !/\.pdf$/i.test(file)) return no('refused');
  const full = path.resolve(file);
  if (!isInside(path.resolve(root), full)) return no('refused');
  try {
    // Also where links lead: a folder in it may point anywhere.
    const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(full)]);
    if (!isInside(realRoot, real)) return no('refused');
    const stats = await fs.stat(real);
    if (!stats.isFile()) return no('refused');
    if (stats.size > MAX_BYTES) return no('large');
    if (onlineOnly(stats)) return no('online');
    const data = await fs.readFile(real);
    return looksLikePdf(data) ? { ok: true, data } : no('damaged');
  } catch (error) {
    // Another program may have it locked for a moment, so this is not held against the file.
    return no(error.code === 'ENOENT' ? 'gone' : 'unread');
  }
}

module.exports = { listFolder, readInFolder, isInside, onlineOnly, MAX_BYTES };
