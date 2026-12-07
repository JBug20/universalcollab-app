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

    // ---- Look: font, size, colours, outline, background box (applied to OBS straight away) ----
    const FONTS = [
      'Arial',
      'Segoe UI',
      'Verdana',
      'Tahoma',
      'Trebuchet MS',
      'Calibri',
      'Impact',
      'Comic Sans MS',
      'Consolas',
      'Sans Serif'
    ];
    const input = (id, type, attrs = {}) => {
      const i = el('input');
      i.id = id;
      i.type = type;
      Object.assign(i, attrs);
      return i;
    };
    const check = (id, text) => {
      const i = input(id, 'checkbox');
      const l = el('label', ' ' + text, 'check-row');
      l.prepend(i);
      return [i, l];
    };
    const look = {
      font: select(
        'captionsFont',
        FONTS.map(f => [f, f])
      ),
      size: input('captionsSize', 'number', { min: 20, max: 160, step: 2 }),
      color: input('captionsColor', 'color'),
      outlineColor: input('captionsOutlineColor', 'color'),
      backgroundColor: input('captionsBackgroundColor', 'color'),
      backgroundOpacity: input('captionsBackgroundOpacity', 'range', { min: 0, max: 100, step: 5 })
    };
    const [bold, boldLabel] = check('captionsBold', 'Bold');
    const [outline, outlineLabel] = check('captionsOutline', 'Outline around the letters');
    const [background, backgroundLabel] = check('captionsBackground', 'Box behind the words');
    const preview = el('div', null, 'captions-preview');
    preview.id = 'captionsPreview';
    const previewText = el('span', 'This is how your captions look');
    preview.append(previewText);
    const lookBox = el('div', null, 'captions-look');
    lookBox.id = 'captionsLook';
    const lookRow = (...kids) => {
      const d = el('div', null, 'captions-look-row');
      d.append(...kids);
      return d;
    };
    const resetLook = btn(
      'Reset look',
      () => {
        fillLook({});
        void applyLook();
      },
      'captionsLookReset'
    );
    lookBox.append(
      el('h3', 'Look'),
      preview,
      lookRow(field('Font', look.font), field('Size', look.size), field('Text colour', look.color)),
      lookRow(boldLabel, outlineLabel, field('Outline colour', look.outlineColor)),
      lookRow(
        backgroundLabel,
        field('Box colour', look.backgroundColor),
        field('Box see-through ← → solid', look.backgroundOpacity)
      ),
      resetLook
    );
    const DEFAULT_LOOK = {
      font: 'Arial',
      size: 56,
      bold: true,
      color: '#ffffff',
      outline: true,
      outlineColor: '#000000',
      background: false,
      backgroundColor: '#000000',
      backgroundOpacity: 60
    };
    function readLook() {
      return {
        font: look.font.value,
        size: Number(look.size.value),
        bold: bold.checked,
        color: look.color.value,
        outline: outline.checked,
        outlineColor: look.outlineColor.value,
        background: background.checked,
        backgroundColor: look.backgroundColor.value,
        backgroundOpacity: Number(look.backgroundOpacity.value)
      };
    }
    function fillLook(l) {
      const v = { ...DEFAULT_LOOK, ...l };
      look.font.value = v.font;
      look.size.value = String(v.size);
      bold.checked = v.bold;
      look.color.value = v.color;
      outline.checked = v.outline;
      look.outlineColor.value = v.outlineColor;
      background.checked = v.background;
      look.backgroundColor.value = v.backgroundColor;
      look.backgroundOpacity.value = String(v.backgroundOpacity);
      backgroundLabel.hidden =
        look.backgroundColor.parentElement.hidden =
        look.backgroundOpacity.parentElement.hidden =
          l.canBackground === false;
      paintPreview();
    }
    // The preview: same font, colours, outline and box, at a smaller size (CSSOM: the page's CSP allows it).
    function paintPreview() {
      const l = readLook();
      const st = previewText.style;
      st.fontFamily = '"' + l.font + '", sans-serif';
      st.fontSize = Math.round(Math.max(14, Math.min(40, l.size / 2))) + 'px';
      st.fontWeight = l.bold ? '700' : '400';
      st.color = l.color;
      const w = Math.max(1, Math.round(l.size / 30));
      st.webkitTextStroke = l.outline ? w + 'px ' + l.outlineColor : '0';
      st.paintOrder = 'stroke fill';
      const a = Math.round((l.background ? l.backgroundOpacity : 0) * 2.55)
        .toString(16)
        .padStart(2, '0');
      st.backgroundColor = l.backgroundColor + a;
    }
    let lookTimer = 0,
      lookLoaded = false;
    async function applyLook() {
      paintPreview();
      clearTimeout(lookTimer);
      lookTimer = setTimeout(async () => {
        try {
          await obs('captions-style-set', readLook());
          status.textContent = 'Look updated in OBS.';
        } catch (e) {
          status.textContent = e?.message || 'Could not change the look.';
        }
      }, 300);
    }
    for (const i of [
      look.font,
      look.size,
      look.color,
      look.outlineColor,
      look.backgroundColor,
      look.backgroundOpacity,
      bold,
      outline,
      background
    ])
      i.addEventListener(
        i.type === 'range' || i.type === 'color' || i.type === 'number' ? 'input' : 'change',
        () => applyLook()
      );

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
    // Translation: English instead (Whisper), or a second line in another language (M2M-100, downloaded once).
    const translate = select('captionsTranslate', [
      ['off', 'Off'],
      ['english', 'English instead of my language (no download)'],
      ...LANGS.filter(([v]) => v !== 'auto').map(([v, t]) => [
        v,
        'Also show a line in ' + t + ' (about 500 MB download once)'
      ])
    ]);
    const transcript = el('input');
    transcript.type = 'checkbox';
    transcript.id = 'captionsTranscript';
    // What the captions say right now (checked every second while this window is open).
    const nowBox = el('div', null, 'captions-now');
    nowBox.id = 'captionsNow';
    const nowLabel = el('strong', 'Captions now');
    const nowText = el('p', null, 'captions-now-text');
    nowText.id = 'captionsNowText';
    nowText.setAttribute('aria-live', 'polite');
    const nowHint = el('p', null, 'hint');
    nowHint.id = 'captionsNowHint';
    nowBox.append(nowLabel, nowText, nowHint);
    const transcriptLabel = el('label', ' Save a transcript (.srt) next to each recording', 'check-row');
    transcriptLabel.prepend(transcript);
    const setupButton = btn('Set up captions in OBS', () => setup(), 'captionsSetup');
    const onButton = btn('Captions on', () => run(() => set(!info?.on)), 'captionsOnOff');
    const resetButton = btn('Reset (catch up)', () => run(() => reset()), 'captionsReset');
    resetButton.title =
      "Captions lagging behind? This empties LocalVocal's queue so they start again from now.";
    // Automatic reset: every N minutes while captions are on (0 = never). A reset loses the words of that moment.
    const AUTO_KEY = 'uc-captions-auto-reset';
    const autoReset = el('select');
    autoReset.id = 'captionsAutoReset';
    for (const [v, t] of [
      ['0', 'Never'],
      ['5', 'Every 5 minutes'],
      ['10', 'Every 10 minutes'],
      ['15', 'Every 15 minutes'],
      ['30', 'Every 30 minutes']
    ]) {
      const o = el('option', t);
      o.value = v;
      autoReset.append(o);
    }
    try {
      autoReset.value = localStorage.getItem(AUTO_KEY) || '0';
    } catch {}
    autoReset.onchange = () => {
      try {
        localStorage.setItem(AUTO_KEY, autoReset.value);
      } catch {}
      lastAuto = Date.now();
    };
    const autoLabel = el('label', 'Reset automatically ');
    autoLabel.append(autoReset);
    const sceneButton = btn('Add captions to this scene', () => run(addToScene), 'captionsAddScene');
    const getButton = btn('Get LocalVocal', () => run(() => obs('captions-page')), 'captionsGet');
    const checkButton = btn('Check again', () => refresh(), 'captionsCheck');
    const row1 = el('div', null, 'assist-actions');
    row1.append(setupButton, onButton, resetButton, sceneButton);
    const row2 = el('div', null, 'assist-actions');
    const showObs = btn(
      'Show OBS window',
      () =>
        run(async () => {
          const r = await window.showOBSWindow?.();
          return r?.shown ? 'OBS window shown: the captions are at the bottom of the scene.' : undefined;
        }),
      'captionsShowObs'
    );
    row2.append(
      getButton,
      checkButton,
      showObs,
      btn('Close', () => dialog.close())
    );
    dialog.append(
      el('h2', 'Live captions'),
      el(
        'p',
        'Subtitles from your speech, made on this PC by the free LocalVocal plugin for OBS (OpenAI Whisper, nothing is sent online). They are part of the video, so viewers on every platform see them, and they are in recordings and clips. Change their font and colours under Look below; move or resize them in OBS (the "UniversalCollab captions" source).',
        'hint'
      ),
      state,
      nowBox,
      field('Microphone', mic),
      field('Language you speak', language),
      field('Speed and accuracy', quality),
      field('Translation', translate),
      transcriptLabel,
      el(
        'p',
        'Fast uses the model included with LocalVocal. Balanced and Accurate are downloaded by OBS the first time (OBS shows the download). Captions are extra work for your PC: if OBS says encoding is overloaded, use Fast.',
        'hint'
      ),
      row1,
      autoLabel,
      el(
        'p',
        'Captions lagging further and further behind your voice? LocalVocal cannot keep up with the chosen speed and accuracy on this PC: Reset (catch up) starts them again from now, and Fast stops it happening (Accurate is several times slower). Reset automatically does the same every few minutes while captions are on (the words of that moment are lost). There is also a keyboard shortcut for it (Tools → Keyboard shortcuts).',
        'hint'
      ),
      lookBox,
      status,
      row2
    );
    document.body.append(dialog);

    function paint() {
      const i = info;
      language.value = prefs.language;
      translate.value = prefs.translate || 'off';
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
      lookBox.hidden = !i?.setUp;
      if (i?.setUp && !lookLoaded) {
        lookLoaded = true;
        obs('captions-style')
          .then(fillLook)
          .catch(() => fillLook({}));
      }
      onButton.disabled = sceneButton.disabled = !i?.setUp;
      resetButton.disabled = !i?.setUp || !i?.on;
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
        translate: translate.value,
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
          (c.quality !== 'fast' ? ' OBS downloads the speech model the first time.' : '') +
          (c.translate && c.translate !== 'off' && c.translate !== 'english'
            ? ' The translation model (about 500 MB) is downloaded by OBS the first time; the translated line appears just above the captions.'
            : '')
        );
      });
    }
    async function set(on) {
      const r = await obs(on ? 'captions-on' : 'captions-off');
      return r.on ? 'Captions on.' : 'Captions off.';
    }
    async function reset() {
      await obs('captions-reset');
      lastAuto = Date.now();
      return 'Captions reset: they start again from what you say now.';
    }
    // The automatic reset runs whether this window is open or not.
    let lastAuto = Date.now();
    setInterval(async () => {
      const minutes = Number(autoReset.value) || 0;
      if (!minutes || !window.obsConnected || busy || Date.now() - lastAuto < minutes * 60000) return;
      lastAuto = Date.now();
      await obs('captions-reset').catch(() => {}); // captions off or not set up: nothing to do
    }, 15000);
    async function addToScene() {
      const r = await obs('captions-add-scene');
      return r.added
        ? 'Captions added to the scene "' + r.scene + '".'
        : 'The scene "' + r.scene + '" already has the captions.';
    }
    for (const input of [mic, language, quality, translate, transcript])
      input.addEventListener('change', choices);

    // ---- Captions now ----
    let onSince = 0,
      lastWords = 0,
      lastText = '';
    function paintNow(l) {
      nowBox.hidden = !l?.setUp;
      if (!l?.setUp) return;
      const now = Date.now();
      if (!l.on) {
        onSince = 0;
        nowText.textContent = '—';
        nowHint.textContent = 'Captions are off. Press Captions on, then talk.';
        nowBox.classList.remove('bad');
        return;
      }
      onSince ||= now;
      if (l.text && l.text !== lastText) lastWords = now;
      lastText = l.text;
      nowText.textContent = (l.text || '…') + (l.translated ? '\n' + l.translated : '');
      let hint = '',
        bad = false;
      if (l.muted) {
        hint = '"' + l.mic + '" is muted in OBS, so LocalVocal is not listening. Unmute it.';
        bad = true;
      } else if (!l.text && now - onSince > 20000) {
        hint =
          'No words yet. Talk into "' +
          l.mic +
          '" (is it the mic you use?). With Balanced or Accurate, OBS may still be downloading the speech model: Show OBS window to see the download. Use Fast to start straight away.';
        bad = true;
      } else if (l.text && now - lastWords < 4000) hint = 'Working: these are the words on screen now.';
      else hint = 'Listening. Words appear here and on stream as you talk.';
      nowHint.textContent = hint;
      nowBox.classList.toggle('bad', bad);
    }
    setInterval(async () => {
      if (!dialog.open || !window.obsConnected || busy) return;
      paintNow(await obs('captions-live').catch(() => null));
    }, 1000);

    window.liveCaptions = {
      reset: async () => {
        if (!window.obsConnected) throw Error('Connect OBS in Settings → OBS first.');
        return reset();
      },
      toggle: async () => {
        if (!window.obsConnected) throw Error('Connect OBS in Settings → OBS first.');
        const r = await obs('captions-toggle');
        if (dialog.open) await refresh();
        return r.on ? 'Live captions on.' : 'Live captions off.';
      }
    };
    window.openLiveCaptions = async () => {
      status.textContent = '';
      lookLoaded = false;
      if (!dialog.open) dialog.showModal();
      await refresh();
    };
  })();
})();
