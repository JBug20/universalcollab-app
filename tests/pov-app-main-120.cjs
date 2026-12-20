// UniversalCollab POV app, main process (PovApp/main.cjs) with Electron stubbed: only its own page may call it;
// sign-in checks the account with the relay and keeps it encrypted; a new account can be made with the join password;
// the relay status is passed on; OBS calls need OBS; the shared UniversalCollab modules load.
const assert = require('node:assert/strict');
const Module = require('node:module');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pov-app-'));
const handlers = {};
const electron = {
  app: { getPath: () => dir, whenReady: () => new Promise(() => {}), on: () => {}, quit: () => {} },
  ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from('ENC:' + Buffer.from(s).toString('base64')),
    decryptString: b => Buffer.from(String(b).slice(4), 'base64').toString()
  },
  shell: { openExternal: async () => {} },
  BrowserWindow: function () {}
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'electron' ? electron : load.call(this, request, ...rest);
};
require('../PovApp/main.cjs');
const page = { senderFrame: { url: pathToFileURL(path.join(__dirname, '../PovApp/index.html')).href } };
const call = (op, input) => handlers.pov(page, op, input);

const token = 'T'.repeat(32);
const relay = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    const send = (code, v) =>
      res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
    if (req.url === '/api/v3/register') {
      const b = JSON.parse(body);
      return b.password === 'join'
        ? send(200, { id: b.username, token })
        : send(403, { error: 'Wrong join password.' });
    }
    if (req.headers.authorization !== 'Bearer wolf:' + token)
      return send(401, { error: 'Check your username and personal login token.' });
    if (req.url === '/api/v3/view')
      return send(200, {
        status: { povFeed: true, povPreviews: ['jbug'], povNeedsCollab: [], broadcast: null },
        peers: [{ id: 'jbug', displayName: 'JBug' }]
      });
    send(404, { error: 'Not found.' });
  });
});

(async () => {
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  const address = 'http://127.0.0.1:' + relay.address().port;
  try {
    assert(handlers.pov && handlers['relay-video'], 'both handlers registered (shared modules loaded)');
    await assert.rejects(handlers.pov({ senderFrame: { url: 'https://evil.test/' } }, 'account'), /rejected/);
    assert.equal((await call('account')).data, null);
    // Wrong token: the relay's answer is passed on, nothing saved.
    let r = await call('sign-in', { address, id: 'wolf', token: 'x'.repeat(32) });
    assert.equal(r.ok, false);
    assert.match(r.error, /personal login token/);
    assert.equal(fs.existsSync(path.join(dir, 'pov-account.bin')), false);
    r = await call('sign-in', { address: 'not an address', id: 'wolf', token });
    assert.equal(r.ok, false);
    // Right token: saved encrypted, never in the clear.
    r = await call('sign-in', { address: address + '/', id: 'wolf', token });
    assert.deepEqual(r, { ok: true, data: { address, id: 'wolf' } });
    const stored = fs.readFileSync(path.join(dir, 'pov-account.bin'), 'utf8');
    assert(stored.startsWith('ENC:') && !stored.includes(token), 'encrypted');
    assert.deepEqual((await call('account')).data, { address, id: 'wolf' });
    // Relay status for the window.
    r = await call('relay');
    assert.deepEqual([r.data.povFeed, r.data.povPreviews, r.data.peers[0].name], [true, ['jbug'], 'JBug']);
    assert.equal((await call('video-token')).data.token, 'wolf:' + token);
    // OBS calls need OBS.
    r = await call('pov-status');
    assert.equal(r.ok, false);
    assert.match(r.error, /Connect to OBS first/);
    // A new account with the join password.
    await call('sign-out');
    r = await call('sign-in', { address, id: 'wolf', joinPassword: 'nope' });
    assert.match(r.error, /Wrong join password/);
    r = await call('sign-in', { address, id: 'wolf', joinPassword: 'join' });
    assert.equal(r.ok, true);
    assert.equal((await call('relay')).ok, true);
    console.log(
      'PASS POV app main: own page only, sign-in checked and encrypted, join password, relay status, OBS needed.'
    );
  } finally {
    relay.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The app's local video server (relay-video.cjs) keeps running, as in the app: end here.
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
