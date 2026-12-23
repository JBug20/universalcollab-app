'use strict';
// POV feed (1.2.0), Settings → OBS. Collaborators' POV boxes normally show this person's whole stream (with their
// VTuber model, alerts…). The POV feed sends the relay a second, smaller picture of one OBS scene while OBS streams,
// and the relay shows it in other people's POV boxes instead (obs-controls.cjs povSetup; relay: live/<id>/<key>/pov).
(() => {
  const KEY = 'uc-pov-feed';
  // Sources usually left out of a POV scene: VTuber/PNGtuber models, alerts and chat boxes.
  const LEAVE = /vtube|vts\b|model|avatar|live2d|veado|vnyan|warudo|vseeface|pngtuber|alert|chat/i;
  const sizes = { 540: [1500, 2500], 720: [2500, 4000], 1080: [4500, 6000] };
  function describe(st, live) {
    if (!st) return { text: 'Connect OBS to set up a POV feed.', bad: false };
    if (st.installed === false)
      return {
        text: 'Source Record is not installed in OBS. Get it (Settings → OBS → Recording scene → Get Source Record), restart OBS, then come back here.',
        bad: true
      };
    if (!st.on)
      return {
        text: 'Off: collaborators see your whole stream in their POV boxes. Click Set up POV feed: it copies your current scene without your VTuber model, alerts and chat.',
        bad: false
      };
    const fps = st.fps ? `, ${st.fps} fps` : '';
    let text = `On: while you stream, "${st.scene}" goes to the relay at ${st.width}×${st.height}${fps} (${st.bitrate} kb/s) for collaborators' POV boxes.`;
    if (st.preview && !live?.broadcast)
      text +=
        ' Sending when not live is on: it goes to the relay now too, so collaborators can watch it and show it on their stream while you just play.';
    let bad = false;
    // Live, or sending while not live and connected to a relay: say whether the relay receives it.
    const sending = live?.broadcast || (st.preview && live?.connected);
    if (sending)
      if (live.povFeed) text += ' The relay is receiving it.';
      else if (live.seconds >= 20) {
        text += live.broadcast
          ? " The relay is not receiving it: update the relay for POV feeds, or check OBS's log for Source Record."
          : ' The relay is not receiving it: in OBS, the POV scene\'s filter "UniversalCollab POV feed" should say Stream mode Always and be on; check OBS\'s log for Source Record, and that the relay is 1.2.0-preview.3 or newer.';
        bad = true;
      } else text += ' Waiting for the relay to receive it…';
    return { text, bad };
  }
  const api = { describe, LEAVE, sizes };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.povFeed = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    const $ = id => document.getElementById(id);
    if (!bridge?.obs || !$('obsPovBox')) return;
    const call = (op, input = {}) => bridge.obs(op, { ...input, serverKey: selected()?.key });
    let pref = { height: 720, fps: 30, scene: '', auto: true, off: false, preview: false };
    try {
      pref = { ...pref, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {}
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(pref));
      } catch {}
    };
    let status = null,
      liveSince = 0,
      busy = false,
      // Why the last action failed: shown until something is changed or an action succeeds.
      problem = '';
    const fill = (select, names, value, empty) => {
      select.replaceChildren(new Option(empty, ''), ...names.map(n => new Option(n, n)));
      select.value = names.includes(value) ? value : '';
    };
    function paint() {
      const st = status;
      const names = st?.scenes || [];
      // Refilled only when OBS's scenes change, so a choice being made is not reset.
      const sceneSig = names.join('\n') + '|' + (st?.on ? st.scene : '');
      if ($('obsPovScene').dataset.sig !== sceneSig) {
        $('obsPovScene').dataset.sig = sceneSig;
        fill(
          $('obsPovScene'),
          names,
          st?.on ? st.scene : pref.scene,
          names.length ? 'Automatic: my current scene without the model' : 'Connect OBS'
        );
      }
      if (!$('obsPovFrom').options.length || $('obsPovFrom').dataset.sig !== names.join('\n')) {
        $('obsPovFrom').dataset.sig = names.join('\n');
        fill($('obsPovFrom'), names, $('obsPovFrom').value, 'Choose a scene…');
      }
      $('obsPovSize').value = String(st?.on ? st.height : pref.height);
      $('obsPovFps').value = String(st?.on ? (st.fps >= 50 ? 60 : 30) : pref.fps);
      const s = view?.status;
      const broadcast = !!(connected && s?.broadcast);
      // Since when it should be arriving: going live, or sending while not live (connected, preview on).
      const expected = broadcast || !!(connected && st?.on && st?.preview);
      if (!expected) liveSince = 0;
      else if (!liveSince) liveSince = Date.now();
      const d = describe(window.obsConnected ? st : null, {
        broadcast,
        connected: !!connected,
        povFeed: !!s?.povFeed,
        seconds: liveSince ? (Date.now() - liveSince) / 1000 : 0
      });
      $('obsPovInfo').textContent = problem || d.text;
      $('obsPovInfo').classList.toggle('bad', !!problem || d.bad);
      $('obsPovOff').disabled = !st?.on || busy;
      // Watch your own POV as the relay receives it (Collaborators' POV window), to check it works.
      $('obsPovWatch').hidden = !(connected && s?.povFeed && window.openPovPreview);
      $('obsPovOn').disabled = busy || !window.obsConnected;
      $('obsPovOn').textContent = st?.on ? 'Apply changes' : 'Set up POV feed';
    }
    async function refresh() {
      if (!window.obsConnected) {
        status = null;
        return paint();
      }
      try {
        status = await call('pov-status');
      } catch {
        status = null;
      }
      paint();
    }
    async function act(fn) {
      if (busy) return;
      busy = true;
      paint();
      try {
        problem = '';
        await fn();
      } catch (e) {
        problem = e.message || 'The POV feed could not be changed.';
        note(problem);
      } finally {
        busy = false;
        await refresh();
      }
    }
    $('obsPovScene').onchange = () => {
      problem = '';
      pref.scene = $('obsPovScene').value;
      save();
    };
    $('obsPovSize').onchange = () => {
      pref.height = Number($('obsPovSize').value);
      save();
    };
    $('obsPovFps').onchange = () => {
      pref.fps = Number($('obsPovFps').value);
      save();
    };
    // Preview before going live (a toggle): while on and connected to a relay, OBS sends the POV feed whenever it
    // runs, not only while streaming, so collaborators can watch it (relay: pov-preview.mp4). Off, or away from
    // the relay: only while streaming again.
    $('obsPovPreview').checked = pref.preview === true;
    let previewSent = '';
    const previewWanted = () => !!(pref.preview && connected && selected()?.key && window.obsConnected);
    async function syncPreview(force) {
      if (!window.obsConnected || busy) return;
      const want = previewWanted();
      const key = want + '|' + (want ? selected().key : '');
      if (!force && key === previewSent) return;
      previewSent = key;
      try {
        const r = await call('pov-preview', { enabled: want });
        if (r?.on && status) status = { ...status, preview: r.preview };
        paint();
      } catch {
        previewSent = '';
      }
    }
    $('obsPovPreview').onchange = () => {
      pref.preview = $('obsPovPreview').checked;
      save();
      note(
        pref.preview
          ? 'Sending your POV when not live: while you are connected to the relay, collaborators can watch it and show it on their stream, even though you are not streaming.'
          : 'Your POV feed is only sent while you stream.'
      );
      void syncPreview(true);
    };
    setInterval(() => void syncPreview(false), 2000);
    window.addEventListener('obs-connection', () => (previewSent = ''));
    $('obsPovAuto').checked = pref.auto !== false;
    $('obsPovAuto').onchange = () => {
      pref.auto = $('obsPovAuto').checked;
      save();
    };
    // Automatic start: each time this person connects to a relay (or OBS connects while they are), the saved POV
    // feed is set up for that relay, once per connection. Never while broadcasting (the feed is already running),
    // never after Turn off, and quietly skipped when the POV scene is no longer in OBS.
    let autoFor = '';
    async function autoStart() {
      const relayKey = connected ? selected()?.key : '';
      const want = relayKey && window.obsConnected ? relayKey : '';
      if (!want) {
        autoFor = '';
        return;
      }
      if (autoFor === want || busy || pref.auto === false || pref.off || !pref.scene) return;
      if (view?.status?.broadcast) return;
      autoFor = want;
      try {
        const st = await call('pov-status');
        if (!st.scenes?.includes(pref.scene)) return;
        const r = await call('pov-setup', {
          scene: pref.scene,
          height: pref.height,
          fps: pref.fps,
          preview: previewWanted()
        });
        previewSent = '';
        note(
          `POV feed ready: collaborators will see "${r.scene}" (${r.width}×${r.height}, ${r.fps} fps) while you stream.`
        );
      } catch (e) {
        note(
          'The POV feed could not start: ' +
            (e.message || 'no reason given') +
            ' (Settings → OBS → POV feed).'
        );
      }
      await refresh();
    }
    window.addEventListener('obs-connection', () => {
      if (!window.obsConnected) autoFor = '';
    });
    setInterval(() => void autoStart(), 2000);
    $('obsPovOn').onclick = () =>
      act(async () => {
        let scene = $('obsPovScene').value;
        // One click: no scene chosen → copy the scene on air, leaving out models, alerts and chat.
        if (!scene) {
          const from = window.obsProgramScene;
          if (!from) throw Error('Switch OBS to your main scene first, or choose a POV scene.');
          const r = await call('editor-state', { sceneName: from });
          const leaveOut = (r.items || []).map(it => it.sourceName).filter(n => LEAVE.test(n));
          const made = await call('pov-make-scene', { from, leaveOut });
          scene = made.scene;
          note(`Made "${scene}"` + (made.left.length ? ' without ' + made.left.join(', ') : '') + '.');
        }
        pref = {
          ...pref,
          scene,
          height: Number($('obsPovSize').value),
          fps: Number($('obsPovFps').value),
          off: false
        };
        save();
        const r = await call('pov-setup', { ...pref, preview: previewWanted() });
        previewSent = '';
        note(`POV feed set up: "${r.scene}" at ${r.width}×${r.height}, ${r.fps} fps, while you stream.`);
      });
    $('obsPovWatch').onclick = () => window.openPovPreview?.(profile?.id);
    $('obsPovOff').onclick = () =>
      act(async () => {
        await call('pov-off');
        pref.off = true;
        save();
        note('POV feed off: collaborators see your whole stream in their POV boxes.');
      });
    // Make a POV scene: the chosen scene's sources, leaving out the ticked ones.
    $('obsPovFrom').onchange = () =>
      act(async () => {
        const from = $('obsPovFrom').value;
        const box = $('obsPovLeave');
        box.replaceChildren();
        if (!from) return;
        const r = await call('editor-state', { sceneName: from });
        for (const it of [...(r.items || [])].reverse()) {
          const label = document.createElement('label');
          label.className = 'check-row';
          const c = document.createElement('input');
          c.type = 'checkbox';
          c.value = it.sourceName;
          c.checked = LEAVE.test(it.sourceName);
          label.append(c, document.createTextNode(' ' + it.sourceName));
          box.append(label);
        }
      });
    $('obsPovMakeButton').onclick = () =>
      act(async () => {
        const from = $('obsPovFrom').value;
        if (!from) throw Error('Choose the scene to make the POV scene from.');
        const leaveOut = [...$('obsPovLeave').querySelectorAll('input:checked')].map(c => c.value);
        const r = await call('pov-make-scene', { from, leaveOut });
        pref.scene = r.scene;
        save();
        $('obsPovMake').open = false;
        note(
          `Made "${r.scene}"` +
            (r.left.length ? ' without ' + r.left.join(', ') : '') +
            '. Choose Set up POV feed to send it.'
        );
      });
    window.addEventListener('obs-connection', () => void refresh());
    // While Settings → OBS is open, keep it up to date (and show whether the relay receives the feed).
    setInterval(() => {
      if ($('obsPovBox').offsetParent) void refresh();
    }, 5000);
    void refresh();
    window.refreshPovFeed = refresh;
  })().catch(() => {});
})();
