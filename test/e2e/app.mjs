// Starts the real app with its own settings folder and an off-screen window.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { writeAll } from './fixtures.mjs';

// No trailing backslash: Windows would read it as an escaped quote.
export const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** The process id of the last start, in case a failed test left the app open. */
let running;

/** Playwright starts the app through cmd.exe on Windows, so stop the app itself, with its helpers. */
function endRunning() {
  if (running) spawnSync('taskkill', ['/PID', String(running), '/T', '/F'], { windowsHide: true });
  running = null;
}
process.on('exit', endRunning);

/** `from` starts the app again in the folder of an earlier run, as after a crash. */
export async function launch(files = [], { settings = {}, size = { width: 1280, height: 860 }, from } = {}) {
  const dir = from ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'blad-e2e-')));
  if (!from) {
    await writeAll(path.join(dir, 'docs'));
    await fs.mkdir(path.join(dir, 'user'));
    await fs.writeFile(path.join(dir, 'user', 'settings.json'), JSON.stringify({ theme: 'light', bounds: { x: -4000, y: 50, ...size }, ...settings }));
  }
  const doc = (name) => path.join(dir, 'docs', name);
  endRunning();
  const before = from && (await fs.readFile(path.join(dir, 'user', 'settings.json'), 'utf8').then(JSON.parse).catch(() => null));
  const env = { ...process.env, BLAD_USER_DATA: path.join(dir, 'user') };
  delete env.ELECTRON_RUN_AS_NODE; // Set by VS Code's terminal.
  const app = await _electron.launch({
    ...(process.env.BLAD_EXE ? { executablePath: process.env.BLAD_EXE } : {}),
    args: [
      ...(process.env.BLAD_EXE ? [] : [ROOT]),
      '--mute-audio',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-features=CalculateNativeWinOcclusion',
      // BLAD_SCALE=1.5 tests a screen on which Windows enlarges everything.
      ...(process.env.BLAD_SCALE ? [`--force-device-scale-factor=${process.env.BLAD_SCALE}`] : []),
      ...files.map(doc),
    ],
    env,
    timeout: 15_000,
    colorScheme: null, // Otherwise Playwright forces light mode.
  });
  running = await app.evaluate(() => process.pid);
  const page = await app.firstWindow({ timeout: 10_000 });
  // Blad keeps its window within the screen. On an upright one it would be too narrow for what is tested.
  const wanted = from ? before?.bounds : settings.bounds ? null : size;
  if (wanted && !before?.maximized) {
    await app.evaluate(({ BrowserWindow }, { width, height }) => {
      const [win] = BrowserWindow.getAllWindows();
      if (win.getSize()[0] < width || win.getSize()[1] < height) win.setSize(width, height);
    }, wanted);
  }
  page.setDefaultTimeout(5_000);
  const problems = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
  await page.waitForSelector('#home-button svg');

  return {
    app,
    page,
    dir,
    doc,
    problems,
    /** The visible document frame, once its first page is drawn. */
    async frame() {
      const element = await page.waitForSelector('iframe.active');
      const frame = await element.contentFrame();
      await frame.waitForFunction(() => window.viewer?.doc && document.querySelector('#state').hidden && document.querySelector('.page[data-loaded="true"] .textLayer .endOfContent'));
      return frame;
    },
    /** Answer the next native open or save dialogs without showing them. */
    answer: (kind, value) =>
      app.evaluate(({ dialog }, [method, result]) => {
        dialog[method] = async () => result;
      }, kind === 'open' ? ['showOpenDialog', { canceled: false, filePaths: value }] : ['showSaveDialog', { canceled: false, filePath: value }]),
    /** Stop without any warning, like a power cut. */
    async kill() {
      const gone = app.waitForEvent('close');
      endRunning();
      await gone;
    },
    /** The names of the safety copies that exist now. */
    copies: () => fs.readdir(path.join(dir, 'user', 'recovery')).catch(() => []),
    async stop() {
      await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
      endRunning();
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
