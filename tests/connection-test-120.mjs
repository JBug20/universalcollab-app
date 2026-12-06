// Connection test (1.2.0): the upload test measures what got through (random data, several connections, a time
// limit, failures said), the recommendation keeps 30% of the upload free and compares with OBS's bitrate, the OBS
// bitrate can be set in Simple mode only, and Tools → Connection test shows it all.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openStudio } from './helpers/studio-page.mjs';
const require = createRequire(import.meta.url);
const { uploadTest, URL_UP } = require('../DesktopSource/connection-test.cjs');
const { recommend } = require('../DesktopSource/connection-test.js');
const { OBSControls } = require('../DesktopSource/obs-controls.cjs');

// ---- Upload test: a fake 20 Mbps line (1 MB chunks take 0.4 s on 1 of 4 connections at a time) ----
{
  let clock = 0;
  const bodies = new Set();
  const fetch = async (url, o) => {
    assert.equal(url, URL_UP);
    assert.equal(o.method, 'POST');
    bodies.add(o.body);
    clock += 100; // each request moves time on by 0.1 s (4 at once: 0.4 s per round)
    return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const r = await uploadTest({ seconds: 4, streams: 4, chunkBytes: 250000, fetch, now: () => clock });
  // 250 kB every 0.1 s = 20 Mbps.
  assert(r.mbps >= 19 && r.mbps <= 21, 'measured ' + r.mbps);
  assert.equal(bodies.size, 1, 'the same random data each time');
  // No connection: a clear message.
  await assert.rejects(
    uploadTest({
      seconds: 0.2,
      fetch: async () => {
        throw Error('getaddrinfo ENOTFOUND');
      }
    }),
    /could not reach the speed test service \(getaddrinfo ENOTFOUND\)/
  );
}

// ---- Recommendation ----
let r = recommend(20); // 14000 kbps usable
assert.deepEqual([r.kbps, r.level], [6000, 'ok']);
assert.match(r.text, /6000 kbps at 1920 × 1080 at 60 fps/);
r = recommend(7, { bitrate: 6000 }); // 4900 usable
assert.equal(r.kbps, 4500);
assert.equal(r.level, 'bad');
assert.match(
  r.text,
  /OBS sends 6000 kbps, more than your connection can carry reliably \(about 4900 kbps\).*Lower it to 4500 kbps/
);
r = recommend(20, { bitrate: 3000 });
assert.match(r.text, /could raise it to 6000 kbps/);
r = recommend(1.5);
assert.deepEqual([r.kbps, r.level], [0, 'bad']);
assert.match(r.text, /too slow for a steady stream/);
assert.equal(recommend(20, {}, 400).level, 'warn', 'a slow relay');
assert.match(recommend(20, {}, 400).text, /relay takes 400 ms/);

// ---- OBS bitrate: read; set in Simple mode only, never while streaming ----
{
  const calls = [];
  let mode = 'Simple',
    streaming = false;
  const params = { 'SimpleOutput/VBitrate': '6000' };
  const link = {
    ready: true,
    request: async (t, d = {}) => {
      calls.push([t, d]);
      if (t === 'GetVersion')
        return {
          availableRequests: [
            'GetProfileParameter',
            'SetProfileParameter',
            'GetVideoSettings',
            'GetStreamStatus'
          ]
        };
      if (t === 'GetProfileParameter')
        return {
          parameterValue:
            d.parameterCategory === 'Output' ? mode : params[d.parameterCategory + '/' + d.parameterName]
        };
      if (t === 'SetProfileParameter') {
        params[d.parameterCategory + '/' + d.parameterName] = d.parameterValue;
        return {};
      }
      if (t === 'GetVideoSettings')
        return { outputWidth: 1920, outputHeight: 1080, fpsNumerator: 60, fpsDenominator: 1 };
      if (t === 'GetStreamStatus') return { outputActive: streaming };
      throw Error('unexpected ' + t);
    }
  };
  const c = new OBSControls(link);
  assert.deepEqual(await c.handle('stream-bitrate', {}), {
    mode: 'Simple',
    bitrate: 6000,
    width: 1920,
    height: 1080,
    fps: 60
  });
  assert.deepEqual(await c.handle('stream-bitrate-set', { bitrate: 4500 }), { bitrate: 4500 });
  assert.equal(params['SimpleOutput/VBitrate'], '4500');
  await assert.rejects(c.handle('stream-bitrate-set', { bitrate: 99999 }), /outside its allowed range/);
  streaming = true;
  await assert.rejects(
    c.handle('stream-bitrate-set', { bitrate: 3500 }),
    /Stop streaming before changing the bitrate/
  );
  streaming = false;
  mode = 'Advanced';
  assert.equal((await c.handle('stream-bitrate', {})).bitrate, null, 'Advanced: not readable from here');
  await assert.rejects(
    c.handle('stream-bitrate-set', { bitrate: 3500 }),
    /Advanced output mode: change the bitrate in OBS/
  );
}

// ---- Tools → Connection test ----
const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => {
    window.fakeUpload = { mbps: 7 };
    const real = window.relayDesktop.obs;
    window.relayDesktop.obs = async (op, input) => {
      if (op === 'stream-bitrate')
        return { mode: 'Simple', bitrate: 6000, width: 1920, height: 1080, fps: 60 };
      if (op === 'stream-bitrate-set') {
        window.bitrateSet = input.bitrate;
        return { bitrate: input.bitrate };
      }
      return real(op, input);
    };
    document.getElementById('serverConnect').click();
  });
  await page.waitForFunction(() => connected && window.obsConnected && window.openConnectionTest);
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Connection test').click();
  await page.locator('#connectionTestWindow').waitFor({ state: 'visible' });
  await page.locator('#connectionRun').click();
  await page.waitForFunction(() =>
    /Upload: 7 Mbps · Relay answers in \d+ ms/.test(connectionResult.textContent)
  );
  assert.match(
    await page.locator('#connectionResult').textContent(),
    /OBS sends 6000 kbps, more than your connection can carry/
  );
  assert.equal(await page.locator('#connectionResult').evaluate(n => n.classList.contains('bad')), true);
  await page.locator('#connectionApply').click();
  await page.waitForFunction(() =>
    /OBS will send 4500 kbps from the next time you start streaming/.test(connectionStatus.textContent)
  );
  assert.equal(await page.evaluate(() => window.bitrateSet), 4500);
  assert.deepEqual(errors, []);
  console.log(
    'PASS connection test: upload measured, 30% headroom, OBS bitrate compared and set (Simple mode), window.'
  );
} finally {
  await browser.close();
}
