// Countdown & BRB (1.2.0): the overlay server serves the timer page and its state (checked); Tools → Countdown & BRB
// starts a countdown (published to the overlay), adds a minute, switches to the live scene at zero; Be right back
// switches to the BRB scene and I'm back returns to the scene you were on; the remote/shortcut action toggles BRB.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openStudio } from './helpers/studio-page.mjs';
const require = createRequire(import.meta.url);
const { cleanTimer } = require('../DesktopSource/overlays.cjs');
const { overlayTimer, fmt } = require('../DesktopSource/countdown.js');

// The overlay's state is checked.
assert.deepEqual(cleanTimer({ mode: 'party' }), { mode: 'off' });
const c = cleanTimer({
  mode: 'countdown',
  title: 'x'.repeat(200),
  endsAt: 123,
  doneText: 'Go',
  evil: '<script>'
});
assert.equal(c.title.length, 80);
assert.equal(c.endsAt, 123);
assert.equal(c.evil, undefined);
assert.equal(cleanTimer({ mode: 'brb', title: 'BRB', since: 5, showTime: false }).showTime, false);
assert.deepEqual(overlayTimer({ mode: 'off' }), { mode: 'off' });
assert.equal(fmt(65000), '1:05');

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => {
    window.fakeScenes = ['Starting soon', 'Gameplay', 'BRB'];
    window.fakeCurrent = 'Starting soon';
    document.getElementById('serverConnect').click();
  });
  await page.waitForFunction(
    () => window.obsConnected && window.openCountdown && window.streamControls.state().scenes.includes('BRB')
  );
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Countdown & BRB').click();
  await page.locator('#countdownWindow').waitFor({ state: 'visible' });
  assert.deepEqual(await page.locator('#countdownLiveScene option').allTextContents(), [
    "Don't switch",
    'Starting soon',
    'Gameplay',
    'BRB'
  ]);
  // A countdown that ends almost at once, switching to Gameplay.
  await page.locator('#countdownMinutes').fill('1');
  await page.locator('#countdownTitle').fill('Starting soon!');
  await page.locator('#countdownLiveScene').selectOption('Gameplay');
  await page.locator('#countdownLiveScene').dispatchEvent('change');
  await page.locator('#countdownStart').click();
  await page.waitForFunction(() => window.timerUpdates?.at(-1)?.mode === 'countdown');
  const t = await page.evaluate(() => window.timerUpdates.at(-1));
  assert.equal(t.title, 'Starting soon!');
  assert(t.endsAt - Date.now() > 50000 && t.endsAt - Date.now() <= 60000);
  await page.waitForFunction(() =>
    /Starting soon!: 0:5\d left|Starting soon!: 1:00 left/.test(countdownNow.textContent)
  );
  // +1 minute.
  await page.locator('#countdownPlus').click();
  await page.waitForFunction(() => window.timerUpdates.at(-1).endsAt - Date.now() > 110000);
  // At zero: it switches to the live scene, then turns the overlay off a few seconds later.
  await page.evaluate(() => window.countdownTimer.startCountdown({ ms: 300 }));
  await page.waitForFunction(() => window.fakeCurrent === 'Gameplay');
  await page.waitForFunction(() =>
    /Countdown done: switched to "Gameplay"/.test(countdownStatus.textContent)
  );
  await page.waitForFunction(() => window.timerUpdates.at(-1)?.mode === 'off', null, { timeout: 10000 });
  // Stop turns a running countdown off.
  await page.locator('#countdownStart').click();
  await page.waitForFunction(() => window.timerUpdates.at(-1)?.mode === 'countdown');
  await page.locator('#countdownStop').click();
  await page.waitForFunction(() => window.timerUpdates.at(-1)?.mode === 'off');
  // Be right back: switches to BRB; I'm back returns to the scene you were on.
  await page.evaluate(() => (window.fakeCurrent = 'Gameplay'));
  await page.waitForFunction(() => window.streamControls.state().current === 'Gameplay', null, {
    timeout: 15000
  });
  await page.locator('#brbScene').selectOption('BRB');
  await page.locator('#brbScene').dispatchEvent('change');
  await page.locator('#brbStart').click();
  await page.waitForFunction(() => window.fakeCurrent === 'BRB');
  await page.waitForFunction(() => window.timerUpdates.at(-1)?.mode === 'brb');
  assert.equal(await page.evaluate(() => window.timerUpdates.at(-1).title), 'Be right back');
  await page.waitForFunction(() => /Be right back: away 0:0\d/.test(countdownNow.textContent));
  await page.locator('#brbBack').click();
  await page.waitForFunction(() => window.fakeCurrent === 'Gameplay');
  await page.waitForFunction(() => window.timerUpdates.at(-1)?.mode === 'off');
  // The remote / shortcut action.
  assert.equal(await page.evaluate(() => window.runControlAction('brb')), 'Be right back.');
  await page.waitForFunction(() => window.fakeCurrent === 'BRB');
  assert.equal(await page.evaluate(() => window.runControlAction('brb')), 'Welcome back.');
  // Add to OBS: a browser source with the overlay link in this scene.
  await page.locator('#countdownAddObs').click();
  await page.waitForFunction(() => calls.some(c => c.obs === 'source-create'));
  const add = await page.evaluate(() => calls.find(c => c.obs === 'source-create').input);
  assert.deepEqual(
    [add.type, add.url, add.width, add.height],
    ['browser', 'http://127.0.0.1:18752/o/t/timer', 1920, 1080]
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS countdown & BRB: overlay state checked, countdown published and extended, BRB switches and back.'
  );
} finally {
  await browser.close();
}
