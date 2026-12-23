'use strict';
(async () => {
  await window.portalReady;
  if (document.body.dataset.ready !== 'true')
    await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
  const $ = id => document.getElementById(id),
    bridge = window.relayDesktop;
  const node = (tag, text) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    return n;
  };
  const btn = (text, fn) => {
    const n = node('button', text);
    n.type = 'button';
    n.onclick = () => run(fn);
    return n;
  };
  const status = node('p');
  status.id = 'obsControlStatus';
  status.setAttribute('role', 'status');
  $('streamsPanel').append(status);
  const previewStatus = node('p', 'OBS preview off — connect OBS to display its output.');
  previewStatus.id = 'obsPreviewStatus';
  previewStatus.className = 'hint';
  $('layoutPreview').after(previewStatus);
  let retrying = false,
    autoRetry = localStorage.getItem('uc-ui7-obs-retry') !== 'false',
    paired = localStorage.getItem('uc-ui7-obs-paired') === 'true',
    retryPaused = false;
  let draftPending = false,
    state = null,
    online = false,
    polling = null,
    lastPoll = 0,
    working = false,
    editScene = '',
    selectedSource = null,
    signature = '',
    lastAuto = '',
    configuring = null,
    previewBusy = false,
    previewTimer,
    previewEpoch = 0,
    meters = false;
  let pref;
  try {
    pref = JSON.parse(localStorage.getItem('uc-ui6-preview'));
  } catch {}
  pref = {
    enabled: pref?.enabled !== false,
    mode: pref?.mode === 'snapshots' ? 'snapshots' : 'live',
    rate: [1000 / 60, 1000 / 30, 100, 200, 500, 1000, 2000].includes(pref?.rate) ? pref.rate : 1000 / 60,
    width: [320, 640, 1280, 1920, 2560].includes(pref?.width) ? pref.width : 640
  };
  const say = text => {
    status.textContent = text;
    $('obsFeedback').textContent = text;
  };
  // Recording scene (Settings → OBS): what Start Recording records, sent with the calls that read or change the
  // recording, so OBS's recording state includes the recording scene (obs-controls.cjs, Source Record plugin).
  const REC_KEY = 'uc-record-scene';
  let recScene = { scene: '', what: 'program', audio: 1, vertical: false };
  try {
    recScene = { ...recScene, ...JSON.parse(localStorage.getItem(REC_KEY) || '{}') };
  } catch {}
  let recScenesSig = '';
  // New recording file every N minutes (autoSplit below).
  const SPLIT_KEY = 'uc-record-split';
  let splitMinutes = Number(localStorage.getItem(SPLIT_KEY)) || 0,
    splitAt = 0,
    splitting = false;
  const REC_OPS = ['snapshot', 'record-start', 'record-stop', 'record-pause', 'scene-record-info'];
  const recInput = () => ({
    recordScene: recScene.scene,
    recordWhat: recScene.what,
    recordAudio: recScene.audio,
    recordVertical: recScene.vertical === true,
    recordGame: recordingGame()
  });
  // The game for recording file names (Settings → OBS → "Add the game to recording file names", on by default): the
  // New stream game, else the Twitch category, else the Kick category; nothing when none is set.
  const GAME_KEY = 'uc-record-game';
  function recordingGame() {
    try {
      if (localStorage.getItem(GAME_KEY) === 'false') return '';
    } catch {}
    for (const id of ['productionGame', 'twitchCategory', 'kickCategory']) {
      const o = $(id)?.selectedOptions?.[0];
      if (o && o.value) return o.textContent.trim();
    }
    return '';
  }
  window.recordingGame = recordingGame;
  // The setting, and an example of the next file name.
  if ($('obsRecordGame')) {
    try {
      $('obsRecordGame').checked = localStorage.getItem(GAME_KEY) !== 'false';
    } catch {}
    const pad = n => String(n).padStart(2, '0');
    const stamp = (d = new Date()) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    const example = () => {
      const on = $('obsRecordGame').checked,
        game = recordingGame();
      $('obsRecordGameInfo').textContent = !on
        ? 'Recordings are named by date only.'
        : game
          ? `Next recording: "${stamp()} ${game}" (the game from New stream, or your Twitch or Kick category).`
          : 'No game set yet: recordings are named by date until you choose a game in New stream or a Twitch or Kick category.';
    };
    $('obsRecordGame').onchange = () => {
      try {
        localStorage.setItem(GAME_KEY, String($('obsRecordGame').checked));
      } catch {}
      example();
    };
    setInterval(() => $('obsRecordGame').offsetParent && example(), 2000);
    example();
  }
  const call = (op, input = {}) => {
    if (!bridge?.obs) throw Error('OBS controls require the desktop app.');
    const rec = REC_OPS.includes(op) ? recInput() : {};
    return bridge.obs(op, { ...rec, ...input, serverKey: selected()?.key });
  };
  // "With OBS" builds include OBS. Settings → OBS chooses between it and the user's own OBS.
  let bundled = { available: false };
  let obsSource = localStorage.getItem('uc-obs-source');
  const useBundled = () => bundled.available && obsSource !== 'own';
  async function run(fn) {
    if (working) {
      note('UniversalCollab is still finishing the last OBS action. Try again in a moment.');
      return;
    }
    working = true;
    buttons();
    try {
      await fn();
    } catch (e) {
      say(e.message);
      // Also in the notice line: the OBS settings window, where say() writes, is usually closed.
      note(e.message);
    } finally {
      working = false;
      buttons();
    }
  }
  // Shared by the buttons and Stream Deck (window.streamControls below). `ask` shows the confirmations
  // the buttons use; a Stream Deck key confirms with a second press instead.
  // Auto-record (Settings → OBS): start a recording with the stream, and optionally stop it with the stream. Only a
  // recording started this way is stopped automatically. Skipped when this PC is almost out of space.
  const AUTO_KEY = 'uc-auto-record';
  let autoRecord = { start: false, stop: true },
    autoStarted = false;
  try {
    autoRecord = { ...autoRecord, ...JSON.parse(localStorage.getItem(AUTO_KEY) || '{}') };
  } catch {}
  const saveAuto = () => {
    try {
      localStorage.setItem(AUTO_KEY, JSON.stringify(autoRecord));
    } catch {}
  };
  async function recordWithStream() {
    if (!autoRecord.start || state?.record?.outputActive) return '';
    const disk = await window.relayDesktop?.diskSpace?.().catch(() => null);
    if (disk?.ok && disk.data.freeBytes < 2e9) {
      note(
        'Not recording automatically: only ' +
          Math.round(disk.data.freeBytes / 1048576) +
          ' MB free on ' +
          disk.data.drive +
          '. Free up space or choose another recordings folder.'
      );
      return '';
    }
    try {
      await call('record-start');
      autoStarted = true;
      return ' Recording started.';
    } catch (e) {
      note('The stream started, but recording did not: ' + e.message);
      return '';
    }
  }
  async function startStream() {
    if (!online) throw Error('Connect OBS in Settings → OBS first.');
    if (state?.stream?.outputActive) return 'Already live.';
    if (!connected || uncertain) throw Error('Connect to the relay first.');
    if (draftPending) throw Error('Apply or discard the offline layout first.');
    await call('start', { automatic: $('obsMode').value === 'auto' });
    say('Stream started in OBS.');
    // Start the replay buffer with the stream so the first Clip already has footage (skipped if it is off in OBS).
    call('replay-start').catch(() => {});
    await poll();
    const recording = await recordWithStream();
    if (recording) {
      say('Stream started in OBS.' + recording);
      await poll();
    }
    return 'Stream started.' + recording;
  }
  async function stopStream(ask) {
    if (!state?.stream?.outputActive) return 'Not live.';
    if (
      ask &&
      !confirm(
        'Stop sending your OBS feed? Your relay may continue broadcasting its fallback until you end the relay broadcast.'
      )
    )
      return;
    await call('stream-stop');
    let stopped = '';
    if (autoStarted && autoRecord.stop && state?.record?.outputActive) {
      await call('record-stop').catch(() => {});
      stopped = ' Recording stopped.';
    }
    autoStarted = false;
    say('OBS stream stopped.' + stopped);
    await poll();
    return 'Stream stopped.' + stopped;
  }
  async function toggleRecord(ask) {
    if (!online) throw Error('Connect OBS in Settings → OBS first.');
    // A recording stopped or started by hand is yours: it is not stopped with the stream.
    autoStarted = false;
    if (state?.record?.outputActive) {
      if (ask && !confirm('Stop the local OBS recording?')) return;
      await call('record-stop');
      await poll();
      return 'Recording stopped.';
    }
    const started = await call('record-start');
    await poll();
    const scene = state?.record?.scene;
    // Vertical (9:16): said alongside, and a problem with it never stops the normal recording.
    const v = started?.vertical;
    const vText = v ? (v.active ? ' Vertical (9:16) recording too.' : ' ' + v.error) : '';
    if (v && !v.active) note(v.error);
    if (scene?.active)
      return (
        (state.record.programActive
          ? 'Recording started (also recording "' + scene.scene + '").'
          : 'Recording "' + scene.scene + '" started.') + vText
      );
    return 'Recording started.' + vText;
  }
  // Pause / resume (button, shortcut, Stream Deck): OBS's recording and the recording scene together.
  async function togglePause() {
    if (!online) throw Error('Connect OBS in Settings → OBS first.');
    if (!state?.record?.outputActive) throw Error('Nothing is recording.');
    const r = await call('record-pause');
    await poll();
    return r.paused ? 'Recording paused.' : 'Recording resumed.';
  }
  const start = btn('Start Stream', startStream);
  start.id = 'startStream';
  $('newStream').after(start);
  const stop = btn('Stop Stream', () => stopStream(true));
  stop.id = 'stopOBSStream';
  start.after(stop);
  const record = btn('Start Recording', () => toggleRecord(true));
  record.id = 'obsRecord';
  const pauseButton = btn('Pause', togglePause);
  pauseButton.id = 'obsRecordPause';
  pauseButton.hidden = true;
  stop.after(record);
  // Clip: saves the last seconds of OBS output (OBS replay buffer) as a video file in OBS's recording folder.
  const clipNote = node('p');
  clipNote.id = 'obsClipNote';
  clipNote.className = 'hint';
  clipNote.setAttribute('role', 'status');
  clipNote.hidden = true;
  async function saveClip() {
    clipNote.hidden = false;
    clipNote.replaceChildren('Saving clip…');
    let r;
    try {
      if (!online) throw Error('Connect OBS in Settings → OBS first.');
      r = await call('clip');
    } catch (e) {
      // Shown where the button is, not only in the OBS settings window.
      let text = 'Clip failed: ' + (e?.message || 'OBS did not answer.');
      // The included OBS runs in the tray: say how to reach its settings.
      if (/replay buffer/i.test(text) && useBundled())
        text += ' The included OBS: Settings → OBS → Open OBS window.';
      clipNote.replaceChildren(text);
      throw Object.assign(Error(text.replace(/^Clip failed: /, '')), { cause: e });
    }
    clipNote.replaceChildren();
    if (r.started) {
      clipNote.textContent = `Replay buffer started. Press Clip again to save the last ${r.seconds || 'few'} seconds.`;
      return 'Replay buffer started.';
    }
    window.dispatchEvent(new CustomEvent('obs-clip-saved', { detail: { path: r.path || '' } }));
    const file = r.path ? r.path.split(/[\\/]/).pop() : '';
    clipNote.append(file ? 'Clip saved: ' + file + ' ' : "Clip saved in OBS's recording folder.");
    if (r.path) {
      const show = btn('Show file', async () => {
        const s = await call('clip-show', { path: r.path });
        if (!s.shown) say('That clip is on the computer running OBS: ' + s.path);
      });
      clipNote.append(show);
    }
    return 'Clip saved.';
  }
  const clip = btn('Clip', saveClip);
  clip.id = 'obsClip';
  clip.title = 'Save the last seconds of your stream as a video file (OBS replay buffer)';
  // Start Recording and Clip share a row (like End Relay and its settings) to keep Stream controls short.
  const recordRow = node('div');
  recordRow.className = 'record-clip-row';
  record.after(recordRow);
  recordRow.append(record, pauseButton, clip);
  recordRow.after(clipNote);
  clipNote.after($('end'));
  $('end').hidden = false;
  // Stream Deck runs the same actions; errors go back to the key instead of the status line.
  async function remote(fn) {
    if (working) throw Error('UniversalCollab is busy with another action. Try again.');
    working = true;
    buttons();
    try {
      // The window may be hidden behind a game: read OBS's real state before deciding (e.g. live or not).
      await poll(true);
      return await fn();
    } finally {
      working = false;
      buttons();
    }
  }
  window.streamControls = {
    state: () => ({
      online,
      live: !!state?.stream?.outputActive,
      recording: !!state?.record?.outputActive,
      paused: !!state?.record?.outputPaused,
      scenes: (state?.scenes || []).map(s => s.sceneName),
      current: state?.current || '',
      preview: state?.preview || '',
      inputs: (state?.mixer || []).map(i => ({ name: i.inputName, muted: !!i.inputMuted }))
    }),
    start: () => remote(startStream),
    stop: () => remote(() => stopStream(false)),
    record: () => remote(() => toggleRecord(false)),
    pause: () => remote(togglePause),
    clip: () => remote(saveClip),
    scene: name =>
      remote(async () => {
        if (!online) throw Error('Connect OBS in Settings → OBS first.');
        if (!(state?.scenes || []).some(s => s.sceneName === name))
          throw Error('OBS has no scene called "' + name + '".');
        // Same as clicking the scene: in Studio Mode it becomes the preview scene.
        if (state.studioMode) await call('preview-scene', { sceneName: name });
        else await call('scene-switch', { sceneName: name });
        await poll();
      }),
    mute: name =>
      remote(async () => {
        const input = (state?.mixer || []).find(i => i.inputName === name);
        if (!input) throw Error('OBS has no audio source called "' + name + '".');
        await call('mute', { inputName: name, muted: !input.inputMuted });
        await poll();
        return input.inputMuted ? 'Unmuted.' : 'Muted.';
      })
  };
  function buttons() {
    start.hidden = !!state?.stream?.outputActive;
    stop.hidden = !online || !state?.stream?.outputActive;
    record.hidden = !online;
    clip.hidden = !online;
    recordRow.hidden = !online;
    clip.disabled = working || !online;
    start.disabled =
      draftPending || working || !online || !connected || uncertain || !!state?.stream?.outputActive;
    stop.disabled = working || !state?.stream?.outputActive;
    record.disabled = working || !online;
    record.textContent = state?.record?.outputActive ? 'Stop Recording' : 'Start Recording';
    pauseButton.hidden = !online || !state?.record?.outputActive;
    pauseButton.disabled = working;
    pauseButton.textContent = state?.record?.outputPaused ? 'Resume' : 'Pause';
    pauseButton.setAttribute('aria-pressed', String(!!state?.record?.outputPaused));
  }
  // When OBS connects: OBS plugins that did not load and a recordings drive Windows reports a problem with, said in
  // the notice line (each problem once per app start, not again on every reconnect). Check stream readiness lists them too.
  const pcTold = new Set();
  async function pcNotice() {
    // Said a few seconds after connecting, so the usual start-up messages ("Connected.") do not cover it.
    const [r] = await Promise.all([
      call('pc-checks').catch(() => null),
      new Promise(res => setTimeout(res, 4000))
    ]);
    if (!r) return;
    const lines = [
      ...(r.drive && (r.drive.level === 'bad' || r.drive.level === 'warn') ? [r.drive.text] : []),
      ...(r.plugins || []).map(p => p.text)
    ].filter(t => t && !pcTold.has(t));
    if (!lines.length) return;
    for (const t of lines) pcTold.add(t);
    note(
      lines.length === 1
        ? lines[0]
        : lines[0] + ` (and ${lines.length - 1} more: see Tools → Check stream readiness)`
    );
  }
  window.obsPcNotice = pcNotice;
  // ---- Crash recovery ----
  // OBS went away while live or recording: if it crashed (main.cjs obs-recover reads its log and crash reports), OBS is
  // started again, and once it is back the stream (and the recording, in a new file) starts again by itself. OBS
  // closed on purpose is left closed. Also: if UniversalCollab itself closed unexpectedly while live, that is said
  // when it starts again (OBS keeps streaming on its own meanwhile).
  let resume = null; // { stream, record, since }
  const RESUME_FOR = 5 * 60000;
  async function lostWhile(st) {
    const stream = !!st?.stream?.outputActive,
      record = !!st?.record?.outputActive;
    if (!stream && !record) return;
    resume = { stream, record, since: Date.now() };
    // Give OBS a moment: a short network hiccup reconnects by itself without OBS having stopped.
    await new Promise(r => setTimeout(r, 3000));
    if (online || !resume) return;
    const r = await call('obs-recover', { bundled: useBundled() }).catch(() => null);
    if (!resume) return;
    if (r?.running) return note('Lost the connection to OBS while live. Reconnecting…');
    if (r && !r.crashed) {
      resume = null;
      return note(
        'OBS was closed while you were live. Open OBS and start the stream again when you are ready.'
      );
    }
    note(
      r?.restarted
        ? 'OBS stopped unexpectedly while you were live. Restarting OBS: the stream starts again by itself.'
        : 'OBS stopped unexpectedly while you were live. Open OBS again: UniversalCollab starts the stream again when it reconnects.' +
            (r?.why ? ' (' + r.why + ')' : '')
    );
    retryPaused = false;
  }
  async function resumeAfterCrash() {
    if (!resume) return;
    const r = resume;
    resume = null;
    if (Date.now() - r.since > RESUME_FOR) return;
    try {
      await poll(true);
      const done = [];
      if (r.stream && !state?.stream?.outputActive) {
        if (!connected || uncertain) throw Error('Reconnect to the relay, then press Start Stream.');
        await call('start', { automatic: $('obsMode').value === 'auto' });
        done.push('streaming');
      }
      if (r.record && !state?.record?.outputActive) {
        await call('record-start');
        done.push('recording (a new file)');
      }
      await poll(true);
      const gap = Math.round((Date.now() - r.since) / 1000);
      const text = done.length
        ? `Back live: OBS restarted and is ${done.join(' and ')} again after ${gap} s.`
        : 'Reconnected to OBS: it kept going, nothing was lost.';
      note(text);
      say(text);
      try {
        if (done.length && document.hidden && 'Notification' in window)
          new Notification('UniversalCollab', { body: text });
      } catch {}
    } catch (e) {
      note('OBS is back, but the stream did not start again: ' + e.message);
    }
  }
  window.obsCrashRecovery = { lostWhile: st => lostWhile(st), pending: () => resume };
  // UniversalCollab itself: remembered while OBS streams; a clean close forgets it.
  const LIVE_KEY = 'uc-live-session';
  setInterval(() => {
    try {
      if (state?.stream?.outputActive) localStorage.setItem(LIVE_KEY, String(Date.now()));
      else if (online) localStorage.removeItem(LIVE_KEY);
    } catch {}
  }, 5000);
  window.addEventListener('beforeunload', () => {
    try {
      localStorage.removeItem(LIVE_KEY);
    } catch {}
  });
  {
    let was = 0;
    try {
      was = Number(localStorage.getItem(LIVE_KEY)) || 0;
    } catch {}
    if (was && Date.now() - was < 30 * 60000) {
      const told = () => {
        note(
          state?.stream?.outputActive
            ? 'UniversalCollab closed unexpectedly while you were live. OBS kept streaming, and everything is reconnected.'
            : 'UniversalCollab closed unexpectedly while you were live. OBS is not streaming now: press Start Stream when you are ready.'
        );
        window.removeEventListener('obs-connection', once);
      };
      const once = () => online && setTimeout(told, 1500);
      window.addEventListener('obs-connection', once);
    }
  }
  function connection(value) {
    if (!value) {
      window.obsOutputs = null;
      window.studioMode?.obsLost();
    } else window.obsStuckClear?.();
    $('obsConnectionIndicator').textContent = value
      ? 'OBS: Connected'
      : retryPaused
        ? 'OBS: Disconnected'
        : paired && autoRetry
          ? 'OBS: Reconnecting'
          : 'OBS: Disconnected';
    const changed = online !== value;
    // Crash recovery: what OBS was doing when the connection was lost.
    if (changed && !value && online) lostWhile(state);
    online = value;
    window.obsConnected = value;
    if (changed) meters = false;
    if (!value) {
      state = null;
      lastAuto = '';
      editScene = '';
      signature = '';
      previewEpoch++;
      clearTimeout(previewTimer);
      window.streamCanvas.preview('');
      previewStatus.textContent = 'OBS preview unavailable — OBS is disconnected.';
      $('obsVideoFields').hidden = true;
      $('obsSettingsState').textContent = 'Connect OBS to edit these settings.';
    }
    buttons();
    if (changed) {
      window.dispatchEvent(new Event('obs-connection'));
      if (value) {
        schedulePreview();
        void autoConfigure();
        void pcNotice();
        void resumeAfterCrash();
        // However OBS connected (OBS window, automatic reconnect, included OBS), load its video and recording
        // settings so Settings → OBS shows them.
        void settingsOnConnect();
      }
      updateMeters();
    }
  }
  async function autoConfigure(force = false) {
    if (!online || !connected || uncertain || $('obsMode').value !== 'auto') return;
    const key = selected()?.key;
    if (!key || (!force && lastAuto === key)) return;
    if (configuring) return configuring;
    lastAuto = key;
    configuring = (async () => {
      try {
        await call('configure');
        say('Relay URL and key set and verified in OBS.');
      } catch (e) {
        say(e.message + ' New Stream or Start Stream will retry when ready.');
      } finally {
        configuring = null;
      }
    })();
    return configuring;
  }
  async function connect(saved, discover = false) {
    const password = $('obsPassword').value;
    $('obsPassword').value = '';
    await call(
      'connect',
      discover
        ? { discover: true, bundled: useBundled() }
        : saved
          ? { saved: true, bundled: useBundled() }
          : { port: Number($('obsPort').value), password, remember: $('obsRemember').checked }
    );
    paired = true;
    retryPaused = false;
    localStorage.setItem('uc-ui7-obs-paired', 'true');
    connection(true);
    say('OBS connected.');
    await autoConfigure();
    await poll();
    await loadSettings();
  }
  window.connectOBSAutomatically = () => connect(false, true);
  $('obsConnect').onclick = () => run(() => connect(false));
  $('obsReconnect').onclick = () => run(() => connect(true));
  $('obsDisconnect').onclick = () =>
    run(async () => {
      retryPaused = true;
      await call('disconnect');
      connection(false);
      say('OBS disconnected.');
    });
  $('obsRestore').onclick = () =>
    run(async () => {
      if (
        confirm(
          'Restore the OBS destination from before automatic relay setup? Stop OBS streaming first. Automatic mode will change it again when you connect to a relay or prepare a stream.'
        )
      ) {
        await call('restore');
        say('Previous OBS destination restored.');
      }
    });
  $('obsMode').addEventListener('change', () => {
    if ($('obsMode').value === 'auto') void autoConfigure(true);
  });
  $('newStream').addEventListener('click', () => {
    draftPending = true;
    buttons();
    void autoConfigure(true);
  });
  window.addEventListener('stream-prepared', () => {
    draftPending = false;
    buttons();
    void autoConfigure(true);
  });
  window.addEventListener('relay-state', () => {
    buttons();
    if (!connected) lastAuto = '';
    void autoConfigure();
  });
  function optionList(select, list, value) {
    const before = JSON.stringify([...select.options].map(o => [o.value, o.textContent]));
    if (before !== JSON.stringify(list)) {
      select.replaceChildren(...list.map(([v, n]) => new Option(n, v)));
    }
    select.value = value;
  }
  function transform() {
    const item = state?.items?.find(i => i.sceneItemId === selectedSource);
    $('obsTransform').hidden = !item;
    if (!item) return;
    const t = item.sceneItemTransform || {};
    for (const [id, k, fallback] of [
      ['obsSourceX', 'positionX', 0],
      ['obsSourceY', 'positionY', 0],
      ['obsSourceSX', 'scaleX', 1],
      ['obsSourceSY', 'scaleY', 1],
      ['obsSourceRotation', 'rotation', 0]
    ]) {
      if (document.activeElement !== $(id)) $(id).value = t[k] ?? fallback;
      $(id).disabled = !!item.sceneItemLocked;
    }
    $('obsTransformSave').disabled = !!item.sceneItemLocked;
  }
  function paint() {
    buttons();
    const scenes = (state.scenes || []).map(s => [s.sceneName, s.sceneName]);
    optionList($('obsEditScene'), scenes, editScene);
    const studio = !!state.studioMode;
    const sceneSig = JSON.stringify([scenes, state.current, state.preview, studio]);
    if ($('obsScenes').dataset.signature !== sceneSig) {
      $('obsScenes').dataset.signature = sceneSig;
      $('obsScenes').replaceChildren(
        ...scenes.map(([name]) => {
          const b = btn(name, async () => {
            // Studio mode: pick the preview scene; Transition puts it on the program.
            if (state.studioMode) await call('preview-scene', { sceneName: name });
            else await call('scene-switch', { sceneName: name });
            editScene = name;
            selectedSource = null;
            await poll();
          });
          b.setAttribute('aria-pressed', String(name === (studio ? state.preview : state.current)));
          b.classList.toggle('obs-program', studio && name === state.current);
          if (studio && name === state.current) b.title = 'On the OBS program';
          return b;
        })
      );
    }
    const items = state.items || [];
    const next = JSON.stringify([editScene, items]);
    if (next !== signature && !$('obsSources').contains(document.activeElement)) {
      signature = next;
      $('obsSources').replaceChildren();
      for (const item of [...items].sort((a, b) => b.sceneItemIndex - a.sceneItemIndex)) {
        const row = node('div');
        row.className = 'obs-source-row';
        const base = { sceneName: editScene, id: item.sceneItemId };
        const select = btn(item.sourceName, () => {
          selectedSource = item.sceneItemId;
          transform();
        });
        select.className = 'source-name';
        row.append(select);
        const toggle = (label, checked, op, key) => {
          const l = node('label', label),
            c = node('input');
          c.type = 'checkbox';
          c.checked = checked;
          c.setAttribute('aria-label', label + ' ' + item.sourceName);
          c.onchange = () =>
            run(async () => {
              await call(op, { ...base, [key]: c.checked });
              await poll();
            });
          l.className = 'check-row';
          l.prepend(c);
          row.append(l);
        };
        toggle('Show', item.sceneItemEnabled, 'source-visible', 'enabled');
        toggle('Lock', item.sceneItemLocked, 'source-lock', 'locked');
        for (const [text, delta] of [
          ['↑', 1],
          ['↓', -1]
        ]) {
          const b = btn(text, async () => {
            await call('source-order', { ...base, index: item.sceneItemIndex + delta });
            await poll();
          });
          b.setAttribute('aria-label', (delta === 1 ? 'Raise ' : 'Lower ') + item.sourceName);
          b.disabled = item.sceneItemIndex + delta < 0 || item.sceneItemIndex + delta >= items.length;
          row.append(b);
        }
        row.append(
          btn('Remove', async () => {
            if (confirm('Remove ' + item.sourceName + ' from this OBS scene?')) {
              await call('source-delete', base);
              selectedSource = null;
              await poll();
            }
          })
        );
        $('obsSources').append(row);
      }
    }
    optionList(
      $('obsExistingSource'),
      (state.inputs || []).map(i => [i.inputName, i.inputName]),
      $('obsExistingSource').value || (state.inputs || [])[0]?.inputName || ''
    );
    const mixer = $('obsMixer'),
      names = (state.mixer || []).map(i => i.inputName);
    if (mixer.dataset.names !== JSON.stringify(names)) {
      mixer.dataset.names = JSON.stringify(names);
      mixer.replaceChildren();
      for (const input of state.mixer || []) {
        const row = node('div');
        row.className = 'obs-mixer-row';
        row.dataset.name = input.inputName;
        row.append(node('strong', input.inputName));
        const meter = node('div');
        meter.className = 'obs-meter';
        meter.setAttribute('role', 'meter');
        meter.setAttribute('aria-valuemin', '-60');
        meter.setAttribute('aria-valuemax', '0');
        meter.setAttribute('aria-label', input.inputName + ' audio level');
        meter.append(node('span'));
        showLevel(meter, 0);
        const slider = node('input');
        slider.type = 'range';
        slider.min = -100;
        slider.max = 0;
        slider.step = 1;
        slider.setAttribute('aria-label', input.inputName + ' volume');
        slider.onchange = () =>
          run(async () => {
            await call('volume', { inputName: input.inputName, db: Number(slider.value) });
            await poll();
          });
        const mute = btn('Mute', async () => {
          const latest = state.mixer.find(i => i.inputName === input.inputName);
          await call('mute', { inputName: input.inputName, muted: !latest.inputMuted });
          await poll();
        });
        row.append(meter, slider, mute);
        mixer.append(row);
      }
    }
    for (const row of mixer.children) {
      const input = state.mixer.find(i => i.inputName === row.dataset.name),
        slider = row.querySelector('input'),
        mute = row.querySelector('button');
      if (document.activeElement !== slider)
        slider.value = Number.isFinite(input.inputVolumeDb) ? Math.max(-100, input.inputVolumeDb) : -100;
      mute.textContent = input.inputMuted ? 'Unmute' : 'Mute';
      mute.setAttribute('aria-pressed', String(input.inputMuted));
    }
    transform();
  }
  // Reads OBS's state. Skipped while the window is hidden, except every 5 seconds, so Stream Deck keys and
  // shortcuts still see whether OBS is live or recording. `fresh` (Stream Deck, shortcuts) waits for any read in
  // progress and reads again, so the decision is made on OBS's real state, not one from before the window hid.
  async function poll(fresh = false) {
    if (!bridge?.obs) return;
    if (polling) {
      if (!fresh) return;
      await polling.catch(() => {});
    }
    if (document.hidden && !fresh && Date.now() - lastPoll < 5000) return;
    polling = pollNow(fresh);
    try {
      await polling;
    } finally {
      polling = null;
    }
  }
  async function pollNow(fresh) {
    lastPoll = Date.now();
    try {
      const r = await call('state');
      connection(!!r.connected);
      if (online) {
        if (!$('studioPage').hidden || document.hidden || fresh) {
          state = await call('snapshot', { ...(editScene ? { sceneName: editScene } : {}) });
          editScene = state.sceneName;
          // Stream and recording timers for the status bar (durations count on locally between polls).
          window.obsOutputs = { stream: state.stream, record: state.record, at: Date.now() };
          // The scene on OBS's program, for the OBS scene editor in the main window (obs-editor.js).
          window.obsProgramScene = state.current || '';
          window.obsPreviewScene = state.preview || '';
          fillRecordScenes();
          void autoSplit();
          if (state.available?.includes?.('SetStudioModeEnabled'))
            window.studioMode?.fromOBS(!!state.studioMode);
          paint();
          checkVirtualCam();
        } else buttons();
      }
    } catch (e) {
      say(e.message);
      editScene = '';
    } finally {
      updateMeters();
    }
  }
  // OBS sends linear peak levels (0–1). Show them like OBS does: -60 dB at the bottom, 0 dB at the top.
  function showLevel(meter, level) {
    const db = level > 0 ? 20 * Math.log10(level) : -Infinity,
      position = Math.min(1, Math.max(0, (db + 60) / 60));
    meter.style.setProperty('--level', String(position));
    meter.setAttribute('aria-valuenow', String(Number.isFinite(db) ? Math.max(-60, Math.round(db)) : -60));
  }
  function updateMeters() {
    const next = online && !document.hidden && !$('studioPage').hidden && !$('obsMixerPanel').hidden;
    if (next === meters) return;
    meters = next;
    if (online) call('meters', { enabled: next }).catch(() => {});
  }
  $('obsEditScene').onchange = () =>
    run(async () => {
      editScene = $('obsEditScene').value;
      selectedSource = null;
      await poll();
    });
  for (const [button, op] of [
    ['obsSceneCreate', 'scene-create'],
    ['obsSceneRename', 'scene-rename'],
    ['obsSceneDelete', 'scene-delete']
  ])
    $(button).onclick = () =>
      run(async () => {
        const name = $('obsSceneName').value.trim();
        if (
          op === 'scene-delete' &&
          !confirm('Delete the OBS scene “' + editScene + '” and its scene items?')
        )
          return;
        await call(op, { sceneName: op === 'scene-create' ? name : editScene, newName: name });
        editScene = op === 'scene-delete' ? '' : name;
        selectedSource = null;
        await poll();
      });
  // Add OBS source → Create a new source (obs-sources.cjs): webcam, screen, window, game, microphone, desktop audio,
  // image, video file, text or web page, then pick which camera / screen / window / microphone from OBS's own list.
  {
    const box = node('section');
    box.id = 'obsNewSource';
    box.className = 'obs-new-source';
    const type = node('select');
    type.id = 'obsNewSourceType';
    type.setAttribute('aria-label', 'Kind of source');
    const label = (text, input) => {
      const l = node('label', text);
      l.append(input);
      return l;
    };
    const nameInput = node('input');
    nameInput.id = 'obsNewSourceName';
    nameInput.maxLength = 256;
    const textInput = node('textarea');
    textInput.id = 'obsNewSourceText';
    textInput.rows = 2;
    textInput.maxLength = 2000;
    const urlInput = node('input');
    urlInput.id = 'obsNewSourceUrl';
    urlInput.type = 'url';
    urlInput.placeholder = 'https://…';
    const widthInput = node('input'),
      heightInput = node('input');
    widthInput.id = 'obsNewSourceWidth';
    heightInput.id = 'obsNewSourceHeight';
    for (const [i, v] of [
      [widthInput, '1920'],
      [heightInput, '1080']
    ]) {
      i.type = 'number';
      i.min = '1';
      i.value = v;
    }
    let file = '';
    const fileInfo = node('span', 'No file chosen');
    const pick = btn('Choose file…', async () => {
      const r = await call('source-pick-file', { type: type.value });
      if (r.canceled) return;
      file = r.file;
      fileInfo.textContent = file.split(/[\\/]/).pop();
      if (!nameInput.value || nameInput.dataset.auto === 'true') {
        nameInput.value = fileInfo.textContent.replace(/\.[^.]+$/, '');
        nameInput.dataset.auto = 'true';
      }
    });
    pick.id = 'obsNewSourceFile';
    const fields = {
      text: [label('Text', textInput)],
      browser: [label('Web address', urlInput), label('Width', widthInput), label('Height', heightInput)],
      image: [pick, fileInfo],
      media: [pick, fileInfo]
    };
    const extra = node('div');
    extra.className = 'obs-new-source-fields';
    const chooseRow = node('div');
    chooseRow.hidden = true;
    const choose = node('select');
    choose.id = 'obsNewSourceChoice';
    const chooseLabel = node('label', 'Use');
    chooseLabel.append(choose);
    chooseRow.append(chooseLabel);
    const create = btn('Create source', async () => {
      if (!editScene) throw Error('Choose the OBS scene to add it to first.');
      const r = await call('source-create', {
        sceneName: editScene,
        type: type.value,
        name: nameInput.value,
        text: textInput.value,
        url: urlInput.value,
        width: Number(widthInput.value),
        height: Number(heightInput.value),
        file
      });
      say('Added ' + r.inputName + ' to ' + editScene + '.');
      chooseRow.hidden = !r.property;
      if (r.property) {
        choose.replaceChildren(...r.items.map(i => new Option(i.name, String(i.value))));
        if (r.current !== null && r.current !== undefined) choose.value = String(r.current);
        choose.dataset.input = r.inputName;
        choose.dataset.property = r.property;
        choose.dataset.numeric = String(typeof r.items[0]?.value === 'number');
        chooseLabel.firstChild.textContent = 'Use ';
      }
      nameInput.value = '';
      file = '';
      fileInfo.textContent = 'No file chosen';
      await poll(true);
    });
    create.id = 'obsNewSourceCreate';
    choose.onchange = () =>
      run(async () => {
        const value = choose.dataset.numeric === 'true' ? Number(choose.value) : choose.value;
        await call('source-choose', {
          inputName: choose.dataset.input,
          property: choose.dataset.property,
          value
        });
        say(choose.dataset.input + ': ' + choose.selectedOptions[0]?.textContent);
      });
    function showFields() {
      extra.replaceChildren(...(fields[type.value] || []));
      const t = [...type.options].find(o => o.value === type.value);
      if (!nameInput.value || nameInput.dataset.auto === 'true') {
        nameInput.value = t ? t.textContent.replace(/ \(.*\)$/, '') : '';
        nameInput.dataset.auto = 'true';
      }
    }
    nameInput.oninput = () => (nameInput.dataset.auto = 'false');
    type.onchange = () => {
      file = '';
      fileInfo.textContent = 'No file chosen';
      chooseRow.hidden = true;
      showFields();
    };
    box.append(
      node('h3', 'Create a new source'),
      label('Kind', type),
      label('Name', nameInput),
      extra,
      create,
      chooseRow
    );
    $('obsSourceAdd').after(box);
    // Which kinds this OBS has: read when OBS connects and each time the Add OBS source window opens.
    async function loadTypes() {
      if (!online) return;
      const r = await call('source-types').catch(() => []);
      const types = Array.isArray(r) ? r : [];
      const keep = type.value;
      type.replaceChildren(...types.map(t => new Option(t.label, t.type)));
      if (types.some(t => t.type === keep)) type.value = keep;
      box.hidden = !types.length;
      showFields();
    }
    window.addEventListener('obs-connection', loadTypes);
    window.refreshObsSourceTypes = loadTypes;
  }
  $('obsSourceAdd').onclick = () =>
    run(async () => {
      await call('source-add', { sceneName: editScene, sourceName: $('obsExistingSource').value });
      await poll();
    });
  $('obsTransformSave').onclick = () =>
    run(async () => {
      await call('source-transform', {
        sceneName: editScene,
        id: selectedSource,
        x: Number($('obsSourceX').value),
        y: Number($('obsSourceY').value),
        scaleX: Number($('obsSourceSX').value),
        scaleY: Number($('obsSourceSY').value),
        rotation: Number($('obsSourceRotation').value)
      });
      await poll();
    });
  const videoMap = {
    baseWidth: 'obsBaseWidth',
    baseHeight: 'obsBaseHeight',
    outputWidth: 'obsOutputWidth',
    outputHeight: 'obsOutputHeight',
    fpsNumerator: 'obsFPSNum',
    fpsDenominator: 'obsFPSDen'
  };
  async function settingsOnConnect() {
    try {
      await loadSettings();
    } catch (e) {
      $('obsSettingsState').textContent =
        'Could not read the OBS settings: ' + (e?.message || 'no answer') + ' Choose Refresh OBS settings.';
    }
  }
  async function loadSettings() {
    if (!online) return;
    const s = await call('settings');
    for (const [k, id] of Object.entries(videoMap)) $(id).value = s.video[k];
    $('obsRecordDirectory').value = s.record?.recordDirectory || '';
    for (const id of ['obsRecordDirectorySave', 'obsRecordDirectoryBrowse', 'obsRecordDirectoryOpen'])
      $(id).disabled = !s.record;
    void recordFolderInfo();
    void recordSceneInfo();
    $('obsVideoFields').hidden = false;
    $('obsSettingsState').textContent = 'Connected to OBS. Changes apply to its current profile.';
  }
  $('obsSettingsLoad').onclick = () => run(loadSettings);
  $('obsVideoSave').onclick = () =>
    run(async () => {
      await call(
        'video',
        Object.fromEntries(Object.entries(videoMap).map(([k, id]) => [k, Number($(id).value)]))
      );
      stopLive(false);
      live.offPolls = 0;
      live.retryAt = 0;
      schedulePreview();
      await loadSettings();
      say('OBS video settings saved.');
    });
  // Recordings folder: where OBS saves recordings and clips (record-folder.cjs checks it before OBS uses it).
  async function recordFolderInfo() {
    const info = $('obsRecordFolderInfo');
    const r = await window.relayDesktop?.diskSpace?.().catch(() => null);
    info.textContent = r?.ok
      ? (r.data.freeBytes / 1073741824).toFixed(1) +
        ' GB free on ' +
        r.data.drive +
        '. Applies to the next recording or clip; recordings already saved stay where they are.'
      : 'Applies to the next recording or clip; recordings already saved stay where they are.';
  }
  async function recordFolderSaved(r) {
    if (r?.canceled) return;
    $('obsRecordDirectory').value = r.directory;
    say('Recordings and clips will now be saved in ' + r.directory + '.');
    note('Recordings folder: ' + r.directory);
    await recordFolderInfo();
  }
  $('obsRecordDirectorySave').onclick = () =>
    run(async () =>
      recordFolderSaved(await call('record-directory', { directory: $('obsRecordDirectory').value }))
    );
  $('obsRecordDirectoryBrowse').onclick = () =>
    run(async () => recordFolderSaved(await call('record-dir-browse')));
  $('obsAutoRecord').checked = autoRecord.start;
  $('obsAutoRecordStop').checked = autoRecord.stop;
  $('obsAutoRecordStop').disabled = !autoRecord.start;
  $('obsAutoRecord').onchange = () => {
    autoRecord.start = $('obsAutoRecord').checked;
    $('obsAutoRecordStop').disabled = !autoRecord.start;
    saveAuto();
  };
  $('obsAutoRecordStop').onchange = () => {
    autoRecord.stop = $('obsAutoRecordStop').checked;
    saveAuto();
  };
  // New file every N minutes (Settings → OBS): a crash or a full drive then loses at most one part.
  $('obsRecordSplit').value = String(splitMinutes);
  $('obsRecordSplit').onchange = () => {
    splitMinutes = Number($('obsRecordSplit').value) || 0;
    try {
      localStorage.setItem(SPLIT_KEY, String(splitMinutes));
    } catch {}
  };
  async function autoSplit() {
    const r = state?.record;
    if (!r?.outputActive) {
      splitAt = 0;
      return;
    }
    if (!splitMinutes || r.outputPaused || splitting || !Number.isFinite(r.outputDuration)) return;
    if (r.outputDuration < splitAt) splitAt = 0;
    if (r.outputDuration - splitAt < splitMinutes * 60000) return;
    splitting = true;
    splitAt = r.outputDuration;
    try {
      await call('record-split');
      note('Recording continues in a new file (every ' + splitMinutes + ' minutes).');
    } catch (e) {
      note(e.message);
      // Do not try again every few seconds.
      splitMinutes = 0;
      $('obsRecordSplit').value = '0';
    } finally {
      splitting = false;
    }
  }
  $('obsRecordDirectoryOpen').onclick = () => run(async () => void (await call('record-dir-open')));
  // Tools → Recordings folder (after Settings → OBS is open): bring the folder setting into view with the OBS
  // settings freshly loaded.
  window.openRecordingsFolderSettings = async () => {
    // Read again each time: the folder may have been changed in OBS itself.
    if (online) await settingsOnConnect();
    if (!online)
      $('obsSettingsState').textContent = 'Connect OBS to choose where recordings and clips are saved.';
    setTimeout(() => {
      $('obsRecordFolder').scrollIntoView({ block: 'center' });
      $('obsRecordDirectoryBrowse').focus();
    }, 50);
  };
  // Recording scene: which scene Source Record records, and whether the plugin is in OBS.
  const saveRecScene = () => {
    try {
      localStorage.setItem(REC_KEY, JSON.stringify(recScene));
    } catch {}
  };
  function fillRecordScenes() {
    const names = (state?.scenes || []).map(x => x.sceneName);
    const select = $('obsRecordSceneName');
    const busy = !!state?.record?.outputActive;
    select.disabled = $('obsRecordWhat').disabled = $('obsRecordAudio').disabled = busy;
    $('obsRecordWhat').value = recScene.what;
    $('obsRecordAudio').value = String(recScene.audio);
    const sig = JSON.stringify([names, recScene.scene]);
    if (sig === recScenesSig) return;
    recScenesSig = sig;
    const options = names.map(n => new Option(n, n));
    if (recScene.scene && !names.includes(recScene.scene))
      options.unshift(new Option(recScene.scene + ' (not in OBS now)', recScene.scene));
    select.replaceChildren(
      new Option(names.length ? 'Choose a scene…' : 'Connect OBS to list scenes', ''),
      ...options
    );
    select.value = recScene.scene;
  }
  async function recordSceneInfo() {
    fillRecordScenes();
    const info = $('obsRecordSceneInfo'),
      get = $('obsSourceRecordGet');
    const scene = recScene.scene,
      what = recScene.what;
    let text = '',
      bad = false,
      r = null;
    if (online)
      try {
        r = await call('scene-record-info');
      } catch (e) {
        text = 'Could not check Source Record: ' + e.message;
        bad = true;
      }
    get.hidden = r?.installed === true;
    if (!online) text = 'Connect OBS to set up a recording scene.';
    else if (r?.installed === false) {
      text =
        'Source Record is not installed in OBS. Choose Get Source Record, download the installer for your OBS version, close OBS, run the installer, then start OBS again and choose Check again.';
      bad = what !== 'program';
    } else if (r) {
      const plugin =
        r.installed === true
          ? 'Source Record is installed. '
          : "This OBS can't tell UniversalCollab whether Source Record is installed (OBS 30.2 or newer can); Start Recording says so if it is missing. ";
      if (what === 'program') text = plugin + 'Start Recording records what is on stream, as usual.';
      else if (!scene) {
        text = plugin + 'Choose the scene to record.';
        bad = true;
      } else
        text =
          plugin +
          (r.active ? 'Recording "' + scene + '" now. ' : '') +
          'Start Recording records "' +
          scene +
          '"' +
          (what === 'both' ? ' and what is on stream, as two files,' : ' on its own,') +
          ' in the recordings folder, ' +
          (recScene.audio === -1
            ? 'with all six OBS audio tracks, each kept separate in the file for editing (in OBS: Edit → Advanced Audio Properties chooses which sources are on each track; use MKV or MP4).'
            : recScene.audio === 0
              ? "with only the sound of the sources inside that scene (not OBS's Desktop Audio or Mic/Aux from Settings → Audio)."
              : recScene.audio === 1
                ? 'with the same sound as the stream (OBS audio Track 1).'
                : 'with OBS audio Track ' +
                  recScene.audio +
                  ' (in OBS: Edit → Advanced Audio Properties chooses which sources are on each track).') +
          ' The stream keeps sending the scene that is live.';
    }
    info.textContent = text;
    info.classList.toggle('bad', bad);
  }
  $('obsRecordWhat').onchange = () => {
    recScene.what = $('obsRecordWhat').value;
    saveRecScene();
    void recordSceneInfo();
  };
  $('obsRecordSceneName').onchange = () => {
    recScene.scene = $('obsRecordSceneName').value;
    saveRecScene();
    void recordSceneInfo();
  };
  $('obsRecordAudio').onchange = () => {
    recScene.audio = Number($('obsRecordAudio').value);
    saveRecScene();
    void recordSceneInfo();
  };
  $('obsRecordSceneCheck').onclick = () => run(recordSceneInfo);
  $('obsSourceRecordGet').onclick = () => run(async () => void (await call('source-record-page')));
  // Vertical recording (Aitum Vertical): the setting, and whether OBS has the plugin and a vertical canvas.
  async function paintVertical() {
    const info = $('obsRecordVerticalInfo');
    $('obsRecordVertical').checked = recScene.vertical === true;
    if (!online) {
      info.textContent = 'Connect OBS to check for Aitum Vertical.';
      return;
    }
    const v = await call('vertical-info').catch(() => null);
    let text,
      bad = false;
    if (!v) text = 'Could not ask OBS about Aitum Vertical.';
    else if (!v.installed) {
      text = 'Aitum Vertical is not installed in OBS. Get it, restart OBS, then set up its Vertical dock.';
      bad = recScene.vertical;
    } else if (!v.canvas) {
      text =
        'Aitum Vertical ' +
        v.version +
        ' is installed. In OBS, open its Vertical dock once to set up the vertical canvas.';
      bad = recScene.vertical;
    } else
      text =
        'Aitum Vertical ' +
        v.version +
        ' is ready.' +
        (recScene.vertical
          ? ' Start Recording also records the vertical canvas; Pause and Mark include it. Its folder, format and encoder are set in OBS: Vertical dock → gear → Recording.'
          : '') +
        (v.recording ? ' Recording vertical now.' : '');
    info.textContent = text;
    info.classList.toggle('bad', !!bad);
  }
  $('obsRecordVertical').onchange = () => {
    recScene.vertical = $('obsRecordVertical').checked;
    try {
      localStorage.setItem(REC_KEY, JSON.stringify(recScene));
    } catch {}
    void paintVertical();
  };
  $('obsVerticalGet').onclick = () => run(async () => void (await call('vertical-page')));
  $('obsVerticalCheck').onclick = () => void paintVertical();
  window.addEventListener('obs-connection', () => void paintVertical());
  void paintVertical();
  $('obsPreviewEnabled').checked = pref.enabled;
  $('obsPreviewRate').value = String(pref.rate);
  $('obsPreviewWidth').value = String(pref.width);
  {
    const label = node('label', 'Preview type');
    const mode = node('select');
    mode.id = 'obsPreviewMode';
    for (const [value, text] of [
      ['live', 'Live video · full quality (OBS Virtual Camera)'],
      ['snapshots', 'Snapshots · uses the rate and width below']
    ]) {
      const o = node('option', text);
      o.value = value;
      mode.append(o);
    }
    mode.value = pref.mode;
    label.append(mode);
    $('obsPreviewRate').closest('label').before(label);
  }
  const live = {
    error: '',
    stream: null,
    starting: false,
    failed: 0,
    retryAt: 0,
    epoch: 0,
    offPolls: 0,
    stoppedInOBS: false
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Studio mode: the Virtual Camera (OBS's program) feeds the Program pane and snapshots of the
  // OBS preview scene fill the editor. With the relay video live, Program shows the relay instead.
  const studioOn = () => !!window.studioMode?.enabled;
  function showLive(stream) {
    // OBS's program as live video (Virtual Camera), also for the OBS scene editor in the main window.
    window.obsLiveStream = stream || null;
    window.dispatchEvent(new Event('obs-live-stream'));
    if (studioOn()) {
      window.streamCanvas.live?.(null);
      window.studioMode.program(stream);
    } else {
      window.studioMode?.program(null);
      window.streamCanvas.live?.(stream);
    }
  }
  function liveWanted() {
    return (
      pref.mode === 'live' &&
      !live.stoppedInOBS &&
      previewAllowed() &&
      !(studioOn() && window.relayVideoActive) &&
      !!navigator.mediaDevices?.getUserMedia
    );
  }
  function stopLive(releaseCamera) {
    live.epoch++;
    if (live.stream) {
      for (const t of live.stream.getTracks()) t.stop();
      live.stream = null;
      showLive(null);
    }
    if (releaseCamera && online) call('virtualcam', { enabled: false }).catch(() => {});
  }
  async function startLive() {
    if (live.stream || live.starting || Date.now() < live.retryAt) return;
    live.starting = true;
    const epoch = ++live.epoch;
    try {
      await call('virtualcam', { enabled: true });
      let device = null;
      for (let i = 0; i < 15 && !device; i++) {
        device = (await navigator.mediaDevices.enumerateDevices()).find(
          d => d.kind === 'videoinput' && /obs/i.test(d.label) && /virtual/i.test(d.label)
        );
        if (!device) await sleep(300);
      }
      if (!device) throw Error('Windows did not list the OBS Virtual Camera.');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: { exact: device.deviceId },
          width: { ideal: 3840 },
          height: { ideal: 2160 },
          frameRate: { ideal: 60 }
        }
      });
      if (epoch !== live.epoch || !liveWanted()) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      const track = stream.getVideoTracks()[0];
      live.stream = stream;
      live.failed = 0;
      live.offPolls = 0;
      clearTimeout(previewTimer);
      previewTimer = null;
      track.onended = () => {
        if (live.stream !== stream) return;
        stopLive(false);
        live.retryAt = Date.now() + 3000;
        schedulePreview();
      };
      showLive(stream);
      if (live.error) say('Live OBS preview is running.');
      live.error = '';
      const v = track.getSettings();
      previewStatus.textContent =
        'Live OBS preview · ' +
        (v.width || '?') +
        '×' +
        (v.height || '?') +
        ' · ' +
        Math.round(v.frameRate || 0) +
        ' FPS · no audio';
    } catch (e) {
      if (epoch === live.epoch) {
        live.failed++;
        live.retryAt = Date.now() + Math.min(30000, 3000 * live.failed);
        const message = e?.message || 'camera error';
        if (message !== live.error)
          say('Live OBS preview unavailable: ' + message + ' Showing snapshots until it works.');
        live.error = message;
      }
    } finally {
      live.starting = false;
    }
  }
  function checkVirtualCam() {
    if (pref.mode !== 'live' || !state || state.virtualCam === null || state.virtualCam === undefined) return;
    if (state.virtualCam) {
      live.offPolls = 0;
      if (live.stoppedInOBS) {
        live.stoppedInOBS = false;
        live.retryAt = 0;
        schedulePreview();
      }
      return;
    }
    if (live.stream && ++live.offPolls >= 2) {
      stopLive(false);
      live.stoppedInOBS = true;
      say(
        'The OBS Virtual Camera was stopped in OBS, so the preview is showing snapshots. Start it in OBS again to return to live video.'
      );
      schedulePreview();
    }
  }
  function previewAllowed() {
    return (
      (!window.relayVideoActive || studioOn()) &&
      pref.enabled &&
      online &&
      !document.hidden &&
      !$('studioPage').hidden &&
      !$('canvasPanel').hidden
    );
  }
  let previewStarted = 0,
    previewFrames = 0,
    previewMeasured = performance.now(),
    previewActual = 0;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = null;
    if (!pref.enabled) {
      stopLive(true);
      window.streamCanvas.preview('');
      previewStatus.textContent = 'OBS preview is off.';
      return;
    }
    if (pref.mode !== 'live') stopLive(true);
    if (!previewAllowed()) {
      stopLive(false);
      return;
    }
    if (live.stream && !liveWanted()) stopLive(false);
    if (liveWanted()) {
      if (live.stream && !studioOn()) return;
      if (!live.stream) void startLive();
    }
    previewTimer = setTimeout(preview, Math.max(0, pref.rate - (performance.now() - previewStarted)));
  }
  async function preview() {
    previewTimer = null;
    if (previewBusy || !previewAllowed() || (live.stream && !studioOn())) return;
    previewBusy = true;
    previewStarted = performance.now();
    const epoch = previewEpoch;
    try {
      const r = await call('preview', { width: pref.width, ...(studioOn() ? { scene: 'preview' } : {}) });
      if (epoch === previewEpoch && previewAllowed()) {
        window.streamCanvas.preview(r.image);
        previewFrames++;
        const elapsed = performance.now() - previewMeasured;
        if (elapsed >= 1000) {
          previewActual = (previewFrames * 1000) / elapsed;
          previewFrames = 0;
          previewMeasured = performance.now();
        }
        previewStatus.textContent =
          (studioOn() ? 'OBS preview scene · ' : 'OBS preview · ') +
          previewActual.toFixed(1) +
          ' updates/s · target ' +
          Math.round(1000 / pref.rate) +
          ' FPS' +
          (pref.mode === 'live' && live.error ? ' · live video unavailable: ' + live.error : '');
      }
    } catch (e) {
      window.streamCanvas.preview('');
      previewStatus.textContent = 'OBS preview unavailable: ' + e.message;
    } finally {
      previewBusy = false;
      schedulePreview();
    }
  }
  for (const id of ['obsPreviewEnabled', 'obsPreviewMode', 'obsPreviewRate', 'obsPreviewWidth'])
    $(id).onchange = () => {
      live.stoppedInOBS = false;
      live.retryAt = 0;
      live.failed = 0;
      pref = {
        enabled: $('obsPreviewEnabled').checked,
        mode: $('obsPreviewMode').value === 'snapshots' ? 'snapshots' : 'live',
        rate: Number($('obsPreviewRate').value),
        width: Number($('obsPreviewWidth').value)
      };
      localStorage.setItem('uc-ui6-preview', JSON.stringify(pref));
      previewEpoch++;
      schedulePreview();
    };
  window.addEventListener('studio-mode', () => {
    showLive(live.stream);
    previewEpoch++;
    schedulePreview();
    void poll();
  });
  document.addEventListener('visibilitychange', () => {
    previewEpoch++;
    schedulePreview();
    updateMeters();
    if (!document.hidden) void poll();
  });
  for (const b of document.querySelectorAll('[data-page]'))
    b.addEventListener('click', () => {
      previewEpoch++;
      schedulePreview();
      updateMeters();
      void poll();
    });
  bridge?.onOBS?.(e => {
    // A recording-scene recording OBS started by itself (filter left on from an earlier session) was stopped, or one
    // started here carries on after a restart.
    if (e.type === 'scene-rec-leftovers') {
      const names = (e.stopped || []).map(x => '"' + x + '"').join(', ');
      if (names)
        note(
          `OBS had started recording the scene ${names} by itself when it opened (left switched on from an earlier session). UniversalCollab stopped it; what it recorded is in your recordings folder.`
        );
      else if (e.adopted)
        note(
          `The recording scene "${e.adopted}" is still recording from before the restart. Stop Recording ends it.`
        );
      void poll(true);
      return;
    }
    if (e.type === 'connection') {
      if (!e.connected) stopLive(false);
      connection(e.connected);
      if (!e.connected) say('OBS disconnected. Reconnect in Settings → OBS.');
    } else if (e.type === 'meters' && meters) {
      for (const row of $('obsMixer').children) {
        const input = e.inputs.find(i => i.name === row.dataset.name);
        showLevel(row.querySelector('.obs-meter'), input?.level || 0);
      }
    }
  });
  window.addEventListener('beforeunload', () => {
    clearTimeout(previewTimer);
    stopLive(false);
    if (online) call('meters', { enabled: false }).catch(() => {});
  });
  async function setupBundled() {
    try {
      bundled = await call('bundled-info');
    } catch {
      bundled = { available: false };
    }
    if (!bundled.available) return;
    // Existing users who already paired their own OBS keep it until they switch.
    if (!obsSource) {
      obsSource = paired ? 'own' : 'bundled';
      localStorage.setItem('uc-obs-source', obsSource);
      if (obsSource === 'own')
        say('This version includes OBS. Switch to it in Settings → OBS → OBS connection settings.');
    }
    const box = node('div');
    box.id = 'bundledOBSBox';
    box.className = 'bundled-obs';
    const label = node('label', 'OBS to use');
    const select = node('select');
    select.id = 'obsSource';
    for (const [v, t] of [
      ['bundled', 'OBS included with UniversalCollab (recommended)'],
      ['own', 'My own OBS installation']
    ]) {
      const o = node('option', t);
      o.value = v;
      select.append(o);
    }
    select.value = obsSource;
    label.append(select);
    const info = node('p');
    info.id = 'bundledOBSStatus';
    info.className = 'hint';
    const start = btn('Start included OBS', async () => {
      retryPaused = false;
      say('Starting the included OBS…');
      await connect(false, true);
    });
    start.id = 'bundledOBSStart';
    const show = btn('Open OBS window', async () => {
      const r = await call('bundled-show');
      say(
        r.shown
          ? 'OBS window opened. When finished, choose Hide OBS window (or OBS tray icon → Hide); closing the OBS window closes OBS.'
          : showResult({ ...r, shown: false })
      );
    });
    show.id = 'bundledOBSShow';
    const hide = btn('Hide OBS window', async () => {
      const r = await call('bundled-hide');
      say(
        r.hidden && /^minimized/.test(r.how || '')
          ? 'OBS window minimised. To have it go to the tray instead, in OBS: Settings → General → System Tray → tick "Minimize to system tray when minimized".'
          : r.hidden
            ? 'OBS window hidden; OBS keeps running in the system tray.'
            : 'Hide OBS from its tray icon: right-click → Hide.' + (r.how ? ' (' + r.how + ')' : '')
      );
    });
    hide.id = 'bundledOBSHide';
    // Last resort when OBS will not appear: restart it with its saved window position removed, then show it.
    const reset = btn('Reset OBS window position', async () => {
      if (!confirm('Close the included OBS, reset where its window opens, and start it again?')) return;
      say('Restarting OBS with its window in the middle of your main screen…');
      retryPaused = false;
      await call('bundled-reset-window');
      connection(false);
      await connect(false, true);
      const r = await call('bundled-show').catch(() => null);
      say(
        r?.shown
          ? 'OBS window opened in the middle of your main screen.'
          : 'OBS restarted. Open it from its tray icon: right-click → Show.'
      );
      await paintBundled();
    });
    reset.id = 'bundledOBSReset';
    const stop = btn('Close included OBS', async () => {
      retryPaused = true;
      await call('bundled-stop');
      connection(false);
      say('Included OBS closed.');
    });
    stop.id = 'bundledOBSStop';
    box.append(label, info, start, show, hide, reset, stop);
    const intro = $('automaticOBS').querySelector('p');
    $('automaticOBS').insertBefore(box, intro);
    const manual = [
      intro,
      $('obsPort').closest('label'),
      $('obsPassword').closest('label'),
      $('obsRemember').closest('label'),
      $('obsConnect'),
      $('obsReconnect')
    ];
    async function paintBundled() {
      try {
        bundled = { ...(await call('bundled-info')), available: true };
      } catch {}
      const on = useBundled();
      for (const n of manual) if (n) n.hidden = on;
      start.hidden = show.hidden = hide.hidden = reset.hidden = stop.hidden = !on;
      start.disabled = online && bundled.running;
      show.disabled = hide.disabled = stop.disabled = !bundled.running;
      info.hidden = !on;
      info.textContent = bundled.running
        ? 'The included OBS' +
          (bundled.version ? ' ' + bundled.version : '') +
          ' is running in the background (system tray). UniversalCollab starts it and closes it for you.'
        : bundled.error ||
          (bundled.closedByUser
            ? 'The included OBS was closed. Start it again here.'
            : 'The included OBS starts automatically with UniversalCollab.');
    }
    select.onchange = () =>
      run(async () => {
        obsSource = select.value;
        localStorage.setItem('uc-obs-source', obsSource);
        retryPaused = false;
        if (online) {
          await call('disconnect');
          connection(false);
        }
        if (obsSource === 'own' && bundled.running) await call('bundled-stop');
        await paintBundled();
        if (useBundled()) await connect(false, true);
        else say('Using your own OBS. Enable its WebSocket server and connect below.');
      });
    window.addEventListener('obs-connection', () => void paintBundled());
    setInterval(() => {
      if ($('obsPairWindow').open) void paintBundled();
    }, 2000);
    await paintBundled();
  }
  await setupBundled();
  // Your own OBS (not the included one): optionally start it with UniversalCollab, minimized to the tray.
  // Auto-reconnect then connects to it once its WebSocket server is up.
  function setupOwnOBS() {
    const box = node('div');
    box.id = 'ownOBSBox';
    box.className = 'own-obs';
    const check = node('input');
    check.type = 'checkbox';
    check.id = 'ownOBSAutostart';
    const label = node('label');
    label.className = 'check-row';
    label.append(check, ' Start my OBS with UniversalCollab, minimized to the tray');
    const closeCheck = node('input');
    closeCheck.type = 'checkbox';
    closeCheck.id = 'ownOBSCloseOnQuit';
    const closeLabel = node('label');
    closeLabel.className = 'check-row';
    closeLabel.append(closeCheck, ' Close my OBS when UniversalCollab closes');
    const where = node('p');
    where.className = 'hint';
    where.id = 'ownOBSPath';
    const find = btn('Choose OBS program…', async () => paint(await call('own-obs-browse')));
    find.id = 'ownOBSBrowse';
    box.append(label, closeLabel, where, find);
    $('automaticOBS').insertBefore(box, $('obsFeedback'));
    function paint(info) {
      check.checked = !!info?.enabled;
      closeCheck.checked = !!info?.closeOnQuit;
      where.textContent = info?.found
        ? 'OBS: ' + info.path + (info.chosen ? '' : ' (found automatically)')
        : 'OBS was not found. Choose obs64.exe (usually in C:\\Program Files\\obs-studio\\bin\\64bit).';
    }
    check.onchange = () => run(async () => paint(await call('own-obs-set', { enabled: check.checked })));
    closeCheck.onchange = () =>
      run(async () => paint(await call('own-obs-set', { closeOnQuit: closeCheck.checked })));
    const refresh = async () => {
      box.hidden = useBundled();
      if (!box.hidden) paint(await call('own-obs-info').catch(() => null));
    };
    setInterval(() => $('obsPairWindow').open && void refresh(), 2000);
    void refresh();
  }
  setupOwnOBS();
  if (!useBundled())
    call('own-obs-autostart')
      .then(r => {
        if (r?.started) say('Starting your OBS in the system tray…');
      })
      .catch(e => say(e.message));
  $('obsAutoReconnect').checked = autoRetry;
  $('obsAutoReconnect').onchange = () => {
    autoRetry = $('obsAutoReconnect').checked;
    retryPaused = false;
    localStorage.setItem('uc-ui7-obs-retry', String(autoRetry));
    connection(online);
  };
  // OBS open but not accepting connections for 20 seconds: say why, from what OBS itself reports (obs-diagnose.cjs:
  // Safe Mode, a question waiting, its connection failing to open, the wrong password or port, a crash or a plugin
  // that failed to load), with Show OBS / Restart OBS for the included OBS. Checked again every 30 seconds.
  const STUCK =
    'OBS is open but not accepting connections. If OBS is asking whether to run in Safe Mode, choose Run Normally (open OBS from the system tray if you cannot see the question). If OBS is already in Safe Mode, close it and open it again normally.';
  const stuckBox = node('div');
  stuckBox.id = 'obsStuck';
  stuckBox.className = 'obs-stuck';
  stuckBox.setAttribute('role', 'alert');
  stuckBox.hidden = true;
  status.after(stuckBox);
  let failedSince = 0,
    stuckShown = false,
    stuckText = '',
    stuckAt = 0;
  // Tools → Show OBS window (and Show OBS above): the included OBS, or your own OBS, shown on a screen and in front,
  // also when OBS thinks it is already showing but its window is off every screen.
  window.showOBSWindow = async () => {
    const r = await call('obs-window-show', { bundled: useBundled() }).catch(e => ({ error: e.message }));
    say(showResult(r));
    return r;
  };
  // What Show OBS did, in words, with the window script's report at the end (where the window was, where it is
  // now, the screen used) so a window that still cannot be seen can be explained from the details.
  function showResult(r) {
    const how = r?.how || r?.error || 'no answer';
    if (/^no-obs/.test(how)) return 'OBS is not running.';
    if (/cloaked/.test(how))
      return (
        'OBS is open on another Windows desktop. Press Windows+Tab, then drag OBS onto this desktop. (' +
        how +
        ')'
      );
    if (r?.shown)
      return 'OBS window shown on this screen. If you still cannot see it, press Alt+Tab. (' + how + ')';
    if (/^no-window/.test(how))
      return (
        'OBS is running but has no main window yet. Use Settings → OBS → Reset OBS window position. (' +
        how +
        ')'
      );
    return 'Could not show OBS. Use Settings → OBS → Reset OBS window position. (' + how + ')';
  }
  window.obsShowResult = showResult;
  async function explainStuck() {
    stuckAt = Date.now();
    let d = await call('obs-diagnose', { bundled: useBundled() }).catch(() => null);
    // OBS connected while this was being worked out: nothing to explain.
    if (!d?.running || online) return false;
    if (!d.text) d = { ...d, text: STUCK, actions: [] };
    const text = node('p', d.text);
    const row = node('div');
    row.className = 'buttons';
    if (d.actions?.includes('show')) row.append(btn('Show OBS', () => window.showOBSWindow()));
    if (d.actions?.includes('restart'))
      row.append(
        btn('Restart OBS', async () => {
          say('Restarting the included OBS…');
          await call('bundled-restart');
          failedSince = Date.now();
          stuckShown = false;
          stuckText = '';
          stuckBox.hidden = true;
        })
      );
    if (d.actions?.includes('use-included'))
      row.append(
        btn('Use the included OBS', () => {
          const select = $('obsSource');
          if (!select) return;
          select.value = 'bundled';
          select.onchange?.();
          stuckBox.hidden = true;
        })
      );
    if (d.actions?.includes('settings'))
      row.append(btn('OBS connection settings', () => $('manageOBS')?.click()));
    if (d.facts) {
      const copy = node('button', 'Copy details');
      copy.type = 'button';
      copy.onclick = () => navigator.clipboard?.writeText(JSON.stringify(d.facts, null, 2)).catch(() => {});
      row.append(copy);
    }
    stuckBox.replaceChildren(text, row);
    stuckBox.hidden = false;
    if (d.text !== stuckText) {
      stuckText = d.text;
      say(d.text);
      note(d.text);
    }
    return true;
  }
  // However OBS comes back (a retry, Connect, the included OBS starting), the "cannot reach" help goes away.
  window.obsStuckClear = () => {
    failedSince = 0;
    if (stuckText && $('notice')?.textContent === stuckText) note('OBS connected.');
    if (stuckText && status.textContent === stuckText) say('OBS connected.');
    stuckShown = false;
    stuckText = '';
    stuckBox.hidden = true;
  };
  async function retry() {
    if (!bridge?.obs || online || retrying || working || !paired || !autoRetry || retryPaused) return;
    retrying = true;
    try {
      await call('connect', { retry: true, bundled: useBundled() });
      connection(true);
      say('OBS reconnected.');
      failedSince = 0;
      if (stuckShown && $('notice').textContent === stuckText) note('OBS connected.');
      stuckShown = false;
      stuckText = '';
      stuckBox.hidden = true;
      await poll();
    } catch {
      connection(false);
      failedSince ||= Date.now();
      if (!stuckShown && Date.now() - failedSince > 20000) stuckShown = await explainStuck();
      else if (stuckShown && Date.now() - stuckAt > 30000) await explainStuck();
    } finally {
      retrying = false;
    }
  }
  setInterval(() => {
    void retry();
  }, 2000);
  setInterval(() => {
    void poll();
    if (previewAllowed() && !previewBusy && !previewTimer) schedulePreview();
  }, 2000);
  buttons();
  await poll();
  schedulePreview();
})().catch(e => {
  const p = document.getElementById('obsFeedback');
  if (p) p.textContent = 'OBS controls unavailable: ' + e.message;
});
