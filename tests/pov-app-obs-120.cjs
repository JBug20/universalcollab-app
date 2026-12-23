// UniversalCollab POV app end to end, without Electron: its main process (Electron stubbed) talks to a fake relay over
// HTTP and to a fake OBS over a real WebSocket (OBS WebSocket 5 protocol), and does what Start does: OBS connect,
// the scene on air, a POV scene without the model, and the "UniversalCollab POV feed" Source Record filter set to
// send always to the relay at <address>/<key>/pov.
const assert = require('node:assert/strict');
const Module = require('node:module');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { WebSocketServer } = require('../DesktopSource/vendor/ws');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pov-obs-'));
const handlers = {};
const electron = {
  app: { getPath: () => dir, whenReady: () => new Promise(() => {}), on: () => {}, quit: () => {} },
  ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => {} },
  BrowserWindow: function () {}
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return request === 'electron' ? electron : load.call(this, request, ...rest);
};
require('../PovApp/main.cjs');
const page = { senderFrame: { url: pathToFileURL(path.join(__dirname, '../PovApp/index.html')).href } };
const call = async (op, input) => {
  const r = await handlers.pov(page, op, input);
  if (!r.ok) throw Error(op + ': ' + r.error);
  return r.data;
};

// ---- Fake OBS (WebSocket 5) ----
const requests = [];
const obs = {
  scenes: { Game: ['Background', 'Elgato 4K Pro', 'VTube Studio'] },
  current: 'Game',
  filters: new Map()
};
let itemId = 1;
const items = {};
for (const [scene, names] of Object.entries(obs.scenes))
  items[scene] = names.map((sourceName, i) => ({
    sceneItemId: itemId++,
    sourceName,
    sceneItemIndex: i,
    sceneItemEnabled: true
  }));
const reply = (t, d) => {
  switch (t) {
    case 'GetVersion':
      return {
        obsVersion: '33.0.3',
        availableRequests: [
          'GetSceneList',
          'GetStreamStatus',
          'GetRecordStatus',
          'GetInputList',
          'GetSourceFilterKindList',
          'GetSourceFilter',
          'CreateSourceFilter',
          'SetSourceFilterSettings',
          'SetSourceFilterEnabled',
          'RemoveSourceFilter',
          'GetVideoSettings',
          'GetProfileParameter',
          'GetSceneItemList',
          'GetSceneItemTransform',
          'CreateScene',
          'CreateSceneItem',
          'SetSceneItemTransform',
          'GetCurrentPreviewScene'
        ]
      };
    case 'GetSceneList':
      return {
        currentProgramSceneName: obs.current,
        scenes: Object.keys(items).map(sceneName => ({ sceneName }))
      };
    case 'GetStreamStatus':
    case 'GetRecordStatus':
      return { outputActive: false };
    case 'GetInputList':
      return { inputs: [] };
    case 'GetSourceFilterKindList':
      return { sourceFilterKinds: ['source_record_filter'] };
    case 'GetSourceFilter': {
      const f = obs.filters.get(d.sourceName + '|' + d.filterName);
      if (!f) throw { code: 600, comment: 'No filter' };
      return f;
    }
    case 'CreateSourceFilter':
      obs.filters.set(d.sourceName + '|' + d.filterName, {
        filterKind: d.filterKind,
        filterEnabled: true,
        filterSettings: d.filterSettings
      });
      return {};
    case 'SetSourceFilterSettings':
      Object.assign(obs.filters.get(d.sourceName + '|' + d.filterName).filterSettings, d.filterSettings);
      return {};
    case 'SetSourceFilterEnabled':
      obs.filters.get(d.sourceName + '|' + d.filterName).filterEnabled = d.filterEnabled;
      return {};
    case 'RemoveSourceFilter':
      obs.filters.delete(d.sourceName + '|' + d.filterName);
      return {};
    case 'GetVideoSettings':
      return {
        baseWidth: 2560,
        baseHeight: 1440,
        outputWidth: 2560,
        outputHeight: 1440,
        fpsNumerator: 60,
        fpsDenominator: 1
      };
    case 'GetProfileParameter':
      return {
        parameterValue: { 'Output.Mode': 'Advanced', 'AdvOut.Encoder': 'obs_nvenc_h264_tex' }[
          d.parameterCategory + '.' + d.parameterName
        ]
      };
    case 'GetSceneItemList':
      return { sceneItems: items[d.sceneName] || [] };
    case 'GetSceneItemTransform':
      return { sceneItemTransform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1 } };
    case 'CreateScene':
      items[d.sceneName] = [];
      return {};
    case 'CreateSceneItem': {
      const it = {
        sceneItemId: itemId++,
        sourceName: d.sourceName,
        sceneItemIndex: items[d.sceneName].length,
        sceneItemEnabled: true
      };
      items[d.sceneName].push(it);
      return { sceneItemId: it.sceneItemId };
    }
    case 'SetSceneItemTransform':
      return {};
  }
  throw { code: 204, comment: 'Unknown request ' + t };
};
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
wss.on('connection', ws => {
  ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1 } }));
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.op === 1) return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
    if (m.op !== 6) return;
    const { requestType: t, requestId, requestData } = m.d;
    requests.push([t, requestData]);
    let d, status;
    try {
      d = reply(t, requestData || {});
      status = { result: true, code: 100 };
    } catch (e) {
      status = { result: false, code: e.code || 500, comment: e.comment || String(e) };
    }
    ws.send(
      JSON.stringify({ op: 7, d: { requestType: t, requestId, requestStatus: status, responseData: d } })
    );
  });
});

// ---- Fake relay ----
const token = 'T'.repeat(32);
const relay = http.createServer((req, res) => {
  const send = (code, v) =>
    res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
  if (req.headers.authorization !== 'Bearer wolf:' + token) return send(401, { error: 'Check your token.' });
  if (req.url === '/api/v3/view')
    return send(200, { status: { povFeed: false, povPreviews: [] }, peers: [] });
  if (req.url === '/api/v3/secrets')
    return send(200, { obsServer: 'rtmp://66.59.211.162:1935/live/wolf', obsKey: 'K'.repeat(32) });
  send(404, { error: 'Not found.' });
});

(async () => {
  await new Promise(r => wss.on('listening', r));
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  try {
    await call('sign-in', { address: 'http://127.0.0.1:' + relay.address().port, id: 'wolf', token });
    await call('obs-connect', { port: wss.address().port, password: '' });
    // What Start does with "Automatic": the scene on air, its sources, a POV scene without the model, then send.
    const snap = await call('snapshot');
    assert.equal(snap.current, 'Game');
    const st = await call('editor-state', { sceneName: snap.current });
    const leaveOut = st.items.map(it => it.sourceName).filter(n => /vtube/i.test(n));
    const made = await call('pov-make-scene', { from: snap.current, leaveOut });
    assert.equal(made.scene, 'Game POV');
    const setup = await call('pov-setup', { scene: made.scene, height: 720, fps: 30 });
    assert.equal(setup.scene, 'Game POV');
    const f = obs.filters.get('Game POV|UniversalCollab POV feed');
    assert(f, 'the "UniversalCollab POV feed" filter is made on the POV scene');
    assert.equal(f.filterKind, 'source_record_filter');
    assert.equal(f.filterEnabled, true);
    assert.equal(f.filterSettings.stream_mode, 1, 'sends always, live or not');
    assert.equal(f.filterSettings.server, 'rtmp://66.59.211.162:1935/live/wolf');
    assert.equal(f.filterSettings.key, 'K'.repeat(32) + '/pov');
    const status = await call('pov-status');
    assert.deepEqual([status.on, status.preview, status.scene], [true, true, 'Game POV']);
    // Stop removes it.
    await call('pov-off');
    assert.equal(obs.filters.has('Game POV|UniversalCollab POV feed'), false);
    console.log(
      'PASS POV app with OBS: connect, Automatic POV scene without the model, POV feed filter sending always, stop.'
    );
  } finally {
    relay.close();
    wss.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
