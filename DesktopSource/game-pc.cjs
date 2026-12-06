'use strict';
// Gaming PC helper (1.2.0), streaming PC side: keeps the Steam overlay off stream on a 2-PC setup with a capture card.
// The helper (game-helper/game-helper.ps1, saved from Tools → Gaming PC helper and run on the gaming PC) says when the
// overlay opens and closes; the game is covered on stream meanwhile (game-cover.cjs).
// Safety: off until turned on; listens on the local network (the gaming PC must reach it) but only answers addresses
// of the local network (10.x, 172.16–31.x, 192.168.x, link-local); every connection must send the pairing token
// first; web pages are refused (they send an Origin header, the helper does not); the helper can only say "overlay
// open / closed"; tiny messages, limited rate.
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  crypto = require('node:crypto');
const WebSocket = require('./vendor/ws');

const PORT = 18752;
const MODIFIERS = { none: 0, shift: 0x10, ctrl: 0x11, alt: 0x12 };
const KEYS = {
  Tab: 0x09,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['F' + (i + 1), 0x70 + i])),
  Home: 0x24,
  Insert: 0x2d,
  End: 0x23
};
// Steam's default overlay key: Shift+Tab.
const DEFAULTS = {
  enabled: false,
  token: '',
  modifier: 'shift',
  key: 'Tab',
  guide: true,
  hide: '',
  text: 'One moment…'
};
const hash = v => crypto.createHash('sha256').update(String(v)).digest();
const sameToken = (a, b) => typeof a === 'string' && !!b && crypto.timingSafeEqual(hash(a), hash(b));

// Local network addresses only.
function localPeer(address) {
  const a = String(address || '').replace(/^::ffff:/, '');
  if (a === '::1' || /^127\./.test(a)) return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe[89ab][0-9a-f]:/i.test(a);
}
// This PC's addresses the gaming PC can use (IPv4 on the local network).
function addresses(nets = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(nets))
    for (const n of list || [])
      if (
        (n.family === 'IPv4' || n.family === 4) &&
        !n.internal &&
        localPeer(n.address) &&
        !/^169\.254\./.test(n.address)
      )
        out.push(n.address);
  return [...new Set(out)];
}
function cleanSettings(s = {}, base = DEFAULTS) {
  const out = { ...base };
  if (typeof s.enabled === 'boolean') out.enabled = s.enabled;
  if (s.modifier in MODIFIERS) out.modifier = s.modifier;
  if (s.key in KEYS) out.key = s.key;
  if (typeof s.guide === 'boolean') out.guide = s.guide;
  if (typeof s.hide === 'string') out.hide = s.hide.slice(0, 256);
  if (typeof s.text === 'string') out.text = s.text.replace(/[\u0000-\u001f]/g, ' ').slice(0, 80);
  return out;
}
const keyName = s =>
  (s.modifier === 'none' ? '' : s.modifier[0].toUpperCase() + s.modifier.slice(1) + '+') + s.key;
// The helper script for the gaming PC, with this PC's addresses and the pairing token filled in.
function helperScript(template, { addrs, port, token }) {
  const q = v => "'" + String(v).replace(/'/g, "''") + "'";
  if (!/^[A-Za-z0-9_-]{16,}$/.test(token)) throw Error('Invalid pairing token.');
  return template
    .replace('__ADDRESSES__', addrs.map(q).join(', '))
    .replace('__PORT__', String(Number(port)))
    .replace('__TOKEN__', token)
    .replace(/\r?\n/g, '\r\n');
}
const LAUNCHER =
  '@echo off\r\n' +
  'rem UniversalCollab game helper: starts game-helper.ps1 next to this file. Close its window to stop it.\r\n' +
  'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0UniversalCollab-game-helper.ps1"\r\n';

exports.PORT = PORT;
exports.KEYS = KEYS;
exports.MODIFIERS = MODIFIERS;
exports.localPeer = localPeer;
exports.addresses = addresses;
exports.cleanSettings = cleanSettings;
exports.helperScript = helperScript;
exports.LAUNCHER = LAUNCHER;

// cover(on, settings): covers or uncovers the game in OBS (main.cjs: obs-controls game-cover). notify(event): tells
// the window (status line, notices).
exports.start = ({
  app,
  ipcMain,
  guard,
  safeStorage,
  dialog,
  getWindow,
  cover,
  notify = () => {},
  port = PORT,
  host = '0.0.0.0',
  dropMs = 10000
}) => {
  const file = path.join(app.getPath('userData'), 'game-pc.json');
  let settings = { ...DEFAULTS };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    settings = cleanSettings(saved);
    if (saved.token && safeStorage.isEncryptionAvailable())
      settings.token = safeStorage.decryptString(Buffer.from(saved.token, 'base64'));
  } catch {}
  function save() {
    if (!safeStorage.isEncryptionAvailable())
      throw Error('Unlock your desktop keyring so the pairing token can be stored securely.');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const token = settings.token ? safeStorage.encryptString(settings.token).toString('base64') : '';
    fs.writeFileSync(file + '.tmp', JSON.stringify({ ...settings, token }), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  let server = null,
    error = '',
    covered = false,
    coverError = '',
    lastChange = 0,
    dropTimer = null;
  const clients = new Map(); // ws → { name, address, open }
  const send = (ws, v) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(v));
  const overlayOpen = () => [...clients.values()].some(c => c.open);

  // Covers while any connected gaming PC has the overlay open. Uncovering waits a moment: the overlay fades out, and
  // the capture card's picture is a little behind.
  let pending = Promise.resolve(),
    uncoverTimer = null;
  function apply(reason) {
    const want = overlayOpen();
    clearTimeout(uncoverTimer);
    if (want === covered) return;
    const run = () =>
      (pending = pending.then(async () => {
        if (overlayOpen() !== want) return;
        try {
          await cover(want, settings);
          covered = want;
          coverError = '';
          lastChange = Date.now();
          notify({ type: 'cover', covered, reason });
        } catch (e) {
          coverError = e.message;
          notify({ type: 'error', error: e.message });
        }
      }));
    if (want) run();
    else uncoverTimer = setTimeout(run, 400);
  }

  function listen() {
    if (server) return;
    error = '';
    server = new WebSocket.Server({
      host,
      port,
      maxPayload: 1024,
      verifyClient: ({ origin, req }) => !origin && !req.headers.origin && localPeer(req.socket.remoteAddress)
    });
    server.on('error', e => {
      error =
        e.code === 'EADDRINUSE'
          ? 'Port ' + port + ' is already in use. Close the other program using it, then turn this on again.'
          : 'The gaming PC helper could not start: ' + e.message;
      server?.close();
      server = null;
      notify({ type: 'status' });
    });
    server.on('connection', (ws, req) => {
      let authed = false,
        recent = [];
      const address = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      const timer = setTimeout(() => !authed && ws.close(4401, 'Pairing token required'), 5000);
      ws.on('message', raw => {
        let m;
        try {
          m = JSON.parse(String(raw));
        } catch {
          return ws.close(4400, 'Invalid message');
        }
        const now = Date.now();
        recent = recent.filter(t => now - t < 1000);
        if (recent.length >= 20) return ws.close(4429, 'Too many messages');
        recent.push(now);
        if (!authed) {
          if (m?.type !== 'hello' || !sameToken(m.token, settings.token))
            return ws.close(4401, 'Wrong pairing token');
          authed = true;
          clearTimeout(timer);
          const name = typeof m.name === 'string' ? m.name.replace(/[^\w .-]/g, '').slice(0, 40) : '';
          clients.set(ws, { name: name || address, address, open: false });
          send(ws, {
            type: 'hello',
            app: 'UniversalCollab',
            modifier: MODIFIERS[settings.modifier],
            key: KEYS[settings.key],
            keyName: keyName(settings),
            guide: settings.guide
          });
          notify({ type: 'status' });
          return;
        }
        const c = clients.get(ws);
        if (!c) return;
        if (
          (m?.type === 'overlay' || m?.type === 'ping') &&
          typeof m.open === 'boolean' &&
          m.open !== c.open
        ) {
          c.open = m.open;
          apply(m.open ? 'overlay-open' : 'overlay-closed');
        }
      });
      ws.on('close', () => {
        clearTimeout(timer);
        const c = clients.get(ws);
        clients.delete(ws);
        notify({ type: 'status' });
        // Covered and the gaming PC went away: stays covered for a few seconds while the helper reconnects (it says
        // the overlay's state again), then the game is shown again.
        if (c?.open) {
          clearTimeout(dropTimer);
          dropTimer = setTimeout(() => apply('helper-lost'), dropMs);
        }
      });
      ws.on('error', () => {});
    });
  }
  function stop() {
    for (const ws of clients.keys()) ws.close(4000, 'Turned off');
    clients.clear();
    server?.close();
    server = null;
    apply('off');
  }
  // After a settings change the helper reconnects to get the new key.
  const refreshHelpers = () => {
    for (const ws of clients.keys()) ws.close(4002, 'Settings changed');
  };

  const status = () => ({
    enabled: !!server,
    port,
    paired: !!settings.token,
    addresses: addresses(),
    helpers: [...clients.values()].map(c => ({ name: c.name, address: c.address, open: c.open })),
    covered,
    coverError,
    lastChange,
    error,
    settings: {
      modifier: settings.modifier,
      key: settings.key,
      guide: settings.guide,
      hide: settings.hide,
      text: settings.text
    },
    keys: Object.keys(KEYS),
    modifiers: Object.keys(MODIFIERS)
  });

  ipcMain.handle('game-pc', async (e, input = {}) => {
    guard(e);
    try {
      if (input.op === 'status') return { ok: true, data: status() };
      if (input.op === 'enable') {
        if (!settings.token) settings.token = crypto.randomBytes(24).toString('base64url');
        settings.enabled = true;
        save();
        listen();
        return { ok: true, data: status() };
      }
      if (input.op === 'disable') {
        settings.enabled = false;
        save();
        stop();
        return { ok: true, data: status() };
      }
      if (input.op === 'settings') {
        const before = keyName(settings) + settings.guide;
        settings = {
          ...cleanSettings(input.settings || {}, settings),
          token: settings.token,
          enabled: settings.enabled
        };
        save();
        if (keyName(settings) + settings.guide !== before) refreshHelpers();
        return { ok: true, data: status() };
      }
      if (input.op === 'reset-token') {
        settings.token = crypto.randomBytes(24).toString('base64url');
        save();
        for (const ws of clients.keys()) ws.close(4401, 'Pairing token changed');
        return { ok: true, data: status() };
      }
      // Uncover now (the cover stays until the overlay opens again).
      if (input.op === 'uncover') {
        for (const c of clients.values()) c.open = false;
        clearTimeout(dropTimer);
        await cover(false, settings).catch(() => {});
        covered = false;
        notify({ type: 'cover', covered: false, reason: 'manual' });
        return { ok: true, data: status() };
      }
      // Writes the helper (a .cmd to double-click and the PowerShell script) into a folder you choose, to copy to the
      // gaming PC. The script holds this PC's addresses and the pairing token.
      if (input.op === 'save-helper') {
        if (!settings.token) throw Error('Turn the gaming PC helper on first.');
        const addrs = addresses();
        if (!addrs.length)
          throw Error('This PC is not on a local network: connect it to the same network as the gaming PC.');
        const w = getWindow();
        const r = await dialog.showOpenDialog(w, {
          title: 'Choose where to save the gaming PC helper (e.g. a USB stick or a shared folder)',
          properties: ['openDirectory', 'createDirectory']
        });
        if (r.canceled || !r.filePaths[0]) return { ok: true, data: { ...status(), saved: '' } };
        const dir = path.join(r.filePaths[0], 'UniversalCollab game helper');
        fs.mkdirSync(dir, { recursive: true });
        const template = fs.readFileSync(path.join(__dirname, 'game-helper', 'game-helper.ps1'), 'utf8');
        // UTF-8 with a BOM, so Windows PowerShell 5.1 reads the "…" correctly.
        fs.writeFileSync(
          path.join(dir, 'UniversalCollab-game-helper.ps1'),
          '﻿' + helperScript(template, { addrs, port, token: settings.token })
        );
        fs.writeFileSync(path.join(dir, 'Start UniversalCollab game helper.cmd'), LAUNCHER);
        return { ok: true, data: { ...status(), saved: dir } };
      }
      return { ok: false, error: 'Unknown request.' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  app.on('before-quit', stop);
  if (settings.enabled && settings.token) listen();
  return {
    stop,
    listen,
    status,
    get server() {
      return server;
    }
  };
};
