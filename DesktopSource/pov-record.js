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
    // Where each person's box was last moved to in OBS, as parts of the picture: used instead of the relay layout.
    const PLACES = 'uc-record-pov-places';
    let places = {};
    try {
      places = JSON.parse(localStorage.getItem(PLACES) || '{}') || {};
    } catch {}
    const savePlaces = () => {
      try {
        localStorage.setItem(PLACES, JSON.stringify(places));
      } catch {}
      paintArrange();
    };
    let added = null, // { scene, names: { inputName: user } } while boxes are in OBS
      arranging = false,
      busy = false,
      cleaned = false;
    const nameOf = id => view?.peers?.find(p => p.id === id)?.displayName || id;
    const chosenScene = () => {
      try {
        return JSON.parse(localStorage.getItem('uc-record-scene') || '{}').scene || '';
      } catch {
        return '';
      }
    };
    async function remove() {
      const was = added;
      added = null;
      const r = await bridge.obs('rec-pov-remove', { scene: was?.scene || '' }).catch(() => null);
      // Moved or resized in OBS: remembered for next time.
      let moved = false;
      for (const [name, place] of Object.entries(r?.places || {})) {
        const user = was?.names?.[name];
        if (user) {
          places[user] = place;
          moved = true;
        }
      }
      if (moved) savePlaces();
      await bridge.relayVideo({ op: 'pov-stop', slot: 'rec' }).catch(() => {});
    }
    async function add(scene) {
      const list = boxes(view?.me?.settings, view?.status).map(b => ({ ...b, ...(places[b.user] || {}) }));
      if (!list.length) throw Error('Your relay layout has no POV boxes.');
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
      if (!withUrls.length) throw Error('The relay video links could not start.');
      const r = await bridge.obs('rec-pov-add', { scene, boxes: withUrls });
      const names = {};
      for (const b of withUrls) names[('UC collab POV - ' + String(b.name).slice(0, 60)).trim()] = b.user;
      added = { scene, names };
      return { names: withUrls.map(b => b.name), added: r?.added || [] };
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
          // Not recording or arranging: nothing of ours stays in OBS (also after a crash or a restart).
          if (!arranging && (added || !cleaned)) await remove();
          cleaned = true;
          return;
        }
        if (arranging) {
          // Arranged boxes stay for the recording.
          arranging = false;
          paintArrange();
        }
        if (added || !on || !connected || !profile?.token) return;
        try {
          const r = await add(rec.scene);
          note(
            'Recording with ' +
              r.names.join(', ') +
              "'s POV box" +
              (r.names.length > 1 ? 'es' : '') +
              ' in the recording scene. Move them in OBS or the OBS scene view; their place is kept.'
          );
        } catch (e) {
          if (/no POV boxes/.test(e.message)) return;
          throw e;
        }
      } catch (e) {
        note(
          "Collaborators' POV boxes could not be added to the recording: " + (e.message || 'no reason given')
        );
        added = { scene: '', names: {} }; // not again for this recording
      } finally {
        busy = false;
      }
    }

    // Arrange before recording: the boxes are put in the recording scene now, to move and resize in OBS (or the
    // OBS scene view); Save box positions keeps where they are and takes them out again.
    const arrange = $('obsRecordPovArrange'),
      reset = $('obsRecordPovReset'),
      info = $('obsRecordPovInfo');
    function paintArrange(text) {
      if (arrange) arrange.textContent = arranging ? 'Save box positions' : 'Arrange POV boxes';
      if (reset) reset.disabled = !Object.keys(places).length;
      if (info && text !== undefined) info.textContent = text;
      else if (info && !arranging)
        info.textContent = Object.keys(places).length
          ? 'Boxes go where you last put them in the recording scene.'
          : 'Boxes go where they are in your relay layout.';
    }
    if (arrange)
      arrange.onclick = async () => {
        // Wait for a check of the recording in progress rather than ignoring the click.
        for (let n = 0; busy && n < 40; n++) await new Promise(r => setTimeout(r, 100));
        if (busy) return;
        busy = true;
        try {
          if (arranging) {
            arranging = false;
            await remove();
            paintArrange('Box positions saved for your recordings.');
            return;
          }
          const scene = window.obsOutputs?.record?.scene?.active ? '' : chosenScene();
          if (!scene) throw Error('Choose the recording scene above first (or stop recording).');
          if (!connected || !profile?.token) throw Error('Connect to the relay first.');
          if (added) await remove();
          const r = await add(scene);
          arranging = true;
          paintArrange(
            `${r.names.join(', ')} added to "${scene}". Move and resize them in OBS or Stream layout → OBS scene, then Save box positions.`
          );
        } catch (e) {
          arranging = false;
          paintArrange(e.message || 'The boxes could not be added.');
        } finally {
          busy = false;
        }
      };
    if (reset)
      reset.onclick = () => {
        places = {};
        savePlaces();
        paintArrange('Boxes go where they are in your relay layout again.');
      };
    paintArrange();
    setInterval(() => void tick(), 1500);
    window.addEventListener('obs-connection', () => void tick());
  })().catch(() => {});
})();
