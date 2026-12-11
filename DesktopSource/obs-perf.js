'use strict';
// Live performance warnings (1.2.0). While OBS streams, its own frame counters (as in OBS's Stats dock) are read
// every 5 seconds and the share of frames lost over the last 30 seconds goes in the status bar:
// - rendering lag: the GPU was too busy to draw frames;
// - encoding lag: the encoder could not keep up (too many encodes, a slow preset, a high frame rate or resolution);
// - dropped frames: the upload to the relay could not keep up.
// 1% or more turns the segment yellow, 5% or more red, and says what to do once in the notice line (again after
// 5 minutes if it goes on). Only reads: it never changes OBS.
(() => {
  const WINDOW_MS = 30000;
  const SETTLE_MS = 15000; // the first seconds of a stream always lose a few frames while outputs start
  const MIN_FRAMES = 60;
  const KINDS = ['render', 'encode', 'network'];
  const LABEL = { render: 'Rendering', encode: 'Encoding', network: 'Dropped' };
  const levelOf = p => (p >= 5 ? 'crit' : p >= 1 ? 'warn' : 'ok');
  const pct = p => (p >= 10 ? Math.round(p) : Math.round(p * 10) / 10) + '%';

  // samples: [{ at, streaming, render|encode|network: { skipped, total } }], oldest first.
  // → { render|encode|network: { skipped, total, percent, level } | null, worst: 'ok'|'warn'|'crit'|'' }
  function assess(samples, now = samples.at(-1)?.at) {
    const out = { worst: '' };
    // Only this stream, after it has settled: back from the newest sample while OBS has been streaming.
    let start = samples.length;
    while (start > 0 && samples[start - 1].streaming) start--;
    const run = samples.slice(start);
    if (!run.length || run.at(-1).at - run[0].at < SETTLE_MS) {
      for (const k of KINDS) out[k] = null;
      return out;
    }
    const settled = run.filter(s => s.at - run[0].at >= SETTLE_MS);
    const last = settled.at(-1);
    const rank = { '': 0, ok: 1, warn: 2, crit: 3 };
    for (const k of KINDS) {
      out[k] = null;
      // The oldest sample within the window whose counters this one carries on from (they restart with OBS).
      let first = null;
      for (let j = settled.length - 2; j >= 0; j--) {
        const a = settled[j][k],
          b = settled[j + 1][k];
        if (!a || !b || a.total === null || a.skipped === null || b.total < a.total || b.skipped < a.skipped)
          break;
        if (now - settled[j].at > WINDOW_MS) break;
        first = settled[j];
      }
      if (!first || !last[k]) continue;
      const total = last[k].total - first[k].total,
        skipped = last[k].skipped - first[k].skipped;
      if (total < MIN_FRAMES) continue;
      const percent = (skipped / total) * 100;
      out[k] = { skipped, total, percent, level: levelOf(percent) };
      if (rank[out[k].level] > rank[out.worst]) out.worst = out[k].level;
    }
    return out;
  }
  function advice(kind, r) {
    const p = pct(r.percent);
    if (kind === 'render')
      return `OBS is lagging while rendering: ${p} of frames in the last 30 s were not drawn in time. The GPU is too busy: cap the game's frame rate or lower its graphics, or close GPU-heavy apps.`;
    if (kind === 'encode')
      return `OBS's encoder is overloaded: ${p} of frames in the last 30 s were skipped. Use a faster encoder preset, a lower frame rate or resolution, or fewer encodes at once (Check stream readiness lists them).`;
    return `OBS is dropping frames on the way to the relay: ${p} in the last 30 s. Your upload cannot keep up: lower the video bitrate in OBS → Settings → Output.`;
  }
  // When to say it in the notice line: as a problem starts, and every 5 minutes while it goes on.
  function gate(again = 300000) {
    const told = {};
    return (kind, level, now) => {
      if (level !== 'warn' && level !== 'crit') {
        delete told[kind];
        return false;
      }
      const t = told[kind];
      if (t && t.level === level && now - t.at < again) return false;
      if (t && t.level === 'crit' && level === 'warn' && now - t.at < again) return false;
      told[kind] = { level, at: now };
      return true;
    };
  }

  const exported = { assess, advice, gate, levelOf };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    return;
  }
  window.obsPerf = exported;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.obs) return;
    let segments = null;
    for (let i = 0; i < 50 && !segments; i++) {
      segments = document.querySelector('#statusBar .status-segments');
      if (!segments) await new Promise(r => setTimeout(r, 100));
    }
    if (!segments) return;
    const seg = document.createElement('span');
    seg.className = 'status-seg obs-perf';
    seg.hidden = true;
    const value = document.createElement('span');
    value.className = 'status-value';
    seg.append(value);
    segments.insertBefore(seg, segments.querySelector('.status-seg.alerts'));
    const tell = gate();
    let samples = [],
      busy = false;
    function paint(r) {
      seg.hidden = !r || !r.worst;
      seg.classList.toggle('warn', r?.worst === 'warn');
      seg.classList.toggle('crit', r?.worst === 'crit');
      if (seg.hidden) return;
      const bad = KINDS.filter(k => r[k] && r[k].level !== 'ok').sort((a, b) => r[b].percent - r[a].percent);
      value.textContent = bad.length
        ? '⚠ OBS ' + LABEL[bad[0]].toLowerCase() + ' ' + pct(r[bad[0]].percent)
        : 'OBS frames OK';
      seg.title =
        'Frames lost in OBS over the last 30 seconds\n' +
        KINDS.filter(k => r[k])
          .map(
            k =>
              `${LABEL[k]}: ${r[k].skipped} of ${r[k].total} (${pct(r[k].percent)})` +
              (k === 'render' ? ' — GPU busy' : k === 'encode' ? ' — encoder overloaded' : ' — upload')
          )
          .join('\n');
    }
    async function poll() {
      if (busy) return;
      if (!window.obsConnected || !window.obsOutputs?.stream?.outputActive) {
        if (samples.length) samples = [];
        paint(null);
        return;
      }
      busy = true;
      try {
        const s = await bridge.obs('perf');
        if (!s) return;
        samples.push(s);
        samples = samples.filter(x => s.at - x.at <= WINDOW_MS + SETTLE_MS + 10000);
        // Keep the stream's start so "settled" is measured from it.
        const r = assess(samples, s.at);
        paint(r);
        for (const k of KINDS) if (r[k] && tell(k, r[k].level, s.at)) note(advice(k, r[k]));
      } catch {
        /* OBS busy or gone: try again next time */
      } finally {
        busy = false;
      }
    }
    setInterval(poll, 5000);
  })().catch(() => {});
})();
