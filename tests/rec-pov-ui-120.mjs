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
    // OBS reports where the boxes were when they are removed (moved by the user in OBS).
    const realObs = window.relayDesktop.obs;
    window.relayDesktop.obs = async (op, input = {}) => {
      if (op === 'rec-pov-remove') {
        window.calls.push({ obs: op, input });
        const places = window.fakePlaces || {};
        window.fakePlaces = null;
        return { removed: Object.keys(places), places };
      }
      return realObs(op, input);
    };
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
  // Moved in OBS during that recording: kept for the next one.
  await page.evaluate(() => (window.obsRecording = true));
  await page.waitForFunction(() => calls.filter(c => c.obs === 'rec-pov-add').length === 2, null, {
    timeout: 15000
  });
  await page.evaluate(() => {
    window.fakePlaces = { 'UC collab POV - bob': { left: 0.7, top: 0.1, width: 0.2, height: 0.2 } };
    window.obsRecording = false;
  });
  await page.waitForFunction(() => localStorage.getItem('uc-record-pov-places')?.includes('0.7'), null, {
    timeout: 15000
  });
  assert.equal(
    (await obs('rec-pov-remove')).at(-1).input.scene,
    'Recording',
    'asks where they were in the recording scene'
  );
  // Arrange before recording: added now, stay while arranging, saved and removed on Save box positions.
  await page.evaluate(() => window.workspaceUI.openSettings('obs-recscene'));
  await page.locator('#obsRecordPovArrange').click();
  await page.waitForFunction(() => calls.filter(c => c.obs === 'rec-pov-add').length === 3);
  const arranged = (await obs('rec-pov-add')).at(-1).input;
  assert.equal(arranged.scene, 'Recording');
  assert.deepEqual([arranged.boxes[0].left, arranged.boxes[0].top], [0.7, 0.1], 'where it was put last time');
  assert.equal(await page.locator('#obsRecordPovArrange').textContent(), 'Save box positions');
  const r0 = (await obs('rec-pov-remove')).length;
  await page.waitForTimeout(3500);
  assert.equal((await obs('rec-pov-remove')).length, r0, 'not removed while arranging');
  await page.evaluate(() => {
    window.fakePlaces = { 'UC collab POV - bob': { left: 0.5, top: 0.5, width: 0.25, height: 0.25 } };
  });
  await page.locator('#obsRecordPovArrange').click();
  await page.waitForFunction(() =>
    /positions saved/.test(document.getElementById('obsRecordPovInfo').textContent)
  );
  assert.equal(
    JSON.parse(await page.evaluate(() => localStorage.getItem('uc-record-pov-places'))).bob.left,
    0.5
  );
  assert.equal(await page.locator('#obsRecordPovArrange').textContent(), 'Arrange POV boxes');
  // Back to the relay layout's positions.
  await page.locator('#obsRecordPovReset').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('uc-record-pov-places')), '{}');
  assert.equal(await page.locator('#obsRecordPovReset').isDisabled(), true);
  // Option off (Settings → OBS → Recording scene): nothing is added.
  await page.evaluate(() => window.workspaceUI.openSettings('obs-recscene'));
  await page.locator('#obsRecordPov').uncheck();
  assert.equal(await page.evaluate(() => localStorage.getItem('uc-record-pov')), 'false');
  await page.evaluate(() => (window.obsRecording = true));
  await page.waitForTimeout(5000);
  assert.equal((await obs('rec-pov-add')).length, 3, 'not with the option off');
  assert.deepEqual(errors, []);
  console.log(
    "PASS Collaborators' POV boxes in recordings: added from the layout while the recording scene records, removed after, option off, leftovers cleared."
  );
} finally {
  await browser.close();
}
