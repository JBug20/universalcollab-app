// Live performance warnings (1.2.0) in the window: while OBS streams, the status bar shows whether OBS is losing
// frames; encoding lag turns it yellow, says what to do once in the notice line, and the segment goes when the
// stream stops.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(
    () => window.obsPerf && window.obsConnected && document.querySelector('.obs-perf')
  );
  assert.equal(await page.locator('.status-seg.obs-perf').isHidden(), true, 'hidden while not streaming');
  // Each sample is 20 s later in OBS's time; the encoder loses 3% of frames.
  await page.evaluate(() => {
    window.obsStreaming = true;
    let n = 0;
    window.fakePerf = () => {
      n++;
      const frames = n * 1200;
      return {
        at: 1e6 + n * 20000,
        streaming: true,
        render: { skipped: 0, total: frames },
        encode: { skipped: n * 36, total: frames },
        network: { skipped: 0, total: frames }
      };
    };
    window.perfTimer = setInterval(() => {
      window.obsOutputs = {
        stream: { outputActive: true, outputDuration: 60000 },
        record: {},
        at: Date.now()
      };
    }, 200);
  });
  const seg = page.locator('.status-seg.obs-perf');
  await page.waitForFunction(
    () => /OBS encoding 3%/.test(document.querySelector('.obs-perf').textContent),
    null,
    {
      timeout: 30000
    }
  );
  assert.equal(await seg.evaluate(s => s.classList.contains('warn')), true);
  assert.match(await seg.getAttribute('title'), /Encoding: 36 of 1200 \(3%\) — encoder overloaded/);
  await page.waitForFunction(() =>
    /encoder is overloaded: 3%/.test(document.getElementById('notice').textContent)
  );
  // The stream stops: the segment goes.
  await page.evaluate(() => {
    clearInterval(window.perfTimer);
    window.obsStreaming = false;
    window.obsOutputs = { stream: { outputActive: false }, record: {}, at: Date.now() };
  });
  await page.waitForFunction(() => document.querySelector('.obs-perf').hidden, null, { timeout: 10000 });
  assert.deepEqual(errors, []);
  console.log('PASS live performance in the window: status bar warning, notice, gone after the stream.');
} finally {
  await browser.close();
}
