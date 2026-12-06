'use strict';
// Combined chat overlay: polls data.json for the newest chat messages from every platform (Tools → Chat overlay) and
// shows them at the bottom, newest last, each with its platform's colour. Messages fade out after the chosen time
// (0: they stay until pushed out). Text is only ever set as text, never as HTML.
(() => {
  const list = document.getElementById('chatList');
  const LABEL = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', other: '' };
  let chat = { messages: [], config: { seconds: 30, max: 10, size: 24, badges: true } };
  let shown = '';
  function paint() {
    const now = Date.now();
    const c = chat.config;
    const visible = chat.messages
      .filter(m => !c.seconds || !m.at || now - m.at < c.seconds * 1000)
      .slice(-c.max);
    const sig = JSON.stringify([visible.map(m => m.id + m.at), c]);
    if (sig === shown) return;
    shown = sig;
    document.body.style.fontSize = c.size + 'px';
    list.replaceChildren(
      ...visible.map(m => {
        const li = document.createElement('li');
        li.className = 'chat-line ' + m.platform;
        if (c.badges && LABEL[m.platform]) {
          const b = document.createElement('span');
          b.className = 'chat-badge';
          b.textContent = LABEL[m.platform];
          li.append(b);
        }
        const a = document.createElement('span');
        a.className = 'chat-author';
        a.textContent = m.author;
        const t = document.createElement('span');
        t.className = 'chat-text';
        t.textContent = m.text;
        li.append(a, t);
        return li;
      })
    );
  }
  async function poll() {
    try {
      const r = await fetch('data.json', { cache: 'no-store' });
      if (r.ok) chat = (await r.json()).chat || chat;
    } catch {}
    paint();
  }
  setInterval(paint, 1000);
  setInterval(poll, 1000);
  void poll();
})();
