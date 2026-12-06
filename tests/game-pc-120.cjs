// Gaming PC helper (1.2.0): the Steam overlay on a 2-PC setup. The cover in OBS (shown instantly, or the capture
// source hidden when the scene has no cover, and exactly that put back), the pairing server (local network only, token
// first, no web pages, only "overlay open/closed"), the helper script saved for the gaming PC, and the timings.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  WebSocket = require('../DesktopSource/vendor/ws'),
  gamePc = require('../DesktopSource/game-pc.cjs'),
  { GameCover, COVER, COVER_TEXT, cleanText } = require('../DesktopSource/game-cover.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // ---- The cover in OBS ----
  {
    const scenes = {
      Game: [
        { sceneItemId: 1, sourceName: 'Elgato 4K Pro', sceneItemEnabled: true },
        { sceneItemId: 2, sourceName: 'Webcam', sceneItemEnabled: true },
        { sceneItemId: 3, sourceName: COVER, sceneItemEnabled: false },
        { sceneItemId: 4, sourceName: COVER_TEXT, sceneItemEnabled: false }
      ],
      Plain: [{ sceneItemId: 1, sourceName: 'Elgato 4K Pro', sceneItemEnabled: true }]
    };
    let program = 'Game';
    const calls = [];
    const call = async (t, d = {}) => {
      calls.push([t, d]);
      if (t === 'GetCurrentProgramScene') return { currentProgramSceneName: program };
      if (t === 'GetSceneItemList') return { sceneItems: scenes[d.sceneName].map(x => ({ ...x })) };
      if (t === 'SetSceneItemEnabled') {
        scenes[d.sceneName].find(x => x.sceneItemId === d.sceneItemId).sceneItemEnabled = d.sceneItemEnabled;
        return {};
      }
      throw Error('unexpected ' + t);
    };
    const c = new GameCover(call);
    const shown = s => scenes[s].filter(x => x.sceneItemEnabled).map(x => x.sourceName);
    assert.deepEqual((await c.set(true, 'Elgato 4K Pro')).how, 'cover');
    assert.deepEqual(
      shown('Game'),
      ['Elgato 4K Pro', 'Webcam', COVER, COVER_TEXT],
      'cover shown, game kept (sound)'
    );
    // Switching scenes while covered: uncovering puts back the scene that was covered.
    program = 'Plain';
    await c.set(false);
    assert.deepEqual(shown('Game'), ['Elgato 4K Pro', 'Webcam']);
    // No cover in the scene: the capture source is hidden, then shown again.
    assert.equal((await c.set(true, 'Elgato 4K Pro')).how, 'hide');
    assert.deepEqual(shown('Plain'), []);
    await c.set(false);
    assert.deepEqual(shown('Plain'), ['Elgato 4K Pro']);
    // A source that was hidden already stays hidden afterwards.
    scenes.Plain[0].sceneItemEnabled = false;
    await c.set(true, 'Elgato 4K Pro');
    await c.set(false);
    assert.deepEqual(shown('Plain'), []);
    // Nothing to cover with: said clearly.
    await assert.rejects(c.set(true, ''), /Nothing to cover the game with in the scene "Plain"/);
    assert.equal(c.on, false);
    assert.equal(
      calls.filter(x => x[0] === 'SetSceneItemEnabled').length,
      8,
      'no transitions, just visibility'
    );
    assert.equal(cleanText('  '), 'One moment…');
    assert.equal(cleanText('a\nb'), 'a b');
  }

  // ---- Adding the cover: colour over the whole canvas and the text, on top, hidden ----
  {
    const items = [{ sceneItemId: 1, sourceName: 'Elgato 4K Pro' }];
    const calls = [];
    const call = async (t, d = {}) => {
      calls.push([t, d]);
      if (t === 'GetCurrentProgramScene') return { currentProgramSceneName: 'Game' };
      if (t === 'GetInputKindList') return { inputKinds: ['color_source_v3', 'text_gdiplus_v3'] };
      if (t === 'GetVideoSettings') return { baseWidth: 2560, baseHeight: 1440 };
      if (t === 'GetSceneItemList') return { sceneItems: items };
      if (t === 'CreateInput') {
        items.push({ sceneItemId: items.length + 1, sourceName: d.inputName });
        return {};
      }
      if (t === 'GetSceneItemId')
        return { sceneItemId: items.find(x => x.sourceName === d.sourceName).sceneItemId };
      if (
        ['SetSceneItemTransform', 'SetSceneItemEnabled', 'SetSceneItemIndex', 'SetInputSettings'].includes(t)
      )
        return {};
      throw Error('unexpected ' + t);
    };
    const r = await new GameCover(call).setup({ text: 'Back in a sec' });
    assert.deepEqual(r, { sceneName: 'Game', text: 'Back in a sec' });
    const created = calls.filter(x => x[0] === 'CreateInput').map(x => x[1]);
    assert.equal(created[0].inputName, COVER);
    assert.deepEqual([created[0].inputSettings.width, created[0].inputSettings.height], [2560, 1440]);
    assert.equal(created[0].sceneItemEnabled, false);
    assert.equal(created[1].inputSettings.text, 'Back in a sec');
    const order = calls
      .filter(x => x[0] === 'SetSceneItemIndex')
      .map(x => [x[1].sceneItemId, x[1].sceneItemIndex]);
    assert.deepEqual(order, [
      [2, 2],
      [3, 2]
    ]);
  }

  // ---- Small parts ----
  for (const a of ['192.168.1.20', '::ffff:10.0.0.5', '172.20.1.1', '127.0.0.1', 'fe80::1', '169.254.3.3'])
    assert.equal(gamePc.localPeer(a), true, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '::ffff:1.2.3.4', '2001:db8::1', ''])
    assert.equal(gamePc.localPeer(a), false, a);
  assert.deepEqual(
    gamePc.addresses({
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      eth: [
        { family: 'IPv4', address: '192.168.1.20', internal: false },
        { family: 'IPv6', address: 'fe80::1', internal: false }
      ],
      vpn: [{ family: 'IPv4', address: '100.64.1.1', internal: false }]
    }),
    ['192.168.1.20']
  );
  assert.deepEqual(
    gamePc.cleanSettings({ modifier: 'meta', key: 'Q', guide: 'yes', hide: 5 }),
    gamePc.cleanSettings({})
  );
  const script = gamePc.helperScript("$A = @(__ADDRESSES__)\n$P = __PORT__\n$T = '__TOKEN__'\n", {
    addrs: ['192.168.1.20', '10.0.0.2'],
    port: 18752,
    token: 'abcdefghijklmnopqrstuvwx'
  });
  assert.equal(
    script,
    "$A = @('192.168.1.20', '10.0.0.2')\r\n$P = 18752\r\n$T = 'abcdefghijklmnopqrstuvwx'\r\n"
  );
  assert.throws(
    () => gamePc.helperScript('x', { addrs: [], port: 1, token: "x'; evil" }),
    /Invalid pairing token/
  );
  // The real template has every placeholder and nothing else to fill.
  const template = fs.readFileSync(
    path.join(__dirname, '../DesktopSource/game-helper/game-helper.ps1'),
    'utf8'
  );
  for (const k of ['__ADDRESSES__', '__PORT__', '__TOKEN__']) assert.equal(template.split(k).length, 2, k);
  assert.match(gamePc.LAUNCHER, /UniversalCollab-game-helper\.ps1/);

  // ---- The server ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-gamepc-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-gamepc-out-'));
  const handlers = {};
  const fromWindow = { sender: 'window' };
  const covers = [],
    events = [];
  let failCover = false;
  const port = 19000 + Math.floor(Math.random() * 1000);
  const ctl = gamePc.start({
    app: { getPath: () => dir, on: () => {} },
    ipcMain: { handle: (n, f) => (handlers[n] = f) },
    guard: e => {
      if (e !== fromWindow) throw Error('Request rejected.');
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from('enc:' + s),
      decryptString: b => String(b).slice(4)
    },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [out] }) },
    getWindow: () => null,
    cover: async (on, s) => {
      if (failCover) throw Error('OBS is not connected, so the game could not be covered.');
      covers.push([on, s.hide]);
    },
    notify: e => events.push(e),
    port,
    host: '127.0.0.1',
    dropMs: 300
  });
  const ask = (op, extra = {}) => handlers['game-pc'](fromWindow, { op, ...extra });
  const clients = [];
  try {
    await assert.rejects(handlers['game-pc']({ sender: 'page' }, { op: 'enable' }), /Request rejected/);
    assert.equal((await ask('status')).data.enabled, false);
    assert.match((await ask('save-helper')).error, /Turn the gaming PC helper on first/);
    let s = (await ask('enable')).data;
    assert.equal(s.enabled, true);
    assert.equal(JSON.stringify(s).includes('token"'), false, 'the token is never sent to the page');
    s = (
      await ask('settings', {
        settings: { hide: 'Elgato 4K Pro', key: 'F1', modifier: 'none', guide: false }
      })
    ).data;
    assert.deepEqual([s.settings.key, s.settings.modifier, s.settings.hide], ['F1', 'none', 'Elgato 4K Pro']);
    await ask('settings', { settings: { key: 'Tab', modifier: 'shift', guide: true } });
    const stored = fs.readFileSync(path.join(dir, 'game-pc.json'), 'utf8');

    // Save the helper: the script holds the addresses and the token.
    let token = '';
    const saved = await ask('save-helper');
    if (saved.ok) {
      const folder = path.join(out, 'UniversalCollab game helper');
      const ps1 = fs.readFileSync(path.join(folder, 'UniversalCollab-game-helper.ps1'), 'utf8');
      assert.equal(ps1.charCodeAt(0), 0xfeff, 'BOM for Windows PowerShell');
      assert(!ps1.includes('__TOKEN__') && ps1.includes('\r\n'));
      token = /\$Token = '([A-Za-z0-9_-]+)'/.exec(ps1)[1];
      assert(fs.existsSync(path.join(folder, 'Start UniversalCollab game helper.cmd')));
    } else {
      // A test machine without a local network address: read the token the same way the app does.
      assert.match(saved.error, /not on a local network/);
      token = String(Buffer.from(JSON.parse(stored).token, 'base64')).slice(4);
    }
    assert.match(token, /^[A-Za-z0-9_-]{32}$/);
    assert(!stored.includes(token), 'token stored encrypted');

    const connect = (headers = {}) =>
      new Promise(resolve => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers });
        clients.push(ws);
        const msgs = [];
        ws.on('message', m => msgs.push(JSON.parse(String(m))));
        ws.on('open', () => resolve({ ws, msgs, open: true }));
        ws.on('error', () => resolve({ ws, msgs, open: false }));
        ws.on('unexpected-response', () => resolve({ ws, msgs, open: false }));
      });
    const closed = ws =>
      new Promise(r => (ws.readyState === WebSocket.CLOSED ? r() : ws.on('close', (c, why) => r(c))));

    // Web pages are refused.
    assert.equal((await connect({ Origin: 'https://evil.example' })).open, false);
    // Wrong token: closed.
    let c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token: 'wrong' }));
    assert.equal(await closed(c.ws), 4401);
    // Right token: the overlay key comes back.
    c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token, name: 'GAMING-PC' }));
    await wait(100);
    assert.deepEqual(
      [c.msgs[0].type, c.msgs[0].modifier, c.msgs[0].key, c.msgs[0].keyName, c.msgs[0].guide],
      ['hello', 0x10, 0x09, 'Shift+Tab', true]
    );
    assert.deepEqual((await ask('status')).data.helpers, [
      { name: 'GAMING-PC', address: '127.0.0.1', open: false }
    ]);
    // Overlay opens: covered at once; closes: shown again a moment later.
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(60);
    assert.deepEqual(covers, [[true, 'Elgato 4K Pro']]);
    assert.equal((await ask('status')).data.covered, true);
    c.ws.send(JSON.stringify({ type: 'overlay', open: false }));
    await wait(100);
    assert.equal(covers.length, 1, 'waits for the overlay to fade and the capture delay');
    await wait(450);
    assert.deepEqual(covers[1], [false, 'Elgato 4K Pro']);
    // Opened and closed again quickly: never uncovered in between.
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(50);
    c.ws.send(JSON.stringify({ type: 'overlay', open: false }));
    await wait(100);
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(600);
    assert.deepEqual(covers.slice(2), [[true, 'Elgato 4K Pro']]);
    // Anything else from the helper is ignored.
    c.ws.send(JSON.stringify({ type: 'command', action: 'stream-stop' }));
    await wait(50);
    assert.equal(covers.length, 3);
    // The helper is lost while covered: stays covered briefly (it reconnects), then shown.
    c.ws.terminate();
    await wait(100);
    assert.equal(covers.length, 3);
    await wait(800);
    assert.deepEqual(covers[3], [false, 'Elgato 4K Pro']);
    assert(events.some(e => e.type === 'cover' && e.reason === 'helper-lost'));
    // Reconnect while covered, overlay still open: stays covered.
    c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token, name: 'GAMING-PC' }));
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(100);
    assert.equal(covers.length, 5);
    const quick = c;
    quick.ws.terminate();
    await wait(100);
    c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token, name: 'GAMING-PC' }));
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(700);
    assert.equal(covers.length, 5, 'reconnected in time with the overlay open: no flash of the game');
    // Uncover now.
    await ask('uncover');
    assert.deepEqual(covers[5], [false, 'Elgato 4K Pro']);
    assert.equal((await ask('status')).data.covered, false);
    // OBS not connected: the error is shown.
    failCover = true;
    c.ws.send(JSON.stringify({ type: 'overlay', open: true }));
    await wait(100);
    assert.match((await ask('status')).data.coverError, /OBS is not connected/);
    failCover = false;
    // Changing the key: the helper is asked to reconnect for it.
    const changed = closed(c.ws);
    await ask('settings', { settings: { key: 'F2', modifier: 'ctrl' } });
    assert.equal(await changed, 4002);
    // Too many messages: closed.
    c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token }));
    for (let i = 0; i < 30; i++) c.ws.send(JSON.stringify({ type: 'ping', open: false }));
    assert.equal(await closed(c.ws), 4429);
    // New token: the old one no longer works.
    await ask('reset-token');
    c = await connect();
    c.ws.send(JSON.stringify({ type: 'hello', token }));
    assert.equal(await closed(c.ws), 4401);
    // Off.
    assert.equal((await ask('disable')).data.enabled, false);
    assert.equal((await connect()).open, false);
    console.log('PASS gaming PC helper: cover in OBS, pairing server, helper script, timings.');
  } finally {
    for (const ws of clients) ws.terminate();
    ctl.stop();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
