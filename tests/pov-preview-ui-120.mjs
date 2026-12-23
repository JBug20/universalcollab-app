// Collaborators' POV before going live (pov-preview.js): people sharing a POV preview are listed (Tools → Going
// live → Collaborators' POV, and the Collab menu); Preview POV asks main for their feed through the relay; it stops
// when they stop sharing or the window closes. An older relay says it needs the server update.
import assert from 'node:assert/strict';
import { openStudio, openFromTools } from './helpers/studio-page.mjs';
const { browser, page, errors } = await openStudio({
  initScript: () => {
    // A POV box for Bob in the relay layout.
    window.settings.overlays = [{ publisher: 'bob', corner: 'top-left', visible: true }];
    window.relayDesktop.relayVideo = async input => {
      window.calls.push({ relayVideo: input.op, input });
      return input.op === 'pov-start' ? { ok: true, url: 'http://127.0.0.1:9/pov' } : { ok: true };
    };
  }
});
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && view?.status && window.openPovPreview);
  const videoCalls = () =>
    page.evaluate(() => calls.filter(c => c.relayVideo && !c.input.slot).map(c => c.relayVideo));
  // An older relay (no povPreviews in its status): says why there is nothing.
  await openFromTools(page, "Collaborators' POV");
  const win = page.locator('#povPreviewWindow');
  await win.waitFor({ state: 'visible' });
  await page.waitForFunction(() =>
    /needs the 1.2.0-preview.3 server update/.test(document.getElementById('povPreviewList').textContent)
  );
  // Updated relay, nobody sharing.
  await page.evaluate(() => (window.statusExtra = { povPreviews: [] }));
  await page.waitForFunction(
    () => /No collaborator is sharing/.test(document.getElementById('povPreviewList').textContent),
    null,
    { timeout: 15000 }
  );
  // Cat sends a POV but Collab is not active: says so instead of "nobody".
  await page.evaluate(() => (window.statusExtra = { povPreviews: [], povNeedsCollab: ['cat'] }));
  await page.waitForFunction(
    () =>
      /cat is sending a POV, but Collab is not active/.test(
        document.getElementById('povPreviewList').textContent
      ),
    null,
    { timeout: 15000 }
  );
  assert.doesNotMatch(await page.locator('#povPreviewList').textContent(), /No collaborator is sharing/);
  // Bob shares: listed here and in the Collab menu.
  await page.evaluate(() => (window.statusExtra = { povPreviews: ['bob'] }));
  await page.waitForFunction(
    () => document.querySelector('#povPreviewList button')?.textContent === 'Preview POV',
    null,
    { timeout: 15000 }
  );
  assert.equal(await page.locator('#povPreviewCollab button').textContent(), "Preview bob's POV");
  await page.locator('#povPreviewList button', { hasText: 'Preview POV' }).click();
  await page.waitForFunction(() => calls.some(c => c.relayVideo === 'pov-start' && !c.input.slot));
  const start = await page.evaluate(
    () => calls.find(c => c.relayVideo === 'pov-start' && !c.input.slot).input
  );
  assert.equal(start.user, 'bob');
  assert.match(start.token, /^alice:/);
  // The (fake) feed cannot play: stopped with a reason, not left spinning.
  await page.waitForFunction(
    () => /stopped/.test(document.getElementById('povPreviewStatus').textContent),
    null,
    { timeout: 15000 }
  );
  assert((await videoCalls()).includes('pov-stop'));
  // Watching, then Bob stops sharing: the preview stops.
  await page.locator('#povPreviewList button', { hasText: 'Preview POV' }).click();
  await page.waitForFunction(
    () => calls.filter(c => c.relayVideo === 'pov-start' && !c.input.slot).length === 2
  );
  await page.evaluate(() => {
    document.getElementById('povPreviewVideo').onerror = null;
    window.statusExtra = { povPreviews: [] };
  });
  await page.waitForFunction(
    () => /no longer sharing/.test(document.getElementById('povPreviewStatus').textContent),
    null,
    { timeout: 15000 }
  );
  assert.equal(await page.locator('#povPreviewCollab').isHidden(), true);
  // From the Collab menu, then closing the window stops it.
  await page.evaluate(() => (window.statusExtra = { povPreviews: ['bob'] }));
  await page.waitForFunction(() => document.querySelector('#povPreviewCollab button'), null, {
    timeout: 15000
  });
  await page.evaluate(() => {
    document.getElementById('povPreviewVideo').onerror = null;
    window.openPovPreview('bob');
  });
  await page.waitForFunction(
    () => calls.filter(c => c.relayVideo === 'pov-start' && !c.input.slot).length === 3
  );
  const stops = (await videoCalls()).filter(c => c === 'pov-stop').length;
  await page.evaluate(() => document.getElementById('povPreviewWindow').close());
  await page.waitForFunction(
    n => calls.filter(c => c.relayVideo === 'pov-stop' && !c.input.slot).length > n,
    stops
  );
  // In the relay layout: Bob's box plays his POV preview while nobody is live, and stops when he stops sharing
  // or a broadcast starts (the live relay video shows it then).
  const box = '.canvas-item[data-item="video:bob"]';
  await page.evaluate(() => (window.statusExtra = { povPreviews: ['bob'] }));
  await page.waitForFunction(b => document.querySelector(b + ' > video.pov-box-video'), box, {
    timeout: 15000
  });
  await page.waitForFunction(() =>
    calls.some(c => c.relayVideo === 'pov-start' && c.input.slot === 'box' && c.input.user === 'bob')
  );
  // Still there after the layout redraws.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForTimeout(1500);
  assert.equal(await page.locator(box + ' > video.pov-box-video').count(), 1);
  await page.evaluate(() => (window.statusExtra = { povPreviews: [] }));
  await page.waitForFunction(b => !document.querySelector(b + ' > video.pov-box-video'), box, {
    timeout: 15000
  });
  assert(await page.evaluate(() => calls.some(c => c.relayVideo === 'pov-stop' && c.input.slot === 'box')));
  // Your own POV, received by the relay (status.povFeed): Watch my POV in the window, and from Settings → OBS → POV feed.
  await page.evaluate(() => (window.statusExtra = { povPreviews: [], povFeed: true }));
  await page.evaluate(() => window.openPovPreview());
  await page.waitForFunction(() => document.getElementById('povPreviewSelf'), null, { timeout: 15000 });
  assert.match(await page.locator('#povPreviewList').textContent(), /Your POV/);
  assert.doesNotMatch(await page.locator('#povPreviewList').textContent(), /No collaborator/);
  const before = await page.evaluate(() => calls.filter(c => c.relayVideo === 'pov-start' && !c.input.slot).length);
  await page.evaluate(() => (document.getElementById('povPreviewVideo').onerror = null));
  await page.locator('#povPreviewSelf').click();
  await page.waitForFunction(
    n => calls.filter(c => c.relayVideo === 'pov-start' && !c.input.slot).length > n,
    before
  );
  assert.equal(
    await page.evaluate(() => calls.filter(c => c.relayVideo === 'pov-start' && !c.input.slot).at(-1).input.user),
    'alice'
  );
  assert.match(await page.locator('#povPreviewStatus').textContent(), /your POV|Your POV/);
  // The relay stops receiving it: the preview stops and says so.
  await page.evaluate(() => (window.statusExtra = { povPreviews: [], povFeed: false }));
  await page.waitForFunction(
    () => /no longer receiving your POV/.test(document.getElementById('povPreviewStatus').textContent),
    null,
    { timeout: 15000 }
  );
  await page.evaluate(() => document.getElementById('povPreviewWindow').close());
  assert.deepEqual(errors, []);
  console.log(
    "PASS Collaborators' POV: listed, Preview POV through the relay, stops when sharing ends or the window closes."
  );
} finally {
  await browser.close();
}
