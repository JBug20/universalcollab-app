// Crash recovery (1.2.0): OBS stops while you are live and recording. UniversalCollab asks main.cjs (obs-recover)
// whether it crashed, which restarts OBS; once OBS is back the stream and the recording start again by themselves.
// OBS closed on purpose is left alone. A short websocket hiccup with OBS still live changes nothing.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

async function scenario(recover) {
  const { browser, page, errors } = await openStudio();
  try {
    await page.evaluate(recover => {
      window.recoverCalls = 0;
      window.startCalls = 0;
      window.recordCalls = 0;
      const real = window.relayDesktop.obs;
      window.relayDesktop.obs = async (op, input) => {
        if (window.obsDown && ['state', 'connect', 'auto-connect'].includes(op)) {
          if (op === 'state') return { connected: false };
          throw Error('OBS is not running.');
        }
        if (op === 'obs-recover') {
          window.recoverCalls++;
          return recover;
        }
        if (op === 'start') window.startCalls++;
        if (op === 'record-start') window.recordCalls++;
        return real(op, input);
      };
      document.getElementById('serverConnect').click();
    }, recover);
    await page.waitForFunction(() => connected && window.obsConnected);
    await page.evaluate(() => {
      window.obsStreaming = true;
      window.obsRecording = true;
    });
    await page.waitForFunction(
      () => window.obsOutputs?.stream?.outputActive && window.obsOutputs?.record?.outputActive
    );
    // OBS goes away (crash): nothing is live any more.
    await page.evaluate(() => {
      window.obsDown = true;
      window.obsStreaming = false;
      window.obsRecording = false;
    });
    await page.waitForFunction(() => !window.obsConnected);
    await page.waitForFunction(() => window.recoverCalls > 0, null, { timeout: 15000 });
    return { browser, page, errors };
  } catch (e) {
    await browser.close();
    throw e;
  }
}

// ---- Crash: OBS restarted, stream and recording resume ----
{
  const { browser, page, errors } = await scenario({
    running: false,
    crashed: true,
    restarted: true,
    why: ''
  });
  try {
    await page.waitForFunction(() =>
      /OBS stopped unexpectedly while you were live\. Restarting OBS/.test(notice.textContent)
    );
    await page.evaluate(() => (window.obsDown = false));
    await page.waitForFunction(
      () =>
        /Back live: OBS restarted and is streaming and recording \(a new file\) again after \d+ s\./.test(
          notice.textContent
        ),
      null,
      { timeout: 15000 }
    );
    assert.deepEqual(
      await page.evaluate(() => [
        window.obsStreaming,
        window.obsRecording,
        window.startCalls,
        window.recordCalls
      ]),
      [true, true, 1, 1]
    );
    assert.equal(await page.evaluate(() => window.obsCrashRecovery.pending()), null);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

// ---- Closed on purpose: nothing restarts, and reconnecting later does not go live by itself ----
{
  const { browser, page, errors } = await scenario({ running: false, crashed: false });
  try {
    await page.waitForFunction(() => /OBS was closed while you were live/.test(notice.textContent));
    await page.evaluate(() => (window.obsDown = false));
    await page.waitForFunction(() => window.obsConnected);
    await page.waitForTimeout(1500);
    assert.deepEqual(await page.evaluate(() => [window.obsStreaming, window.startCalls]), [false, 0]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

// ---- Hiccup: the connection drops for a moment, OBS kept streaming: nothing is started twice ----
{
  const { browser, page, errors } = await openStudio();
  try {
    await page.evaluate(() => {
      window.startCalls = 0;
      window.recoverCalls = 0;
      const real = window.relayDesktop.obs;
      window.relayDesktop.obs = async (op, input) => {
        if (window.obsDown && ['state', 'connect', 'auto-connect'].includes(op)) {
          if (op === 'state') return { connected: false };
          throw Error('no connection');
        }
        if (op === 'obs-recover') window.recoverCalls++;
        if (op === 'start') window.startCalls++;
        return real(op, input);
      };
      document.getElementById('serverConnect').click();
    });
    await page.waitForFunction(() => connected && window.obsConnected);
    await page.evaluate(() => (window.obsStreaming = true));
    await page.waitForFunction(() => window.obsOutputs?.stream?.outputActive);
    await page.evaluate(() => (window.obsDown = true));
    await page.waitForFunction(() => !window.obsConnected);
    await page.evaluate(() => (window.obsDown = false));
    await page.waitForFunction(() => /Reconnected to OBS: it kept going/.test(notice.textContent), null, {
      timeout: 15000
    });
    assert.deepEqual(await page.evaluate(() => [window.startCalls, window.recoverCalls]), [0, 0]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
console.log(
  'PASS crash recovery: OBS crash restarts and resumes stream + recording; closed on purpose left alone; hiccup.'
);
