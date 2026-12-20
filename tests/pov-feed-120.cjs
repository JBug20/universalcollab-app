// POV feed (1.2.0): a Source Record filter on the chosen scene streams it to the relay at the same address with
// "/pov" after the key while OBS streams, scaled to 540p/720p/1080p at 30 or 60 fps with the stream's encoder; one
// POV feed at a time; turning it off removes the filter; a POV scene can be made from another scene, leaving out the
// model; the load check and the connection test count it; the settings say whether the relay receives it.
const assert = require('node:assert/strict');
const { OBSControls, POV_FILTER } = require('../DesktopSource/obs-controls.cjs');
const P = require('../DesktopSource/pov-feed.js');
const { load } = require('../DesktopSource/readiness.js');

function fakeOBS({ installed = true, mode = 'Advanced', encoder = 'jim_nvenc', fps = 60 } = {}) {
  const calls = [];
  const scenes = { Game: [], 'Just chatting': [] };
  const filters = new Map(); // scene -> filter
  let nextId = 50;
  scenes.Game = [
    { sceneItemId: 1, sourceName: 'Background', sceneItemIndex: 0, sceneItemEnabled: true },
    { sceneItemId: 2, sourceName: 'Elgato 4K Pro', sceneItemIndex: 1, sceneItemEnabled: true },
    { sceneItemId: 3, sourceName: 'VTube Studio', sceneItemIndex: 2, sceneItemEnabled: true },
    { sceneItemId: 4, sourceName: 'Alerts', sceneItemIndex: 3, sceneItemEnabled: false }
  ];
  const transforms = {
    2: { positionX: 40, positionY: 20, scaleX: 0.75, scaleY: 0.75, sourceWidth: 2560, width: 1920 }
  };
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetSceneList',
              'GetSourceFilter',
              'GetSourceFilterKindList',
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
              'SetSceneItemTransform'
            ]
          };
        case 'GetSceneList':
          return { scenes: Object.keys(scenes).map(sceneName => ({ sceneName })) };
        case 'GetSourceFilterKindList':
          return { sourceFilterKinds: installed ? ['source_record_filter'] : ['color_filter'] };
        case 'GetSourceFilter': {
          const f = filters.get(d.sourceName);
          if (!f || d.filterName !== POV_FILTER) throw Object.assign(Error('none'), { obsCode: 600 });
          return f;
        }
        case 'CreateSourceFilter':
          filters.set(d.sourceName, {
            filterKind: d.filterKind,
            filterEnabled: false,
            filterSettings: d.filterSettings
          });
          return {};
        case 'SetSourceFilterSettings':
          Object.assign(filters.get(d.sourceName).filterSettings, d.filterSettings);
          return {};
        case 'SetSourceFilterEnabled':
          filters.get(d.sourceName).filterEnabled = d.filterEnabled;
          return {};
        case 'RemoveSourceFilter':
          filters.delete(d.sourceName);
          return {};
        case 'GetVideoSettings':
          return {
            baseWidth: 2560,
            baseHeight: 1440,
            outputWidth: 2560,
            outputHeight: 1440,
            fpsNumerator: fps,
            fpsDenominator: 1
          };
        case 'GetProfileParameter':
          return {
            parameterValue: {
              'Output.Mode': mode,
              'AdvOut.Encoder': encoder,
              'SimpleOutput.StreamEncoder': 'nvenc'
            }[d.parameterCategory + '.' + d.parameterName]
          };
        case 'GetSceneItemList':
          return { sceneItems: scenes[d.sceneName] };
        case 'GetSceneItemTransform':
          return { sceneItemTransform: transforms[d.sceneItemId] || {} };
        case 'CreateScene':
          scenes[d.sceneName] = [];
          return {};
        case 'CreateSceneItem': {
          const id = nextId++;
          scenes[d.sceneName].push({
            sceneItemId: id,
            sourceName: d.sourceName,
            sceneItemEnabled: d.sceneItemEnabled
          });
          return { sceneItemId: id };
        }
        case 'SetSceneItemTransform':
          transforms[d.sceneItemId] = d.sceneItemTransform;
          return {};
      }
      throw Error('unexpected ' + t);
    }
  };
  return { link, calls, scenes, filters, transforms };
}
const relay = { server: 'rtmp://174.0.0.1:1935/live/wolf', key: 'K'.repeat(32) };

(async () => {
  let o = fakeOBS();
  let c = new OBSControls(o.link);
  assert.equal((await c.handle('pov-status')).on, false);
  await assert.rejects(c.handle('pov-setup', { scene: 'Game' }), /Connect to the relay first/);
  await assert.rejects(c.handle('pov-setup', { ...relay, scene: 'Nope' }), /Choose the OBS scene/);
  // 720p at 30 fps from a 1440p60 canvas: scaled, every second frame, the stream's encoder, "/pov" after the key.
  let r = await c.handle('pov-setup', { ...relay, scene: 'Game', height: 720, fps: 30 });
  assert.deepEqual(r, { scene: 'Game', width: 1280, height: 720, fps: 30, bitrate: 2500 });
  const f = o.filters.get('Game');
  assert.equal(f.filterKind, 'source_record_filter');
  assert.equal(f.filterEnabled, true);
  assert.deepEqual(
    [
      f.filterSettings.stream_mode,
      f.filterSettings.record_mode,
      f.filterSettings.server,
      f.filterSettings.key
    ],
    [2, 0, relay.server, relay.key + '/pov'],
    'streams while OBS streams, never records'
  );
  assert.equal(f.filterSettings.keyint_sec, 1, 'a keyframe every second: boxes start sooner');
  assert.deepEqual(
    [
      f.filterSettings.scale,
      f.filterSettings.width,
      f.filterSettings.height,
      f.filterSettings.frame_rate_divisor
    ],
    [true, 1280, 720, 2]
  );
  assert.deepEqual(
    [f.filterSettings.encoder, f.filterSettings.rate_control, f.filterSettings.bitrate],
    ['jim_nvenc', 'CBR', 2500]
  );
  let st = await c.handle('pov-status');
  assert.deepEqual(
    [st.on, st.scene, st.width, st.height, st.fps, st.bitrate],
    [true, 'Game', 1280, 720, 30, 2500]
  );
  // 1080p at 60 fps on another scene: the old filter goes, one POV feed.
  r = await c.handle('pov-setup', { ...relay, scene: 'Just chatting', height: 1080, fps: 60 });
  assert.deepEqual([r.width, r.height, r.fps, r.bitrate], [1920, 1080, 60, 6000]);
  assert.deepEqual([...o.filters.keys()], ['Just chatting']);
  assert.equal(o.filters.get('Just chatting').filterSettings.frame_rate_divisor, 1);
  // 540p; an odd size is not offered.
  r = await c.handle('pov-setup', { ...relay, scene: 'Just chatting', height: 999, fps: 30 });
  assert.equal(r.height, 720, 'unknown sizes fall back to 720p');
  r = await c.handle('pov-setup', { ...relay, scene: 'Just chatting', height: 540, fps: 30 });
  assert.deepEqual([r.width, r.height, r.bitrate], [960, 540, 1500]);
  // Preview before going live: sent always, not only while streaming; still on. Off again: only while streaming.
  assert.equal((await c.handle('pov-status')).preview, false);
  assert.deepEqual(await c.handle('pov-preview', { enabled: true }), { on: true, preview: true });
  assert.equal(o.filters.get('Just chatting').filterSettings.stream_mode, 1);
  st = await c.handle('pov-status');
  assert.deepEqual([st.on, st.preview, st.height], [true, true, 540]);
  await c.handle('pov-preview', { enabled: false });
  assert.equal(o.filters.get('Just chatting').filterSettings.stream_mode, 2);
  assert.equal((await c.handle('pov-status')).preview, false);
  r = await c.handle('pov-setup', { ...relay, scene: 'Just chatting', height: 540, fps: 30, preview: true });
  assert.equal(o.filters.get('Just chatting').filterSettings.stream_mode, 1, 'set up with preview on');
  // Off: the filter is removed.
  assert.deepEqual(await c.handle('pov-off'), { on: false, removed: ['Just chatting'] });
  assert.equal(o.filters.size, 0);
  // Encoders: Simple mode's short name; an HEVC/AV1 stream encoder is not used (the relay needs H.264).
  o = fakeOBS({ mode: 'Simple' });
  await new OBSControls(o.link).handle('pov-setup', { ...relay, scene: 'Game' });
  assert.equal(o.filters.get('Game').filterSettings.encoder, 'nvenc');
  o = fakeOBS({ encoder: 'obs_nvenc_hevc_tex' });
  await new OBSControls(o.link).handle('pov-setup', { ...relay, scene: 'Game' });
  assert.equal(o.filters.get('Game').filterSettings.encoder, 'nvenc');
  o = fakeOBS({ encoder: 'obs_x264', fps: 30 });
  r = await new OBSControls(o.link).handle('pov-setup', { ...relay, scene: 'Game', fps: 60 });
  assert.equal(r.fps, 30, 'never more than OBS makes');
  await assert.rejects(
    new OBSControls(fakeOBS({ installed: false }).link).handle('pov-setup', { ...relay, scene: 'Game' }),
    /Source Record/
  );

  // Make a POV scene from "Game" without the model: same sources, places and order; shared, not copied.
  o = fakeOBS();
  c = new OBSControls(o.link);
  r = await c.handle('pov-make-scene', { from: 'Game', leaveOut: ['VTube Studio', 'Not there'] });
  assert.deepEqual(r, { scene: 'Game POV', left: ['VTube Studio'] });
  assert.deepEqual(
    o.scenes['Game POV'].map(i => [i.sourceName, i.sceneItemEnabled]),
    [
      ['Background', true],
      ['Elgato 4K Pro', true],
      ['Alerts', false]
    ]
  );
  const cam = o.scenes['Game POV'].find(i => i.sourceName === 'Elgato 4K Pro');
  assert.deepEqual(o.transforms[cam.sceneItemId], {
    positionX: 40,
    positionY: 20,
    scaleX: 0.75,
    scaleY: 0.75
  });
  assert.equal((await c.handle('pov-make-scene', { from: 'Game' })).scene, 'Game POV 2', 'a free name');
  await assert.rejects(c.handle('pov-make-scene', { from: 'Nope' }), /Choose the scene/);
  assert.equal(P.LEAVE.test('VTube Studio'), true);
  assert.equal(P.LEAVE.test('Elgato 4K Pro'), false);

  // Status text.
  assert.match(P.describe(null).text, /Connect OBS/);
  assert.match(P.describe({ installed: false }).text, /Source Record is not installed/);
  assert.match(P.describe({ installed: true, on: false }).text, /collaborators see your whole stream/);
  const on = {
    installed: true,
    on: true,
    scene: 'Game POV',
    width: 1280,
    height: 720,
    fps: 30,
    bitrate: 2500
  };
  assert.match(
    P.describe(on).text,
    /^On: while you stream, "Game POV" goes to the relay at 1280×720, 30 fps \(2500 kb\/s\)/
  );
  assert.match(P.describe(on, { broadcast: true, povFeed: true }).text, /The relay is receiving it/);
  assert.match(P.describe(on, { broadcast: true, povFeed: false, seconds: 5 }).text, /Waiting/);
  // Sending while not live (connected to a relay): whether the relay receives it, too.
  const pre = { ...on, preview: true };
  assert.match(P.describe(pre, { connected: true, povFeed: true }).text, /The relay is receiving it/);
  assert.match(P.describe(pre, { connected: true, povFeed: false, seconds: 5 }).text, /Waiting/);
  const notYet = P.describe(pre, { connected: true, povFeed: false, seconds: 30 });
  assert.equal(notYet.bad, true);
  assert.match(notYet.text, /Stream mode Always/);
  assert.doesNotMatch(
    P.describe(pre, { connected: false }).text,
    /receiving|Waiting/,
    'not connected: nothing to say'
  );
  const late = P.describe(on, { broadcast: true, povFeed: false, seconds: 30 });
  assert.match(late.text, /not receiving it: update the relay/);
  assert.equal(late.bad, true);

  // The load check counts it.
  const video = {
    baseWidth: 2560,
    baseHeight: 1440,
    outputWidth: 2560,
    outputHeight: 1440,
    fpsNumerator: 60,
    fpsDenominator: 1
  };
  const L = load({ video, pov: on });
  assert.deepEqual(L.enc.at(-1), { what: 'POV feed', w: 1280, h: 720, fps: 30 });
  assert.equal(load({ video, pov: { ...on, on: false } }).enc.length, 1);
  // The connection test leaves room for it: 20 Mbps → 14000 usable; 2500 for the POV feed leaves 11500.
  const { recommend } = require('../DesktopSource/connection-test.js');
  const withPov = recommend(20, { bitrate: 6000, mode: 'Simple', pov: 2500 });
  assert.equal(withPov.usable, 11500);
  assert.match(withPov.text, /POV feed .* sends 2500 kbps at the same time/);
  assert.equal(recommend(20, { bitrate: 6000 }).usable, 14000, 'unchanged without it');
  assert.equal(recommend(2, { pov: 4500 }).level, 'bad', 'a slow upload with a big POV feed is too slow');
  console.log(
    'PASS POV feed: scaled Source Record stream with "/pov", one at a time, off, POV scene without the model, status, load.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
