// Kick setup (1.2.0): Connections → Kick opens the Kick app setup when Kick is not set up, and again when the last
// sign-in did not finish (Kick refused it, e.g. app details that do not match), cancelling a sign-in still waiting.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(
    () => window.workspaceUI && window.streamStudio && window.openApplicationConnections
  );
  await page.evaluate(() => window.workspaceUI.openSettings('connections'));
  const base = {
    accounts: {},
    configured: {},
    auth: {},
    chats: { twitch: { running: false, status: 'Stopped' }, youtube: { running: false, status: 'Stopped' } },
    messages: []
  };
  const state = s => page.evaluate(s => window.streamStudio.accounts(s), s);
  const closeSetup = () => page.evaluate(() => document.getElementById('applicationConnections').close());
  // Not set up.
  await state(base);
  await page.locator('#linkKick').click();
  await page.waitForFunction(() => document.getElementById('applicationConnections').open);
  assert.match(await page.locator('#linkFeedback').textContent(), /needs your own Kick app once/);
  assert.equal(await page.evaluate(() => document.getElementById('kickSetup').closest('details').open), true);
  await closeSetup();
  // Set up, sign-in still waiting (Kick refused it in the browser): cancelled, setup opens.
  await page.evaluate(() => {
    // The fake bridge's own state has no chat entries: answer cancel with a full snapshot, as the app does.
    const real = window.relayDesktop.platform;
    window.relayDesktop.platform = async (op, input) =>
      op === 'cancel'
        ? {
            accounts: {},
            configured: { kick: true },
            auth: {},
            chats: {
              twitch: { running: false, status: 'Stopped' },
              youtube: { running: false, status: 'Stopped' }
            },
            messages: []
          }
        : real(op, input);
    window.kickCancelled = 0;
    document.getElementById('kickCancel').addEventListener('click', () => window.kickCancelled++);
  });
  await state({ ...base, configured: { kick: true }, auth: { kick: { status: 'waiting' } } });
  await page.locator('#linkKick').click();
  await page.waitForFunction(() => document.getElementById('applicationConnections').open);
  assert.equal(await page.evaluate(() => window.kickCancelled), 1);
  assert.match(await page.locator('#linkFeedback').textContent(), /did not finish.*match your Kick app/);
  await closeSetup();
  // Set up, last sign-in failed: the reason is shown.
  await state({
    ...base,
    configured: { kick: true },
    auth: { kick: { status: 'error', error: 'Kick sign-in was declined.' } }
  });
  await page.locator('#linkKick').click();
  await page.waitForFunction(() => /\(Kick sign-in was declined\.\)/.test(linkFeedback.textContent));
  await closeSetup();
  // Set up, nothing pending: signs in.
  await page.evaluate(() => {
    window.kickConnects = 0;
    document.getElementById('kickConnect').addEventListener('click', () => window.kickConnects++);
  });
  await state({ ...base, configured: { kick: true } });
  await page.locator('#linkKick').click();
  await page.waitForFunction(() => window.kickConnects === 1);
  assert.equal(await page.evaluate(() => document.getElementById('applicationConnections').open), false);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Kick setup: opens when not set up or a sign-in did not finish (waiting one cancelled), else signs in.'
  );
} finally {
  await browser.close();
}
