// Recording scene (1.2.0): with the Source Record plugin, Start Recording records a chosen scene on its own (or as
// well as the normal recording) through one "UniversalCollab recording" filter, switched between record modes
// Always and None. A missing plugin gives a clear message, Stop stops everything, and the recording state and
// readiness include the recording scene.
const assert = require('node:assert/strict'),
  { OBSControls, SCENE_FILTER, recording } = require('../DesktopSource/obs-controls.cjs');

function fakeOBS({ kinds = ['source_record_filter'], kindList = true } = {}) {
  const calls = [];
  const filters = new Map(); // scene -> { filterKind, filterEnabled, filterSettings }
  let recordActive = false;
  const err = (code, msg) => Object.assign(Error(msg), { obsCode: code });
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetSceneList',
              'GetRecordStatus',
              'StartRecord',
              'StopRecord',
              'GetRecordDirectory',
              'GetSourceFilter',
              'CreateSourceFilter',
              'SetSourceFilterSettings',
              'SetSourceFilterEnabled',
              'RemoveSourceFilter',
              ...(kindList ? ['GetSourceFilterKindList'] : [])
            ]
          };
        case 'GetSceneList':
          return {
            scenes: [{ sceneName: 'Stream' }, { sceneName: 'Recording' }],
            currentProgramSceneName: 'Stream'
          };
        case 'GetRecordStatus':
          return { outputActive: recordActive, outputDuration: recordActive ? 5000 : 0, outputPaused: false };
        case 'StartRecord':
          recordActive = true;
          return {};
        case 'StopRecord':
          recordActive = false;
          return {};
        case 'GetRecordDirectory':
          return { recordDirectory: 'D:\\Recordings' };
        case 'GetSourceFilterKindList':
          return { sourceFilterKinds: ['color_filter', ...kinds] };
        case 'GetSourceFilter': {
          const f = d.filterName === SCENE_FILTER && filters.get(d.sourceName);
          if (!f) throw err(600, 'No source filter was found by the name.');
          return { ...f, filterIndex: 0 };
        }
        case 'CreateSourceFilter':
          if (!kinds.includes(d.filterKind))
            throw err(607, 'Your specified filter kind is not supported by OBS.');
          filters.set(d.sourceName, {
            filterKind: d.filterKind,
            filterEnabled: true,
            filterSettings: d.filterSettings
          });
          return {};
        case 'SetSourceFilterSettings': {
          const f = filters.get(d.sourceName);
          f.filterSettings = d.overlay ? { ...f.filterSettings, ...d.filterSettings } : d.filterSettings;
          return {};
        }
        case 'RemoveSourceFilter':
          filters.delete(d.sourceName);
          return {};
        case 'SetSourceFilterEnabled':
          filters.get(d.sourceName).filterEnabled = d.filterEnabled;
          return {};
      }
      throw Error('unexpected ' + t);
    }
  };
  return { link, calls, filters, isRecording: () => recordActive };
}

(async () => {
  // What Record records.
  assert.deepEqual(recording({}), { scene: '', program: true, audio: 1, vertical: false });
  assert.deepEqual(recording({ recordScene: 'Recording', recordWhat: 'scene' }), {
    scene: 'Recording',
    program: false,
    audio: 1,
    vertical: false
  });
  assert.deepEqual(recording({ recordScene: 'Recording', recordWhat: 'both' }), {
    scene: 'Recording',
    program: true,
    audio: 1,
    vertical: false
  });
  assert.deepEqual(
    recording({ recordScene: '', recordWhat: 'scene' }),
    { scene: '', program: true, audio: 1, vertical: false },
    'no scene'
  );
  assert.deepEqual(recording({ recordScene: 'Recording', recordWhat: 'program' }), {
    scene: '',
    program: true,
    audio: 1,
    vertical: false
  });
  // The recording scene's sound: OBS audio Track 1 (what is streamed) unless chosen otherwise.
  assert.equal(recording({ recordAudio: 3 }).audio, 3);
  assert.equal(recording({ recordAudio: 0 }).audio, 0);
  assert.equal(recording({ recordAudio: 9 }).audio, 1, 'out of range');
  assert.equal(recording({ recordAudio: -1 }).audio, -1, 'all tracks, separate');
  assert.equal(recording({ recordAudio: -2 }).audio, 1, 'out of range');
  assert.equal(recording({ recordAudio: '2' }).audio, 1, 'not a number');

  // Recording scene only: the filter is made on the scene, records into OBS's recordings folder; OBS's own
  // recording does not start.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    const i = { recordScene: 'Recording', recordWhat: 'scene' };
    const r = await c.handle('record-start', i);
    const f = o.filters.get('Recording');
    assert.equal(f.filterKind, 'source_record_filter');
    assert.equal(f.filterSettings.record_mode, 1);
    assert.equal(f.filterSettings.path, 'D:\\Recordings');
    // Sound: OBS audio Track 1 (Desktop Audio and Mic/Aux from Settings → Audio are on it, as on the stream).
    assert.equal(f.filterSettings.different_audio, true);
    assert.equal(f.filterSettings.audio_track, 1);
    assert.equal(f.filterSettings.audio_source, '');
    assert.equal(f.filterEnabled, true);
    assert.equal(o.isRecording(), false, 'normal recording untouched');
    assert.equal(r.outputActive, true);
    assert.equal(r.programActive, false);
    assert.equal(r.scene.scene, 'Recording');
    assert(Number.isFinite(r.outputDuration));
    // The snapshot shows it as recording (status bar timer, Stream Deck key, Record button).
    const snap = await c.recordState(i);
    assert.equal(snap.outputActive, true);
    // Stop switches the filter back to None.
    const s = await c.handle('record-stop', i);
    assert.equal(f.filterSettings.record_mode, 0);
    assert.equal(s.outputActive, false);
    assert.equal(c.sceneRec, null);
    // Starting again reuses the same filter.
    o.filters.get('Recording').filterEnabled = false;
    await c.handle('record-start', i);
    assert.equal(o.calls.filter(([t]) => t === 'CreateSourceFilter').length, 1);
    assert.equal(f.filterEnabled, true, 'a disabled filter is switched on');
    assert.equal(f.filterSettings.record_mode, 1);
  }

  // The game in file names: the recording scene's Source Record name, and OBS's own name format with the game after
  // the user's own format (kept as the base, put back when there is no game). Characters a file name cannot take go.
  {
    const o = fakeOBS();
    let format = '%CCYY-%MM-%DD %hh-%mm-%ss stream';
    const sets = [];
    const orig = o.link.request;
    o.link.request = async (t, d = {}) => {
      if (t === 'GetVersion') {
        const v = await orig(t, d);
        return {
          ...v,
          availableRequests: [...v.availableRequests, 'GetProfileParameter', 'SetProfileParameter']
        };
      }
      if (t === 'GetProfileParameter')
        return { parameterValue: d.parameterName === 'FilenameFormatting' ? format : null };
      if (t === 'SetProfileParameter') {
        sets.push(d.parameterValue);
        format = d.parameterValue;
        return {};
      }
      return orig(t, d);
    };
    const c = new OBSControls(o.link);
    const both = { recordScene: 'Recording', recordWhat: 'both', recordGame: 'Half-Life 2: Episode Two' };
    await c.handle('record-start', both);
    assert.equal(
      o.filters.get('Recording').filterSettings.filename_formatting,
      '%CCYY-%MM-%DD %hh-%mm-%ss Half-Life 2 Episode Two Recording scene'
    );
    assert.equal(format, '%CCYY-%MM-%DD %hh-%mm-%ss stream Half-Life 2 Episode Two', 'the user format kept');
    await c.handle('record-stop', both);
    // Another game: replaces the game, not added twice.
    await c.handle('record-start', { ...both, recordGame: 'Monster Hunter Wilds' });
    assert.equal(format, '%CCYY-%MM-%DD %hh-%mm-%ss stream Monster Hunter Wilds');
    await c.handle('record-stop', both);
    // No game (or the option off): back to the user's own format; the scene named by date.
    await c.handle('record-start', { ...both, recordGame: '' });
    assert.equal(format, '%CCYY-%MM-%DD %hh-%mm-%ss stream');
    assert.equal(
      o.filters.get('Recording').filterSettings.filename_formatting,
      '%CCYY-%MM-%DD %hh-%mm-%ss Recording scene'
    );
    await c.handle('record-stop', both);
    // The user changed the format in OBS meanwhile: that becomes the base.
    format = '%CCYY-%MM-%DD Wolf';
    await c.handle('record-start', { ...both, recordGame: 'Doom' });
    assert.equal(format, '%CCYY-%MM-%DD Wolf Doom');
    await c.handle('record-stop', both);
    // Recording scene only: OBS's own format is not touched.
    const n = sets.length;
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordGame: 'Doom' });
    assert.equal(sets.length, n);
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'scene' });
    // A name OBS will not take never stops the recording.
    o.link.request = async (t, d = {}) =>
      t === 'SetProfileParameter' ? Promise.reject(Error('no')) : orig(t, d);
    const c2 = new OBSControls(o.link);
    await c2.handle('record-start', { recordGame: 'Doom' });
    assert.equal(o.isRecording(), true);
    await c2.handle('record-stop', {});
  }

  // Both: two files, one stop ends both.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    const i = { recordScene: 'Recording', recordWhat: 'both' };
    await c.handle('record-start', i);
    assert.equal(o.isRecording(), true);
    assert.equal(o.filters.get('Recording').filterSettings.record_mode, 1);
    const r = await c.recordState(i);
    assert.equal(r.programActive, true);
    assert.equal(r.outputDuration, 5000, 'timer follows the OBS recording');
    await c.handle('record-stop', i);
    assert.equal(o.isRecording(), false);
    assert.equal(o.filters.get('Recording').filterSettings.record_mode, 0);
  }

  // Normal recording: no filter is touched. A recording scene left running from before is still stopped.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    await c.handle('record-start', {});
    assert.equal(o.isRecording(), true);
    assert(!o.calls.some(([t]) => t === 'CreateSourceFilter'));
    await c.handle('record-stop', {});
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene' });
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'program' });
    assert.equal(o.filters.get('Recording').filterSettings.record_mode, 0, 'the old recording scene stopped');
  }

  // Source Record missing: a clear message, nothing recording.
  for (const kindList of [true, false]) {
    const o = fakeOBS({ kinds: [], kindList });
    const c = new OBSControls(o.link);
    await assert.rejects(
      c.handle('record-start', { recordScene: 'Recording', recordWhat: 'both' }),
      /Source Record plugin is not installed/
    );
    assert.equal(o.isRecording(), false);
    const info = await c.handle('scene-record-info', { recordScene: 'Recording' });
    assert.equal(info.installed, kindList ? false : null);
  }

  // A scene that is not in OBS.
  {
    const c = new OBSControls(fakeOBS().link);
    await assert.rejects(
      c.handle('record-start', { recordScene: 'Gone', recordWhat: 'scene' }),
      /no scene called "Gone"/
    );
  }

  // A filter of another kind with the same name is left alone.
  {
    const o = fakeOBS();
    o.filters.set('Recording', { filterKind: 'color_filter', filterEnabled: true, filterSettings: {} });
    const c = new OBSControls(o.link);
    await assert.rejects(
      c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene' }),
      /not a Source Record filter/
    );
    assert.deepEqual(o.filters.get('Recording').filterSettings, {});
  }

  // Another track, or only the scene's own sources; an older filter (made without sound settings) gets them.
  {
    const o = fakeOBS();
    o.filters.set('Recording', {
      filterKind: 'source_record_filter',
      filterEnabled: true,
      filterSettings: { record_mode: 0 }
    });
    const c = new OBSControls(o.link);
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: 3 });
    assert.equal(o.filters.get('Recording').filterSettings.audio_track, 3);
    assert.equal(o.filters.get('Recording').filterSettings.different_audio, true);
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'scene' });
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: 0 });
    assert.equal(o.filters.get('Recording').filterSettings.different_audio, false);
    // All six tracks, each kept separate in the file (Source Record's "All"), started from UniversalCollab.
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'scene' });
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: -1 });
    assert.equal(o.filters.get('Recording').filterSettings.different_audio, true);
    assert.equal(o.filters.get('Recording').filterSettings.audio_track, -1);
    assert.equal(o.filters.get('Recording').filterSettings.record_mode, 1);
  }

  // Source Record bug safeguard: for "All tracks" (-1) and "only the scene's sources" (0) the filter is made afresh
  // before recording (keeping its other settings); a recording filter is never replaced, nor are other choices.
  {
    const { rebuildFilter } = require('../DesktopSource/obs-controls.cjs');
    assert.equal(rebuildFilter({ different_audio: true, audio_track: 1, record_mode: 0 }, -1), true);
    assert.equal(rebuildFilter({ different_audio: false, record_mode: 0 }, 2), true, 'from "scene only"');
    assert.equal(rebuildFilter({ different_audio: true, audio_track: 1, record_mode: 0 }, 3), false);
    assert.equal(
      rebuildFilter({ different_audio: true, audio_track: -1, record_mode: 1 }, -1),
      false,
      'recording now'
    );
    const o = fakeOBS();
    o.filters.set('Recording', {
      filterKind: 'source_record_filter',
      filterEnabled: true,
      filterSettings: { record_mode: 0, different_audio: false, rec_format: 'mkv', encoder: 'jim_nvenc' }
    });
    const c = new OBSControls(o.link);
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: -1 });
    assert.equal(o.calls.filter(([t]) => t === 'RemoveSourceFilter').length, 1);
    const f = o.filters.get('Recording').filterSettings;
    assert.deepEqual(
      [f.audio_track, f.different_audio, f.rec_format, f.encoder, f.record_mode],
      [-1, true, 'mkv', 'jim_nvenc', 1]
    );
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'scene' });
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: 2 });
    await c.handle('record-stop', { recordScene: 'Recording', recordWhat: 'scene' });
    await c.handle('record-start', { recordScene: 'Recording', recordWhat: 'scene', recordAudio: 3 });
    assert.equal(
      o.calls.filter(([t]) => t === 'RemoveSourceFilter').length,
      2,
      'from All to Track 2 once; Track 2 to 3 not'
    );
  }

  // Readiness and the settings info.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    const info = await c.handle('scene-record-info', { recordScene: 'Recording' });
    assert.equal(info.installed, true);
    assert.equal(info.active, false);
    assert.match(info.page, /^https:\/\/obsproject\.com\//);
    o.link.request = (orig => async (t, d) =>
      t === 'GetProfileParameter' ||
      t === 'GetVideoSettings' ||
      t === 'GetStreamStatus' ||
      t === 'GetReplayBufferStatus'
        ? {}
        : orig(t, d))(o.link.request);
    const rd = await c.readiness({ recordScene: 'Recording', recordWhat: 'scene' });
    assert.deepEqual(rd.sceneRecord, {
      scene: 'Recording',
      exists: true,
      installed: true,
      program: false,
      divisor: 1
    });
    assert.equal((await c.readiness({})).sceneRecord, null);
  }

  // readiness.js turns that into checks.
  const { evaluate } = require('../DesktopSource/readiness.js');
  const base = { relay: { connected: true }, obs: { connected: true, readiness: { encoder: 'x264' } } };
  const texts = sr =>
    evaluate({ ...base, obs: { connected: true, readiness: { encoder: 'x264', sceneRecord: sr } } });
  assert(
    texts({ scene: 'R', exists: false, installed: true }).some(
      i => i.level === 'warn' && /not in OBS/.test(i.text)
    )
  );
  assert(
    texts({ scene: 'R', exists: true, installed: false }).some(
      i => i.level === 'warn' && /Source Record/.test(i.text)
    )
  );
  assert(
    texts({ scene: 'R', exists: true, installed: true, program: true }).some(
      i => i.level === 'ok' && /"R" and what is on stream/.test(i.text)
    )
  );
  assert(!evaluate(base).some(i => /recording scene/i.test(i.text)));

  // A recording OBS starts by itself: Source Record keeps "Always" in OBS's saved scenes, so a filter left recording
  // (OBS closed or crashed mid-recording) records as soon as OBS opens. Stop switches the filter off as well, and on
  // connecting UniversalCollab stops a recording it did not start, but carries on one it did start.
  {
    const o = fakeOBS();
    let mark = null;
    const c = new OBSControls(o.link);
    c.marker = { get: () => mark, set: v => (mark = v) };
    const i = { recordScene: 'Recording', recordWhat: 'scene' };
    await c.handle('record-start', i);
    assert.equal(mark.scene, 'Recording', 'remembered as started here');
    await c.handle('record-stop', i);
    const f = o.filters.get('Recording');
    assert.deepEqual([f.filterSettings.record_mode, f.filterEnabled], [0, false], 'stopped and switched off');
    assert.equal(mark, null);
    // OBS opens with the filter left on "Always" (nothing started here): stopped.
    f.filterSettings.record_mode = 1;
    f.filterEnabled = true;
    const c2 = new OBSControls(o.link);
    c2.marker = { get: () => mark, set: v => (mark = v) };
    assert.deepEqual(await c2.handle('scene-rec-leftovers', {}), { stopped: ['Recording'], adopted: '' });
    assert.deepEqual([f.filterSettings.record_mode, f.filterEnabled], [0, false]);
    assert.equal((await c2.recordState(i)).outputActive, false);
    // Started here, then OBS (or UniversalCollab) restarted: carries on, timed from when it started.
    await c2.handle('record-start', i);
    const since = mark.since - 60000;
    mark = { scene: 'Recording', since };
    const c3 = new OBSControls(o.link);
    c3.marker = { get: () => mark, set: v => (mark = v) };
    assert.deepEqual(await c3.handle('scene-rec-leftovers', {}), { stopped: [], adopted: 'Recording' });
    const st = await c3.recordState(i);
    assert.equal(st.outputActive, true);
    assert(st.outputDuration >= 60000, 'counted from the original start');
    // Remembered, but OBS is not recording it: forgotten, nothing stopped.
    await c3.handle('record-stop', i);
    mark = { scene: 'Recording', since: Date.now() };
    assert.deepEqual(await c3.handle('scene-rec-leftovers', {}), { stopped: [], adopted: '' });
    assert.equal(mark, null);
    // Not a Source Record filter, or switched off: left alone.
    f.filterSettings.record_mode = 1;
    f.filterEnabled = false;
    assert.deepEqual(await c3.handle('scene-rec-leftovers', {}), { stopped: [], adopted: '' });
  }

  console.log(
    'PASS recording scene: Source Record filter start/stop, both, missing plugin, readiness, leftovers stopped.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
