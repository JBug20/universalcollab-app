// Stream load check (1.2.0) in Check stream readiness: the videos OBS encodes at once while live (stream,
// recording scene, recording and replay buffer with an encoder of their own, vertical recording), a warning when
// that is heavy or at 120 fps, the replay buffer's own encoder, and a capture card sending more than the canvas.
// The capture sizes come from OBS (obs-controls.cjs captures), the real size even at "Device Default".
const assert = require('node:assert/strict');
const { evaluate, load } = require('../DesktopSource/readiness.js');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');

const video = fps => ({
  baseWidth: 2560,
  baseHeight: 1440,
  outputWidth: 2560,
  outputHeight: 1440,
  fpsNumerator: fps,
  fpsDenominator: 1
});
// The setup that streamed smoothly: 1440p60 stream, 1440p60 recording scene, vertical, replay sharing the stream's.
const smooth = {
  encoder: 'jim_nvenc',
  audioEncoder: 'ffmpeg_aac',
  video: video(60),
  recShared: true,
  replay: { supported: true, enabled: true },
  sceneRecord: { scene: 'Recording', exists: true, installed: true, program: false, divisor: 1 },
  verticalRecord: { installed: true, canvas: true, version: '1.6.9' },
  captures: [{ name: 'Elgato 4K Pro', width: 2560, height: 1440, fps: 60 }]
};
const facts = d => ({
  relay: { connected: true, destinationConfigured: true },
  obs: { connected: true, readiness: d }
});
const texts = (d, extra = {}) =>
  evaluate({ ...facts(d), ...extra })
    .map(i => i.level + ': ' + i.text)
    .join('\n');

(async () => {
  let L = load(smooth);
  assert.deepEqual(
    L.enc.map(e => e.what),
    ['stream', 'recording scene', 'vertical recording']
  );
  assert.equal(Math.round(L.mpx), 567);
  let t = texts(smooth);
  assert.match(
    t,
    /info: Streaming and recording, OBS encodes 3 videos at once: stream 2560×1440 at 60 fps; recording scene 2560×1440 at 60 fps; vertical recording 1080×1920 at 60 fps \(about 567 megapixels a second\)/
  );
  assert.doesNotMatch(t, /warn: .*(Heavy|fps with|replay buffer|capturing at)/);
  // The same at 120 fps: heavy, and going back to 60 is suggested.
  t = texts({ ...smooth, video: video(120) });
  assert.match(
    t,
    /warn: Heavy load: streaming and recording, OBS encodes 3 videos .*about 1134 megapixels a second.*Going back to 60 fps halves it/
  );
  // 120 fps with a lighter load still warns that it is twice the work.
  t = texts({
    ...smooth,
    video: { ...video(120), outputWidth: 1280, outputHeight: 720, baseWidth: 1280, baseHeight: 720 },
    verticalRecord: null
  });
  assert.match(t, /warn: OBS runs at 120 fps with 2 encodes: twice the work of 60 fps/);
  // The recording scene's frame rate divisor halves its work.
  assert.equal(load({ ...smooth, sceneRecord: { ...smooth.sceneRecord, divisor: 2 } }).enc[1].fps, 30);
  // Replay buffer with an encoder of its own: one more encode, said.
  L = load({ ...smooth, recShared: false });
  assert.deepEqual(L.enc.at(-2), { what: 'replay buffer', w: 2560, h: 1440, fps: 60, own: true });
  assert.match(
    texts({ ...smooth, recShared: false }),
    /: The replay buffer has an encoder of its own.*\(Use stream encoder\)/
  );
  // The main recording with its own encoder counts when it records (auto-record, or recording now), with the
  // replay buffer as one encode (they share it in Advanced mode).
  L = load({ ...smooth, recShared: false, sceneRecord: null, verticalRecord: null }, true);
  assert.deepEqual(
    L.enc.map(e => e.what),
    ['stream', 'recording and replay buffer']
  );
  assert.deepEqual(
    load({ ...smooth, sceneRecord: null, verticalRecord: null }, true).enc.length,
    1,
    'shared: no extra encode'
  );
  // A recording scene that cannot record is not counted.
  assert.equal(load({ ...smooth, sceneRecord: { ...smooth.sceneRecord, installed: false } }).enc.length, 2);
  // A single stream.
  assert.match(
    texts({ ...smooth, sceneRecord: null, verticalRecord: null }),
    /info: While live, OBS encodes 1 video: stream 2560×1440 at 60 fps/
  );
  // The Elgato sending 4K to a 1440p canvas (what made the stream lag): warned, with what to set.
  t = texts({ ...smooth, captures: [{ name: 'Elgato 4K Pro', width: 3840, height: 2160, fps: 'match' }] });
  assert.match(
    t,
    /warn: "Elgato 4K Pro" is capturing at 3840×2160, bigger than OBS's 2560×1440 canvas.*Resolution to 2560×1440/
  );
  assert.doesNotMatch(
    texts({ ...smooth, captures: [{ name: 'Elgato 4K Pro', width: 0, height: 0 }] }),
    /capturing at/,
    'no signal'
  );
  assert.match(
    texts({ ...smooth, captures: [{ name: 'Elgato 4K Pro', width: 2560, height: 1440, fps: 120 }] }),
    /info: "Elgato 4K Pro" captures at 120 fps but OBS runs at 60 fps/
  );
  // No video settings: no load lines.
  assert.doesNotMatch(texts({ ...smooth, video: null }), /OBS encodes/);

  // obs-controls.cjs: capture sizes from the scene item, the source's frame rate setting, and readiness facts.
  const inputs = [
    { inputName: 'Elgato 4K Pro', inputKind: 'dshow_input' },
    { inputName: 'Webcam', inputKind: 'dshow_input' },
    { inputName: 'Mic/Aux', inputKind: 'wasapi_input_capture' },
    { inputName: 'Logo', inputKind: 'image_source' }
  ];
  const params = {
    'Output.Mode': 'Advanced',
    'AdvOut.Encoder': 'jim_nvenc',
    'AdvOut.RecEncoder': 'none',
    'AdvOut.RecRB': 'true'
  };
  const calls = [];
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push(t);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetInputList',
              'GetSceneList',
              'GetSceneItemList',
              'GetSceneItemTransform',
              'GetInputSettings',
              'GetProfileParameter',
              'GetVideoSettings',
              'GetStreamStatus',
              'GetRecordStatus',
              'GetReplayBufferStatus'
            ]
          };
        case 'GetInputList':
          return { inputs };
        case 'GetSceneList':
          return { scenes: [{ sceneName: 'Starting' }, { sceneName: 'Game' }] };
        case 'GetSceneItemList':
          return {
            sceneItems:
              d.sceneName === 'Game'
                ? [
                    { sourceName: 'Elgato 4K Pro', sceneItemId: 4 },
                    { sourceName: 'Logo', sceneItemId: 5 }
                  ]
                : [{ sourceName: 'Logo', sceneItemId: 1 }]
          };
        case 'GetSceneItemTransform':
          return { sceneItemTransform: { sourceWidth: 3840, sourceHeight: 2160, width: 2560, height: 1440 } };
        case 'GetInputSettings':
          return {
            inputSettings: d.inputName === 'Elgato 4K Pro' ? { res_type: 0, frame_interval: 83333 } : {}
          };
        case 'GetProfileParameter':
          return { parameterValue: params[d.parameterCategory + '.' + d.parameterName] ?? null };
        case 'GetVideoSettings':
          return video(60);
        case 'GetStreamStatus':
        case 'GetRecordStatus':
          return { outputActive: false };
        case 'GetReplayBufferStatus':
          return { outputActive: false };
      }
      throw Error('unexpected ' + t);
    }
  };
  const c = new OBSControls(link);
  assert.deepEqual(await c.handle('captures', {}), [
    { name: 'Elgato 4K Pro', kind: 'dshow_input', width: 3840, height: 2160, inScene: true, fps: 120 },
    { name: 'Webcam', kind: 'dshow_input', width: 0, height: 0, inScene: false, fps: 'match' }
  ]);
  const rd = await c.readiness({});
  assert.equal(rd.recShared, true);
  assert.equal(rd.captures[0].width, 3840);
  params['AdvOut.RecEncoder'] = 'jim_nvenc';
  assert.equal((await c.readiness({})).recShared, false);
  params['Output.Mode'] = 'Simple';
  params['SimpleOutput.RecQuality'] = 'HQ';
  assert.equal((await c.readiness({})).recShared, false);
  params['SimpleOutput.RecQuality'] = 'Stream';
  assert.equal((await c.readiness({})).recShared, true);
  assert.ok(!calls.some(t => /^(Set|Create|Remove)/.test(t)), 'only reads');
  console.log(
    'PASS load check: encodes at once, heavy and 120 fps warnings, replay encoder, 4K capture, capture sizes.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
