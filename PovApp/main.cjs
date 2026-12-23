'use strict';
// UniversalCollab POV (1.0): a small app that only sends your POV to a UniversalCollab relay. It signs in to the relay
// (address, username and personal token, or a new account with the join password), connects to your own OBS, sets
// up the POV scene (your scene without the VTuber model) and sends it while the app is open, live or not. Optionally
// it puts a collaborator's POV into your OBS, in case you go live yourself. It reuses UniversalCollab's tested OBS
// and POV code (obs-link.cjs, obs-controls.cjs, relay-video.cjs), copied into shared/ by build/build-pov.mjs.
const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { URL } = require('node:url');
const { pathToFileURL } = require('node:url');

// The shared modules: shared/ in a built app, UniversalCollab's DesktopSource while developing.
const shared = name => {
  for (const dir of [path.join(__dirname, 'shared'), path.join(__dirname, '..', 'DesktopSource')])
    if (fs.existsSync(path.join(dir, name))) return require(path.join(dir, name));
  throw Error('Missing ' + name);
};
const { OBSLink } = shared('obs-link.cjs');
const { OBSControls } = shared('obs-controls.cjs');

const page = path.join(__dirname, 'index.html');
const pageUrl = pathToFileURL(page).href;
let win = null;
const guard = e => {
  if (!e?.senderFrame || e.senderFrame.url !== pageUrl) throw Error('Request rejected.');
};

// ---- Saved sign-in: the relay address, username and personal token, encrypted where the OS allows ----
const settingsFile = () => path.join(app.getPath('userData'), 'pov-account.bin'),
  obsFile = () => path.join(app.getPath('userData'), 'pov-obs.bin');
function loadSecret(file) {
  try {
    const raw = fs.readFileSync(file);
    return JSON.parse(
      safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8')
    );
  } catch {
    return null;
  }
}
function saveSecret(file, value) {
  const text = JSON.stringify(value);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, 'utf8'),
    { mode: 0o600 }
  );
}
function loadAccount() {
  const a = loadSecret(settingsFile());
  return a && typeof a.address === 'string' && typeof a.id === 'string' && typeof a.token === 'string'
    ? a
    : null;
}
const saveAccount = a => saveSecret(settingsFile(), a);
const origin = v => {
  const u = new URL(String(v || '').trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
    throw Error('Enter the relay address, e.g. http://66.59.211.162:25567');
  if (u.pathname !== '/' && u.pathname !== '') throw Error('Enter only the relay address, without a path.');
  return u.origin;
};
const NAME = /^[A-Za-z0-9_-]{1,32}$/,
  TOKEN = /^[A-Za-z0-9_-]{24,64}$/;
async function relay(account, route, body) {
  const res = await fetch(account.address + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Origin: account.address,
      ...(account.token ? { Authorization: 'Bearer ' + account.id + ':' + account.token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw Error(data?.error || 'The relay answered ' + res.status + '.');
  return data;
}

// ---- OBS ----
let obs = null,
  controls = null,
  queue = Promise.resolve();
function obsLink() {
  if (!obs) {
    obs = new OBSLink(data => win && !win.isDestroyed() && win.webContents.send('pov-event', { obs: data }));
    controls = new OBSControls(obs);
  }
  return obs;
}
const inQueue = fn => {
  const job = queue.then(fn);
  queue = job.catch(() => {});
  return job;
};

ipcMain.handle('pov', async (e, op, input = {}) => {
  guard(e);
  try {
    return { ok: true, data: await handle(op, input || {}) };
  } catch (err) {
    return { ok: false, error: err?.message || 'Something went wrong.' };
  }
});

async function handle(op, i) {
  switch (op) {
    case 'account': {
      const a = loadAccount();
      return a ? { address: a.address, id: a.id } : null;
    }
    case 'sign-in': {
      const address = origin(i.address);
      const id = String(i.id || '').trim();
      if (!NAME.test(id)) throw Error('Use your relay username (letters, numbers, _ and -).');
      let token = String(i.token || '').trim();
      if (i.joinPassword) {
        // A new account on this relay with its join password (as UniversalCollab's Join does).
        const r = await relay({ address }, '/api/v3/register', {
          username: id,
          password: String(i.joinPassword)
        });
        token = r.token;
      }
      if (!TOKEN.test(token))
        throw Error('Paste your personal token (UniversalCollab: Settings → Relay → Personal login).');
      const account = { address, id, token };
      await relay(account, '/api/v3/view');
      saveAccount(account);
      // A new account's personal token is shown once so it can be kept (it is the only way to sign in elsewhere).
      return { address, id, ...(i.joinPassword ? { newToken: token } : {}) };
    }
    case 'sign-out':
      fs.rmSync(settingsFile(), { force: true });
      return {};
    case 'relay': {
      // What the window shows: your POV reaching the relay, and who can be brought into your OBS.
      const a = loadAccount();
      if (!a) throw Error('Sign in to your relay first.');
      const v = await relay(a, '/api/v3/view');
      return {
        povFeed: !!v.status?.povFeed,
        povPreviews: Array.isArray(v.status?.povPreviews) ? v.status.povPreviews : null,
        povNeedsCollab: Array.isArray(v.status?.povNeedsCollab) ? v.status.povNeedsCollab : [],
        peers: (v.peers || []).map(p => ({ id: p.id, name: p.displayName || p.id })),
        live: !!v.status?.broadcast
      };
    }
    case 'obs-connect':
      return inQueue(async () => {
        // An empty password uses the one saved at the last successful connect (encrypted like the sign-in).
        const saved = loadSecret(obsFile()) || {};
        const password = String(i.password || '') || saved.password || '';
        const port = Number(i.port) || saved.port || 4455;
        await obsLink().connect({ port, password });
        saveSecret(obsFile(), { port, password });
        return { connected: true };
      });
    case 'personal-token': {
      // "Show my personal token": to keep a copy, or to sign in on another PC or in UniversalCollab.
      const a = loadAccount();
      if (!a) throw Error('Sign in to your relay first.');
      return { id: a.id, token: a.token };
    }
    case 'video-token': {
      const a = loadAccount();
      if (!a) throw Error('Sign in to your relay first.');
      return { token: a.id + ':' + a.token };
    }
    case 'obs-disconnect':
      return inQueue(async () => {
        obs?.close();
        return { connected: false };
      });
    case 'pov-setup':
      return inQueue(async () => {
        const a = loadAccount();
        if (!a) throw Error('Sign in to your relay first.');
        const s = await relay(a, '/api/v3/secrets');
        // Sent whenever OBS runs (preview on): live or not, collaborators see it.
        return controls.handle('pov-setup', { ...i, server: s.obsServer, key: s.obsKey, preview: true });
      });
    case 'snapshot':
    case 'pov-status':
    case 'pov-off':
    case 'pov-make-scene':
    case 'editor-state':
    case 'rec-pov-add':
    case 'rec-pov-remove':
      if (!obs?.ready) throw Error('Connect to OBS first.');
      return inQueue(() => controls.handle(op, i));
    case 'open-link':
      if (/^https:\/\/(obsproject\.com|github\.com)\//.test(String(i.url))) await shell.openExternal(i.url);
      return {};
  }
  throw Error('Unknown request.');
}

// The local video link for a collaborator's POV in your OBS (relay-video.cjs: pov-start with feed=any).
shared('relay-video.cjs').start({ app, ipcMain, guard });

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 520,
    height: 760,
    minWidth: 420,
    minHeight: 520,
    title: 'UniversalCollab POV',
    backgroundColor: '#14151d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(page);
});
// Closing the app stops the POV feed (so OBS does not keep sending) and removes a collaborator's POV it added.
let quitting = false;
app.on('before-quit', e => {
  if (quitting || !obs?.ready) return;
  e.preventDefault();
  quitting = true;
  const done = () => app.quit();
  Promise.race([
    (async () => {
      await controls.handle('rec-pov-remove').catch(() => {});
      await controls.handle('pov-off').catch(() => {});
    })(),
    new Promise(r => setTimeout(r, 4000))
  ]).finally(done);
});
app.on('window-all-closed', () => app.quit());
