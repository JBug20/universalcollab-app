'use strict';
// Countdown & BRB (1.2.0), window side: Tools → Countdown & BRB.
// - Starting soon: a countdown on the overlay (overlays/timer.html, an OBS browser source); at zero it can switch OBS
//   to the scene you go live with.
// - Be right back: switches to your BRB scene (optional) and shows "Be right back" with how long you have been away;
//   I'm back switches back to the scene you were on.
// The timer runs here and is published to the overlay server (overlays.cjs); the overlay counts by itself.
(() => {
  // What the overlay shows for a state (also used by the tests).
  function overlayTimer(t) {
    if (!t || t.mode === 'off') return { mode: 'off' };
    if (t.mode === 'countdown')
      return {
        mode: 'countdown',
        title: t.title,
        message: t.message,
        endsAt: t.endsAt,
        doneText: t.doneText
      };
    return { mode: 'brb', title: t.title, message: t.message, since: t.since, showTime: t.showTime };
  }
  const fmt = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  const api = { overlayTimer, fmt };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.countdownLogic = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.overlays) return;
    const KEY = 'uc-countdown';
    const DEFAULTS = {
      minutes: 5,
      title: 'Starting soon',
      message: '',
      doneText: "Let's go!",
      liveScene: '',
      brbTitle: 'Be right back',
      brbMessage: '',
      brbScene: '',
      showTime: true
    };
    let prefs = { ...DEFAULTS };
    try {
      prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {}
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(prefs));
      } catch {}
    };
    let state = { mode: 'off' },
      backTo = '',
      switched = false;
    const sc = () => window.streamControls;
    async function publish() {
      const r = await bridge.overlays({ op: 'timer', timer: overlayTimer(state) }).catch(() => null);
      if (r?.ok) links = r.data.urls;
      paint();
    }
    async function switchTo(scene) {
      if (!scene || !sc()?.state().online) return false;
      if (!sc().state().scenes.includes(scene)) {
        status.textContent = 'OBS has no scene called "' + scene + '". Choose it again.';
        return false;
      }
      await sc().scene(scene);
      return true;
    }
    // ms: a length other than the minutes chosen (used by the tests).
    async function startCountdown({ ms } = {}) {
      read();
      state = {
        mode: 'countdown',
        title: prefs.title,
        message: prefs.message,
        doneText: prefs.doneText,
        endsAt: Date.now() + (Number.isFinite(ms) && ms > 0 ? ms : Math.round(prefs.minutes * 60000))
      };
      switched = false;
      status.textContent = 'Countdown started.' + (links ? '' : ' Add the overlay to OBS to show it.');
      await publish();
    }
    async function startBrb() {
      read();
      const s = sc()?.state();
      backTo = s?.online ? s.current : '';
      state = {
        mode: 'brb',
        title: prefs.brbTitle,
        message: prefs.brbMessage,
        since: Date.now(),
        showTime: prefs.showTime
      };
      await publish();
      try {
        if (await switchTo(prefs.brbScene))
          status.textContent = 'Switched to "' + prefs.brbScene + '". Press I\'m back when you return.';
        else status.textContent = "Be right back is showing. Press I'm back when you return.";
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function back() {
      const to = backTo;
      state = { mode: 'off' };
      await publish();
      try {
        if (to && prefs.brbScene && (await switchTo(to)))
          status.textContent = 'Welcome back: switched to "' + to + '".';
        else status.textContent = 'Welcome back.';
      } catch (e) {
        status.textContent = e.message;
      }
      backTo = '';
    }
    async function stop() {
      state = { mode: 'off' };
      status.textContent = 'Timer off.';
      await publish();
    }
    async function addMinute() {
      if (state.mode !== 'countdown') return;
      state = { ...state, endsAt: Math.max(Date.now(), state.endsAt) + 60000 };
      switched = false;
      await publish();
    }
    // At zero: switch to the live scene (once), then the overlay goes off a little later.
    setInterval(async () => {
      if (state.mode === 'countdown' && Date.now() >= state.endsAt && !switched) {
        switched = true;
        try {
          if (await switchTo(prefs.liveScene)) {
            status.textContent = 'Countdown done: switched to "' + prefs.liveScene + '".';
            setTimeout(() => state.mode === 'countdown' && Date.now() >= state.endsAt && stop(), 5000);
          } else status.textContent = 'Countdown done.';
        } catch (e) {
          status.textContent = e.message;
        }
      }
      if (dialog.open) paintClock();
    }, 500);

    // ---- Tools → Countdown & BRB ----
    const el = (tag, text, cls) => {
      const n = document.createElement(tag);
      if (text) n.textContent = text;
      if (cls) n.className = cls;
      return n;
    };
    const btn = (text, fn, id) => {
      const b = el('button', text);
      b.type = 'button';
      b.onclick = fn;
      if (id) b.id = id;
      return b;
    };
    const input = (id, attrs = {}) => {
      const i = el('input');
      i.id = id;
      Object.assign(i, attrs);
      return i;
    };
    const field = (label, node) => {
      const l = el('label', label);
      l.append(node);
      return l;
    };
    const sceneSelect = id => {
      const s = el('select');
      s.id = id;
      return s;
    };
    let links = null;
    const dialog = el('dialog');
    dialog.id = 'countdownWindow';
    dialog.setAttribute('aria-label', 'Countdown and BRB');
    const now = el('p', null, 'countdown-now');
    now.id = 'countdownNow';
    now.setAttribute('role', 'status');
    const status = el('p', null, 'hint');
    status.id = 'countdownStatus';
    status.setAttribute('role', 'status');
    const f = {
      minutes: input('countdownMinutes', { type: 'number', min: 1, max: 180, step: 1 }),
      title: input('countdownTitle', { maxLength: 80 }),
      message: input('countdownMessage', { maxLength: 160, placeholder: 'Optional, e.g. Grab a drink!' }),
      doneText: input('countdownDone', { maxLength: 80 }),
      liveScene: sceneSelect('countdownLiveScene'),
      brbTitle: input('brbTitle', { maxLength: 80 }),
      brbMessage: input('brbMessage', { maxLength: 160, placeholder: 'Optional, e.g. Back in 5' }),
      brbScene: sceneSelect('brbScene'),
      showTime: input('brbShowTime', { type: 'checkbox' })
    };
    const showTimeLabel = el('label', ' Show how long I have been away', 'check-row');
    showTimeLabel.prepend(f.showTime);
    const startBtn = btn('Start countdown', () => startCountdown(), 'countdownStart');
    const plusBtn = btn('+1 minute', () => addMinute(), 'countdownPlus');
    const brbBtn = btn('Be right back', () => startBrb(), 'brbStart');
    const backBtn = btn("I'm back", () => back(), 'brbBack');
    const stopBtn = btn('Stop', () => stop(), 'countdownStop');
    const row = (...kids) => {
      const d = el('div', null, 'assist-actions');
      d.append(...kids);
      return d;
    };
    dialog.append(
      el('h2', 'Countdown & BRB'),
      el(
        'p',
        'A countdown before you go live, and a Be right back screen for breaks, shown by an overlay in OBS (a browser source served from this PC). Add the overlay to your Starting soon and BRB scenes.',
        'hint'
      ),
      now,
      el('h3', 'Starting soon'),
      row(field('Minutes', f.minutes), field('Title', f.title)),
      field('Message under it', f.message),
      field('At zero, show', f.doneText),
      field('At zero, switch OBS to', f.liveScene),
      row(startBtn, plusBtn),
      el('h3', 'Be right back'),
      row(field('Title', f.brbTitle), field('Switch OBS to', f.brbScene)),
      field('Message under it', f.brbMessage),
      showTimeLabel,
      row(brbBtn, backBtn),
      el('h3', 'Overlay'),
      row(
        btn('Add to OBS (this scene)', () => addToObs(), 'countdownAddObs'),
        btn('Copy overlay link', async () => {
          const r = await bridge.overlays({ op: 'copy', which: 'timer' });
          status.textContent = r?.ok
            ? 'Link copied. In OBS: Sources → + → Browser → paste it as the URL, size 1920 × 1080.'
            : r?.error || 'Could not copy the link.';
        }),
        stopBtn,
        btn('Close', () => dialog.close())
      ),
      status
    );
    document.body.append(dialog);
    function fillScenes() {
      const scenes = sc()?.state().scenes || [];
      for (const [key, sel] of [
        ['liveScene', f.liveScene],
        ['brbScene', f.brbScene]
      ]) {
        const opts = [
          ['', key === 'liveScene' ? "Don't switch" : "Don't switch scenes"],
          ...scenes.map(s => [s, s])
        ];
        if (prefs[key] && !scenes.includes(prefs[key]))
          opts.push([prefs[key], prefs[key] + ' (not in OBS now)']);
        sel.replaceChildren(
          ...opts.map(([v, t]) => {
            const o = el('option', t);
            o.value = v;
            return o;
          })
        );
        sel.value = prefs[key];
      }
    }
    function fill() {
      f.minutes.value = String(prefs.minutes);
      for (const k of ['title', 'message', 'doneText', 'brbTitle', 'brbMessage']) f[k].value = prefs[k];
      f.showTime.checked = prefs.showTime;
      fillScenes();
    }
    function read() {
      prefs = {
        ...prefs,
        minutes: Math.min(180, Math.max(1, Number(f.minutes.value) || DEFAULTS.minutes)),
        title: f.title.value.trim() || DEFAULTS.title,
        message: f.message.value.trim(),
        doneText: f.doneText.value.trim(),
        liveScene: f.liveScene.value,
        brbTitle: f.brbTitle.value.trim() || DEFAULTS.brbTitle,
        brbMessage: f.brbMessage.value.trim(),
        brbScene: f.brbScene.value,
        showTime: f.showTime.checked
      };
      save();
    }
    for (const i of Object.values(f)) i.addEventListener('change', read);
    function paintClock() {
      const t = Date.now();
      now.textContent =
        state.mode === 'countdown'
          ? state.endsAt > t
            ? `${state.title}: ${fmt(state.endsAt - t)} left`
            : `${state.title}: done`
          : state.mode === 'brb'
            ? `${state.title}: away ${fmt(t - state.since)}`
            : 'No timer running.';
    }
    function paint() {
      paintClock();
      plusBtn.disabled = state.mode !== 'countdown';
      backBtn.disabled = state.mode !== 'brb';
      stopBtn.disabled = state.mode === 'off';
    }
    async function addToObs() {
      const s = sc()?.state();
      if (!s?.online) return void (status.textContent = 'Connect OBS first (Settings → OBS).');
      if (!links) await publish();
      if (!links?.timer) return void (status.textContent = 'The overlay is starting. Try again in a moment.');
      try {
        await bridge.obs('source-create', {
          type: 'browser',
          name: 'UniversalCollab countdown',
          url: links.timer,
          width: 1920,
          height: 1080,
          sceneName: s.current
        });
        status.textContent =
          'Added to the OBS scene "' + s.current + '". Add it to your BRB scene the same way.';
      } catch (e) {
        status.textContent = /already has a source/.test(e.message)
          ? 'OBS already has the countdown source: in OBS, add it to this scene with + → Add Existing.'
          : e.message;
      }
    }
    window.countdownTimer = {
      state: () => ({ ...state }),
      startCountdown,
      startBrb,
      back,
      stop,
      toggleBrb: async () => {
        if (state.mode === 'brb') {
          await back();
          return 'Welcome back.';
        }
        await startBrb();
        return 'Be right back.';
      }
    };
    window.openCountdown = async () => {
      fill();
      paint();
      status.textContent = '';
      if (!dialog.open) dialog.showModal();
      await publish();
    };
  })();
})();
