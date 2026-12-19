'use strict';
// Pre-stream readiness check (1.2.0). "Check stream readiness" (Stream controls, and the menu) opens a report:
// what must be fixed before going live, what is worth checking, and what is ready. Checking only reads: it never
// changes OBS, the relay or any setting.
(() => {
  const GB = 1073741824;
  const size = b => (b >= GB ? (b / GB).toFixed(1) + ' GB' : Math.round(b / 1048576) + ' MB');

  // Load check: the videos OBS encodes at once while live, from the readiness facts. Each is { what, w, h, fps };
  // mpx is the total in megapixels a second. A setup that streamed smoothly (1440p60 stream, 1440p60 recording
  // scene and a vertical recording on one NVENC chip) is about 570; at 120 fps the same setup (about 1130) made
  // the encoder skip almost half the frames.
  const HEAVY_MPX = 800;
  function load(d, autoRecord) {
    const v = d?.video;
    if (!v?.outputWidth || !v.fpsDenominator) return null;
    const fps = v.fpsNumerator / v.fpsDenominator;
    const bw = v.baseWidth || v.outputWidth,
      bh = v.baseHeight || v.outputHeight;
    const enc = [{ what: 'stream', w: v.outputWidth, h: v.outputHeight, fps }];
    const sr = d.sceneRecord;
    const scene = !!(sr?.exists && sr.installed !== false);
    if (scene) enc.push({ what: 'recording scene', w: bw, h: bh, fps: fps / (sr.divisor || 1) });
    // The recording (and in Advanced, the replay buffer with it) only adds an encode with an encoder of its own.
    const mainRecording = (d.recording || autoRecord) && (!scene || sr.program);
    if (d.recShared === false && (mainRecording || d.replay?.enabled))
      enc.push({
        what:
          mainRecording && d.replay?.enabled
            ? 'recording and replay buffer'
            : mainRecording
              ? 'recording'
              : 'replay buffer',
        w: v.outputWidth,
        h: v.outputHeight,
        fps,
        own: true
      });
    const vr = d.verticalRecord;
    if (vr?.installed && vr.canvas) enc.push({ what: 'vertical recording', w: 1080, h: 1920, fps });
    // The POV feed (Settings → OBS) is encoded while streaming too.
    if (d.pov?.on && d.pov.width && d.pov.height)
      enc.push({
        what: 'POV feed',
        w: d.pov.width,
        h: d.pov.height,
        fps: d.pov.fps || fps / (d.pov.divisor || 1)
      });
    const mpx = enc.reduce((t, e) => t + (e.w * e.h * e.fps) / 1e6, 0);
    return { fps, enc, mpx, base: { w: bw, h: bh } };
  }
  const num = n => Math.round(n * 100) / 100;
  function loadChecks(d, autoRecord, add) {
    const L = load(d, autoRecord);
    if (!L) return;
    const list = L.enc.map(e => `${e.what} ${e.w}×${e.h} at ${num(e.fps)} fps`).join('; ');
    const many = L.enc.length;
    const what =
      many === 1
        ? 'while live, OBS encodes 1 video'
        : `streaming and recording, OBS encodes ${many} videos at once`;
    if (L.mpx >= HEAVY_MPX)
      add(
        'warn',
        `Heavy load: ${what} (${list}), about ${Math.round(L.mpx)} megapixels a second. One GPU encoder may not keep up and the stream would stutter. ` +
          (L.fps > 60.5
            ? 'Going back to 60 fps halves it.'
            : 'Use a lower resolution or frame rate, or record fewer versions at once.')
      );
    else
      add(
        'info',
        `${what[0].toUpperCase() + what.slice(1)}: ${list} (about ${Math.round(L.mpx)} megapixels a second).`
      );
    if (L.fps > 60.5 && many > 1 && L.mpx < HEAVY_MPX)
      add(
        'warn',
        `OBS runs at ${num(L.fps)} fps with ${many} encodes: twice the work of 60 fps. If the status bar shows encoding lag, go back to 60.`
      );
    const own = L.enc.find(e => e.own);
    if (own && /replay/.test(own.what))
      add(
        L.mpx >= HEAVY_MPX ? 'warn' : 'info',
        "The replay buffer has an encoder of its own, one more encode while live. Sharing the stream's saves the work: OBS → Settings → Output → Recording → Video Encoder → (Use stream encoder)."
      );
    // A capture card or camera delivering more than the canvas: extra work that is thrown away.
    for (const c of d.captures || []) {
      if (!c.width || !c.height) continue;
      if (c.width * c.height > L.base.w * L.base.h && c.width >= 3840)
        add(
          'warn',
          `"${c.name}" is capturing at ${c.width}×${c.height}, bigger than OBS's ${L.base.w}×${L.base.h} canvas: more work for the PC with nothing gained. Set the source's Resolution to ${L.base.w}×${L.base.h} (and the other PC or capture card to send that).`
        );
      if (Number.isFinite(c.fps) && c.fps > L.fps + 0.5)
        add(
          'info',
          `"${c.name}" captures at ${num(c.fps)} fps but OBS runs at ${num(L.fps)} fps, so the extra frames are dropped.`
        );
    }
  }

  // facts → [{ level: 'block' | 'warn' | 'info' | 'ok', text }]
  function evaluate(f) {
    const out = [];
    const add = (level, text) => out.push({ level, text });
    const r = f.relay || {};
    if (!r.connected) add('block', 'Not connected to a relay. Connect in Settings → Relay.');
    else {
      if (r.uncertain)
        add('warn', 'The relay connection is unsteady: the last update did not arrive. Check your internet.');
      if (r.held)
        add(
          'block',
          'The relay is holding your stream after a disconnect. Stop OBS reconnecting and wait for it to rearm.'
        );
      if (r.broadcast) add('info', 'You are already live on the relay.');
      else if (!r.destinationConfigured)
        add('block', 'No stream is prepared. Use New stream → Create & prepare to choose where it goes.');
      else add('ok', 'A stream is prepared on the relay.');
      if (r.mode === 'test')
        add('warn', 'The relay is in TEST mode: nothing is sent to YouTube, Twitch or Kick.');
      else add('ok', 'The relay is in LIVE mode.');
      if (Number.isFinite(r.cpu) && r.cpu >= 85)
        add(
          'warn',
          `Relay CPU is at ${Math.round(r.cpu)}%. Re-encoded destinations may stutter; consider "Source" quality for some.`
        );
      const s = r.storage;
      if (s?.limitBytes > 0 && s.freeBytes < s.limitBytes * 0.1)
        add(
          'warn',
          `Your recording storage on the relay is nearly full: ${size(s.freeBytes)} free of ${size(s.limitBytes)}.`
        );
    }
    const o = f.obs || {};
    if (!o.connected) add('block', 'OBS is not connected. Connect it in Settings → OBS.');
    else if (o.error) add('warn', 'Could not read the OBS settings: ' + o.error);
    else if (o.readiness) {
      const d = o.readiness;
      if (/hevc|h265|av1/i.test(d.encoder))
        add(
          'block',
          `OBS's video encoder is ${d.encoder} (HEVC/AV1). The relay needs H.264: OBS → Settings → Output → Video Encoder → an H.264 one (x264, NVIDIA NVENC H.264, AMD H.264 or QuickSync H.264).`
        );
      else if (!d.encoder) add('warn', "Could not read OBS's video encoder. Make sure it is H.264.");
      else add('ok', `OBS video encoder: ${d.encoder} (H.264).`);
      if (/opus/i.test(d.audioEncoder))
        add(
          'block',
          `OBS's audio encoder is ${d.audioEncoder}. The relay needs AAC: OBS → Settings → Output → Audio Encoder → AAC.`
        );
      const v = d.video;
      if (v?.outputWidth && v.fpsDenominator)
        add(
          'info',
          `OBS sends ${v.outputWidth}×${v.outputHeight} at ${Math.round((v.fpsNumerator / v.fpsDenominator) * 100) / 100} fps.`
        );
      loadChecks(d, f.autoRecord, add);
      if (d.streaming) add('info', 'OBS is already streaming.');
      if (d.replay?.supported && !d.replay.enabled)
        add('warn', 'Clip will not work: turn on OBS → Settings → Output → Replay Buffer.');
      else if (d.replay?.enabled) add('ok', 'Clip is ready (OBS replay buffer on).');
      // OBS plugins that did not load (obs-diagnose.cjs) and the recordings drive's health (drive-health.cjs).
      for (const p of d.plugins || []) add('warn', p.text);
      if (d.drive?.level === 'bad' || d.drive?.level === 'warn')
        add(d.drive.level === 'bad' && f.autoRecord ? 'block' : 'warn', d.drive.text);
      else if (d.drive?.level === 'ok') add('ok', d.drive.text);
      const rf = d.recordFolder;
      if (rf && !rf.ok)
        add(
          f.autoRecord ? 'block' : 'warn',
          'Recordings cannot be saved: ' + rf.error + ' Choose another folder in Tools → Recordings folder.'
        );
      else if (rf?.ok) add('ok', 'Recordings and clips are saved in ' + rf.folder + '.');
      // Recording scene (Settings → OBS): Source Record must be in OBS and the scene must exist.
      const sr = d.sceneRecord;
      if (sr) {
        const level = f.autoRecord ? 'block' : 'warn';
        if (!sr.exists)
          add(
            level,
            `The recording scene "${sr.scene}" is not in OBS. Choose it again in Settings → OBS → Recording scene.`
          );
        else if (sr.installed === false)
          add(
            level,
            'The recording scene cannot be recorded: install the Source Record plugin (Settings → OBS → Recording scene → Get Source Record).'
          );
        else
          add(
            'ok',
            `Start Recording records the scene "${sr.scene}"${sr.program ? ' and what is on stream' : ''}.`
          );
      }
    }
    // Vertical recording (Settings → OBS): Aitum Vertical must be in OBS with a vertical canvas.
    const vr = f.obs?.readiness?.verticalRecord;
    if (vr) {
      const level = f.autoRecord ? 'block' : 'warn';
      if (!vr.installed)
        add(
          level,
          'No vertical recording will be made: install Aitum Vertical in OBS (Settings → OBS → Vertical recording → Get Aitum Vertical).'
        );
      else if (!vr.canvas)
        add(
          level,
          'No vertical recording will be made: in OBS, open the Vertical dock once to set up the vertical canvas.'
        );
      else add('ok', 'Start Recording also records vertical (9:16) with Aitum Vertical ' + vr.version + '.');
    }
    if (f.pc) {
      const p = f.pc;
      if (p.freeBytes < 2e9)
        add(
          f.autoRecord ? 'block' : 'warn',
          `This PC is almost out of space where recordings are saved: ${size(p.freeBytes)} free on ${p.drive}.` +
            (f.autoRecord ? ' Auto-record will not start.' : '')
        );
      else if (p.freeBytes < 1e10 || p.freeBytes < p.totalBytes * 0.05)
        add('warn', `This PC is low on space for recordings: ${size(p.freeBytes)} free on ${p.drive}.`);
      else add('ok', `${size(p.freeBytes)} free on ${p.drive} for recordings.`);
    }
    for (const g of f.twitchGaps || [])
      add('warn', 'Twitch quality: ' + g + ' Twitch asks for its stream to be at least as good.');
    if (f.autoRecord) add('info', 'A recording starts automatically with the stream.');
    if (r.connected)
      add(
        'info',
        f.afkTarget
          ? `AFK switches viewers to ${f.afkTarget}'s stream.`
          : 'AFK would show your reconnect image: choose a collaborator in End Relay ⚙ → fallback to show their stream instead.'
      );
    return out;
  }
  function summary(items) {
    const block = items.filter(i => i.level === 'block').length,
      warn = items.filter(i => i.level === 'warn').length;
    if (block) return `Not ready: ${block} thing${block === 1 ? '' : 's'} to fix before going live.`;
    if (warn) return `Ready to go live, with ${warn} thing${warn === 1 ? '' : 's'} worth checking.`;
    return 'Ready to go live.';
  }

  // Not called "api": that would hide portal.js's api(), which asks the relay for its health below.
  const exported = { evaluate, summary, load };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    return;
  }
  window.readiness = exported;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    const el = (tag, text, cls) => {
      const n = document.createElement(tag);
      if (text) n.textContent = text;
      if (cls) n.className = cls;
      return n;
    };
    async function gather() {
      const relay = {
        connected: !!connected,
        uncertain: !!uncertain,
        mode: view?.status?.mode,
        held: !!view?.status?.held,
        broadcast: !!view?.status?.broadcast,
        destinationConfigured: !!view?.me?.destinationConfigured
      };
      if (connected)
        try {
          const h = await api('/api/v3/health');
          relay.cpu = h?.cpu?.average10s ?? h?.cpu?.percent;
          relay.storage = h?.storage || null;
        } catch {}
      const obs = { connected: !!window.obsConnected };
      if (obs.connected)
        try {
          let rec = {};
          try {
            rec = JSON.parse(localStorage.getItem('uc-record-scene') || '{}');
          } catch {}
          obs.readiness = await bridge.obs('readiness', {
            recordScene: rec.scene,
            recordWhat: rec.what,
            recordVertical: rec.vertical === true
          });
        } catch (e) {
          obs.error = e?.message || 'no answer';
        }
      let pc = null;
      try {
        const d = await bridge?.diskSpace?.();
        if (d?.ok) pc = d.data;
      } catch {}
      let autoRecord = false;
      try {
        autoRecord = !!JSON.parse(localStorage.getItem('uc-auto-record') || '{}').start;
      } catch {}
      return {
        relay,
        obs,
        pc,
        autoRecord,
        twitchGaps: window.twitchQuality?.currentGaps?.() || [],
        afkTarget: view?.me?.settings?.fallback?.[0] || ''
      };
    }

    const dialog = el('dialog');
    dialog.id = 'readinessWindow';
    dialog.setAttribute('aria-label', 'Stream readiness');
    const head = el('p', null, 'readiness-summary');
    head.setAttribute('role', 'status');
    const list = el('div', null, 'readiness-list');
    const again = el('button', 'Check again'),
      close = el('button', 'Close');
    again.type = close.type = 'button';
    const row = el('div', null, 'assist-actions');
    row.append(again, close);
    const hint = el('p', 'Checking only reads your settings; it never changes OBS or the relay.', 'hint');
    dialog.append(el('h2', 'Ready to go live?'), head, list, row, hint);
    document.body.append(dialog);
    const GROUPS = [
      ['block', 'Fix before going live', '✗'],
      ['warn', 'Worth checking', '⚠'],
      ['info', 'Good to know', 'ℹ'],
      ['ok', 'Ready', '✓']
    ];
    async function run() {
      head.textContent = 'Checking…';
      again.disabled = true;
      try {
        const items = evaluate(await gather());
        head.textContent = summary(items);
        head.dataset.level = items.some(i => i.level === 'block')
          ? 'block'
          : items.some(i => i.level === 'warn')
            ? 'warn'
            : 'ok';
        list.replaceChildren(
          ...GROUPS.filter(([level]) => items.some(i => i.level === level)).map(([level, title, mark]) => {
            const sec = el('section', null, 'readiness-group ' + level);
            const ul = el('ul');
            for (const i of items.filter(i => i.level === level)) {
              const li = el('li');
              li.append(el('span', mark, 'readiness-mark'), el('span', i.text));
              ul.append(li);
            }
            sec.append(el('h3', title), ul);
            return sec;
          })
        );
        return items;
      } finally {
        again.disabled = false;
      }
    }
    again.onclick = () => void run();
    close.onclick = () => dialog.close();
    window.openReadiness = async () => {
      if (!dialog.open) dialog.showModal();
      return run();
    };
    // The existing "Check stream readiness" button (and its menu entry) open the report.
    const old = document.getElementById('readinessCheck');
    if (old) {
      const fresh = old.cloneNode(true);
      fresh.disabled = false;
      old.replaceWith(fresh);
      fresh.onclick = () => void window.openReadiness();
    }
  })().catch(() => {});
})();
