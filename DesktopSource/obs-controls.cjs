'use strict';
const sources = require('./obs-sources.cjs');
const fs = require('node:fs');
const name = v => {
  if (typeof v !== 'string' || !v.trim() || v.length > 512) throw Error('Choose a valid OBS name.');
  return v;
};
const num = (v, min, max) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw Error('OBS value is outside its allowed range.');
  return v;
};
const bool = v => {
  if (typeof v !== 'boolean') throw Error('Invalid checkbox value.');
  return v;
};
// Clip needs OBS's replay buffer, which is switched on per OBS profile. OBS applies the change when nothing is
// streaming or recording.
const REPLAY_OFF =
  "OBS's replay buffer is switched off in this OBS profile. Stop streaming and recording, then in OBS: Settings → Output → Replay Buffer → tick Enable Replay Buffer → OK. Press Clip again after that.";
// Video capture sources: capture cards and webcams (Windows, macOS, Linux, Blackmagic, Elgato's own).
const CAPTURE_KINDS = /^(dshow_input|av_capture_input|macos-avcapture|v4l2_input|decklink-input|elgato)/;
// Recording scene (1.2.0): with the Source Record plugin (exeldro, obsproject.com) a scene can be recorded on its
// own while another scene is streamed. UniversalCollab puts one Source Record filter, "UniversalCollab recording",
// on the chosen scene and starts or stops it by switching its record mode between Always and None (the same thing
// the plugin's own record_start / record_stop do). The file goes to OBS's recordings folder.
// POV feed (povSetup): the filter's name, and the bitrate in kb/s at 30 and 60 fps for each height.
const POV_FILTER = 'UniversalCollab POV feed';
// Collaborators' POV boxes in a recording-scene recording (recPovAdd): their Media Sources start with this.
const REC_POV = 'UC collab POV - ';
const POV_SIZES = { 540: [1500, 2500], 720: [2500, 4000], 1080: [4500, 6000] };
const SCENE_FILTER = 'UniversalCollab recording',
  SOURCE_RECORD = 'source_record_filter',
  SOURCE_RECORD_PAGE = 'https://obsproject.com/forum/resources/source-record.1285/';
const SOURCE_RECORD_MISSING =
  'The Source Record plugin is not installed in OBS, so the recording scene cannot be recorded. Install it (Settings → OBS → Recording scene → Get Source Record), restart OBS, then try again.';
const RECORD_WHAT = ['program', 'scene', 'both'];
// OBS scene editor (obs-editor.js): the transform fields it may change, checked before they go to OBS.
const BOUNDS = [
  'OBS_BOUNDS_NONE',
  'OBS_BOUNDS_STRETCH',
  'OBS_BOUNDS_SCALE_INNER',
  'OBS_BOUNDS_SCALE_OUTER',
  'OBS_BOUNDS_SCALE_TO_WIDTH',
  'OBS_BOUNDS_SCALE_TO_HEIGHT',
  'OBS_BOUNDS_MAX_ONLY'
];
const ALIGN = new Set([0, 1, 2, 4, 5, 6, 8, 9, 10]);
function itemTransform(t) {
  if (!t || typeof t !== 'object') throw Error('Invalid source position.');
  const out = {};
  const n = (k, min, max) => {
    if (t[k] === undefined) return;
    if (typeof t[k] !== 'number' || !Number.isFinite(t[k]) || t[k] < min || t[k] > max)
      throw Error('OBS value is outside its allowed range.');
    out[k] = t[k];
  };
  n('positionX', -100000, 100000);
  n('positionY', -100000, 100000);
  n('rotation', -360, 360);
  for (const k of ['scaleX', 'scaleY']) {
    n(k, -1000, 1000);
    if (k in out && Math.abs(out[k]) < 0.0001) throw Error('A source cannot be made that small.');
  }
  for (const k of ['cropLeft', 'cropRight', 'cropTop', 'cropBottom']) {
    n(k, 0, 16384);
    if (k in out) out[k] = Math.round(out[k]);
  }
  n('boundsWidth', 1, 100000);
  n('boundsHeight', 1, 100000);
  for (const k of ['alignment', 'boundsAlignment'])
    if (t[k] !== undefined) {
      if (!ALIGN.has(t[k])) throw Error('Invalid alignment.');
      out[k] = t[k];
    }
  if (t.boundsType !== undefined) {
    if (!BOUNDS.includes(t.boundsType)) throw Error('Invalid bounding box.');
    out.boundsType = t.boundsType;
  }
  if (!Object.keys(out).length) throw Error('Nothing to change.');
  return out;
}
// A game name as it goes into a file name: no characters Windows or OBS's name format (%) cannot take, at most 60.
function recordingGame(v) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\\/:*?"<>|%\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 60)
    .trim();
}
// What Record records: the normal OBS recording (what's on stream), the recording scene, or both. `audio` is the
// recording scene's sound: an OBS audio track (1–6; Track 1 is what is streamed by default), or 0 for only the sound
// of the sources inside the scene. Source Record's own default is the latter, which leaves out OBS's global
// Desktop Audio and Mic/Aux (Settings → Audio), so recordings were silent for most setups.
function recording(i) {
  const scene = typeof i?.recordScene === 'string' && i.recordScene.length <= 512 ? i.recordScene : '';
  const what = scene && RECORD_WHAT.includes(i?.recordWhat) ? i.recordWhat : 'program';
  const audio =
    // 1–6: that OBS audio track; 0: only the scene's own sources; -1: all six tracks, each kept separate in the file
    // (Source Record's "All"), for editing.
    Number.isInteger(i?.recordAudio) && i.recordAudio >= -1 && i.recordAudio <= 6 ? i.recordAudio : 1;
  return {
    scene: what === 'program' ? '' : scene,
    program: what !== 'scene',
    audio,
    vertical: i?.recordVertical === true
  };
}
// Vertical (9:16) recording with the Aitum Vertical plugin (obs-vertical-canvas): its own 9:16 canvas and scenes in
// OBS, recorded at the same time as the normal recording. Controlled through obs-websocket vendor requests.
const VERTICAL = 'aitum-vertical-canvas';
const VERTICAL_PAGE = 'https://obsproject.com/forum/resources/aitum-vertical.1715/';
// Should the recording-scene filter be made afresh (see sceneStart)? Only while it is not recording, and only for the
// choices Source Record does not switch to or from correctly: "only the scene's sources" (0) and "All tracks" (-1).
function rebuildFilter(current = {}, audio) {
  if (Number(current.record_mode) && Number(current.record_mode) !== 0) return false;
  const now = current.different_audio ? (Number.isInteger(current.audio_track) ? current.audio_track : 1) : 0;
  return audio <= 0 || now <= 0;
}
class OBSControls {
  constructor(link) {
    this.link = link;
    this.available = null;
    this.ownVirtualCam = false;
    // The recording scene being recorded: { scene, since }.
    this.sceneRec = null;
    // Which recording-scene recording UniversalCollab started, kept outside OBS (main.cjs saves it in a file), so a
    // recording OBS started by itself can be told apart (see sceneLeftovers).
    this.marker = { get: () => null, set: () => {} };
    // The vertical recording UniversalCollab started: { since }.
    this.verticalRec = null;
  }
  // ---- Aitum Vertical ----
  async vertical(requestType, requestData = {}) {
    if (this.available && !this.available.has('CallVendorRequest'))
      throw Error('This OBS cannot control plugins (OBS 28 or newer can).');
    const r = await this.call('CallVendorRequest', { vendorName: VERTICAL, requestType, requestData });
    return r?.responseData || {};
  }
  // { installed, version, canvas, recording }: installed false when OBS does not have the plugin; canvas false when
  // the plugin has no vertical canvas yet (its Vertical dock was never set up).
  async verticalStatus() {
    let version = '';
    try {
      version = (await this.vertical('version')).version || '';
    } catch {
      return { installed: false, version: '', canvas: false, recording: false };
    }
    const st = await this.vertical('status').catch(() => ({}));
    return {
      installed: true,
      version,
      canvas: st.success === true,
      recording: st.recording === true,
      paused: false
    };
  }
  // Starts the vertical recording with the normal one. Never stops the normal recording: a problem is reported.
  async verticalStart({ wait = 3000, step = 250 } = {}) {
    const st = await this.verticalStatus();
    if (!st.installed)
      return {
        active: false,
        error: 'Aitum Vertical is not installed in OBS, so no vertical recording was made.'
      };
    if (!st.canvas)
      return {
        active: false,
        error: 'Aitum Vertical has no vertical canvas yet. In OBS, open its Vertical dock once and set it up.'
      };
    if (!st.recording) {
      await this.vertical('start_recording');
      const until = Date.now() + wait;
      let now = st;
      while (!now.recording && Date.now() < until) {
        await new Promise(r => setTimeout(r, step));
        now = await this.verticalStatus();
      }
      if (!now.recording)
        return {
          active: false,
          error:
            'The vertical recording did not start. In OBS: Vertical dock → gear → Recording, check its folder and encoder.'
        };
    }
    this.verticalRec = { since: Date.now() };
    return { active: true };
  }
  async verticalStop() {
    const was = this.verticalRec;
    this.verticalRec = null;
    const st = await this.verticalStatus().catch(() => null);
    if (st?.recording) await this.vertical('stop_recording');
    return { stopped: !!(st?.recording || was) };
  }
  async call(type, data = {}) {
    if (this.available && !this.available.has(type))
      throw Error('This OBS version does not support ' + type + '.');
    return this.link.request(type, data);
  }
  async init() {
    const v = await this.link.request('GetVersion');
    this.available = new Set(v.availableRequests || []);
    return { connected: true, version: v.obsVersion, available: [...this.available] };
  }
  async quiet() {
    let resume = false;
    if (this.ownVirtualCam && this.available?.has('StopVirtualCam')) {
      try {
        if ((await this.call('GetVirtualCamStatus')).outputActive) {
          await this.call('StopVirtualCam');
          resume = true;
        }
      } catch {}
      this.ownVirtualCam = false;
    }
    try {
      for (const t of ['GetStreamStatus', 'GetRecordStatus', 'GetReplayBufferStatus', 'GetVirtualCamStatus'])
        if (this.available?.has(t) && (await this.call(t)).outputActive)
          throw Error(
            'Stop streaming, recording, replay buffer and virtual camera before changing video settings.'
          );
    } catch (e) {
      if (resume) await this.virtualCam(true).catch(() => {});
      throw e;
    }
    return resume;
  }
  async virtualCam(enabled) {
    if (!this.available?.has('GetVirtualCamStatus') || !this.available.has('StartVirtualCam'))
      throw Error('This OBS version has no virtual camera (OBS 28 or newer needed).');
    const active = !!(await this.call('GetVirtualCamStatus')).outputActive;
    if (enabled) {
      if (!active) {
        try {
          await this.call('StartVirtualCam');
        } catch {
          throw Error(
            'OBS could not start its virtual camera. In OBS, check Tools → Virtual Camera / Start Virtual Camera works.'
          );
        }
        this.ownVirtualCam = true;
      }
      return { active: true, startedByApp: this.ownVirtualCam };
    }
    if (this.ownVirtualCam && active) await this.call('StopVirtualCam').catch(() => {});
    this.ownVirtualCam = false;
    return { active: false };
  }
  // Clips use OBS's replay buffer: OBS keeps the last few seconds in memory and saves them as a file
  // in its recording folder on the OBS computer when asked.
  async replayStatus() {
    if (!this.available?.has('GetReplayBufferStatus') || !this.available.has('SaveReplayBuffer'))
      return { supported: false };
    // OBS refuses GetReplayBufferStatus when the replay buffer is turned off in the current profile.
    let active;
    try {
      active = !!(await this.call('GetReplayBufferStatus')).outputActive;
    } catch {
      return { supported: true, enabled: false, active: false };
    }
    let seconds = null;
    if (this.available.has('GetProfileParameter'))
      try {
        const mode = (
          await this.call('GetProfileParameter', { parameterCategory: 'Output', parameterName: 'Mode' })
        ).parameterValue;
        const r = await this.call('GetProfileParameter', {
          parameterCategory: mode === 'Advanced' ? 'AdvOut' : 'SimpleOutput',
          parameterName: 'RecRBTime'
        });
        seconds = Number(r.parameterValue ?? r.defaultParameterValue) || null;
      } catch {}
    return { supported: true, active, seconds };
  }
  async replayStart() {
    const s = await this.replayStatus();
    if (!s.supported) throw Error('This OBS version has no replay buffer, so it cannot save clips.');
    if (s.active) return s;
    try {
      await this.call('StartReplayBuffer');
    } catch {
      throw Error(REPLAY_OFF);
    }
    return { ...s, active: true, started: true };
  }
  async lastReplay() {
    if (!this.available?.has('GetLastReplayBufferReplay')) return '';
    try {
      return (await this.call('GetLastReplayBufferReplay')).savedReplayPath || '';
    } catch {
      return '';
    }
  }
  async clip() {
    const s = await this.replayStatus();
    // A buffer that has only just started holds nothing yet, so the first press starts it.
    if (s.enabled === false) throw Error(REPLAY_OFF);
    if (!s.active) return this.replayStart();
    const before = await this.lastReplay();
    const asked = Date.now();
    await this.call('SaveReplayBuffer');
    // OBS writes the file in the background and then reports its path: in its ReplayBufferSaved event, and in
    // GetLastReplayBufferReplay. Long clips on a busy or slow drive can take a while, so wait up to 30 seconds.
    const found = path => {
      this.clips = [path, ...(this.clips || []).filter(p => p !== path)].slice(0, 50);
      try {
        this.onClip?.(path); // the clips library (clips-library.cjs)
      } catch {}
      return { ...s, saved: true, path };
    };
    for (let i = 0; i < 120; i++) {
      await new Promise(r => setTimeout(r, 250));
      const ev = this.link.lastReplaySaved;
      if (ev?.path && ev.at >= asked) return found(ev.path);
      if (i % 4 === 3 && this.available.has('GetLastReplayBufferReplay')) {
        const now = await this.lastReplay();
        if (now && now !== before) return found(now);
      }
    }
    return { ...s, saved: true, path: '' };
  }
  // Source Record installed in this OBS: true, false, or null when this OBS cannot say (obs-websocket before 5.4).
  async sourceRecordInstalled() {
    if (!this.available.has('GetSourceFilterKindList')) return null;
    try {
      return (await this.call('GetSourceFilterKindList')).sourceFilterKinds.includes(SOURCE_RECORD);
    } catch {
      return null;
    }
  }
  async sceneFilter(scene) {
    try {
      return await this.link.request('GetSourceFilter', { sourceName: scene, filterName: SCENE_FILTER });
    } catch (e) {
      if (e.obsCode === 600) return null;
      throw e;
    }
  }
  // Is the recording scene recording? { scene, active, since }.
  async sceneStatus(scene) {
    if (!scene) return null;
    let f = null;
    try {
      f = await this.sceneFilter(scene);
    } catch {}
    const active = !!(
      f &&
      f.filterKind === SOURCE_RECORD &&
      f.filterEnabled &&
      f.filterSettings?.record_mode === 1
    );
    if (!active && this.sceneRec?.scene === scene) this.sceneRec = null;
    // Started outside this run of the app (or before a restart): count from when it was first seen.
    if (active && this.sceneRec?.scene !== scene) this.sceneRec = { scene, since: Date.now() };
    return { scene, active, since: active ? this.sceneRec.since : 0 };
  }
  async sceneStart(scene, audio = 1, game = '') {
    const { scenes } = await this.call('GetSceneList');
    if (!scenes.some(s => s.sceneName === scene))
      throw Error(
        'OBS has no scene called "' + scene + '". Choose the recording scene again in Settings → OBS.'
      );
    if ((await this.sourceRecordInstalled()) === false) throw Error(SOURCE_RECORD_MISSING);
    const directory = this.available.has('GetRecordDirectory')
      ? (await this.call('GetRecordDirectory')).recordDirectory
      : '';
    const filterSettings = {
      record_mode: 1,
      filename_formatting: '%CCYY-%MM-%DD %hh-%mm-%ss' + (game ? ' ' + game : '') + ' Recording scene',
      ...(audio
        ? { different_audio: true, audio_track: audio, audio_source: '' }
        : { different_audio: false }),
      ...(directory ? { path: directory } : {})
    };
    const f = await this.sceneFilter(scene);
    if (f && f.filterKind !== SOURCE_RECORD)
      throw Error('The filter "' + SCENE_FILTER + '" on "' + scene + '" is not a Source Record filter.');
    if (!f)
      try {
        await this.call('CreateSourceFilter', {
          sourceName: scene,
          filterName: SCENE_FILTER,
          filterKind: SOURCE_RECORD,
          filterSettings
        });
      } catch (e) {
        if (e.obsCode === 607) throw Error(SOURCE_RECORD_MISSING);
        throw e;
      }
    else if (rebuildFilter(f.filterSettings, audio) && this.available.has('RemoveSourceFilter'))
      // Source Record 0.4.x only rebuilds its sound when a recording starts, and does not switch between "only the
      // scene's sources" (0) and "All tracks" (-1) correctly: Tracks 2–6 then stay silent (or 0 records every OBS
      // track) until OBS restarts. A new filter always starts right, so for those two choices it is made afresh,
      // keeping the filter's other settings (format, encoder, …).
      await this.call('RemoveSourceFilter', { sourceName: scene, filterName: SCENE_FILTER }).then(() =>
        this.call('CreateSourceFilter', {
          sourceName: scene,
          filterName: SCENE_FILTER,
          filterKind: SOURCE_RECORD,
          filterSettings: { ...(f.filterSettings || {}), ...filterSettings }
        })
      );
    else
      await this.call('SetSourceFilterSettings', {
        sourceName: scene,
        filterName: SCENE_FILTER,
        filterSettings,
        overlay: true
      });
    await this.call('SetSourceFilterEnabled', {
      sourceName: scene,
      filterName: SCENE_FILTER,
      filterEnabled: true
    });
    this.sceneRec = { scene, since: Date.now() };
    this.marker.set({ scene, since: this.sceneRec.since });
    await this.transcriptStart(directory, this.sceneRec.since).catch(() => {});
  }
  // Captions transcript for the recording scene (caption-transcript.cjs): LocalVocal writes one only for OBS's own
  // recording. Only with "Save a transcript" ticked, and when the recordings folder is on this PC.
  async transcriptStart(directory, since) {
    if (this.transcript || !directory || !fs.existsSync(directory)) return;
    this.captions ||= new (require('./captions.cjs').Captions)((t, d) => this.call(t, d));
    if (!(await this.captions.transcriptWanted())) return;
    const { Transcript } = require('./caption-transcript.cjs');
    this.transcript = new Transcript({
      read: () => this.captions.currentText(),
      dir: directory,
      since
    }).start();
  }
  async transcriptStop() {
    const t = this.transcript;
    this.transcript = null;
    return t ? t.stop().catch(() => ({ file: '', cues: 0 })) : null;
  }
  // Stopping also switches the filter off: Source Record keeps its record mode in OBS's saved scenes, and a filter
  // left on "Always" (OBS closed or crashed while recording) starts recording by itself the next time OBS opens. A
  // switched-off filter never records (sceneStart switches it on again).
  async sceneStop(scene) {
    if (!scene || !(await this.sceneFilter(scene))) return;
    await this.call('SetSourceFilterSettings', {
      sourceName: scene,
      filterName: SCENE_FILTER,
      filterSettings: { record_mode: 0 },
      overlay: true
    });
    await this.call('SetSourceFilterEnabled', {
      sourceName: scene,
      filterName: SCENE_FILTER,
      filterEnabled: false
    });
    if (this.sceneRec?.scene === scene) {
      this.sceneRec = null;
      await this.transcriptStop();
    }
    if (this.marker.get()?.scene === scene) this.marker.set(null);
  }
  // When OBS connects: a recording-scene recording UniversalCollab did not start (OBS started it by itself from a
  // filter left on "Always") is stopped. One UniversalCollab did start (it or OBS restarted while recording) carries
  // on and is shown. { stopped: [scenes], adopted: scene | '' }.
  // ---- POV feed (1.2.0) ----
  // A second, lighter stream of one OBS scene (usually the game without on-screen extras such as a VTuber model),
  // sent to the relay at the same address with "/pov" after the key while OBS streams. The relay shows it in other
  // people's POV boxes instead of this person's main feed. Made with a Source Record filter on that scene ("Stream
  // while streaming"), scaled to the chosen size and frame rate, with the same encoder as the stream.
  async povScenes() {
    const { scenes } = await this.call('GetSceneList');
    const found = [];
    for (const { sceneName } of scenes) {
      const f = await this.call('GetSourceFilter', { sourceName: sceneName, filterName: POV_FILTER }).catch(
        () => null
      );
      if (f?.filterKind === SOURCE_RECORD) found.push({ scene: sceneName, filter: f });
    }
    return { scenes: scenes.map(s => s.sceneName), found };
  }
  async povStatus() {
    const installed = await this.sourceRecordInstalled();
    const { scenes, found } = await this.povScenes();
    const f = found[0];
    const s = f?.filter.filterSettings || {};
    const video = f ? await this.call('GetVideoSettings').catch(() => null) : null;
    const base = video ? video.fpsNumerator / (video.fpsDenominator || 1) : 0;
    return {
      fps: base ? Math.round(base / (Number(s.frame_rate_divisor) || 1)) : 0,
      installed,
      scenes,
      on: !!(f && f.filter.filterEnabled && [1, 2].includes(Number(s.stream_mode))),
      // Collaborators may preview it before going live: sent whenever OBS runs ("Always"), not only while streaming.
      preview: !!(f && Number(s.stream_mode) === 1),
      scene: f?.scene || '',
      width: Number(s.width) || 0,
      height: Number(s.height) || 0,
      divisor: Number(s.frame_rate_divisor) || 1,
      bitrate: Number(s.bitrate) || 0
    };
  }
  async povSetup(i = {}) {
    const scene = typeof i.scene === 'string' ? i.scene : '';
    const height = POV_SIZES[i.height] ? Number(i.height) : 720;
    const fps = Number(i.fps) === 60 ? 60 : 30;
    if (typeof i.server !== 'string' || !/^rtmps?:\/\//.test(i.server) || typeof i.key !== 'string' || !i.key)
      throw Error('Connect to the relay first.');
    if ((await this.sourceRecordInstalled()) === false) throw Error(SOURCE_RECORD_MISSING);
    const { scenes, found } = await this.povScenes();
    if (!scenes.includes(scene)) throw Error('Choose the OBS scene for your POV feed.');
    const video = await this.call('GetVideoSettings');
    const base = video.fpsNumerator / (video.fpsDenominator || 1) || 60;
    const even = n => Math.max(2, Math.round(n / 2) * 2);
    const width = even((height * (video.baseWidth || 1920)) / (video.baseHeight || 1080));
    const param = async (parameterCategory, parameterName) =>
      (await this.call('GetProfileParameter', { parameterCategory, parameterName }).catch(() => ({})))
        .parameterValue || '';
    const advanced = (await param('Output', 'Mode')) === 'Advanced';
    let encoder = advanced ? await param('AdvOut', 'Encoder') : await param('SimpleOutput', 'StreamEncoder');
    // The relay needs H.264; Source Record takes OBS's encoder names and the Simple mode short names alike.
    if (!encoder || /hevc|h265|av1/i.test(encoder)) encoder = /nvenc/i.test(encoder) ? 'nvenc' : 'x264';
    const settings = {
      record_mode: 0,
      stream_mode: i.preview === true ? 1 : 2,
      server: i.server,
      key: i.key + '/pov',
      encoder,
      rate_control: 'CBR',
      bitrate: POV_SIZES[height][fps === 60 ? 1 : 0],
      // A keyframe every second: POV boxes and previews start (and recover) sooner.
      keyint_sec: 1,
      scale: true,
      width,
      height,
      scale_type: 2,
      frame_rate_divisor: Math.max(1, Math.round(base / fps)),
      different_audio: false
    };
    // One POV feed: a filter left on another scene is taken off it.
    for (const f of found)
      if (f.scene !== scene)
        await this.call('RemoveSourceFilter', { sourceName: f.scene, filterName: POV_FILTER }).catch(
          () => {}
        );
    if (found.some(f => f.scene === scene))
      await this.call('SetSourceFilterSettings', {
        sourceName: scene,
        filterName: POV_FILTER,
        filterSettings: settings,
        overlay: true
      });
    else
      try {
        await this.call('CreateSourceFilter', {
          sourceName: scene,
          filterName: POV_FILTER,
          filterKind: SOURCE_RECORD,
          filterSettings: settings
        });
      } catch (e) {
        if (e.obsCode === 607) throw Error(SOURCE_RECORD_MISSING);
        throw e;
      }
    await this.call('SetSourceFilterEnabled', {
      sourceName: scene,
      filterName: POV_FILTER,
      filterEnabled: true
    });
    return {
      scene,
      width,
      height,
      fps: Math.round(base / settings.frame_rate_divisor),
      bitrate: settings.bitrate
    };
  }
  // Collaborators' POV boxes in a recording-scene recording (pov-record.js): one muted Media Source per box,
  // playing that person's feed from the relay (through UniversalCollab's local link), placed like their box in
  // the relay layout, on top of the recording scene. Removed again when the recording stops.
  async recPovAdd(i = {}) {
    const scene = typeof i.scene === 'string' ? i.scene : '';
    const boxes = (Array.isArray(i.boxes) ? i.boxes : []).slice(0, 8);
    const { scenes } = await this.call('GetSceneList');
    if (!scenes.some(s => s.sceneName === scene)) throw Error('The recording scene is not in OBS.');
    const video = await this.call('GetVideoSettings');
    const W = video.baseWidth || 1920,
      H = video.baseHeight || 1080;
    const n = v => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : 0);
    // A box moved partly off the picture in OBS keeps its place.
    const p = v => (Number.isFinite(Number(v)) ? Math.min(2, Math.max(-1, Number(v))) : 0);
    const added = [];
    for (const b of boxes) {
      const name = (REC_POV + String(b.name || b.user || '').slice(0, 60)).trim();
      if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/[0-9a-f]{64}$/.test(String(b.url || ''))) continue;
      await this.call('RemoveInput', { inputName: name }).catch(() => {});
      const { sceneItemId } = await this.call('CreateInput', {
        sceneName: scene,
        inputName: name,
        inputKind: 'ffmpeg_source',
        inputSettings: {
          is_local_file: false,
          input: b.url,
          reconnect_delay_sec: 2,
          // As little delay as possible: no network buffer, FFmpeg not reading ahead.
          buffering_mb: 0,
          ffmpeg_options: 'fflags=nobuffer flags=low_delay',
          restart_on_activate: false,
          close_when_inactive: false,
          clear_on_media_end: false,
          hw_decode: true
        },
        sceneItemEnabled: true
      });
      await this.call('SetInputMute', { inputName: name, inputMuted: true }).catch(() => {});
      const w = Math.max(16, n(b.width) * W),
        h = Math.max(16, n(b.height) * H);
      await this.call('SetSceneItemTransform', {
        sceneName: scene,
        sceneItemId,
        sceneItemTransform: {
          alignment: 5,
          positionX: p(b.left) * W,
          positionY: p(b.top) * H,
          boundsType: 'OBS_BOUNDS_SCALE_INNER',
          boundsAlignment: 0,
          boundsWidth: w,
          boundsHeight: h
        }
      }).catch(() => {});
      added.push(name);
    }
    return { added };
  }
  // Every box added above, wherever it is (also ones left by a crash). First, where each one is now in the given
  // scene, as parts of the picture, so a box moved or resized in OBS (or the OBS scene view) is put there next time.
  async recPovRemove(i = {}) {
    const { inputs } = await this.call('GetInputList');
    const ours = inputs.map(x => x.inputName).filter(n => n.startsWith(REC_POV));
    const places = {};
    const scene = typeof i.scene === 'string' ? i.scene : '';
    if (scene && ours.length)
      try {
        const video = await this.call('GetVideoSettings');
        const W = video.baseWidth || 1920,
          H = video.baseHeight || 1080;
        const { sceneItems } = await this.call('GetSceneItemList', { sceneName: scene });
        for (const it of sceneItems)
          if (ours.includes(it.sourceName)) {
            const t = (
              await this.call('GetSceneItemTransform', { sceneName: scene, sceneItemId: it.sceneItemId })
            ).sceneItemTransform;
            const w = (t.boundsType && t.boundsType !== 'OBS_BOUNDS_NONE' ? t.boundsWidth : t.width) || 0,
              h = (t.boundsType && t.boundsType !== 'OBS_BOUNDS_NONE' ? t.boundsHeight : t.height) || 0;
            if (w > 0 && h > 0 && Number.isFinite(t.positionX) && Number.isFinite(t.positionY))
              places[it.sourceName] = {
                left: t.positionX / W,
                top: t.positionY / H,
                width: w / W,
                height: h / H
              };
          }
      } catch {
        /* positions are a nicety: the boxes are still removed */
      }
    for (const name of ours) await this.call('RemoveInput', { inputName: name }).catch(() => {});
    return { removed: ours, places };
  }
  // Preview before going live on or off: the POV feed is sent always (1) or only while streaming (2).
  async povPreview(i = {}) {
    const { found } = await this.povScenes();
    if (!found.length) return { on: false, preview: false };
    const stream_mode = i.enabled === true ? 1 : 2;
    for (const f of found)
      await this.call('SetSourceFilterSettings', {
        sourceName: f.scene,
        filterName: POV_FILTER,
        filterSettings: { stream_mode },
        overlay: true
      });
    return { on: true, preview: stream_mode === 1 };
  }
  async povOff() {
    const { found } = await this.povScenes();
    for (const f of found)
      await this.call('RemoveSourceFilter', { sourceName: f.scene, filterName: POV_FILTER }).catch(() => {});
    return { on: false, removed: found.map(f => f.scene) };
  }
  // A POV scene made from another one: the same sources, in the same places and order, leaving out the chosen ones
  // (a VTuber model, alerts…). The sources are shared, not copied, so they keep their settings.
  async povMakeScene(i = {}) {
    const from = typeof i.from === 'string' ? i.from : '';
    const leave = new Set(Array.isArray(i.leaveOut) ? i.leaveOut.filter(n => typeof n === 'string') : []);
    const { scenes } = await this.call('GetSceneList');
    if (!scenes.some(s => s.sceneName === from)) throw Error('Choose the scene to make the POV scene from.');
    let name = (from + ' POV').slice(0, 200);
    for (let n = 2; scenes.some(s => s.sceneName === name); n++) name = `${from} POV ${n}`.slice(0, 200);
    const { sceneItems } = await this.call('GetSceneItemList', { sceneName: from });
    await this.call('CreateScene', { sceneName: name });
    // Bottom to top, so the order matches.
    const items = [...sceneItems].sort((a, b) => (a.sceneItemIndex ?? 0) - (b.sceneItemIndex ?? 0));
    for (const it of items) {
      if (leave.has(it.sourceName)) continue;
      const t = await this.call('GetSceneItemTransform', {
        sceneName: from,
        sceneItemId: it.sceneItemId
      }).catch(() => null);
      const { sceneItemId } = await this.call('CreateSceneItem', {
        sceneName: name,
        sourceName: it.sourceName,
        sceneItemEnabled: it.sceneItemEnabled !== false
      });
      try {
        if (t?.sceneItemTransform)
          await this.call('SetSceneItemTransform', {
            sceneName: name,
            sceneItemId,
            sceneItemTransform: itemTransform(t.sceneItemTransform)
          });
      } catch {
        /* an unusual position stays at OBS's default; the source is still there */
      }
    }
    return { scene: name, left: [...leave].filter(n => sceneItems.some(s => s.sourceName === n)) };
  }
  async sceneLeftovers() {
    const { scenes } = await this.call('GetSceneList');
    const mark = this.marker.get();
    const stopped = [];
    let adopted = '';
    for (const { sceneName } of scenes || []) {
      const f = await this.sceneFilter(sceneName).catch(() => null);
      if (!f || f.filterKind !== SOURCE_RECORD) continue;
      if (!f.filterEnabled || Number(f.filterSettings?.record_mode) !== 1) continue;
      if (mark?.scene === sceneName && !adopted) {
        adopted = sceneName;
        this.sceneRec = { scene: sceneName, since: Number(mark.since) || Date.now() };
        // Its transcript carries on, timed from when the recording started.
        if (this.available.has('GetRecordDirectory'))
          await this.call('GetRecordDirectory')
            .then(r => this.transcriptStart(r.recordDirectory, this.sceneRec.since))
            .catch(() => {});
      } else {
        await this.sceneStop(sceneName);
        stopped.push(sceneName);
      }
    }
    // Recorded as started here, but OBS is not recording it (stopped in OBS, or OBS opened without it): forgotten.
    if (mark && !adopted) this.marker.set(null);
    return { stopped, adopted };
  }
  // The recording state the window shows: OBS's own recording and the recording scene together. The timer counts
  // the OBS recording when there is one, else the recording scene.
  async recordState(i) {
    const program = await this.call('GetRecordStatus');
    const rec = recording(i);
    const scene = await this.sceneStatus(rec.scene || this.sceneRec?.scene || '');
    // The vertical recording, when one was started here (asked only then: it is a plugin request).
    const vertical = this.verticalRec
      ? { active: (await this.vertical('status').catch(() => null))?.recording === true }
      : null;
    if (vertical && !vertical.active) this.verticalRec = null;
    if (!scene?.active) return { ...program, programActive: !!program.outputActive, scene, vertical };
    // Paused time is not counted (pause() below).
    const r = this.sceneRec || {};
    const pausedMs = (r.pausedMs || 0) + (r.pausedAt ? Date.now() - r.pausedAt : 0);
    return {
      ...program,
      outputActive: true,
      outputDuration: program.outputActive ? program.outputDuration : Date.now() - scene.since - pausedMs,
      outputPaused: program.outputActive ? program.outputPaused : !!r.pausedAt,
      programActive: !!program.outputActive,
      scene,
      vertical
    };
  }
  // Pause or resume whatever is recording: OBS's recording and the recording scene (Source Record's own pause).
  async pause(i) {
    const state = await this.recordState(i);
    if (!state.outputActive) throw Error('Nothing is recording.');
    const pausing = !state.outputPaused;
    if (state.programActive) {
      if (!this.available.has('PauseRecord')) throw Error('This OBS cannot pause recordings.');
      try {
        await this.call(pausing ? 'PauseRecord' : 'ResumeRecord');
      } catch {
        throw Error(
          'OBS could not ' +
            (pausing ? 'pause' : 'resume') +
            ' the recording. Recordings using the same encoder as the stream cannot be paused: in OBS, Settings → Output → Recording → choose its own encoder.'
        );
      }
    }
    const r = this.sceneRec;
    if (r?.scene && this.available.has('CallVendorRequest')) {
      await this.call('CallVendorRequest', {
        vendorName: 'source-record',
        requestType: pausing ? 'record_pause' : 'record_unpause',
        requestData: { source: r.scene, filter: SCENE_FILTER }
      });
      if (pausing) r.pausedAt = Date.now();
      else if (r.pausedAt) {
        r.pausedMs = (r.pausedMs || 0) + Date.now() - r.pausedAt;
        r.pausedAt = 0;
      }
    }
    if (this.verticalRec)
      await this.vertical(pausing ? 'pause_recording' : 'unpause_recording').catch(() => {});
    return { ...(await this.recordState(i)), paused: pausing };
  }
  // Start a new file now (OBS's recording and the recording scene), without a gap.
  async split() {
    // The vertical recording (Aitum Vertical) has no way to be split from outside: it keeps one file.
    const out = { program: false, scene: false, vertical: false };
    if ((await this.call('GetRecordStatus')).outputActive) {
      if (!this.available.has('SplitRecordFile'))
        throw Error('This OBS cannot split recordings (OBS 30 or newer can).');
      try {
        await this.call('SplitRecordFile');
        out.program = true;
      } catch {
        throw Error(
          'OBS could not start a new file. In OBS: Settings → Output (Output Mode: Advanced) → Recording → Automatic File Splitting → on (Split Manually is enough).'
        );
      }
    }
    if (this.sceneRec?.scene && this.available.has('CallVendorRequest')) {
      await this.call('CallVendorRequest', {
        vendorName: 'source-record',
        requestType: 'record_split',
        requestData: { source: this.sceneRec.scene, filter: SCENE_FILTER }
      });
      out.scene = true;
    }
    return out;
  }
  // The game in recording file names (Settings → OBS: "Add the game to recording file names"): OBS's own file name
  // format gets " <game>" after it, the user's own format kept as the base (this.names remembers what was added);
  // without a game it goes back to that base. Never stops a recording from starting.
  async nameRecordings(rec, game) {
    if (!rec.program) return;
    const read = async () =>
      (
        await this.call('GetProfileParameter', {
          parameterCategory: 'Output',
          parameterName: 'FilenameFormatting'
        })
      ).parameterValue || '%CCYY-%MM-%DD %hh-%mm-%ss';
    const current = await read();
    const saved = this.names?.get?.() || this.namesMemory || {};
    const base = saved.suffix && current === saved.base + saved.suffix ? saved.base : current;
    const suffix = game ? ' ' + game : '';
    if (base + suffix !== current)
      await this.call('SetProfileParameter', {
        parameterCategory: 'Output',
        parameterName: 'FilenameFormatting',
        parameterValue: base + suffix
      });
    const next = { base, suffix };
    if (this.names?.set) this.names.set(next);
    else this.namesMemory = next;
  }
  async recordStart(i) {
    const rec = recording(i);
    const game = recordingGame(i?.recordGame);
    await this.nameRecordings(rec, game).catch(() => {});
    if (rec.scene) await this.sceneStart(rec.scene, rec.audio, game);
    if (rec.program)
      try {
        if (!(await this.call('GetRecordStatus')).outputActive) await this.call('StartRecord');
      } catch (e) {
        if (rec.scene) await this.sceneStop(rec.scene).catch(() => {});
        throw e;
      }
    // Vertical (9:16) as well: only after the normal recording started, and never stopping it if this fails.
    const vertical = rec.vertical
      ? await this.verticalStart().catch(e => ({ active: false, error: 'Vertical recording: ' + e.message }))
      : null;
    const state = await this.recordState(i);
    return vertical ? { ...state, vertical } : state;
  }
  // Stops everything that is recording: OBS's recording and the recording scene (also one chosen before).
  async recordStop(i) {
    const rec = recording(i);
    const errors = [];
    for (const scene of new Set([rec.scene, this.sceneRec?.scene].filter(Boolean)))
      await this.sceneStop(scene).catch(e => errors.push(e));
    if (rec.vertical || this.verticalRec) await this.verticalStop().catch(e => errors.push(e));
    if ((await this.call('GetRecordStatus')).outputActive) await this.call('StopRecord');
    if (errors.length) throw errors[0];
    return this.recordState(i);
  }
  // Settings → OBS → Recording scene: is Source Record there, and is the chosen scene recording.
  async sceneRecordInfo(i) {
    const scene = typeof i.recordScene === 'string' ? i.recordScene : '';
    const installed = await this.sourceRecordInstalled();
    const f = scene ? await this.sceneFilter(scene).catch(() => null) : null;
    return {
      installed: installed ?? (f?.filterKind === SOURCE_RECORD ? true : null),
      page: SOURCE_RECORD_PAGE,
      ...(scene ? await this.sceneStatus(scene) : {})
    };
  }
  // Pre-stream readiness (readiness.js): read-only. The encoders come from the OBS profile (Simple or Advanced
  // output mode); the relay needs H.264 video and AAC audio.
  async readiness(i = {}) {
    const param = async (parameterCategory, parameterName) => {
      try {
        return (
          (await this.call('GetProfileParameter', { parameterCategory, parameterName })).parameterValue || ''
        );
      } catch {
        return '';
      }
    };
    const mode = (await param('Output', 'Mode')) || 'Simple';
    const advanced = mode === 'Advanced';
    const encoder = advanced
      ? await param('AdvOut', 'Encoder')
      : await param('SimpleOutput', 'StreamEncoder');
    const audioEncoder = advanced ? await param('AdvOut', 'AudioEncoder') : '';
    // Replay buffer turned on in the profile (needed for Clip).
    const replayEnabled = (await param(advanced ? 'AdvOut' : 'SimpleOutput', 'RecRB')) === 'true';
    // Does the recording (and, in Advanced, the replay buffer with it) use the stream's encoder, or one of its own?
    // Advanced: Recording → Video Encoder "(Use stream encoder)" is "none". Simple: Recording Quality "Same as stream".
    const recShared = advanced
      ? ['', 'none'].includes(await param('AdvOut', 'RecEncoder'))
      : ['', 'Stream'].includes(await param('SimpleOutput', 'RecQuality'));
    const safe = p => p.catch(() => null);
    const [video, stream, record, replay] = await Promise.all([
      safe(this.call('GetVideoSettings')),
      safe(this.call('GetStreamStatus')),
      safe(this.call('GetRecordStatus')),
      safe(this.replayStatus())
    ]);
    const rec = recording(i);
    let sceneRecord = null;
    if (rec.scene) {
      const { scenes } = await this.call('GetSceneList').catch(() => ({ scenes: [] }));
      sceneRecord = {
        scene: rec.scene,
        exists: scenes.some(s => s.sceneName === rec.scene),
        installed: await this.sourceRecordInstalled(),
        program: rec.program,
        divisor: Math.max(
          1,
          Number((await this.sceneFilter(rec.scene).catch(() => null))?.filterSettings?.frame_rate_divisor) ||
            1
        )
      };
    }
    const verticalRecord = rec.vertical ? await this.verticalStatus().catch(() => null) : null;
    return {
      mode,
      encoder,
      sceneRecord,
      verticalRecord,
      audioEncoder,
      video,
      recShared,
      captures: await this.captures().catch(() => []),
      pov: await this.povStatus().catch(() => null),
      streaming: !!stream?.outputActive,
      recording: !!record?.outputActive,
      replay: replay && {
        supported: !!replay.supported,
        enabled: replayEnabled && replay.enabled !== false,
        active: !!replay.active
      }
    };
  }
  // Capture devices (capture cards, webcams) and the picture size they deliver right now. The size comes from the
  // scene item (sourceWidth/sourceHeight), so it is the real one even when the source is set to "Device Default";
  // 0×0 means no signal or the source is not in any scene. fps: the frame rate set in the source, 'match' (Match
  // Output FPS), 'highest', or null when unknown.
  async captures() {
    const { inputs } = await this.call('GetInputList');
    const caps = inputs.filter(x => CAPTURE_KINDS.test(x.inputKind || ''));
    if (!caps.length) return [];
    const { scenes } = await this.call('GetSceneList');
    const items = new Map();
    const out = [];
    for (const cap of caps) {
      let width = 0,
        height = 0,
        found = false;
      for (const { sceneName } of scenes) {
        if (!items.has(sceneName))
          items.set(
            sceneName,
            (await this.call('GetSceneItemList', { sceneName }).catch(() => ({ sceneItems: [] }))).sceneItems
          );
        const item = items.get(sceneName).find(x => x.sourceName === cap.inputName);
        if (!item) continue;
        found = true;
        const t = (
          await this.call('GetSceneItemTransform', { sceneName, sceneItemId: item.sceneItemId }).catch(
            () => ({})
          )
        ).sceneItemTransform;
        width = Math.round(t?.sourceWidth || 0);
        height = Math.round(t?.sourceHeight || 0);
        if (width && height) break;
      }
      const set =
        (await this.call('GetInputSettings', { inputName: cap.inputName }).catch(() => ({}))).inputSettings ||
        {};
      const fi = Number(set.frame_interval);
      const fps =
        !('frame_interval' in set) || fi === -1
          ? 'match'
          : fi === 0
            ? 'highest'
            : fi > 0
              ? Math.round(1e9 / fi) / 100
              : null;
      out.push({ name: cap.inputName, kind: cap.inputKind, width, height, inScene: found, fps });
    }
    return out;
  }
  // Performance while live (obs-perf.js): OBS's own frame counters, as in its Stats dock. Rendering lag (the GPU is
  // too busy to draw frames), encoding lag (the encoder cannot keep up) and frames dropped on the way to the relay
  // (the upload cannot keep up). Counters only grow while OBS runs; the window works out the recent share.
  async perf() {
    const safe = p => p.catch(() => null);
    const [stats, stream] = await Promise.all([
      safe(this.call('GetStats')),
      safe(this.call('GetStreamStatus'))
    ]);
    const n = v => (Number.isFinite(v) ? v : null);
    return {
      at: Date.now(),
      render: stats && { skipped: n(stats.renderSkippedFrames), total: n(stats.renderTotalFrames) },
      encode: stats && { skipped: n(stats.outputSkippedFrames), total: n(stats.outputTotalFrames) },
      network: stream?.outputActive
        ? { skipped: n(stream.outputSkippedFrames), total: n(stream.outputTotalFrames) }
        : null,
      streaming: !!stream?.outputActive,
      cpu: n(stats?.cpuUsage),
      fps: n(stats?.activeFps),
      renderMs: n(stats?.averageFrameRenderTime)
    };
  }
  // The device list of a new source (cameras, screens, windows, microphones), from OBS itself.
  async choices(inputName, type) {
    const t = sources.TYPES[type];
    if (!t || !this.available.has('GetInputPropertiesListPropertyItems'))
      return { property: null, items: [] };
    for (const propertyName of t.choose) {
      try {
        const { propertyItems } = await this.call('GetInputPropertiesListPropertyItems', {
          inputName,
          propertyName
        });
        if (propertyItems?.length) {
          const { inputSettings } = await this.call('GetInputSettings', { inputName }).catch(() => ({}));
          return {
            property: propertyName,
            current: inputSettings?.[propertyName] ?? null,
            items: propertyItems
              .filter(p => p.itemEnabled !== false)
              .slice(0, 200)
              .map(p => ({ name: String(p.itemName || p.itemValue), value: p.itemValue }))
          };
        }
      } catch {}
    }
    return { property: null, items: [] };
  }
  async handle(op, i = {}) {
    if (!this.link.ready) throw Error('Connect OBS first.');
    if (!this.available) await this.init();
    if (op === 'snapshot') {
      const [scenes, stream, record, inputs] = await Promise.all([
        this.call('GetSceneList'),
        this.call('GetStreamStatus'),
        this.call('GetRecordStatus'),
        this.call('GetInputList')
      ]);
      let studioMode = false;
      if (this.available.has('GetStudioModeEnabled')) {
        try {
          studioMode = !!(await this.call('GetStudioModeEnabled')).studioModeEnabled;
        } catch {}
      }
      const preview = studioMode ? scenes.currentPreviewSceneName || null : null;
      const sceneName = i.sceneName ? name(i.sceneName) : preview || scenes.currentProgramSceneName;
      const items = sceneName ? (await this.call('GetSceneItemList', { sceneName })).sceneItems : [];
      const mixer = [];
      for (const input of (inputs.inputs || []).slice(0, 64)) {
        try {
          const [volume, mute] = await Promise.all([
            this.call('GetInputVolume', { inputName: input.inputName }),
            this.call('GetInputMute', { inputName: input.inputName })
          ]);
          mixer.push({ inputName: input.inputName, ...volume, ...mute });
        } catch {}
      }
      let virtualCam = null;
      if (this.available.has('GetVirtualCamStatus')) {
        try {
          virtualCam = !!(await this.call('GetVirtualCamStatus')).outputActive;
        } catch {}
      }
      return {
        connected: true,
        scenes: scenes.scenes,
        current: scenes.currentProgramSceneName,
        preview,
        studioMode,
        sceneName,
        items,
        inputs: inputs.inputs,
        mixer,
        stream,
        record: await this.recordState(i).catch(() => record),
        virtualCam,
        available: [...this.available]
      };
    }
    if (op === 'preview') {
      const width = num(i.width, 160, 2560);
      // Studio mode: the editor shows the preview scene; otherwise the program scene.
      let sourceName = (await this.call('GetCurrentProgramScene')).currentProgramSceneName;
      if (i.scene === 'preview') {
        try {
          sourceName = (await this.call('GetCurrentPreviewScene')).currentPreviewSceneName || sourceName;
        } catch {}
      }
      const r = await this.call('GetSourceScreenshot', {
        sourceName,
        imageFormat: 'jpeg',
        imageWidth: width,
        imageCompressionQuality: 65
      });
      if (
        typeof r.imageData !== 'string' ||
        r.imageData.length > 3 * 1024 * 1024 ||
        !r.imageData.startsWith('data:image/jpeg;base64,')
      )
        throw Error('OBS preview image is unavailable.');
      return { image: r.imageData };
    }
    if (op === 'virtualcam') return this.virtualCam(bool(i.enabled));
    if (op === 'meters') {
      this.link.subscribe(bool(i.enabled));
      return {};
    }
    if (op === 'settings')
      return {
        video: await this.call('GetVideoSettings'),
        record: this.available.has('GetRecordDirectory') ? await this.call('GetRecordDirectory') : null
      };
    if (op === 'video') {
      const data = {};
      for (const k of ['baseWidth', 'baseHeight', 'outputWidth', 'outputHeight'])
        data[k] = num(i[k], 16, 8192);
      data.fpsNumerator = num(i.fpsNumerator, 1, 240000);
      data.fpsDenominator = num(i.fpsDenominator, 1, 1001);
      if (data.fpsNumerator / data.fpsDenominator > 240) throw Error('Maximum 240 frames per second.');
      for (const v of Object.values(data))
        if (!Number.isInteger(v)) throw Error('Video settings must be whole numbers.');
      const resume = await this.quiet();
      try {
        return await this.call('SetVideoSettings', data);
      } finally {
        if (resume) await this.virtualCam(true).catch(() => {});
      }
    }
    if (op === 'record-directory') {
      if ((await this.call('GetRecordStatus')).outputActive)
        throw Error('Stop recording before changing its folder.');
      return this.call('SetRecordDirectory', { recordDirectory: name(i.directory) });
    }
    if (op === 'readiness') return this.readiness(i);
    if (op === 'perf') return this.perf();
    if (op === 'captures') return this.captures();
    if (op === 'scene-record-info') return this.sceneRecordInfo(i);
    // Connection test (connection-test.js): OBS's stream bitrate and size. Only Simple output mode keeps the bitrate
    // where it can be read and changed from here; in Advanced mode it is in OBS's encoder settings.
    if (op === 'stream-bitrate') {
      const param = async (parameterCategory, parameterName) =>
        (await this.call('GetProfileParameter', { parameterCategory, parameterName }).catch(() => ({})))
          .parameterValue || '';
      const mode = (await param('Output', 'Mode')) || 'Simple';
      const video = await this.call('GetVideoSettings').catch(() => null);
      const bitrate = /simple/i.test(mode) ? Number(await param('SimpleOutput', 'VBitrate')) || null : null;
      return {
        mode: /advanced/i.test(mode) ? 'Advanced' : 'Simple',
        bitrate,
        width: video?.outputWidth || 0,
        height: video?.outputHeight || 0,
        fps: video?.fpsDenominator ? Math.round((video.fpsNumerator / video.fpsDenominator) * 100) / 100 : 0
      };
    }
    if (op === 'stream-bitrate-set') {
      const kbps = num(i.bitrate, 500, 20000);
      if ((await this.call('GetStreamStatus')).outputActive)
        throw Error('Stop streaming before changing the bitrate.');
      const { parameterValue: mode } = await this.call('GetProfileParameter', {
        parameterCategory: 'Output',
        parameterName: 'Mode'
      }).catch(() => ({}));
      if (/advanced/i.test(mode || ''))
        throw Error(
          'OBS is in Advanced output mode: change the bitrate in OBS → Settings → Output → Streaming → Bitrate.'
        );
      await this.call('SetProfileParameter', {
        parameterCategory: 'SimpleOutput',
        parameterName: 'VBitrate',
        parameterValue: String(Math.round(kbps))
      });
      return { bitrate: Math.round(kbps) };
    }
    if (op === 'vertical-info') return { ...(await this.verticalStatus()), page: VERTICAL_PAGE };
    // Game cover (game-cover.cjs): the Steam overlay on a 2-PC setup, told by the gaming PC helper (game-pc.cjs).
    if (op.startsWith('game-cover')) {
      this.gameCover ||= new (require('./game-cover.cjs').GameCover)((t, d) => this.call(t, d));
      if (op === 'game-cover') return this.gameCover.set(!!i.on, typeof i.hide === 'string' ? i.hide : '');
      if (op === 'game-cover-setup') return this.gameCover.setup(i);
      if (op === 'game-cover-sources') return this.gameCover.sources();
      if (op === 'game-cover-state') return { covered: this.gameCover.on, how: this.gameCover.how || '' };
    }
    // Live captions (captions.cjs, LocalVocal plugin).
    if (op.startsWith('captions-')) {
      this.captions ||= new (require('./captions.cjs').Captions)((t, d) => this.call(t, d));
      if (op === 'captions-info') return this.captions.info(i);
      if (op === 'captions-setup') {
        const dir = this.available.has('GetRecordDirectory')
          ? (await this.call('GetRecordDirectory').catch(() => ({}))).recordDirectory || ''
          : '';
        return this.captions.setup(i, dir);
      }
      if (op === 'captions-on') return this.captions.set(true);
      if (op === 'captions-off') return this.captions.set(false);
      if (op === 'captions-toggle') return this.captions.toggle();
      if (op === 'captions-reset') return this.captions.reset();
      if (op === 'captions-hide-duplicate') return this.captions.hideDuplicate();
      if (op === 'captions-add-scene') return this.captions.addToScene();
      if (op === 'captions-live') return this.captions.live();
      if (op === 'captions-style') return this.captions.getStyle();
      if (op === 'captions-style-set') return this.captions.setStyle(i);
    }
    if (op === 'replay-status') return this.replayStatus();
    if (op === 'replay-start') return this.replayStart();
    if (op === 'clip') return this.clip();
    // Stream markers: a chapter in the recording (OBS's own needs Hybrid MP4; Source Record adds its own).
    if (op === 'record-chapter') {
      const chapterName = typeof i.name === 'string' ? i.name.slice(0, 100) : '';
      const out = { program: false, scene: false, vertical: false };
      if (this.verticalRec)
        out.vertical = !!(await this.vertical('add_chapter', { chapter_name: chapterName }).catch(() => null))
          ?.success;
      if (this.available.has('CreateRecordChapter') && (await this.call('GetRecordStatus')).outputActive)
        try {
          await this.call('CreateRecordChapter', chapterName ? { chapterName } : {});
          out.program = true;
        } catch {}
      if (this.sceneRec?.scene && this.available.has('CallVendorRequest'))
        try {
          await this.call('CallVendorRequest', {
            vendorName: 'source-record',
            requestType: 'record_add_chapter',
            requestData: { source: this.sceneRec.scene, filter: SCENE_FILTER, chapter_name: chapterName }
          });
          out.scene = true;
        } catch {}
      return out;
    }
    if (op === 'record-pause') return this.pause(i);
    if (op === 'record-split') return this.split();
    if (op === 'record-start') return this.recordStart(i);
    if (op === 'scene-rec-leftovers') return this.sceneLeftovers();
    if (op === 'pov-status') return this.povStatus();
    if (op === 'pov-setup') return this.povSetup(i);
    if (op === 'pov-off') return this.povOff();
    if (op === 'pov-preview') return this.povPreview(i);
    if (op === 'rec-pov-add') return this.recPovAdd(i);
    if (op === 'rec-pov-remove') return this.recPovRemove(i);
    if (op === 'pov-make-scene') return this.povMakeScene(i);
    if (op === 'record-stop') return this.recordStop(i);
    if (op === 'stream-stop') return this.call('StopStream');
    if (op === 'studio-mode') {
      await this.call('SetStudioModeEnabled', { studioModeEnabled: bool(i.enabled) });
      return { studioMode: bool(i.enabled) };
    }
    if (op === 'preview-scene') return this.call('SetCurrentPreviewScene', { sceneName: name(i.sceneName) });
    if (op === 'transition') return this.call('TriggerStudioModeTransition');
    if (op === 'scene-switch') return this.call('SetCurrentProgramScene', { sceneName: name(i.sceneName) });
    if (op === 'scene-create') return this.call('CreateScene', { sceneName: name(i.sceneName) });
    if (op === 'scene-rename')
      return this.call('SetSceneName', { sceneName: name(i.sceneName), newSceneName: name(i.newName) });
    if (op === 'scene-delete') {
      const s = await this.call('GetSceneList');
      if (s.scenes.length <= 1) throw Error('Keep at least one OBS scene.');
      return this.call('RemoveScene', { sceneName: name(i.sceneName) });
    }
    // New sources (obs-sources.cjs).
    if (op === 'source-types') {
      if (!this.available.has('GetInputKindList')) return [];
      const { inputKinds } = await this.call('GetInputKindList', { unversioned: false });
      return sources.available(inputKinds).map(({ type, label }) => ({ type, label }));
    }
    if (op === 'source-create') {
      const t = sources.TYPES[i.type];
      if (!t) throw Error('Choose what kind of source to add.');
      const { inputKinds } = await this.call('GetInputKindList', { unversioned: false });
      const kind = sources.available(inputKinds).find(a => a.type === i.type)?.kind;
      if (!kind) throw Error('This OBS cannot make that kind of source.');
      const inputName = sources.sourceName(i.name);
      const settings = sources.settingsFor(i.type, {
        ...i,
        file: t.file ? sources.file(i.type, i.file) : undefined
      });
      try {
        await this.call('CreateInput', {
          sceneName: name(i.sceneName),
          inputName,
          inputKind: kind,
          inputSettings: settings,
          sceneItemEnabled: true
        });
      } catch (e) {
        if (e.obsCode === 601)
          throw Error('OBS already has a source called "' + inputName + '". Choose another name.');
        throw e;
      }
      return { inputName, kind, ...(await this.choices(inputName, i.type)) };
    }
    // OBS scene editor: the scene's sources with their full transforms, the canvas size, and the scene's picture.
    if (op === 'editor-state') {
      const sceneName = name(i.sceneName);
      const [{ sceneItems }, video] = await Promise.all([
        this.call('GetSceneItemList', { sceneName }),
        this.call('GetVideoSettings')
      ]);
      return { sceneName, items: sceneItems, base: { width: video.baseWidth, height: video.baseHeight } };
    }
    if (op === 'scene-image') {
      const r = await this.call('GetSourceScreenshot', {
        sourceName: name(i.sceneName),
        imageFormat: 'jpeg',
        imageWidth: num(i.width, 160, 1920),
        imageCompressionQuality: 70
      });
      if (
        typeof r.imageData !== 'string' ||
        r.imageData.length > 4 * 1024 * 1024 ||
        !r.imageData.startsWith('data:image/jpeg;base64,')
      )
        throw Error('The OBS scene picture is unavailable.');
      return { image: r.imageData };
    }
    if (op === 'item-transform') {
      const data = { sceneName: name(i.sceneName), sceneItemId: num(i.id, 0, 2147483647) };
      if (!Number.isInteger(data.sceneItemId)) throw Error('Invalid source.');
      const sceneItemTransform = itemTransform(i.transform);
      if ((await this.call('GetSceneItemLocked', data)).sceneItemLocked)
        throw Error('This source is locked. Unlock it to move or resize it.');
      return this.call('SetSceneItemTransform', { ...data, sceneItemTransform });
    }
    if (op === 'source-choices') return this.choices(name(i.inputName), i.type);
    if (op === 'source-choose') {
      if (!sources.CHOOSABLE.has(i.property)) throw Error('That setting cannot be changed here.');
      if (!['string', 'number'].includes(typeof i.value)) throw Error('Invalid choice.');
      return this.call('SetInputSettings', {
        inputName: name(i.inputName),
        inputSettings: { [i.property]: i.value }
      });
    }
    if (op === 'source-add')
      return this.call('CreateSceneItem', {
        sceneName: name(i.sceneName),
        sourceName: name(i.sourceName),
        sceneItemEnabled: true
      });
    if (op === 'volume')
      return this.call('SetInputVolume', { inputName: name(i.inputName), inputVolumeDb: num(i.db, -100, 0) });
    if (op === 'mute')
      return this.call('SetInputMute', { inputName: name(i.inputName), inputMuted: bool(i.muted) });
    if (op.startsWith('source-')) {
      const data = { sceneName: name(i.sceneName), sceneItemId: num(i.id, 0, 2147483647) };
      if (!Number.isInteger(data.sceneItemId)) throw Error('Invalid source.');
      if (op === 'source-visible')
        return this.call('SetSceneItemEnabled', { ...data, sceneItemEnabled: bool(i.enabled) });
      if (op === 'source-lock')
        return this.call('SetSceneItemLocked', { ...data, sceneItemLocked: bool(i.locked) });
      if (op === 'source-delete') return this.call('RemoveSceneItem', data);
      if (op === 'source-order')
        return this.call('SetSceneItemIndex', { ...data, sceneItemIndex: num(i.index, 0, 10000) });
      if (op === 'source-transform') {
        if ((await this.call('GetSceneItemLocked', data)).sceneItemLocked)
          throw Error('Unlock this OBS source before moving or resizing it.');
        const sceneItemTransform = {
          positionX: num(i.x, -16384, 16384),
          positionY: num(i.y, -16384, 16384),
          scaleX: num(i.scaleX, 0.01, 100),
          scaleY: num(i.scaleY, 0.01, 100),
          rotation: num(i.rotation, -360, 360)
        };
        return this.call('SetSceneItemTransform', { ...data, sceneItemTransform });
      }
    }
    throw Error('Unknown OBS control.');
  }
}
module.exports = {
  recordingGame,
  POV_FILTER,
  POV_SIZES,
  rebuildFilter,
  OBSControls,
  SCENE_FILTER,
  SOURCE_RECORD_PAGE,
  recording,
  itemTransform,
  VERTICAL,
  VERTICAL_PAGE
};
