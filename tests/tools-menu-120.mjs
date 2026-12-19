// Tools menu (1.2.0 UI rework): four group windows (On screen, Going live, Recording & clips, Controls), each listing
// its tools down the side and showing one tool at a time; items that live elsewhere (connections in Settings, the
// OBS scene editor in the main preview, Show OBS window in View) are not repeated; a group opens on the tool used
// last; Ctrl+K finds any tool or setting by a few letters.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio({ viewport: { width: 1500, height: 900 } });
try {
  await page.waitForFunction(
    () => window.toolWindows?.openHub && window.openStreamLabels && window.openToolSearch
  );
  await page.locator('.app-menu > summary', { hasText: 'Tools' }).click();
  const items = await page
    .locator('.app-menu[open] .menu-popup button')
    .evaluateAll(b => b.map(x => x.querySelector('strong')?.textContent || x.textContent.trim()));
  assert.deepEqual(items, [
    'On screen',
    'Going live',
    'Recording & clips',
    'Controls',
    'Find a tool or setting…  Ctrl+K',
    'Relay Admin'
  ]);
  // The View menu has Show OBS window and the main preview's two views.
  await page.locator('.app-menu > summary', { hasText: 'View' }).click();
  const view = await page.locator('.app-menu[open] .menu-popup button').allTextContents();
  for (const v of ['Show OBS window', 'OBS scene in the main preview', 'Relay layout in the main preview'])
    assert.ok(view.includes(v), v);
  await page.locator('.app-menu > summary', { hasText: 'View' }).click();

  // A group opens on its first tool, lists the others, and swaps tools in place.
  await page.evaluate(() => window.toolWindows.openHub('hubOnScreen'));
  const hub = page.locator('#hubOnScreen');
  await hub.waitFor({ state: 'visible' });
  assert.deepEqual(await hub.locator('.uc-hub-item').allTextContents(), [
    'Live captions',
    'Stream labels',
    'End credits & alerts',
    'Countdown & BRB',
    'Chat overlay'
  ]);
  await page.waitForFunction(() =>
    document.querySelector('#hubOnScreen .uc-hub-content > #liveCaptionsWindow[open]')
  );
  await hub.locator('.uc-hub-item', { hasText: 'Countdown & BRB' }).click();
  await page.waitForFunction(() =>
    document.querySelector('#hubOnScreen .uc-hub-content > #countdownWindow[open]')
  );
  assert.equal(await hub.locator('.uc-hub-item[aria-current="true"]').textContent(), 'Countdown & BRB');
  // Closed and opened from the menu: back on the tool used last.
  await hub.locator(':scope > .uc-window-bar > button').last().click();
  await hub.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.toolWindows.openHub('hubOnScreen'));
  await page.waitForFunction(() =>
    document.querySelector('#hubOnScreen .uc-hub-content > #countdownWindow[open]')
  );
  // The tool's own Close closes the group window.
  await page.evaluate(() => document.getElementById('countdownWindow').close());
  await hub.waitFor({ state: 'hidden' });

  // Each group: its tools are there.
  for (const [key, first] of [
    ['hubGoingLive', 'readinessWindow'],
    ['hubRecording', 'clipsLibraryWindow'],
    ['hubControls', 'streamDeckWindow']
  ]) {
    await page.evaluate(k => window.toolWindows.openHub(k), key);
    await page.waitForFunction(
      ([k, id]) => document.querySelector(`#${k} .uc-hub-content > #${id}[open]`),
      [key, first]
    );
    await page.evaluate(k => document.getElementById(k).close(), key);
  }

  // Ctrl+K: find a tool or a setting.
  await page.keyboard.press('Control+k');
  const search = page.locator('#toolSearch input');
  await search.waitFor({ state: 'visible' });
  await search.fill('labels');
  assert.match(
    await page.locator('#toolSearch .tool-search-results button').first().textContent(),
    /Stream labels/
  );
  await search.press('Enter');
  await page.waitForFunction(() =>
    document.querySelector('#hubOnScreen .uc-hub-content > #streamLabelsWindow[open]')
  );
  assert.equal(await page.locator('#toolSearch').evaluate(d => d.open), false);
  await page.keyboard.press('Control+k');
  await search.fill('kick');
  const found = await page.locator('#toolSearch .tool-search-results button').allTextContents();
  assert.ok(
    found.some(t => /Platform connections/.test(t)),
    'settings are found too: ' + found
  );
  await search.fill('zzzz');
  assert.match(await page.locator('#toolSearch').textContent(), /Nothing found/);
  await search.press('Escape');
  await page.waitForFunction(() => !document.getElementById('toolSearch').open);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Tools menu: four group windows, one tool at a time, last tool remembered, no repeats, Ctrl+K search.'
  );
} finally {
  await browser.close();
}
