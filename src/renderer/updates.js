import { ask, el } from './dom.js';

const { blad } = window;
const $ = (id) => document.getElementById(id);

let state;
let close;
let giveBack;
/** The question is open already. */
let asking = false;
/** The line in the dialog that shows while the installer is started. */
let progress = null;
let announced = null;

/** What the link on the home screen says. */
function words() {
  const { status, version, progress: done, message } = state;
  if (status === 'checking') return 'Checking…';
  if (status === 'loading') return `Downloading ${Math.round(done * 100)}%…`;
  if (status === 'latest') return 'Blad is up to date';
  if (status === 'failed') return message;
  if (status === 'ready') return `Install ${version}`;
  return 'Check for updates';
}

function show(now) {
  state = now;
  const { status, version, message } = state;
  const button = $('update');
  button.hidden = status !== 'ready';
  $('update-check').textContent = words();
  if (progress && message) progress.textContent = message;
  if (status !== 'ready') return;
  const label = `Update to ${version}`;
  button.querySelector('span').textContent = button.title = label;
  button.setAttribute('aria-label', label);
  // Said once, and nothing else: someone may be reading or typing.
  if (announced !== version) $('update-news').textContent = `Blad ${version} is ready to install.`;
  announced = version;
}

/** No buttons: there is nothing to choose, and nothing to start twice. */
async function startInstaller(version, paths) {
  progress = el('p', { role: 'status' }, 'Starting the installer…');
  const dialog = el('dialog', { 'aria-labelledby': 'install-title' }, el('h2', { id: 'install-title' }, `Installing Blad ${version}`), progress);
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  // Pressing Escape twice closes it anyway.
  dialog.addEventListener('close', () => dialog.isConnected && dialog.showModal());
  document.body.append(dialog);
  dialog.showModal();
  const result = await blad.update.install(paths).catch((error) => ({ ok: false, message: error.message }));
  // After a success it stays until the window is gone.
  if (!result.ok) {
    progress = null;
    dialog.remove();
  }
  return result;
}

async function offer() {
  if (asking || state.status !== 'ready') return;
  asking = true;
  const { version } = state;
  try {
    const yes = await ask({
      title: `Blad ${version} is ready`,
      text: 'Blad closes, installs the new version and opens again with your documents. That takes about half a minute.',
      buttons: [
        { label: 'Later', value: null },
        { label: 'Install and restart', value: true, kind: 'primary' },
      ],
    });
    if (!yes) return;
    let problem = null;
    await close(async (paths) => {
      const result = await startInstaller(version, paths);
      problem = result.ok ? null : result.message;
      return result.ok;
    });
    if (problem) await ask({ title: `Blad ${version} isn’t installed yet`, text: problem, buttons: [{ label: 'OK', value: null, kind: 'primary' }] });
  } finally {
    asking = false;
    giveBack();
  }
}

export async function startUpdates({ settings, changeSettings, closeAll, giveKeys }) {
  close = closeAll;
  giveBack = giveKeys;
  $('update').addEventListener('click', offer);
  $('update-check').addEventListener('click', () => (state.status === 'ready' ? offer() : blad.update.check()));
  $('auto-update').checked = settings.autoUpdate !== false;
  $('auto-update').addEventListener('change', (event) => changeSettings({ autoUpdate: event.target.checked }));
  blad.onUpdate(show);
  show(await blad.update.state());
  $('version').textContent = `Blad ${(await blad.about()).version}`;
}
