'use strict';
// Connection test (1.2.0), window side: Tools → Connection test. Measures this PC's upload speed (connection-test.cjs)
// and how quickly the relay answers, then suggests the bitrate and picture size OBS can send reliably, keeping 30% of
// the upload free for the game, chat and everything else. In OBS's Simple output mode the bitrate can be set from here.
(() => {
  // Highest quality whose bitrate fits in 70% of the upload.
  const TIERS = [
    { kbps: 6000, size: '1920 × 1080 at 60 fps' },
    { kbps: 4500, size: '1280 × 720 at 60 fps (or 1920 × 1080 at 30 fps)' },
    { kbps: 3500, size: '1280 × 720 at 30 fps' },
    { kbps: 2500, size: '960 × 540 at 30 fps' },
    { kbps: 1500, size: '854 × 480 at 30 fps' }
  ];
  // { usable, kbps, size, level, text }. current: { bitrate, mode } from OBS (bitrate null when unknown), and pov:
  // the POV feed's kb/s when it is on (sent at the same time, so it comes out of the same upload).
  function recommend(mbps, current = {}, latencyMs = null) {
    const pov = Number(current.pov) > 0 ? Number(current.pov) : 0;
    const usable = Math.max(0, Math.floor((mbps * 1000 * 0.7) / 100) * 100 - pov);
    const tier = TIERS.find(t => t.kbps <= usable) || null;
    const lines = [];
    let level = 'ok';
    if (pov)
      lines.push(
        `Your POV feed (Settings → OBS) sends ${pov} kbps at the same time; the suggestion leaves room for it.`
      );
    if (!tier) {
      level = 'bad';
      lines.push(
        `Your upload (${mbps} Mbps) is too slow for a steady stream. Stream from a wired connection, close uploads (cloud backup, downloads with seeding) or ask your provider about upload speed.`
      );
    } else lines.push(`Suggested: ${tier.kbps} kbps at ${tier.size}.`);
    if (current.bitrate && usable && current.bitrate > usable) {
      level = 'bad';
      lines.push(
        `OBS sends ${current.bitrate} kbps, more than your connection can carry reliably (about ${usable} kbps): expect dropped frames. Lower it to ${tier ? tier.kbps : usable} kbps.`
      );
    } else if (current.bitrate && tier && current.bitrate >= tier.kbps)
      lines.push(`OBS sends ${current.bitrate} kbps: that fits.`);
    else if (current.bitrate && tier)
      lines.push(
        `OBS sends ${current.bitrate} kbps: you could raise it to ${tier.kbps} kbps for a sharper picture.`
      );
    if (latencyMs !== null && latencyMs > 250) {
      if (level === 'ok') level = 'warn';
      lines.push(
        `The relay takes ${latencyMs} ms to answer: a relay server nearer to you would make the stream steadier.`
      );
    }
    return { usable, kbps: tier ? tier.kbps : 0, size: tier ? tier.size : '', level, text: lines.join(' ') };
  }
  // (Not called "api": the window's api() reaches the relay and is used below.)
  const logic = { recommend, TIERS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = logic;
    return;
  }
  window.connectionTestLogic = logic;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.connectionTest) return;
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
    const dialog = el('dialog');
    dialog.id = 'connectionTestWindow';
    dialog.setAttribute('aria-label', 'Connection test');
    const result = el('div', null, 'connection-result');
    result.id = 'connectionResult';
    result.setAttribute('role', 'status');
    const status = el('p', null, 'hint');
    status.id = 'connectionStatus';
    const run = btn('Run the test (about 10 seconds)', () => test(), 'connectionRun');
    const apply = btn('Use this bitrate in OBS', () => setBitrate(), 'connectionApply');
    apply.hidden = true;
    const row = el('div', null, 'assist-actions');
    row.append(
      run,
      apply,
      btn('Close', () => dialog.close())
    );
    dialog.append(
      el('h2', 'Connection test'),
      el(
        'p',
        "Checks how fast this PC can upload and how quickly your relay answers, then suggests what OBS should send. The upload part sends test data (random bytes, nothing of yours) to Cloudflare's public speed test, like speed.cloudflare.com. Best run before going live: while live, the test competes with your stream.",
        'hint'
      ),
      result,
      row,
      status
    );
    document.body.append(dialog);
    let last = null;
    const live = () =>
      !!(window.obsOutputs?.stream?.outputActive || (typeof view !== 'undefined' && view?.status?.broadcast));
    async function latency() {
      if (typeof connected === 'undefined' || !connected || typeof api !== 'function') return null;
      const times = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        try {
          await api('/api/v3/health');
          times.push(performance.now() - t);
        } catch {
          return null;
        }
      }
      return Math.round(Math.min(...times));
    }
    async function test() {
      if (
        live() &&
        !confirm(
          'You are live. The test uses your upload for about 10 seconds and can cause dropped frames. Test anyway?'
        )
      )
        return;
      run.disabled = true;
      apply.hidden = true;
      result.replaceChildren(el('p', 'Testing… (about 10 seconds)'));
      result.className = 'connection-result';
      status.textContent = '';
      try {
        const [up, ms, obs] = await Promise.all([
          bridge.connectionTest({ op: 'upload' }),
          latency(),
          window.obsConnected ? bridge.obs('stream-bitrate').catch(() => null) : Promise.resolve(null)
        ]);
        if (!up?.ok) throw Error(up?.error || 'The test did not finish.');
        const pov = window.obsConnected ? await bridge.obs('pov-status').catch(() => null) : null;
        const r = recommend(up.data.mbps, { ...(obs || {}), pov: pov?.on ? pov.bitrate : 0 }, ms);
        last = { ...r, obs };
        result.className = 'connection-result ' + r.level;
        result.replaceChildren(
          el(
            'p',
            `Upload: ${up.data.mbps} Mbps` +
              (ms !== null ? ` · Relay answers in ${ms} ms` : ' · Not connected to a relay')
          ),
          el('p', r.text)
        );
        apply.hidden = !(obs && obs.mode === 'Simple' && r.kbps && obs.bitrate !== r.kbps);
        if (obs && obs.mode === 'Advanced' && r.kbps)
          status.textContent = `OBS is in Advanced output mode: set ${r.kbps} kbps in OBS → Settings → Output → Streaming → Bitrate.`;
      } catch (e) {
        result.className = 'connection-result bad';
        result.replaceChildren(el('p', e.message));
      } finally {
        run.disabled = false;
      }
    }
    async function setBitrate() {
      if (!last?.kbps) return;
      try {
        const r = await bridge.obs('stream-bitrate-set', { bitrate: last.kbps });
        status.textContent = `OBS will send ${r.bitrate} kbps from the next time you start streaming.`;
        apply.hidden = true;
      } catch (e) {
        status.textContent = e.message;
      }
    }
    window.openConnectionTest = () => {
      if (!dialog.open) dialog.showModal();
    };
  })();
})();
