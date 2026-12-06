// Vertical (9:16) recording (1.2.0) with the Aitum Vertical plugin: Start Recording also starts the vertical canvas's
// recording through its obs-websocket vendor requests (aitum-vertical-canvas), and Stop, Pause and Mark include it.
// A missing plugin, a canvas never set up, or a vertical recording that does not start is reported without stopping
// the normal recording. The fake plugin below answers the way obs-vertical-canvas does (vertical-canvas.cpp).
const assert = require('node:assert/strict'),
  { OBSControls, recording, VERTICAL } = require('../DesktopSource/obs-controls.cjs');

function fakeOBS({ installed = true, canvas = true, startsRecording = true } = {}) {
  const calls = [];
  let rec = false,
    paused = false,
    vrec = false,
    vpaused = false;
  const err = (code, msg) => Object.assign(Error(msg), { obsCode: code });
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      switch (t) {
        case 'GetVersion':
          return {
            availableRequests: [
              'GetRecordStatus',
              'StartRecord',
              'StopRecord',
              'PauseRecord',
              'ResumeRecord',
              'CreateRecordChapter',
              'CallVendorRequest',
              'SplitRecordFile'
            ]
          };
        case 'GetRecordStatus':
          return { outputActive: rec, outputDuration: rec ? 1000 : 0, outputPaused: paused };
        case 'StartRecord':
          rec = true;
          return {};
        case 'StopRecord':
          rec = false;
          paused = false;
          return {};
        case 'PauseRecord':
          paused = true;
          return {};
        case 'ResumeRecord':
          paused = false;
          return {};
        case 'CreateRecordChapter':
        case 'SplitRecordFile':
          return {};
        case 'CallVendorRequest': {
          if (d.vendorName !== VERTICAL || !installed) throw err(600, 'No vendor was found by that name.');
          const r = (() => {
            switch (d.requestType) {
              case 'version':
                return { version: '1.6.2', success: true };
              case 'status':
                return canvas
                  ? {
                      streaming: false,
                      recording: vrec,
                      backtrack: false,
                      virtual_camera: false,
                      success: true
                    }
                  : { success: false };
              case 'start_recording':
                if (!canvas) return { success: false };
                if (startsRecording) setTimeout(() => (vrec = true), 30); // queued in the plugin, as in OBS
                return { success: true };
              case 'stop_recording':
                vrec = false;
                return { success: canvas };
              case 'pause_recording':
                if (!vrec || vpaused) return { success: false };
                vpaused = true;
                return { success: true };
              case 'unpause_recording':
                if (!vrec || !vpaused) return { success: false };
                vpaused = false;
                return { success: true };
              case 'add_chapter':
                return { success: vrec };
            }
            return { success: false };
          })();
          return { vendorName: d.vendorName, requestType: d.requestType, responseData: r };
        }
      }
      throw Error('unexpected ' + t);
    }
  };
  return { link, calls, state: () => ({ rec, vrec, vpaused }) };
}
const vendor = (calls, type) => calls.filter(([t, d]) => t === 'CallVendorRequest' && d.requestType === type);

(async () => {
  assert.equal(recording({ recordVertical: true }).vertical, true);
  assert.equal(recording({ recordVertical: 'yes' }).vertical, false, 'only true turns it on');
  assert.equal(recording({}).vertical, false);

  // Start: normal recording, then the vertical one (confirmed by its status); Stop ends both.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    const i = { recordVertical: true };
    const r = await c.handle('record-start', i);
    assert.equal(o.state().rec, true);
    assert.equal(o.state().vrec, true);
    assert.deepEqual(r.vertical, { active: true });
    assert(
      o.calls.findIndex(([t]) => t === 'StartRecord') <
        o.calls.findIndex(([, d]) => d.requestType === 'start_recording'),
      'the normal recording starts first'
    );
    // The recording state includes it.
    assert.deepEqual((await c.recordState(i)).vertical, { active: true });
    // Pause and resume include it.
    await c.handle('record-pause', i);
    assert.equal(o.state().vpaused, true);
    await c.handle('record-pause', i);
    assert.equal(o.state().vpaused, false);
    // Mark adds a chapter to it too.
    const m = await c.handle('record-chapter', { name: 'Big play' });
    assert.equal(m.vertical, true);
    assert.equal(vendor(o.calls, 'add_chapter')[0][1].requestData.chapter_name, 'Big play');
    // Split: the vertical recording keeps one file (the plugin cannot be split from outside).
    assert.equal((await c.handle('record-split', i)).vertical, false);
    await c.handle('record-stop', i);
    assert.deepEqual(o.state(), { rec: false, vrec: false, vpaused: false });
    assert.equal(c.verticalRec, null);
  }

  // Turned off: no plugin requests at all.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    await c.handle('record-start', {});
    await c.recordState({});
    await c.handle('record-stop', {});
    assert.equal(o.calls.filter(([t]) => t === 'CallVendorRequest').length, 0);
  }

  // Already recording vertical (e.g. Aitum's own "record with main"): not started twice.
  {
    const o = fakeOBS();
    const c = new OBSControls(o.link);
    await c.handle('record-start', { recordVertical: true });
    await c.handle('record-stop', {}); // stopped with the setting off: still stopped, since it was started here
    assert.equal(o.state().vrec, false);
    const o2 = fakeOBS();
    const c2 = new OBSControls(o2.link);
    await o2.link.request('CallVendorRequest', { vendorName: VERTICAL, requestType: 'start_recording' });
    await new Promise(r => setTimeout(r, 60));
    await c2.handle('record-start', { recordVertical: true });
    assert.equal(vendor(o2.calls, 'start_recording').length, 1, 'only the one from before');
  }

  // Problems: reported, and the normal recording keeps going.
  for (const [opts, want] of [
    [{ installed: false }, /Aitum Vertical is not installed in OBS/],
    [{ canvas: false }, /no vertical canvas yet\. In OBS, open its Vertical dock once/],
    [
      { startsRecording: false },
      /vertical recording did not start\. In OBS: Vertical dock → gear → Recording/
    ]
  ]) {
    const o = fakeOBS(opts);
    const c = new OBSControls(o.link);
    c.verticalStart = (
      orig => () =>
        orig.call(c, { wait: 300, step: 50 })
    )(c.verticalStart);
    const r = await c.handle('record-start', { recordVertical: true });
    assert.equal(r.vertical.active, false);
    assert.match(r.vertical.error, want);
    assert.equal(o.state().rec, true, 'the normal recording is not stopped');
    assert.equal(c.verticalRec, null);
    await c.handle('record-stop', { recordVertical: true });
    assert.equal(o.state().rec, false);
  }

  // Settings info and readiness.
  {
    const c = new OBSControls(fakeOBS().link);
    const v = await c.handle('vertical-info', {});
    assert.deepEqual([v.installed, v.canvas, v.version], [true, true, '1.6.2']);
    assert.match(v.page, /^https:\/\/obsproject\.com\//);
    const none = await new OBSControls(fakeOBS({ installed: false }).link).handle('vertical-info', {});
    assert.equal(none.installed, false);
  }
  const { evaluate } = require('../DesktopSource/readiness.js');
  const base = vr => ({
    relay: { connected: true },
    obs: { connected: true, readiness: { encoder: 'jim_nvenc', verticalRecord: vr } }
  });
  const texts = vr => evaluate(base(vr));
  assert(texts({ installed: false }).some(x => x.level === 'warn' && /install Aitum Vertical/.test(x.text)));
  assert(texts({ installed: true, canvas: false }).some(x => /open the Vertical dock once/.test(x.text)));
  assert(
    texts({ installed: true, canvas: true, version: '1.6.2' }).some(
      x => x.level === 'ok' && /also records vertical \(9:16\) with Aitum Vertical 1\.6\.2/.test(x.text)
    )
  );
  assert(!evaluate(base(null)).some(x => /vertical/i.test(x.text)), 'nothing when turned off');

  console.log(
    'PASS vertical recording: Aitum Vertical started, paused, marked and stopped with Record; problems reported.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
