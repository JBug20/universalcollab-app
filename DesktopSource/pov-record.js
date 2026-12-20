'use strict';
// Collaborators' POV boxes in recordings (1.2.0). While the recording scene records (Settings → OBS → Recording
// scene) and "Include collaborators' POV boxes" is ticked, each visible POV box in the relay layout is added to the
// recording scene as a muted Media Source in the same place, playing that person's POV feed (or their stream when
// they have no POV feed) from the relay through UniversalCollab (relay 1.2.0-preview.4: pov-preview.mp4&feed=any).
// They are removed when the recording stops, and any left behind (after a crash) when OBS connects.
(() => {
  const KEY = 'uc-record-pov';
  // The POV boxes saved in the relay layout (what is on stream), as parts of the picture: the same defaults as the
  // layout editor (stream-canvas.js) and the relay.
  function boxes(settings, status) {
    const size = (status?.overlayWidthPercent || 25) / 100;
    return (Array.isArray(settings?.overlays) ? settings.overlays : [])
      .filter(p => p && typeof p.publisher === 'string' && p.visible !== false)
      .map((p, n) => {
        const width = p.width ?? size,
          height = p.height ?? size;
        const x = p.x ?? (p.corner?.endsWith('left') ? 0.027 : 0.973),
          y = p.y ?? (p.corner?.startsWith('bottom') ? 0.973 : 0.027);
        return {
          user: p.publisher,
          left: x * (1 - width),
          top: y * (1 - height),
          width,
          height,
          z: p.z ?? n
        };
      })
      .sort((a, b) => a.z - b.z);
  }
  const api = { boxes, KEY };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.povRecord = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    const $ = id => document.getElementById(id);
    if (!bridge?.obs || !bridge.relayVideo) return;
    let on = true;
    try {
      on = localStorage.getItem(KEY) !== 'false';
    } catch {}
    const box = $('obsRecordPov');
    if (box) {
      box.checked = on;
      box.onchange = () => {
        on = box.checked;
        try {
          localStorage.setItem(KEY, String(on));
        } catch {}
      };
    }
    let added = null, // { scene, users } while boxes are in a recording
      busy = false,
      cleaned = false;
    const nameOf = id => view?.peers?.find(p => p.id === id)?.displayName || id;
    async function remove() {
      added = null;
      await bridge.obs('rec-pov-remove').catch(() => {});
      await bridge.relayVideo({ op: 'pov-stop', slot: 'rec' }).catch(() => {});
    }
    async function tick() {
      if (busy || !window.obsConnected) {
        if (!window.obsConnected) cleaned = false;
        return;
      }
      busy = true;
      try {
        const rec = window.obsOutputs?.record?.scene;
        const recording = !!(rec?.active && rec.scene);
        if (!recording) {
          // Not recording: nothing of ours stays in OBS (also after a crash or a restart).
          if (added || !cleaned) await remove();
          cleaned = true;
          return;
        }
        if (added || !on || !connected || !profile?.token) return;
        const list = boxes(view?.me?.settings, view?.status);
        if (!list.length) return;
        const scene = rec.scene;
        const withUrls = [];
        for (const b of list) {
          const r = await bridge
            .relayVideo({
              op: 'pov-start',
              slot: 'rec',
              feed: 'any',
              address: profile.address,
              token: profile.id + ':' + profile.token,
              user: b.user
            })
            .catch(() => null);
          if (r?.ok) withUrls.push({ ...b, name: nameOf(b.user), url: r.url });
        }
        if (!withUrls.length) return;
        await bridge.obs('rec-pov-add', { scene, boxes: withUrls });
        added = { scene, users: withUrls.map(b => b.user) };
        note(
          'Recording with ' +
            withUrls.map(b => b.name).join(', ') +
            "'s POV box" +
            (withUrls.length > 1 ? 'es' : '') +
            ' in the recording scene.'
        );
      } catch (e) {
        note(
          "Collaborators' POV boxes could not be added to the recording: " + (e.message || 'no reason given')
        );
        added = { scene: '', users: [] }; // not again for this recording
      } finally {
        busy = false;
      }
    }
    setInterval(() => void tick(), 1500);
    window.addEventListener('obs-connection', () => void tick());
  })().catch(() => {});
})();
