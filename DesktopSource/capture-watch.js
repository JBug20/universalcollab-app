'use strict';
// Capture change alert (1.2.0). A capture card can change what it delivers without telling anyone: the Elgato once
// went from 2560×1440 to 3840×2160 after the gaming PC changed its display, and the stream started to lag. The size
// each capture source delivers (and the frame rate set in it) is remembered on this PC; when OBS connects and every
// 30 seconds after, a change is said in the notice line. No signal (0×0) is not a change. Only reads OBS.
(() => {
  const KEY = 'uc-capture-sizes';
  const size = c => c.width + '×' + c.height;
  const rate = f => (f === 'match' ? 'match OBS' : f === 'highest' ? 'highest' : f + ' fps');
  // prev: { [name]: { width, height, fps } }, now: captures from OBS → { changes: [text], remember }
  function compare(prev, now) {
    const remember = { ...prev };
    const changes = [];
    for (const c of now || []) {
      if (!c?.name) continue;
      const before = prev[c.name];
      const has = c.width > 0 && c.height > 0;
      if (before && has && (before.width !== c.width || before.height !== c.height)) {
        const bigger = c.width * c.height > before.width * before.height;
        changes.push(
          `"${c.name}" now captures at ${size(c)} (it was ${size(before)}).` +
            (bigger && c.width >= 3840
              ? " 4K is a lot more work and can make the stream lag: check the other PC's display resolution and the capture card's settings."
              : bigger
                ? ' A bigger picture is more work for the PC.'
                : '')
        );
      }
      if (
        before &&
        c.fps !== undefined &&
        c.fps !== null &&
        before.fps !== undefined &&
        before.fps !== null &&
        before.fps !== c.fps
      )
        changes.push(`"${c.name}" frame rate changed from ${rate(before.fps)} to ${rate(c.fps)}.`);
      if (has || (before && c.fps !== undefined))
        remember[c.name] = {
          width: has ? c.width : before?.width,
          height: has ? c.height : before?.height,
          fps: c.fps ?? before?.fps ?? null
        };
    }
    return { changes, remember };
  }

  const exported = { compare };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    return;
  }
  window.captureWatch = exported;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.obs) return;
    const read = () => {
      try {
        const v = JSON.parse(localStorage.getItem(KEY) || '{}');
        return v && typeof v === 'object' ? v : {};
      } catch {
        return {};
      }
    };
    let busy = false,
      was = false;
    async function check() {
      const on = !!window.obsConnected;
      const fresh = on && !was;
      was = on;
      if (!on || busy) return;
      if (!fresh && document.hidden && !window.obsOutputs?.stream?.outputActive) return;
      busy = true;
      try {
        const now = await bridge.obs('captures');
        if (!Array.isArray(now)) return;
        const { changes, remember } = compare(read(), now);
        try {
          localStorage.setItem(KEY, JSON.stringify(remember));
        } catch {}
        for (const text of changes) note(text);
      } catch {
        /* OBS busy: next time */
      } finally {
        busy = false;
      }
    }
    // Soon after OBS connects (polled: obs-ui.js sets window.obsConnected), then every 30 seconds.
    setInterval(() => {
      if (!!window.obsConnected !== was) void check();
    }, 2000);
    setInterval(check, 30000);
  })().catch(() => {});
})();
