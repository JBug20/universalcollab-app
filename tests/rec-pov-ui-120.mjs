// Collaborators' POV boxes in recordings (pov-record.js): when the recording scene starts recording, each POV box in
// the saved relay layout is added to it through a local link to that person's feed (any feed: their POV, else their
// stream); when it stops they are removed; with the option off nothing is added; leftovers are cleared on connect.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';
const { browser, page, errors } = await openStudio({
  initScript: () => {
    localStorage.setItem('uc-record-scene', JSON.stringify({ scene: 'Recording', what: 'scene', audio: 1 }));
    window.fakeScenes = ['Main', 'Recording'];
    window.settings.overlays = [{ publisher: 'bob', x: 0, y: 0, width: 0.3, height: 0.3 }];
    window.relayDesktop.relayVideo = async input => {
      window.calls.push({ relayVideo: input.op, input });
      return input.op === 'pov-start'
        ? { ok: true, url: 'http://127.0.0.1:5000/' + 'a'.repeat(64) }
        : { ok: true };
    };
  }
});
const obs = op => page.evaluate(op => calls.filter(c => c.obs === op), op);
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && window.obsConnected && window.povRecord);
  // Connected and not recording: anything left from an earlier recording is cleared.
  await page.waitForFunction(() => calls.some(c => c.obs === 'rec-pov-remove'));
  assert.equal((await obs('rec-pov-add')).length, 0);
  // The recording scene records: Bob's box is added in its place, from his feed (any feed).
  await page.evaluate(() => {
    window.obsRecording = true;
    window.obsRecordingWhat = 'scene';
  });
  await page.waitForFunction(() => calls.some(c => c.obs === 'rec-pov-add'), null, { timeout: 15000 });
  const add = (await obs('rec-pov-add'))[0].input;
  assert.equal(add.scene, 'Recording');
  assert.deepEqual(
    add.boxes.map(b => [b.user, b.left, b.top, b.width, b.height, b.url.length > 20]),
    [['bob', 0, 0, 0.3, 0.3, true]]
  );
  const start = await page.evaluate(() => calls.find(c => c.relayVideo === 'pov-start').input);
  assert.deepEqual([start.slot, start.feed, start.user], ['rec', 'any', 'bob']);
  await page.waitForTimeout(3500);
  assert.equal((await obs('rec-pov-add')).length, 1, 'once per recording');
  // Stops: removed, and the links closed.
  const removes = (await obs('rec-pov-remove')).length;
  await page.evaluate(() => (window.obsRecording = false));
  await page.waitForFunction(n => calls.filter(c => c.obs === 'rec-pov-remove').length > n, removes, {
    timeout: 15000
  });
  assert(await page.evaluate(() => calls.some(c => c.relayVideo === 'pov-stop' && c.input.slot === 'rec')));
  // Option off (Settings → OBS → Recording scene): nothing is added.
  await page.evaluate(() => window.workspaceUI.openSettings('obs'));
  await page.locator('#obsRecordPov').uncheck();
  assert.equal(await page.evaluate(() => localStorage.getItem('uc-record-pov')), 'false');
  await page.evaluate(() => (window.obsRecording = true));
  await page.waitForTimeout(5000);
  assert.equal((await obs('rec-pov-add')).length, 1, 'not with the option off');
  assert.deepEqual(errors, []);
  console.log(
    "PASS Collaborators' POV boxes in recordings: added from the layout while the recording scene records, removed after, option off, leftovers cleared."
  );
} finally {
  await browser.close();
}
