// Collaborators' POV boxes in a recording-scene recording: the relay layout's saved boxes are worked out like the
// layout editor does (pov-record.js), and each becomes a muted Media Source in the recording scene in the same place,
// playing the local link; all of them are removed afterwards, also ones left behind.
const assert = require('node:assert/strict');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');
const { boxes } = require('../DesktopSource/pov-record.js');

// Layout boxes: saved place and size, or the editor's defaults (corner, overlay size); hidden ones left out.
const list = boxes(
  {
    overlays: [
      { publisher: 'jbug', x: 0, y: 0, width: 0.3, height: 0.3, z: 2 },
      { publisher: 'cat', corner: 'bottom-right' },
      { publisher: 'dan', visible: false }
    ]
  },
  { overlayWidthPercent: 20 }
);
assert.deepEqual(
  list.map(b => b.user),
  ['cat', 'jbug'],
  'hidden boxes left out, lowest first'
);
assert.deepEqual(list[1], { user: 'jbug', left: 0, top: 0, width: 0.3, height: 0.3, z: 2 });
assert.equal(list[0].width, 0.2);
assert(Math.abs(list[0].left - 0.973 * 0.8) < 1e-9 && Math.abs(list[0].top - 0.973 * 0.8) < 1e-9);
assert.deepEqual(boxes(null, null), []);

function fakeOBS() {
  const calls = [];
  const inputs = new Map([['Mic', {}]]);
  const items = { Recording: [] };
  const transforms = {};
  let next = 10;
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetSceneList',
              'GetVideoSettings',
              'CreateInput',
              'RemoveInput',
              'SetInputMute',
              'SetSceneItemTransform',
              'GetInputList',
              'GetSceneItemList',
              'GetSceneItemTransform'
            ]
          };
        case 'GetSceneList':
          return { scenes: [{ sceneName: 'Recording' }, { sceneName: 'Streaming' }] };
        case 'GetVideoSettings':
          return { baseWidth: 2560, baseHeight: 1440 };
        case 'CreateInput': {
          inputs.set(d.inputName, d);
          const id = next++;
          items[d.sceneName].push({ id, name: d.inputName });
          return { sceneItemId: id };
        }
        case 'RemoveInput':
          if (!inputs.delete(d.inputName)) throw Error('no input');
          return {};
        case 'SetInputMute':
          return {};
        case 'SetSceneItemTransform':
          transforms[d.sceneItemId] = d.sceneItemTransform;
          return {};
        case 'GetInputList':
          return { inputs: [...inputs.keys()].map(inputName => ({ inputName })) };
        case 'GetSceneItemList':
          return {
            sceneItems: items[d.sceneName].map(x => ({ sceneItemId: x.id, sourceName: x.name }))
          };
        case 'GetSceneItemTransform':
          return { sceneItemTransform: transforms[d.sceneItemId] || {} };
      }
      throw Error('unexpected ' + t);
    }
  };
  return { link, calls, inputs, items, transforms };
}

(async () => {
  const o = fakeOBS();
  const c = new OBSControls(o.link);
  const url = 'http://127.0.0.1:5123/' + 'a'.repeat(64);
  const r = await c.handle('rec-pov-add', {
    scene: 'Recording',
    boxes: [
      { user: 'jbug', name: 'JBug', url, left: 0.5, top: 0.25, width: 0.25, height: 0.25 },
      { user: 'eve', name: 'Eve', url: 'http://evil.test/x', left: 0, top: 0, width: 0.1, height: 0.1 }
    ]
  });
  assert.deepEqual(r.added, ['UC collab POV - JBug'], 'only the local link is used');
  const created = o.calls.find(([t]) => t === 'CreateInput')[1];
  assert.equal(created.sceneName, 'Recording');
  assert.equal(created.inputKind, 'ffmpeg_source');
  assert.equal(created.inputSettings.is_local_file, false);
  assert.equal(created.inputSettings.input, url);
  assert.equal(created.inputSettings.buffering_mb, 0, 'no network buffer: as little delay as possible');
  assert(
    o.calls.some(([t, d]) => t === 'SetInputMute' && d.inputMuted === true),
    'muted: video only'
  );
  const tr = o.calls.find(([t]) => t === 'SetSceneItemTransform')[1].sceneItemTransform;
  assert.deepEqual(
    [tr.positionX, tr.positionY, tr.boundsWidth, tr.boundsHeight, tr.boundsType, tr.alignment],
    [1280, 360, 640, 360, 'OBS_BOUNDS_SCALE_INNER', 5],
    'placed like the box, fitted inside it as the relay does'
  );
  await assert.rejects(
    c.handle('rec-pov-add', { scene: 'Nope', boxes: [] }),
    /recording scene is not in OBS/
  );
  // Moved and resized in OBS: removed afterwards, every one of ours and nothing else, saying where each was.
  const id = o.items.Recording[0].id;
  await o.link.request('SetSceneItemTransform', {
    sceneItemId: id,
    sceneItemTransform: {
      positionX: 2048,
      positionY: -144,
      boundsType: 'OBS_BOUNDS_SCALE_INNER',
      boundsWidth: 512,
      boundsHeight: 288
    }
  });
  o.inputs.set('UC collab POV - Old', {});
  const gone = await c.handle('rec-pov-remove', { scene: 'Recording' });
  assert.deepEqual(gone.removed.sort(), ['UC collab POV - JBug', 'UC collab POV - Old']);
  assert.deepEqual(gone.places, {
    'UC collab POV - JBug': { left: 0.8, top: -0.1, width: 0.2, height: 0.2 }
  });
  // Put back there next time, partly off the picture as it was.
  o.calls.length = 0;
  await c.handle('rec-pov-add', {
    scene: 'Recording',
    boxes: [{ name: 'JBug', url, ...gone.places['UC collab POV - JBug'] }]
  });
  const again = o.calls.find(([t]) => t === 'SetSceneItemTransform')[1].sceneItemTransform;
  assert.deepEqual(
    [again.positionX, again.positionY, again.boundsWidth, again.boundsHeight],
    [2048, -144, 512, 288]
  );
  await c.handle('rec-pov-remove');
  assert.deepEqual([...o.inputs.keys()], ['Mic']);
  console.log(
    "PASS Collaborators' POV boxes in recordings: placed like the layout, muted, local link only, all removed after."
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
