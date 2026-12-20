// Vertical recording (1.2.0), window side: Settings → OBS → Vertical recording turns it on, says whether Aitum
// Vertical is ready, sends the choice with Start Recording, and says when the vertical recording did not start.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && window.obsConnected && window.streamControls);
  await page.evaluate(() => window.workspaceUI.openSettings('obs-vertical'));
  await page.locator('#obsRecordVertical').waitFor({ state: 'visible' });
  const info = () => page.locator('#obsRecordVerticalInfo').textContent();
  await page.waitForFunction(() =>
    /Aitum Vertical 1\.6\.2 is ready\./.test(obsRecordVerticalInfo.textContent)
  );
  assert.equal(await page.locator('#obsRecordVertical').isChecked(), false);
  // Turned on: saved, and said what it does.
  await page.locator('#obsRecordVertical').check();
  await page.waitForFunction(() =>
    /also records the vertical canvas/.test(obsRecordVerticalInfo.textContent)
  );
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('uc-record-scene'))).vertical, true);
  // Start Recording sends it, and says the vertical recording started too.
  const said = await page.evaluate(() => window.streamControls.record());
  assert.match(String(said), /Recording started\. Vertical \(9:16\) recording too\./);
  const start = await page.evaluate(() => calls.filter(c => c.obs === 'record-start').at(-1));
  assert.equal(start.input.recordVertical, true);
  await page.evaluate(() => window.streamControls.record());
  // A problem with the vertical recording is said, and the normal recording still started.
  await page.evaluate(() => {
    window.fakeVertical = {
      error: 'Aitum Vertical is not installed in OBS, so no vertical recording was made.'
    };
  });
  const said2 = await page.evaluate(() => window.streamControls.record());
  assert.match(String(said2), /^Recording started\. Aitum Vertical is not installed in OBS/);
  await page.evaluate(() => window.streamControls.record());
  // Not installed / no canvas: the settings say what to do.
  await page.evaluate(() => (window.fakeVertical = { installed: false }));
  await page.locator('#obsVerticalCheck').click();
  await page.waitForFunction(() =>
    /is not installed in OBS\. Get it/.test(obsRecordVerticalInfo.textContent)
  );
  assert.equal(await page.locator('#obsRecordVerticalInfo').evaluate(n => n.classList.contains('bad')), true);
  await page.evaluate(() => (window.fakeVertical = { installed: true, canvas: false, version: '1.6.2' }));
  await page.locator('#obsVerticalCheck').click();
  await page.waitForFunction(() => /open its Vertical dock once/.test(obsRecordVerticalInfo.textContent));
  // Turned off: not sent.
  await page.locator('#obsRecordVertical').uncheck();
  await page.evaluate(() => (window.fakeVertical = null));
  await page.evaluate(() => window.streamControls.record());
  const last = await page.evaluate(() => calls.filter(c => c.obs === 'record-start').at(-1));
  assert.equal(last.input.recordVertical, false);
  assert.ok(await info());
  assert.deepEqual(errors, []);
  console.log('PASS vertical recording settings: status, saved, sent with Record, problems said.');
} finally {
  await browser.close();
}
