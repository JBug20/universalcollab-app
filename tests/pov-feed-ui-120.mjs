// POV feed (1.2.0), Settings → OBS: choose the POV scene, size and frame rate, set it up and turn it off; make a POV
// scene from another scene with the model ticked to leave out; while live, it says whether the relay receives it.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio({ viewport: { width: 1500, height: 950 } });
try {
  await page.evaluate(() => {
    window.fakeScenes = ['Main', 'Game'];
    window.fakeEditor = {
      base: { width: 1920, height: 1080 },
      items: [
        {
          sceneItemId: 1,
          sourceName: 'Background',
          sceneItemIndex: 0,
          sceneItemEnabled: true,
          sceneItemTransform: {}
        },
        {
          sceneItemId: 2,
          sourceName: 'Elgato 4K Pro',
          sceneItemIndex: 1,
          sceneItemEnabled: true,
          sceneItemTransform: {}
        },
        {
          sceneItemId: 3,
          sourceName: 'VTube Studio',
          sceneItemIndex: 2,
          sceneItemEnabled: true,
          sceneItemTransform: {}
        }
      ]
    };
  });
  await page.waitForFunction(() => window.povFeed && window.obsConnected && window.refreshPovFeed);
  await page.evaluate(() => window.workspaceUI.openSettings('obs-pov'));
  const box = page.locator('#obsPovBox');
  await box.waitFor({ state: 'visible' });
  await page.evaluate(() => window.refreshPovFeed());
  await page.waitForFunction(() =>
    /collaborators see your whole stream/.test(document.getElementById('obsPovInfo').textContent)
  );
  assert.equal(await page.locator('#obsPovSize').inputValue(), '720', '720p by default');
  assert.equal(await page.locator('#obsPovFps').inputValue(), '30', '30 fps by default');
  // One click, no scene chosen: the scene on air is copied without the model, then set up.
  await page.evaluate(() => (window.obsProgramScene = 'Game'));
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() => calls.some(c => c.obs === 'pov-setup'));
  assert.deepEqual(
    await page.evaluate(() =>
      (({ from, leaveOut }) => ({ from, leaveOut }))(calls.find(c => c.obs === 'pov-make-scene').input)
    ),
    {
      from: 'Game',
      leaveOut: ['VTube Studio']
    }
  );
  assert.equal(await page.evaluate(() => calls.find(c => c.obs === 'pov-setup').input.scene), 'Game POV');
  await page.waitForFunction(() =>
    /^On: while you stream, "Game POV"/.test(document.getElementById('obsPovInfo').textContent)
  );
  await page.locator('#obsPovOff').click();
  await page.waitForFunction(() =>
    /collaborators see your whole stream/.test(document.getElementById('obsPovInfo').textContent)
  );
  await page.evaluate(() => (calls.length = 0));
  // A failure's reason stays on screen (not wiped by the next refresh).
  await page.evaluate(() => (window.obsProgramScene = ''));
  await page.locator('#obsPovScene').selectOption('');
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() =>
    /Switch OBS to your main scene first/.test(document.getElementById('obsPovInfo').textContent)
  );
  await page.waitForTimeout(5500);
  assert.match(await page.locator('#obsPovInfo').textContent(), /Switch OBS to your main scene/);
  // Make a POV scene from Game: the model is ticked to leave out.
  await box.locator('summary').click();
  await page.locator('#obsPovFrom').selectOption('Game');
  await page.waitForFunction(() => document.querySelectorAll('#obsPovLeave input').length === 3);
  const ticks = await page.locator('#obsPovLeave input').evaluateAll(i => i.map(x => [x.value, x.checked]));
  assert.deepEqual(ticks, [
    ['VTube Studio', true],
    ['Elgato 4K Pro', false],
    ['Background', false]
  ]);
  await page.locator('#obsPovMakeButton').click();
  await page.waitForFunction(() => calls.some(c => c.obs === 'pov-make-scene'));
  assert.deepEqual(await page.evaluate(() => calls.find(c => c.obs === 'pov-make-scene').input.leaveOut), [
    'VTube Studio'
  ]);
  await page.waitForFunction(() => document.getElementById('obsPovScene').value === 'Game POV');
  // Set up at 1080p, 30 fps.
  await page.locator('#obsPovSize').selectOption('1080');
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() =>
    /^On: while you stream, "Game POV" goes to the relay at 1920×1080, 30 fps \(4500 kb\/s\)/.test(
      document.getElementById('obsPovInfo').textContent
    )
  );
  const setup = await page.evaluate(() => calls.find(c => c.obs === 'pov-setup').input);
  assert.deepEqual([setup.scene, setup.height, setup.fps], ['Game POV', 1080, 30]);
  assert.equal(await page.locator('#obsPovOn').textContent(), 'Apply changes');
  // Live: the relay says it receives the POV feed.
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && view?.status);
  await page.evaluate(() => {
    window.povLive = setInterval(() => {
      view.status.broadcast = { id: 'b' };
      view.status.povFeed = true;
    }, 100);
  });
  await page.evaluate(() => window.refreshPovFeed());
  await page.waitForFunction(() =>
    /The relay is receiving it/.test(document.getElementById('obsPovInfo').textContent)
  );
  await page.evaluate(() => clearInterval(window.povLive));
  // Turn off.
  await page.locator('#obsPovOff').click();
  await page.waitForFunction(() =>
    /collaborators see your whole stream/.test(document.getElementById('obsPovInfo').textContent)
  );
  assert.equal(await page.locator('#obsPovOff').isDisabled(), true);
  // Automatic start: connecting to the relay again sets the saved POV feed up for it, once; not after Turn off.
  const setups = () => page.evaluate(() => calls.filter(c => c.obs === 'pov-setup').length);
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() => /^On:/.test(document.getElementById('obsPovInfo').textContent));
  assert.equal(await page.locator('#obsPovAuto').isChecked(), true, 'on by default');
  const before = await setups();
  await page.evaluate(() => {
    view.status.broadcast = null;
    connected = false;
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => (connected = true));
  await page.waitForFunction(n => calls.filter(c => c.obs === 'pov-setup').length === n + 1, before, {
    timeout: 8000
  });
  await page.waitForTimeout(4500);
  assert.equal(await setups(), before + 1, 'once per connection');
  // The fake broadcast ending opened the stream report (Tools → Going live) over Settings: close it.
  await page.evaluate(() => document.getElementById('hubGoingLive')?.close());
  await page.locator('#obsPovOff').click();
  await page.waitForFunction(() => /whole stream/.test(document.getElementById('obsPovInfo').textContent));
  await page.evaluate(() => (connected = false));
  await page.waitForTimeout(2500);
  await page.evaluate(() => (connected = true));
  await page.waitForTimeout(4500);
  assert.equal(await setups(), before + 1, 'not after Turn off');
  // Preview before going live (a toggle, off by default): sent always while connected to the relay; only while
  // streaming when turned off or away from the relay. Set up with it on: set up that way.
  const previews = () =>
    page.evaluate(() => calls.filter(c => c.obs === 'pov-preview').map(c => c.input.enabled));
  assert.equal(await page.locator('#obsPovPreview').isChecked(), false, 'off by default');
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() => /^On:/.test(document.getElementById('obsPovInfo').textContent));
  assert.equal(
    await page.evaluate(() => calls.filter(c => c.obs === 'pov-setup').at(-1).input.preview),
    false
  );
  const n0 = (await previews()).length;
  await page.locator('#obsPovPreview').check();
  await page.waitForFunction(n => calls.filter(c => c.obs === 'pov-preview').length > n, n0);
  assert.equal((await previews()).at(-1), true);
  await page.waitForFunction(() =>
    /Sending when not live is on/.test(document.getElementById('obsPovInfo').textContent)
  );
  await page.evaluate(() => (connected = false));
  await page.waitForFunction(() => calls.filter(c => c.obs === 'pov-preview').at(-1).input.enabled === false);
  await page.evaluate(() => (connected = true));
  await page.waitForFunction(() => calls.filter(c => c.obs === 'pov-preview').at(-1).input.enabled === true);
  await page.locator('#obsPovOn').click();
  await page.waitForFunction(() => calls.filter(c => c.obs === 'pov-setup').at(-1).input.preview === true);
  await page.locator('#obsPovPreview').uncheck();
  await page.waitForFunction(() => calls.filter(c => c.obs === 'pov-preview').at(-1).input.enabled === false);
  await page.waitForFunction(
    () => !/Sending when not live is on/.test(document.getElementById('obsPovInfo').textContent)
  );
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('uc-pov-feed')).preview),
    false,
    'remembered'
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS POV feed settings: POV scene without the model, 1080p, relay receiving, off, automatic start on connect.'
  );
} finally {
  await browser.close();
}
