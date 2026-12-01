'use strict';
// Live captions (1.2.0), window side: Tools → Live captions. Uses the LocalVocal OBS plugin (captions.cjs): choose the
// microphone, language and speed, Set up captions in OBS, then Captions on / off here, with Ctrl+Alt+L (Tools →
// Keyboard shortcuts) or the phone remote. The captions are an OBS Text source, so viewers on every platform see
// them and they are in recordings and clips. window.liveCaptions.toggle() is used by shortcuts and the remote.
(() => {
  const KEY = 'uc-live-captions';
  const LANGS = [
    ['en', 'English'],
    ['auto', 'Detect automatically'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['it', 'Italian'],
    ['pt', 'Portuguese'],
    ['nl', 'Dutch'],
    ['pl', 'Polish'],
    ['ru', 'Russian'],
    ['uk', 'Ukrainian'],
    ['tr', 'Turkish'],
    ['ja', 'Japanese'],
    ['ko', 'Korean'],
    ['zh', 'Chinese'],
    ['ar', 'Arabic'],
    ['hi', 'Hindi']
  ];
  const QUALITY = [
    ['fast', 'Fast: lightest on the PC, fine for clear speech'],
    ['balanced', 'Balanced: better accuracy, a little more load'],
    ['accurate', 'Accurate: best words, needs a strong PC or graphics card']
  ];

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.obs) return;
    const obs = (op, input = {}) =>
      bridge.obs(op, { ...input, serverKey: typeof selected === 'function' ? selected()?.key : undefined });
    const load = () => {
      try {
        return {
          mic: '',
          language: 'en',
          quality: 'fast',
          transcript: false,
          ...JSON.parse(localStorage.getItem(KEY) || '{}')
        };
      } catch {
        return { mic: '', language: 'en', quality: 'fast', transcript: false };
      }
    };
    let prefs = load(),
      info = null;
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(prefs));
      } catch {}
    };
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
    const select = (id, options) => {
      const s = el('select');
      s.id = id;
      for (const [v, t] of options) {
        const o = el('option', t);
        o.value = v;
        s.append(o);
      }
      return s;
    };
    const field = (label, input) => {
      const l = el('label', label);
      l.append(input);
      return l;
    };

    const dialog = el('dialog');
    dialog.id = 'liveCaptionsWindow';
    dialog.setAttribute('aria-label', 'Live captions');
    const state = el('p', null, 'hint');
    state.id = 'captionsState';
    state.setAttribute('role', 'status');
    const status = el('p', null, 'hint');
    status.id = 'captionsStatus';
    status.setAttribute('role', 'status');
    const mic = el('select');
    mic.id = 'captionsMic';
    const language = select('captionsLanguage', LANGS);
    const quality = select('captionsQuality', QUALITY);
    const transcript = el('input');
    transcript.type = 'checkbox';
    transcript.id = 'captionsTranscript';
    const transcriptLabel = el('label', ' Save a transcript (.srt) next to each recording', 'check-row');
    transcriptLabel.prepend(transcript);
    const setupButton = btn('Set up captions in OBS', () => setup(), 'captionsSetup');
    const onButton = btn('Captions on', () => run(() => set(!info?.on)), 'captionsOnOff');
    const sceneButton = btn('Add captions to this scene', () => run(addToScene), 'captionsAddScene');
    const getButton = btn('Get LocalVocal', () => run(() => obs('captions-page')), 'captionsGet');
    const checkButton = btn('Check again', () => refresh(), 'captionsCheck');
    const row1 = el('div', null, 'assist-actions');
    row1.append(setupButton, onButton, sceneButton);
    const row2 = el('div', null, 'assist-actions');
    row2.append(
      getButton,
      checkButton,
      btn('Close', () => dialog.close())
    );
    dialog.append(
      el('h2', 'Live captions'),
      el(
        'p',
        'Subtitles from your speech, made on this PC by the free LocalVocal plugin for OBS (OpenAI Whisper, nothing is sent online). They are part of the video, so viewers on every platform see them, and they are in recordings and clips. Change the look in OBS: double-click the "UniversalCollab captions" source.',
        'hint'
      ),
      state,
      field('Microphone', mic),
      field('Language you speak', language),
      field('Speed and accuracy', quality),
      transcriptLabel,
      el(
        'p',
        'Fast uses the model included with LocalVocal. Balanced and Accurate are downloaded by OBS the first time (OBS shows the download). Captions are extra work for your PC: if OBS says encoding is overloaded, use Fast.',
        'hint'
      ),
      row1,
      status,
      row2
    );
    document.body.append(dialog);

    function paint() {
      const i = info;
      language.value = prefs.language;
      quality.value = prefs.quality;
      transcript.checked = !!prefs.transcript;
      const names = i?.inputs || [];
      const want = prefs.mic && names.includes(prefs.mic) ? prefs.mic : i?.mic || i?.suggested || '';
      mic.replaceChildren(...names.map(n => Object.assign(el('option', n), { value: n })));
      if (want) mic.value = want;
      let text,
        bad = false;
      if (!window.obsConnected) text = 'Connect OBS first (Settings → OBS).';
      else if (!i) text = 'Could not ask OBS about captions.';
      else if (i.installed === false) {
        text = 'LocalVocal is not installed in OBS. Get it, install it, restart OBS, then press Check again.';
        bad = true;
      } else if (!i.setUp)
        text = 'LocalVocal is installed. Choose your microphone and press Set up captions in OBS.';
      else
        text =
          'Captions are ' +
          (i.on ? 'on' : 'off') +
          ', from "' +
          i.mic +
          '"' +
          (i.model ? ' (' + i.model + ')' : '') +
          '. Shortcut: Ctrl+Alt+L (Tools → Keyboard shortcuts).';
      state.textContent = text;
      state.classList.toggle('bad', bad);
      getButton.hidden = i?.installed !== false;
      onButton.textContent = i?.on ? 'Captions off' : 'Captions on';
      onButton.disabled = sceneButton.disabled = !i?.setUp;
      setupButton.disabled = !window.obsConnected || i?.installed === false || !names.length;
    }
    async function refresh() {
      info = window.obsConnected ? await obs('captions-info', { mic: prefs.mic }).catch(() => null) : null;
      paint();
      return info;
    }
    let busy = false;
    async function run(fn) {
      if (busy) return;
      busy = true;
      try {
        const r = await fn();
        if (typeof r === 'string') status.textContent = r;
      } catch (e) {
        status.textContent = e?.message || 'Something went wrong.';
      } finally {
        busy = false;
        await refresh();
      }
    }
    function choices() {
      prefs = {
        ...prefs,
        mic: mic.value,
        language: language.value,
        quality: quality.value,
        transcript: transcript.checked
      };
      save();
      return prefs;
    }
    async function setup() {
      await run(async () => {
        const c = choices();
        status.textContent = 'Setting up captions in OBS…';
        await obs('captions-setup', c);
        return (
          'Captions are set up on "' +
          c.mic +
          '", with the caption text at the bottom of your current scene. Press Captions on to start.' +
          (c.quality !== 'fast' ? ' OBS downloads the speech model the first time.' : '')
        );
      });
    }
    async function set(on) {
      const r = await obs(on ? 'captions-on' : 'captions-off');
      return r.on ? 'Captions on.' : 'Captions off.';
    }
    async function addToScene() {
      const r = await obs('captions-add-scene');
      return r.added
        ? 'Captions added to the scene "' + r.scene + '".'
        : 'The scene "' + r.scene + '" already has the captions.';
    }
    for (const input of [mic, language, quality, transcript]) input.addEventListener('change', choices);

    window.liveCaptions = {
      toggle: async () => {
        if (!window.obsConnected) throw Error('Connect OBS in Settings → OBS first.');
        const r = await obs('captions-toggle');
        if (dialog.open) await refresh();
        return r.on ? 'Live captions on.' : 'Live captions off.';
      }
    };
    window.openLiveCaptions = async () => {
      status.textContent = '';
      if (!dialog.open) dialog.showModal();
      await refresh();
    };
  })();
})();
