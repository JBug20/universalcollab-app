// Live performance warnings (1.2.0): OBS's frame counters read while streaming; the share of frames lost over the
// last 30 seconds (rendering, encoding, dropped on the way to the relay), after the stream has settled; 1% warns,
// 5% is red; counters that restart (OBS restarted) are not mistaken for lag; the notice is said once per problem.
const assert = require('node:assert/strict');
const P = require('../DesktopSource/obs-perf.js');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');

// A stream at 60 fps sampled every 5 s; lose(kind, t) says how many frames that kind lost in the 5 s ending at t.
function run(seconds, lose = () => 0, start = 0) {
  const out = [];
  const c = { render: [0, 0], encode: [0, 0], network: [0, 0] };
  for (let t = start; t <= seconds; t += 5) {
    const s = { at: t * 1000, streaming: true };
    for (const k of Object.keys(c)) {
      if (t > start) {
        c[k][0] += lose(k, t);
        c[k][1] += 300;
      }
      s[k] = { skipped: c[k][0], total: c[k][1] };
    }
    out.push(s);
  }
  return out;
}

(async () => {
  // Too soon after going live: nothing is judged.
  assert.equal(P.assess(run(10, () => 50)).worst, '');
  assert.equal(P.assess(run(10, () => 50)).encode, null);
  // A healthy stream.
  let r = P.assess(run(120));
  assert.equal(r.worst, 'ok');
  assert.deepEqual(r.encode, { skipped: 0, total: 1800, percent: 0, level: 'ok' }, 'the last 30 seconds');
  // Start-up losses (the first 15 s) do not count.
  assert.equal(P.assess(run(120, (k, t) => (t <= 15 ? 200 : 0))).worst, 'ok');
  // Encoding lag: 9 of 300 frames each 5 s = 3% → warn; 30 → 10% → crit. Only that kind.
  r = P.assess(run(120, k => (k === 'encode' ? 9 : 0)));
  assert.equal(r.encode.level, 'warn');
  assert.equal(r.encode.percent, 3);
  assert.equal(r.render.level, 'ok');
  assert.equal(r.worst, 'warn');
  r = P.assess(run(120, k => (k === 'network' ? 30 : 0)));
  assert.equal(r.network.level, 'crit');
  assert.equal(r.worst, 'crit');
  // Lag that stopped more than 30 s ago is forgotten.
  assert.equal(P.assess(run(120, (k, t) => (t < 60 ? 30 : 0))).worst, 'ok');
  // Counters that start again from 0 (OBS restarted mid-stream): only frames since then are judged.
  const restarted = [...run(60, () => 30), ...run(40, () => 0).map(s => ({ ...s, at: s.at + 65000 }))];
  r = P.assess(restarted);
  assert.notEqual(r.encode?.level, 'crit', 'old lag is not mixed with new counters');
  // Not streaming: the samples before the stream are not used.
  const before = run(60, () => 30).map(s => ({ ...s, streaming: false }));
  assert.equal(P.assess([...before, ...run(10).map(s => ({ ...s, at: s.at + 61000 }))]).worst, '');
  // Advice says what to do.
  assert.match(P.advice('encode', { percent: 3 }), /encoder is overloaded: 3% .*faster encoder preset/);
  assert.match(P.advice('render', { percent: 12.34 }), /rendering: 12% .*GPU is too busy/);
  assert.match(P.advice('network', { percent: 1.25 }), /dropping frames .*1\.3%.*lower the video bitrate/);
  // Notices: once as it starts, not again while it goes on, again after 5 minutes, again after it cleared.
  const tell = P.gate();
  assert.equal(tell('encode', 'warn', 0), true);
  assert.equal(tell('encode', 'warn', 60000), false);
  assert.equal(tell('encode', 'crit', 70000), true, 'getting worse is said');
  assert.equal(tell('encode', 'warn', 80000), false, 'getting better is not');
  assert.equal(tell('encode', 'crit', 400000), true, 'still bad 5 minutes later');
  assert.equal(tell('encode', 'ok', 410000), false);
  assert.equal(tell('encode', 'warn', 420000), true, 'came back');
  assert.equal(tell('render', 'ok', 0), false);

  // obs-controls.cjs 'perf': OBS's Stats counters and the stream's dropped frames.
  const link = {
    ready: true,
    request: async t => {
      if (t === 'GetVersion') return { availableRequests: ['GetStats', 'GetStreamStatus'] };
      if (t === 'GetStats')
        return {
          cpuUsage: 12.5,
          activeFps: 60,
          averageFrameRenderTime: 2.1,
          renderSkippedFrames: 3,
          renderTotalFrames: 1000,
          outputSkippedFrames: 40,
          outputTotalFrames: 990
        };
      if (t === 'GetStreamStatus')
        return { outputActive: true, outputSkippedFrames: 2, outputTotalFrames: 900 };
      throw Error('unexpected ' + t);
    }
  };
  const p = await new OBSControls(link).handle('perf', {});
  assert.deepEqual(
    [p.render, p.encode, p.network, p.streaming, p.fps],
    [{ skipped: 3, total: 1000 }, { skipped: 40, total: 990 }, { skipped: 2, total: 900 }, true, 60]
  );
  console.log(
    'PASS live performance: lost frames over 30 s after settling, levels, restarts, advice, notices.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
