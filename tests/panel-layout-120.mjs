// Panels (1.2.0 UI rework): each panel's title bar has a grip and a ⋯ menu to move it to another area, up or down,
// float it as a window (and put it back) or hide it; the layout is saved; a panel too small for its contents scrolls.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio({ viewport: { width: 1366, height: 768 } });
try {
  await page.waitForFunction(
    () => window.panelLayout && document.querySelector('#streamsPanel .panel-menu-button')
  );
  const where = id => page.evaluate(id => document.querySelector(`[data-dock="${id}"]`).parentElement.id, id);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('uc-ui8-workspace')));
  // Every panel has the ⋯ button; panels that do not fit scroll.
  const count = await page.evaluate(() =>
    [...document.querySelectorAll('#studioDocks [data-dock]:not([hidden]) > .dock-handle')].map(
      h => !!h.querySelector('.panel-menu-button')
    )
  );
  assert.ok(count.length >= 5 && count.every(Boolean), 'menu on every panel: ' + count);
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.getElementById('streamsPanel')).overflowY),
    'auto'
  );
  // ⋯ → Move to bottom.
  const menuItem = text => page.locator('button[role="menuitem"]:visible', { hasText: text });
  await page.locator('#streamsPanel .panel-menu-button').click();
  await menuItem('Move to bottom').click();
  await page.waitForFunction(() => document.getElementById('streamsPanel').parentElement.id === 'dockBottom');
  assert.deepEqual((await saved()).order.dockBottom.includes('stream'), true, 'saved');
  // Move left along the bottom row.
  const order = () =>
    page.evaluate(() =>
      [...document.getElementById('dockBottom').children].map(n => n.dataset.dock).filter(Boolean)
    );
  const before = await order();
  await page.locator('#streamsPanel .panel-menu-button').click();
  await menuItem('Move left').click();
  const after = await order();
  assert.equal(after.indexOf('stream'), before.indexOf('stream') - 1);
  // Right-click the title bar opens the same menu; Move to right puts it back.
  await page.locator('#streamsPanel > .dock-handle').click({ button: 'right', position: { x: 60, y: 10 } });
  await menuItem('Move to right').click();
  assert.equal(await where('stream'), 'dockRight');
  // Float the chat as a window; it is remembered; closing the window puts it back.
  await page.locator('#chatSurface .panel-menu-button').click();
  await menuItem('Float as a window').click();
  const win = page.locator('#panelWindow-chat');
  await win.waitFor({ state: 'visible' });
  assert.equal(
    await page.evaluate(() => document.getElementById('chatSurface').closest('dialog')?.id),
    'panelWindow-chat'
  );
  assert.deepEqual((await saved()).floating, ['chat']);
  const box = await win.boundingBox();
  assert.ok(box.height > 300, 'a usable size');
  await win.locator(':scope > .uc-window-bar > button').last().click();
  await page.waitForFunction(() => document.getElementById('chatSurface').parentElement.id === 'dockRight');
  assert.deepEqual((await saved()).floating, []);
  // Hide: gone from the layout, listed unticked in the Panels menu.
  await page.locator('#chatSurface .panel-menu-button').click();
  await menuItem('Hide').click();
  await page.waitForFunction(() => document.getElementById('chatSurface').hidden);
  assert.ok((await saved()).hidden.includes('chat'));
  assert.deepEqual(errors, []);
  console.log(
    'PASS panels: ⋯ menu on every panel, move between areas and along a row, float and put back, hide, scroll.'
  );
} finally {
  await browser.close();
}
