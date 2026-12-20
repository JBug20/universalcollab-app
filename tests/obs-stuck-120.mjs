// OBS open but not accepting connections: after 20 seconds of failed reconnects the app says why, from what OBS
// reports (obs-diagnose.cjs), with Show OBS / Restart OBS when they help; it updates if the reason changes and
// clears once OBS connects.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';
const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(() => window.obsConnected === true && window.connectOBSAutomatically);
  // Connected once before, so the app reconnects by itself.
  await page.evaluate(() => window.connectOBSAutomatically());
  await page.evaluate(() => {
    const bridge = window.relayDesktop,
      real = bridge.obs;
    window.obsBlocked = true;
    window.diagnosis = {
      running: true,
      reason: 'safe-mode',
      text: 'OBS started in Safe Mode, which turns its connection to UniversalCollab off. Restart OBS to start it normally.',
      actions: ['restart'],
      facts: { safeMode: true, logFile: '2026-11-01 10-00-00.txt' }
    };
    bridge.obs = async (op, input = {}) => {
      if (op === 'obs-diagnose' || op === 'bundled-restart' || op === 'obs-window-show') {
        calls.push({ obs: op, input });
        return op === 'obs-diagnose' ? window.diagnosis : op === 'obs-window-show' ? { shown: true } : {};
      }
      if (window.obsBlocked && op === 'state') return { connected: false };
      if (window.obsBlocked && (op === 'connect' || op === 'snapshot'))
        throw Error('OBS WebSocket is not reachable.');
      return real(op, input);
    };
    window.emitOBS?.({ type: 'disconnected' });
  });
  await page.waitForFunction(() => window.obsConnected === false, null, { timeout: 15000 });
  await page.waitForTimeout(8000);
  assert.equal(await page.locator('#obsStuck').isHidden(), true, 'not before 20 seconds');
  await page.waitForFunction(() => /Safe Mode/.test(document.getElementById('notice').textContent), null, {
    timeout: 30000
  });
  assert.match(await page.locator('#obsStuck').textContent(), /^OBS started in Safe Mode.*Restart OBS/);
  assert.deepEqual(await page.locator('#obsStuck button').allTextContents(), ['Restart OBS', 'Copy details']);
  // Restart OBS: asks main to restart it; the box goes until the next diagnosis.
  await page.locator('#obsStuck button', { hasText: 'Restart OBS' }).click();
  await page.waitForFunction(() => window.calls.some(c => c.obs === 'bundled-restart'));
  await page.waitForFunction(() => document.getElementById('obsStuck').hidden);
  // Still not connecting, now for another reason: a question waiting, with Show OBS.
  await page.evaluate(() => {
    window.diagnosis = {
      running: true,
      reason: 'dialog',
      text: 'OBS is showing a window waiting for an answer: "OBS Studio". Show OBS to answer it.',
      actions: ['show', 'restart'],
      facts: {}
    };
  });
  await page.waitForFunction(
    () => /waiting for an answer/.test(document.getElementById('obsStuck').textContent),
    null,
    {
      timeout: 40000
    }
  );
  await page.locator('#obsStuck button', { hasText: 'Show OBS' }).click();
  await page.waitForFunction(() => window.calls.some(c => c.obs === 'obs-window-show'));
  // Your own OBS, reason unknown: a button to the OBS connection settings.
  await page.evaluate(() => {
    window.diagnosis = {
      running: true,
      reason: 'unknown',
      text: 'UniversalCollab cannot reach your OBS on port 4455. In OBS: Tools → WebSocket Server Settings.',
      actions: ['settings'],
      facts: {}
    };
  });
  await page.waitForFunction(
    () => /cannot reach your OBS/.test(document.getElementById('obsStuck').textContent),
    null,
    {
      timeout: 40000
    }
  );
  await page.locator('#obsStuck button', { hasText: 'OBS connection settings' }).click();
  await page.waitForFunction(() => document.getElementById('obsPairWindow').open);
  await page.evaluate(() => document.getElementById('obsPairWindow').close());
  // What Show OBS says: the report is included, and each case has its own advice.
  const says = how => page.evaluate(r => window.obsShowResult(r), how);
  assert.match(
    await says({
      shown: true,
      how: 'tray was=3840,0,1280x800 now=320,140,1280x800,moved screen=0,0,1920x1040'
    }),
    /^OBS window shown on this screen\..*\(tray was=3840,0,1280x800 now=320,140/
  );
  assert.match(
    await says({
      shown: false,
      how: 'already was=0,0,1280x800 now=0,0,1280x800 screen=0,0,1920x1040 cloaked'
    }),
    /another Windows desktop/
  );
  assert.match(
    await says({ shown: false, how: 'no-window tray=True' }),
    /no main window yet\. Use Settings → OBS → Reset OBS window position/
  );
  assert.equal(await says({ how: 'no-obs' }), 'OBS is not running.');
  // Connected another way (Connect, not the background retry), with a slow diagnosis still running: cleared, and
  // the late diagnosis does not bring it back.
  await page.evaluate(() => {
    const real = window.relayDesktop.obs;
    window.relayDesktop.obs = async (op, input = {}) => {
      if (op === 'obs-diagnose') await new Promise(r => setTimeout(r, 1500));
      return real(op, input);
    };
    window.obsBlocked = false;
    return window.connectOBSAutomatically();
  });
  await page.waitForFunction(() => window.obsConnected === true, null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('obsStuck').hidden);
  await page.waitForFunction(() => document.getElementById('notice').textContent === 'OBS connected.');
  await page.waitForTimeout(2500);
  assert.equal(await page.locator('#obsStuck').isHidden(), true, 'a late diagnosis does not show it again');
  assert.doesNotMatch(await page.locator('#obsFeedback').textContent(), /cannot reach/);
  assert.deepEqual(errors, []);
  console.log(
    'PASS OBS not accepting connections: reason after 20 seconds, Restart / Show OBS, cleared when it connects.'
  );
} finally {
  await browser.close();
}
