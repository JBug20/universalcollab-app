'use strict';
// Gaming PC helper (1.2.0), window side: Tools → Gaming PC helper. Keeps the Steam overlay off stream on a 2-PC setup
// with a capture card: the helper on the gaming PC says when the overlay opens, and the game is covered in OBS
// meanwhile (game-pc.cjs, game-cover.cjs).
(() => {
  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.gamePc) return;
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
    const select = (id, label) => {
      const s = el('select');
      s.id = id;
      const l = el('label', label + ' ');
      l.append(s);
      return [l, s];
    };
    const fill = (s, values, labels = v => v) =>
      s.replaceChildren(
        ...values.map(v => {
          const o = el('option', labels(v));
          o.value = v;
          return o;
        })
      );
    const call = async (op, extra = {}) => {
      const r = await bridge.gamePc({ op, ...extra });
      if (!r?.ok) throw Error(r?.error || 'Failed.');
      return r.data;
    };

    const dialog = el('dialog');
    dialog.id = 'gamePcWindow';
    dialog.setAttribute('aria-label', 'Gaming PC helper');
    const state = el('p', null, 'game-pc-state');
    state.id = 'gamePcState';
    state.setAttribute('role', 'status');
    const status = el('p', null, 'hint');
    status.id = 'gamePcStatus';
    const onOff = el('input');
    onOff.type = 'checkbox';
    onOff.id = 'gamePcOn';
    const onLabel = el('label');
    onLabel.append(onOff, ' Turn on (the gaming PC can connect to this PC)');

    const [modLabel, mod] = select('gamePcModifier', 'Steam overlay key:');
    const [keyLabel, key] = select('gamePcKey', '+');
    const guide = el('input');
    guide.type = 'checkbox';
    guide.id = 'gamePcGuide';
    const guideLabel = el('label');
    guideLabel.append(guide, ' Also the controller Guide (Xbox) button');
    const [hideLabel, hide] = select('gamePcHide', 'No cover in the scene: hide this source');
    const text = el('input');
    text.id = 'gamePcText';
    text.maxLength = 80;
    const textLabel = el('label', 'Cover text ');
    textLabel.append(text);

    const keyRow = el('div', null, 'assist-actions');
    keyRow.append(modLabel, keyLabel, guideLabel);
    const coverRow = el('div', null, 'assist-actions');
    coverRow.append(
      textLabel,
      btn('Add the cover to this scene', () => addCover(), 'gamePcAddCover'),
      btn('Test the cover (3 s)', () => testCover(), 'gamePcTest'),
      btn('Uncover now', () => uncover(), 'gamePcUncover')
    );
    const helperRow = el('div', null, 'assist-actions');
    helperRow.append(
      btn('Save the helper for the gaming PC…', () => saveHelper(), 'gamePcSave'),
      btn('New pairing token', () => resetToken(), 'gamePcReset'),
      btn('Close', () => dialog.close())
    );
    const steps = el('ol', null, 'hint');
    for (const s of [
      'Turn this on. If Windows Firewall asks about UniversalCollab, allow it on Private networks.',
      'Add the cover to the scenes you play in (or choose your capture card below: it is hidden instead).',
      'Save the helper, copy the "UniversalCollab game helper" folder to the gaming PC (USB stick or shared folder), and double-click "Start UniversalCollab game helper" there. Leave its window open while you play.',
      'Press Shift+Tab in a game: the game is covered on stream until you close the overlay (Shift+Tab or Esc).'
    ])
      steps.append(el('li', s));

    dialog.append(
      el('h2', 'Gaming PC helper (Steam overlay)'),
      el(
        'p',
        'On a 2-PC setup the Steam overlay is drawn into the game picture on the gaming PC, so it reaches your capture card (e.g. Elgato 4K Pro) already mixed in and cannot be removed on this PC. The helper on the gaming PC tells UniversalCollab when the overlay opens, and the game is covered on stream until it closes.',
        'hint'
      ),
      steps,
      onLabel,
      state,
      keyRow,
      hideLabel,
      coverRow,
      el(
        'p',
        'Steam\'s pop-ups (friend online, achievements) appear without the overlay opening, so they cannot be detected: on the gaming PC, Steam → Settings → Notifications → turn off "Show notification toasts" while in game, or switch them off per type.',
        'hint'
      ),
      helperRow,
      status
    );
    document.body.append(dialog);

    let last = null;
    function paint(s) {
      last = s;
      onOff.checked = s.enabled;
      if (!mod.options.length)
        fill(mod, s.modifiers, v => (v === 'none' ? '(no modifier)' : v[0].toUpperCase() + v.slice(1)));
      if (!key.options.length) fill(key, s.keys);
      if (document.activeElement !== mod) mod.value = s.settings.modifier;
      if (document.activeElement !== key) key.value = s.settings.key;
      guide.checked = s.settings.guide;
      if (document.activeElement !== text) text.value = s.settings.text;
      const helpers = s.helpers.map(
        h => h.name + (h.address && h.address !== h.name ? ' (' + h.address + ')' : '')
      );
      state.className = 'game-pc-state' + (s.covered ? ' covered' : s.helpers.length ? ' ok' : '');
      state.textContent = s.error
        ? s.error
        : !s.enabled
          ? 'Off.'
          : s.covered
            ? 'Steam overlay open: the game is covered on stream.'
            : s.helpers.length
              ? 'Connected: ' + helpers.join(', ') + '. Waiting for the Steam overlay.'
              : 'Waiting for the gaming PC (this PC: ' +
                (s.addresses.join(', ') || 'no network address') +
                ').';
      if (s.coverError) state.textContent += ' Could not cover: ' + s.coverError;
      for (const id of ['gamePcSave', 'gamePcReset']) document.getElementById(id).disabled = !s.enabled;
    }
    async function refresh() {
      try {
        paint(await call('status'));
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function sources() {
      if (!window.obsConnected) return;
      try {
        const r = await bridge.obs('game-cover-sources');
        const chosen = last?.settings.hide || '';
        const list = [...new Set(['', ...r.sources, ...(chosen ? [chosen] : [])])];
        fill(hide, list, v => v || '(nothing: cover only)');
        hide.value = chosen;
        // First time: the capture card it found.
        if (!chosen && r.guess) {
          hide.value = r.guess;
          await saveSettings(true);
        }
      } catch {}
    }
    async function saveSettings(quiet) {
      try {
        paint(
          await call('settings', {
            settings: {
              modifier: mod.value,
              key: key.value,
              guide: guide.checked,
              hide: hide.value,
              text: text.value
            }
          })
        );
        if (!quiet) status.textContent = 'Saved.';
      } catch (e) {
        status.textContent = e.message;
      }
    }
    for (const n of [mod, key, guide, hide]) n.onchange = () => saveSettings();
    text.onchange = () => saveSettings();
    onOff.onchange = async () => {
      try {
        paint(await call(onOff.checked ? 'enable' : 'disable'));
        status.textContent = onOff.checked ? 'On. Now save the helper for the gaming PC.' : 'Off.';
      } catch (e) {
        status.textContent = e.message;
        onOff.checked = !onOff.checked;
      }
    };
    async function addCover() {
      if (!window.obsConnected) return void (status.textContent = 'Connect OBS first (Settings → OBS).');
      try {
        const r = await bridge.obs('game-cover-setup', { text: text.value });
        status.textContent = `Cover added to the OBS scene "${r.sceneName}" (hidden until the overlay opens). Add it to your other game scenes the same way.`;
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function testCover() {
      if (!window.obsConnected) return void (status.textContent = 'Connect OBS first (Settings → OBS).');
      try {
        const r = await bridge.obs('game-cover', { on: true, hide: hide.value });
        status.textContent =
          r.how === 'hide'
            ? `Testing: "${hide.value}" hidden for 3 seconds…`
            : 'Testing: the cover is shown for 3 seconds…';
        await new Promise(res => setTimeout(res, 3000));
        await bridge.obs('game-cover', { on: false });
        status.textContent = 'Test done.';
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function uncover() {
      try {
        paint(await call('uncover'));
        status.textContent = 'Uncovered.';
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function saveHelper() {
      try {
        const r = await call('save-helper');
        paint(r);
        if (r.saved)
          status.textContent = `Saved in ${r.saved}. Copy that folder to the gaming PC and double-click "Start UniversalCollab game helper". It holds the pairing token: keep it to yourself.`;
      } catch (e) {
        status.textContent = e.message;
      }
    }
    async function resetToken() {
      if (
        !confirm(
          'Make a new pairing token? The helper saved before stops working: save it again and copy it to the gaming PC.'
        )
      )
        return;
      try {
        paint(await call('reset-token'));
        status.textContent = 'New pairing token made. Save the helper again.';
      } catch (e) {
        status.textContent = e.message;
      }
    }
    // Covering and uncovering happen in the app (also while this window is closed); the notice says what happened.
    bridge.onGamePc?.(e => {
      if (e?.type === 'cover')
        window.gamePcNote?.(
          e.covered
            ? 'Steam overlay open on the gaming PC: the game is covered on stream.'
            : e.reason === 'helper-lost'
              ? 'Lost the gaming PC helper: the game is shown again.'
              : 'Steam overlay closed: the game is shown again.'
        );
      if (e?.type === 'error' && typeof note === 'function') note('Gaming PC helper: ' + e.error);
      if (dialog.open) void refresh();
    });
    window.gamePcNote = text => text && typeof note === 'function' && note(text);
    let timer = null;
    dialog.addEventListener('close', () => clearInterval(timer));
    window.openGamePc = async () => {
      if (!dialog.open) dialog.showModal();
      status.textContent = '';
      await refresh();
      await sources();
      clearInterval(timer);
      timer = setInterval(refresh, 2000);
    };
  })();
})();
