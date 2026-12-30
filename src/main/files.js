'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

/** A PDF has "%PDF-" somewhere in its first kilobyte. Anything else is not ours to open. */
function looksLikePdf(buffer) {
  return Buffer.from(buffer.buffer, buffer.byteOffset, Math.min(buffer.byteLength, 1024)).includes('%PDF-');
}

/** Pull the .pdf paths out of a command line, ignoring switches. */
function pdfPathsFromArgv(argv, cwd) {
  return argv
    .filter((arg) => !arg.startsWith('-') && /\.pdf$/i.test(arg))
    .map((arg) => path.resolve(cwd, arg));
}

async function readPdf(filePath) {
  const [data, stat] = await Promise.all([fs.readFile(filePath), fs.stat(filePath)]);
  if (!looksLikePdf(data)) {
    const error = new Error('This file is not a PDF.');
    error.code = 'NOT_PDF';
    throw error;
  }
  return { data, mtimeMs: stat.mtimeMs };
}

/** Virus scanners and OneDrive hold on to a file for a moment, right when it is about to be replaced. */
const HELD = ['EPERM', 'EACCES', 'EBUSY'];
const PATIENCE = [40, 80, 160, 320, 500];

async function replace(from, to) {
  for (const wait of [...PATIENCE, null]) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (wait === null || !HELD.includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/**
 * Write next to the target and rename over it, so a crash or a full disk
 * can never leave the user with half a document.
 */
async function writeAtomic(filePath, data) {
  // Through a link, so that the link itself stays.
  filePath = await fs.realpath(filePath).catch(() => filePath);
  // Without the name of the file itself: that may be as long as Windows allows already.
  const temp = path.join(path.dirname(filePath), `.blad-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await fs.open(temp, 'wx');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replace(temp, filePath);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
  return (await fs.stat(filePath)).mtimeMs;
}

/** Words for the errors people really run into on Windows. */
function explain(error) {
  switch (error?.code) {
    case 'ENOENT':
      return 'The file is no longer there. It may have been moved, renamed or deleted.';
    case 'EACCES':
    case 'EPERM':
      return 'Windows denied access. The file may be read-only or open in another program.';
    case 'EBUSY':
      return 'The file is in use by another program. Close it there and try again.';
    case 'EISDIR':
      return 'This is a folder, not a PDF.';
    case 'ENOSPC':
      return 'There is not enough space on the disk.';
    case 'EROFS':
      return 'This location is read-only.';
    case 'NOT_PDF':
      return 'This file is not a PDF, or it is damaged at the very start.';
    default:
      return error?.message || 'Something went wrong with this file.';
  }
}

/** A small JSON file that is loaded once and written back shortly after a change. */
class JsonStore {
  #file;
  #timer = null;
  #writing = Promise.resolve();

  constructor(file, defaults) {
    this.#file = file;
    this.data = structuredClone(defaults);
  }

  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(this.#file, 'utf8'));
      if (saved && typeof saved === 'object') Object.assign(this.data, saved);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable ${path.basename(this.#file)}:`, error.message);
    }
    return this;
  }

  changed() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), 400);
  }

  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#writing = this.#writing
      .then(() => writeAtomic(this.#file, JSON.stringify(this.data, null, 2)))
      .catch((error) => console.warn('Could not save settings:', error.message));
    return this.#writing;
  }
}

module.exports = { looksLikePdf, pdfPathsFromArgv, readPdf, writeAtomic, explain, JsonStore };
