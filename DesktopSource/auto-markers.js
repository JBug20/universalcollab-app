'use strict';
// Automatic markers (1.2.0): stream markers placed by UniversalCollab itself at moments worth finding later, through
// the same code as the Mark button (markers.js: Twitch stream marker, recording chapter, post-stream report):
// - a chat spike: chat suddenly much busier than its usual pace (UniversalCollab's chat and Stream Assist's);
// - a raid, a big gift of subs, a big cheer or a big tip (Stream Assist's events).
// Only while live or recording. Each trigger can be turned off or tuned in Tools → Automatic markers.
(() => {
  const DEFAULTS = {
    on: true,
    spikes: true,
    sensitivity: 'medium', // low ×4, medium ×3, high ×2 the usual pace
    raids: true,
    gifts: true,
    giftMin: 5,
    cheers: true,
    bitsMin: 500,
    tips: true,
    tipMin: 5,
    subs: false
  };
  const FACTOR = { low: 4, medium: 3, high: 2 };
  const WINDOW = 30000, // chat counted over the last 30 seconds…
    HISTORY = 5 * 60000, // …against its usual pace over the 5 minutes before
    FLOOR = 8, // never fewer than this many messages in the window
    SPIKE_GAP = 90000; // at most one chat-spike marker every 90 seconds

  // Chat spikes from message times.
  function spikeDetector() {
    let times = [],
      lastSpike = -Infinity;
    return {
      add(t) {
        times.push(t);
      },
      // { spike, recent, usual } at `now` for a sensitivity.
      check(now, sensitivity = 'medium') {
        times = times.filter(t => now - t <= HISTORY + WINDOW);
        const recent = times.filter(t => now - t <= WINDOW).length;
        const before = times.filter(t => now - t > WINDOW);
        // Usual pace per 30 s over the history actually seen (at least one window, so a quiet start counts too).
        const span = Math.max(
          WINDOW,
          Math.min(HISTORY, before.length ? now - WINDOW - Math.min(...before) : WINDOW)
        );
        const usual = (before.length / span) * WINDOW;
        const factor = FACTOR[sensitivity] || 3;
        const spike = recent >= FLOOR && recent >= usual * factor && now - lastSpike >= SPIKE_GAP;
        if (spike) lastSpike = now;
        return { spike, recent, usual: Math.round(usual * 10) / 10 };
      }
    };
  }

  // A Stream Assist event → a marker label, or '' when it is not one to mark. Uses Stream labels' reading of the
  // event kinds and amounts (stream-labels.js).
  function eventLabel(a, s, L) {
    const type = L.kindOf(a.kind);
    const name =
      String(a.name || '')
        .trim()
        .slice(0, 60) || 'someone';
    const amount = L.amountOf(type, a.detail);
    const value = L.valueOf(amount);
    if (type === 'raid' && s.raids) return `Raid from ${name}` + (amount ? ` (${amount})` : '');
    if (type === 'gift' && s.gifts && value >= s.giftMin)
      return `${name} gifted ${amount || value + ' subs'}`;
    if (type === 'cheer' && s.cheers && value >= s.bitsMin) return `${name} cheered ${amount}`;
    if ((type === 'donation' || type === 'superchat' || type === 'kicks') && s.tips) {
      // Kicks are counted in Kicks (100 Kicks ≈ $1); tips and Super Chats in their own money.
      const money = type === 'kicks' ? value / 100 : value;
      if (money >= s.tipMin) return `${name} ${type === 'superchat' ? 'Super Chat' : 'tipped'} ${amount}`;
    }
    if (type === 'sub' && s.subs) return `New sub: ${name}`;
    return '';
  }
  const keyOf = a => a.id || [a.time, a.platform, a.kind, a.name, a.detail].join('|');

  const api = { spikeDetector, eventLabel, DEFAULTS, FACTOR, FLOOR, WINDOW, SPIKE_GAP };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.autoMarkersLogic = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const KEY = 'uc-auto-markers';
    let settings = { ...DEFAULTS };
    try {
      settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {}
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
      } catch {}
    };
    const recent = []; // [{ at, label, ok, text }]
    const live = () =>
      !!(
        (typeof connected !== 'undefined' && connected && view?.status?.broadcast) ||
        window.obsOutputs?.stream?.outputActive ||
        window.obsOutputs?.record?.outputActive
      );
    // Adds a marker through markers.js; waits once if a marker is being added just then.
    async function mark(label) {
      if (!settings.on || !live() || !window.streamMarkers) return;
      let text = '',
        ok = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          text = await window.streamMarkers.add(label);
          ok = true;
          break;
        } catch (e) {
          text = e?.message || 'failed';
          if (!/Still adding/.test(text)) break;
          await new Promise(r => setTimeout(r, 1500));
        }
      }
      recent.unshift({ at: Date.now(), label, ok, text });
      recent.length = Math.min(recent.length, 20);
      if (ok) note('Marker added automatically: ' + label);
      paint();
    }

    // ---- chat: UniversalCollab's chat (platform-state) and Stream Assist's chat events ----
    const chat = spikeDetector();
    const seenChat = new Set();
    const seenChatOrder = [];
    const countChat = (id, t) => {
      if (seenChat.has(id)) return;
      seenChat.add(id);
      seenChatOrder.push(id);
      if (seenChatOrder.length > 5000) seenChat.delete(seenChatOrder.shift());
      chat.add(t);
    };
    let chatPrimed = false;
    window.addEventListener('platform-state', e => {
      const msgs = e.detail?.messages || [];
      // The first update holds the history: not counted as new messages.
      if (!chatPrimed) {
        for (const m of msgs) seenChat.add(m.id || m.platform + m.time + m.text);
        chatPrimed = true;
        return;
      }
      for (const m of msgs) countChat(m.id || m.platform + m.time + m.text, Date.now());
    });
    // ---- Stream Assist: raids, gifts, cheers, tips; and its chat messages ----
    let seenAssist = null;
    window.addEventListener('integrated-assist-state', e => {
      const alerts = e.detail?.alerts || [];
      if (!seenAssist) {
        seenAssist = new Set(alerts.map(keyOf)); // what Assist already lists is from before
        return;
      }
      const L = window.streamLabels;
      for (const a of [...alerts].reverse()) {
        const k = keyOf(a);
        if (seenAssist.has(k)) continue;
        seenAssist.add(k);
        if (a.demo) continue;
        if (/^chat$/i.test(a.kind || '')) {
          countChat('assist:' + k, Date.now());
          continue;
        }
        const label = L ? eventLabel(a, settings, L) : '';
        if (label) void mark(label);
      }
    });
    setInterval(() => {
      if (!settings.on || !settings.spikes) return;
      const r = chat.check(Date.now(), settings.sensitivity);
      if (r.spike && live()) void mark(`Chat spike (${r.recent} messages in 30 s)`);
    }, 5000);

    // ---- Tools → Automatic markers ----
    const el = (tag, text, cls) => {
      const n = document.createElement(tag);
      if (text) n.textContent = text;
      if (cls) n.className = cls;
      return n;
    };
    const check = (id, text) => {
      const i = el('input');
      i.type = 'checkbox';
      i.id = id;
      const l = el('label', ' ' + text, 'check-row');
      l.prepend(i);
      return [i, l];
    };
    const number = (id, min, max, step) => {
      const i = el('input');
      i.type = 'number';
      i.id = id;
      i.min = String(min);
      i.max = String(max);
      i.step = String(step);
      return i;
    };
    const dialog = el('dialog');
    dialog.id = 'autoMarkersWindow';
    dialog.setAttribute('aria-label', 'Automatic markers');
    const [on, onL] = check('autoMarkersOn', 'Place markers automatically while live or recording');
    const [spikes, spikesL] = check('autoMarkersSpikes', 'When chat suddenly gets busy');
    const sensitivity = el('select');
    sensitivity.id = 'autoMarkersSensitivity';
    for (const [v, t] of [
      ['low', 'Only big spikes (4× usual chat)'],
      ['medium', 'Clear spikes (3× usual chat)'],
      ['high', 'Smaller spikes too (2× usual chat)']
    ]) {
      const o = el('option', t);
      o.value = v;
      sensitivity.append(o);
    }
    const [raids, raidsL] = check('autoMarkersRaids', 'Raids');
    const [gifts, giftsL] = check('autoMarkersGifts', 'Gifted subs, at least');
    const giftMin = number('autoMarkersGiftMin', 1, 1000, 1);
    const [cheers, cheersL] = check('autoMarkersCheers', 'Cheers, at least (bits)');
    const bitsMin = number('autoMarkersBitsMin', 1, 100000, 100);
    const [tips, tipsL] = check('autoMarkersTips', 'Tips and Super Chats, at least (in their own money)');
    const tipMin = number('autoMarkersTipMin', 1, 10000, 1);
    const [subs, subsL] = check('autoMarkersSubs', 'Every new sub or member');
    const list = el('ul', null, 'auto-markers-list');
    list.id = 'autoMarkersList';
    const row = (...kids) => {
      const d = el('div', null, 'auto-markers-row');
      d.append(...kids);
      return d;
    };
    const close = el('button', 'Close');
    close.type = 'button';
    close.onclick = () => dialog.close();
    dialog.append(
      el('h2', 'Automatic markers'),
      el(
        'p',
        'Markers placed for you at moments worth finding later, the same as pressing Mark: a Twitch stream marker, a recording chapter and a line in the post-stream report. Raids, gifts, cheers and tips come from Stream Assist while it runs.',
        'hint'
      ),
      onL,
      row(spikesL, sensitivity),
      raidsL,
      row(giftsL, giftMin),
      row(cheersL, bitsMin),
      row(tipsL, tipMin),
      subsL,
      el('h3', 'Placed this session'),
      list,
      close
    );
    document.body.append(dialog);
    const fields = { on, spikes, raids, gifts, cheers, tips, subs };
    function paint() {
      for (const [k, i] of Object.entries(fields)) i.checked = !!settings[k];
      sensitivity.value = settings.sensitivity;
      giftMin.value = String(settings.giftMin);
      bitsMin.value = String(settings.bitsMin);
      tipMin.value = String(settings.tipMin);
      for (const i of [spikes, sensitivity, raids, gifts, giftMin, cheers, bitsMin, tips, tipMin, subs])
        i.disabled = !settings.on;
      list.replaceChildren(
        ...(recent.length
          ? recent.map(r =>
              el(
                'li',
                new Date(r.at).toLocaleTimeString() +
                  ' · ' +
                  r.label +
                  (r.ok ? '' : ' (not placed: ' + r.text + ')')
              )
            )
          : [el('li', 'None yet.')])
      );
    }
    const update = () => {
      for (const [k, i] of Object.entries(fields)) settings[k] = i.checked;
      settings.sensitivity = FACTOR[sensitivity.value] ? sensitivity.value : 'medium';
      const n = (i, d, min) => Math.max(min, Number(i.value) || d);
      settings.giftMin = n(giftMin, DEFAULTS.giftMin, 1);
      settings.bitsMin = n(bitsMin, DEFAULTS.bitsMin, 1);
      settings.tipMin = n(tipMin, DEFAULTS.tipMin, 1);
      save();
      paint();
    };
    for (const i of [on, spikes, sensitivity, raids, gifts, giftMin, cheers, bitsMin, tips, tipMin, subs])
      i.addEventListener('change', update);
    window.autoMarkers = { settings: () => ({ ...settings }), recent: () => recent.slice(), mark };
    window.openAutoMarkers = () => {
      paint();
      if (!dialog.open) dialog.showModal();
    };
  })();
})();
