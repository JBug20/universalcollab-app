// Editing the stream info while live (1.2.0): Stream controls → ⋯ → Edit title & category (live) opens the stream form
// on the prepared stream with only Update platform info (Create & prepare hidden, as a new stream cannot be made while
// live); Update platform info sends the title, game and Kick category for that stream. New stream shows Create again.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(() => window.editStreamInfo && document.getElementById('streamMore'));
  await page.evaluate(() => {
    window.metadataCalls = [];
    const real = window.relayDesktop.studio;
    window.relayDesktop.studio = async (op, input) => {
      if (op === 'metadata') {
        window.metadataCalls.push(input);
        return {
          results: [
            { platform: 'twitch', ok: true },
            { platform: 'kick', ok: true }
          ]
        };
      }
      return real(op, input);
    };
  });
  await page.locator('#streamMore').click();
  await page.getByText('Edit title & category (live)').click();
  await page.locator('#prepareStreamWindow').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#prepareStream').isVisible(), false, 'no new stream while live');
  assert.equal(await page.locator('#updateStreamMetadata').isVisible(), true);
  await page.locator('#productionTitle').fill('Ranked grind, part 2');
  await page.locator('#updateStreamMetadata').click();
  await page.waitForFunction(() => window.metadataCalls.length === 1);
  const sent = await page.evaluate(() => window.metadataCalls[0]);
  assert.equal(sent.title, 'Ranked grind, part 2');
  assert.match(sent.id, /^[a-f0-9-]{36}$/);
  await page.waitForFunction(() =>
    /Twitch: updated · Kick: updated/.test(productionActionStatus.textContent)
  );
  // A new stream shows Create & prepare again.
  await page.evaluate(() => document.getElementById('newStream').click());
  assert.equal(await page.evaluate(() => document.getElementById('prepareStream').hidden), false);
  assert.deepEqual(errors, []);
  console.log('PASS edit stream info while live: menu, update only, title sent, New stream restores Create.');
} finally {
  await browser.close();
}
