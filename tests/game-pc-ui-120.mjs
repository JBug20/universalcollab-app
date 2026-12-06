// Gaming PC helper (1.2.0), window: Tools → Gaming PC helper turns it on, finds the capture card, adds the cover, saves
// the helper, shows the gaming PC and the cover state, and the notice says when the game is covered.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => window.obsConnected && window.openGamePc);
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Gaming PC helper (Steam overlay)').click();
  await page.locator('#gamePcWindow').waitFor({ state: 'visible' });
  await page.waitForFunction(() => gamePcState.textContent === 'Off.');
  // The capture card is found and remembered.
  await page.waitForFunction(() => window.fakeGamePc.settings.hide === 'Elgato 4K Pro');
  assert.equal(await page.locator('#gamePcHide').inputValue(), 'Elgato 4K Pro');
  assert.equal(await page.locator('#gamePcSave').isDisabled(), true);
  await page.locator('#gamePcOn').check();
  await page.waitForFunction(() =>
    /Waiting for the gaming PC \(this PC: 192\.168\.1\.20\)/.test(gamePcState.textContent)
  );
  await page.locator('#gamePcAddCover').click();
  await page.waitForFunction(() => /Cover added to the OBS scene "Main"/.test(gamePcStatus.textContent));
  await page.locator('#gamePcSave').click();
  await page.waitForFunction(() => /Saved in E:\\UniversalCollab game helper/.test(gamePcStatus.textContent));
  // Another key.
  await page.locator('#gamePcKey').selectOption('F1');
  await page.waitForFunction(() => window.fakeGamePc.settings.key === 'F1');
  // The gaming PC connects and opens the overlay.
  await page.evaluate(() => {
    window.fakeGamePc.helpers = [{ name: 'GAMING-PC', address: '192.168.1.30', open: true }];
    window.fakeGamePc.covered = true;
    window.gamePcEvent({ type: 'cover', covered: true, reason: 'overlay-open' });
  });
  await page.waitForFunction(() =>
    /Steam overlay open: the game is covered on stream/.test(gamePcState.textContent)
  );
  assert.match(await page.locator('#notice').textContent(), /Steam overlay open on the gaming PC/);
  await page.locator('#gamePcUncover').click();
  await page.waitForFunction(() => /Connected: GAMING-PC \(192\.168\.1\.30\)/.test(gamePcState.textContent));
  assert.deepEqual(errors, []);
  console.log('PASS gaming PC helper window: on, capture card found, cover added, helper saved, states.');
} finally {
  await browser.close();
}
