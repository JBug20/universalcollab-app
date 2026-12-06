'use strict';
// Combined chat overlay (1.2.0), window side: Tools → Chat overlay. Collects chat from UniversalCollab's own chat
// (Twitch, YouTube: platform-state) and from Stream Assist (Kick and the rest: its Chat events), leaves out bots and
// !commands if chosen, and publishes the newest messages to the overlay server (overlays.cjs → overlays/chat.html),
// an OBS browser source.
(() => {
  const BOTS = [
    'nightbot',
    'streamelements',
    'streamlabs',
    'moobot',
    'fossabot',
    'wizebot',
    'botrixoficial',
    'sery_bot'
  ];
  const platformOf = p => {
    const v = String(p || '').toLowerCase();
    return v.includes('twitch')
      ? 'twitch'
      : v.includes('youtube')
        ? 'youtube'
        : v.includes('kick')
          ? 'kick'
          : 'other';
  };
  // Should this message be shown? (settings: hideBots, hideCommands, extraBots: 'name, name')
  function keep(m, s) {
    const author = String(m.author || '')
      .trim()
      .toLowerCase();
    if (!author || !String(m.text || '').trim()) return false;
    const bots = [
      ...(s.hideBots ? BOTS : []),
      ...String(s.extraBots || '')
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(Boolean)
    ];
    if (bots.includes(author)) return false;
    if (s.hideCommands && /^\s*!/.test(m.text)) return false;
    return true;
  }
  const api = { BOTS, platformOf, keep };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.chatOverlayLogic = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.overlays) return;
    const KEY = 'uc-chat-overlay';
    const DEFAULTS = {
      seconds: 30,
      max: 10,
      size: 24,
      badges: true,
      hideBots: true,
      hideCommands: true,
      extraBots: ''
    };
    let settings = { ...DEFAULTS };
    try {
      settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {}
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(settings));
      } catch {}
    };
    let messages = []; // newest last
    const seen = new Set(),
      seenOrder = [];
    const remember = id => {
      seen.add(id);
      seenOrder.push(id);
      if (seenOrder.length > 4000) seen.delete(seenOrder.shift());
    };
    function addMessage(m) {
      if (seen.has(m.id)) return false;
      remember(m.id);
      if (!keep(m, settings)) return false;
      messages.push(m);
      messages = messages.slice(-60);
      return true;
    }
    let primedPlatform = false,
      primedAssist = false;
    window.addEventListener('platform-state', e => {
      let changed = false;
      for (const x of e.detail?.messages || []) {
        const id = 'p:' + (x.id || x.platform + x.time + x.text);
        if (!primedPlatform) {
          remember(id); // history from before: not shown
          continue;
        }
        changed =
          addMessage({
            id,
            platform: platformOf(x.platform),
            author: String(x.author || ''),
            text: String(x.text || ''),
            at: Date.now()
          }) || changed;
      }
      primedPlatform = true;
      if (changed) void publish();
    });
    const keyOf = a => a.id || [a.time, a.platform, a.kind, a.name, a.detail].join('|');
    window.addEventListener('integrated-assist-state', e => {
      let changed = false;
      for (const a of [...(e.detail?.alerts || [])].reverse()) {
        if (!/^chat$/i.test(a.kind || '') || a.demo) continue;
        const id = 'a:' + keyOf(a);
        if (!primedAssist) {
          remember(id);
          continue;
        }
        // UniversalCollab's own chat already has Twitch and YouTube when it is running: Assist's copy is skipped.
        const platform = platformOf(a.platform);
        if ((platform === 'twitch' || platform === 'youtube') && ownChat[platform]) continue;
        changed =
          addMessage({
            id,
            platform,
            author: String(a.name || ''),
            text: String(a.detail || ''),
            at: Date.now()
          }) || changed;
      }
      primedAssist = true;
      if (changed) void publish();
    });
    // Which platforms UniversalCollab's own chat is reading (so Assist's copies of them are not shown twice).
    const ownChat = { twitch: false, youtube: false };
    window.addEventListener('platform-state', e => {
      const chats = e.detail?.chats || {};
      ownChat.twitch = !!chats.twitch?.running;
      ownChat.youtube = !!chats.youtube?.running;
    });
    let links = null;
    async function publish() {
      const r = await bridge
        .overlays({
          op: 'chat',
          chat: {
            messages,
            config: {
              seconds: settings.seconds,
              max: settings.max,
              size: settings.size,
              badges: settings.badges
            }
          }
        })
        .catch(() => null);
      if (r?.ok) links = r.data.urls;
      if (dialog.open) paintCount();
    }

    // ---- Tools → Chat overlay ----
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
    const num = (id, min, max) => {
      const i = el('input');
      i.type = 'number';
      i.id = id;
      i.min = String(min);
      i.max = String(max);
      return i;
    };
    const check = (id, text) => {
      const i = el('input');
      i.type = 'checkbox';
      i.id = id;
      const l = el('label', ' ' + text, 'check-row');
      l.prepend(i);
      return [i, l];
    };
    const field = (label, node) => {
      const l = el('label', label);
      l.append(node);
      return l;
    };
    const dialog = el('dialog');
    dialog.id = 'chatOverlayWindow';
    dialog.setAttribute('aria-label', 'Chat overlay');
    const f = {
      seconds: num('chatOverlaySeconds', 0, 600),
      max: num('chatOverlayMax', 1, 30),
      size: num('chatOverlaySize', 12, 64),
      extraBots: el('input')
    };
    f.extraBots.id = 'chatOverlayExtraBots';
    f.extraBots.placeholder = 'Other names to hide, e.g. mybot, otherbot';
    const [badges, badgesL] = check('chatOverlayBadges', 'Show the platform name on each message');
    const [hideBots, hideBotsL] = check(
      'chatOverlayHideBots',
      'Hide bots (Nightbot, StreamElements, Streamlabs, Moobot, Fossabot…)'
    );
    const [hideCommands, hideCommandsL] = check('chatOverlayHideCommands', 'Hide !commands');
    const count = el('p', null, 'hint');
    count.id = 'chatOverlayCount';
    const status = el('p', null, 'hint');
    status.id = 'chatOverlayStatus';
    status.setAttribute('role', 'status');
    const row = (...kids) => {
      const d = el('div', null, 'assist-actions');
      d.append(...kids);
      return d;
    };
    dialog.append(
      el('h2', 'Chat overlay'),
      el(
        'p',
        "Chat from every platform in one box on stream: Twitch and YouTube from UniversalCollab's chat, Kick and others from Stream Assist. It is an OBS browser source served from this PC.",
        'hint'
      ),
      count,
      row(
        field('Messages stay on screen (seconds, 0 = until pushed out)', f.seconds),
        field('Messages shown at once', f.max),
        field('Text size', f.size)
      ),
      badgesL,
      hideBotsL,
      hideCommandsL,
      field('Also hide', f.extraBots),
      row(
        btn('Add to OBS (this scene)', () => addToObs(), 'chatOverlayAddObs'),
        btn('Copy overlay link', async () => {
          const r = await bridge.overlays({ op: 'copy', which: 'chat' });
          status.textContent = r?.ok
            ? 'Link copied. In OBS: Sources → + → Browser → paste it as the URL, size 600 × 800.'
            : r?.error || 'Could not copy the link.';
        }),
        btn(
          'Send a test message',
          () => {
            addMessage({
              id: 't:' + Date.now(),
              platform: 'twitch',
              author: 'UniversalCollab',
              text: 'This is a test message.',
              at: Date.now()
            });
            status.textContent = 'Test message sent to the overlay.';
            void publish();
          },
          'chatOverlayTest'
        ),
        btn('Close', () => dialog.close())
      ),
      status
    );
    document.body.append(dialog);
    function paintCount() {
      count.textContent = messages.length
        ? messages.length +
          ' recent message' +
          (messages.length === 1 ? '' : 's') +
          ' (bots and !commands left out as chosen).'
        : 'No chat yet. Start chat in the Chat panel, or Stream Assist for Kick.';
    }
    function fill() {
      for (const k of ['seconds', 'max', 'size']) f[k].value = String(settings[k]);
      f.extraBots.value = settings.extraBots;
      badges.checked = settings.badges;
      hideBots.checked = settings.hideBots;
      hideCommands.checked = settings.hideCommands;
      paintCount();
    }
    function read() {
      const n = (i, d, min, max) =>
        Math.min(
          max,
          Math.max(min, Number.isFinite(Number(i.value)) && i.value !== '' ? Number(i.value) : d)
        );
      settings = {
        ...settings,
        seconds: n(f.seconds, DEFAULTS.seconds, 0, 600),
        max: n(f.max, DEFAULTS.max, 1, 30),
        size: n(f.size, DEFAULTS.size, 12, 64),
        extraBots: f.extraBots.value.slice(0, 300),
        badges: badges.checked,
        hideBots: hideBots.checked,
        hideCommands: hideCommands.checked
      };
      save();
      // Already shown messages are checked again against the new choices.
      messages = messages.filter(m => keep(m, settings));
      void publish();
    }
    for (const i of [...Object.values(f), badges, hideBots, hideCommands]) i.addEventListener('change', read);
    async function addToObs() {
      const s = window.streamControls?.state();
      if (!s?.online) return void (status.textContent = 'Connect OBS first (Settings → OBS).');
      if (!links) await publish();
      if (!links?.chat) return void (status.textContent = 'The overlay is starting. Try again in a moment.');
      try {
        await bridge.obs('source-create', {
          type: 'browser',
          name: 'UniversalCollab chat',
          url: links.chat,
          width: 600,
          height: 800,
          sceneName: s.current
        });
        status.textContent = 'Added to the OBS scene "' + s.current + '". Move and resize it in OBS.';
      } catch (e) {
        status.textContent = /already has a source/.test(e.message)
          ? 'OBS already has the chat source: in OBS, add it to this scene with + → Add Existing.'
          : e.message;
      }
    }
    window.chatOverlay = { messages: () => messages.slice(), publish };
    window.openChatOverlay = async () => {
      fill();
      status.textContent = '';
      if (!dialog.open) dialog.showModal();
      await publish();
    };
  })();
})();
