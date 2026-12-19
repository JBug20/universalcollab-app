// Tool windows (1.2.0 UI rework): tool windows do not block the app, can be moved by their title bar and resized from
// their edges, scroll under the title bar, close with × or Escape, remember where they were, and can be pinned into a
// layout column as a panel and floated again. Yes/no prompts (data-modal) still block; the status bar's details
// popup keeps its own place.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio({ viewport: { width: 1366, height: 768 } });
try {
  await page.waitForFunction(() => window.toolWindows && window.openStreamReports && window.liveCaptions);
  const openTool = n =>
    page.evaluate(n => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === n);
      b.click();
    }, n);
  await openTool('Live captions');
  const win = page.locator('#liveCaptionsWindow');
  await win.waitFor({ state: 'visible' });
  // Not blocking: the rest of the app still works with it open.
  assert.equal(
    await page.evaluate(() => document.querySelector('#liveCaptionsWindow').matches(':modal')),
    false
  );
  assert.equal(await win.evaluate(d => d.classList.contains('uc-window')), true);
  const bar = win.locator('.uc-window-bar');
  assert.equal(await bar.locator('strong').textContent(), 'Live captions', 'named after the window');
  // Contents scroll inside the window; the title bar stays.
  const body = await win
    .locator('.uc-window-body')
    .evaluate(b => ({ sh: b.scrollHeight, ch: b.clientHeight }));
  assert.ok(body.sh > body.ch, 'long window scrolls: ' + JSON.stringify(body));
  await win.locator('.uc-window-body').evaluate(b => (b.scrollTop = 400));
  assert.ok((await bar.boundingBox()).y >= 0);
  // Resize from the bottom-right corner and the left edge.
  let after = await win.boundingBox();
  const se = await win.locator('.uc-edge-se').boundingBox();
  await page.mouse.move(se.x + 7, se.y + 7);
  await page.mouse.down();
  await page.mouse.move(se.x - 93, se.y - 193, { steps: 5 });
  await page.mouse.up();
  const sized = await win.boundingBox();
  assert.ok(Math.abs(sized.width - (after.width - 100)) <= 3, 'narrower: ' + JSON.stringify([after, sized]));
  assert.ok(sized.height < after.height - 150, 'shorter');
  // Move by the title bar.
  const before = await win.boundingBox();
  await page.mouse.move(before.x + 120, before.y + 15);
  await page.mouse.down();
  await page.mouse.move(before.x + 20, before.y + 115, { steps: 5 });
  await page.mouse.up();
  after = await win.boundingBox();
  assert.ok(Math.abs(after.x - (before.x - 100)) <= 2 && Math.abs(after.y - (before.y + 100)) <= 2, 'moved');
  const moved = after;
  const w = await win.locator('.uc-edge-w').boundingBox();
  await page.mouse.move(w.x + 3, w.y + 40);
  await page.mouse.down();
  await page.mouse.move(w.x - 47, w.y + 40, { steps: 3 });
  await page.mouse.up();
  after = await win.boundingBox();
  assert.ok(Math.abs(after.width - (moved.width + 50)) <= 3 && after.x < moved.x, 'wider to the left');
  // Remembered: closed with Escape, opened again in the same place and size.
  await win.locator('select').first().focus();
  await page.keyboard.press('Escape');
  await win.waitFor({ state: 'hidden' });
  await openTool('Live captions');
  await win.waitFor({ state: 'visible' });
  const again = await win.boundingBox();
  for (const k of ['x', 'y', 'width', 'height'])
    assert.ok(Math.abs(again[k] - after[k]) <= 2, k + ' remembered');
  // Two windows: the one clicked comes to the front; × closes.
  await page.evaluate(() => window.openStreamReports());
  const reports = page.locator('#streamReportWindow');
  await reports.waitFor({ state: 'visible' });
  const z = () =>
    page.evaluate(() =>
      ['liveCaptionsWindow', 'streamReportWindow'].map(id => Number(document.getElementById(id).style.zIndex))
    );
  let [a, b] = await z();
  assert.ok(b > a, 'newest in front');
  await bar.click({ position: { x: 60, y: 10 } });
  [a, b] = await z();
  assert.ok(a > b, 'clicked one in front');
  await reports.locator('.uc-window-bar > button').last().click();
  await reports.waitFor({ state: 'hidden' });
  // Pinned into the right column as a panel, then floated again.
  await bar.locator('.uc-pin').click();
  await page.locator('.uc-pin-menu button', { hasText: 'Pin right' }).click();
  await page.waitForFunction(
    () => document.getElementById('liveCaptionsWindow').parentElement.id === 'dockRight'
  );
  assert.equal(await win.evaluate(d => d.dataset.dock), 'win-liveCaptionsWindow');
  assert.equal(await bar.locator('.uc-float').isVisible(), true);
  assert.equal(await bar.locator('.uc-pin').isVisible(), false);
  assert.ok(
    await page.evaluate(() => !!document.querySelector('#dockRight > .panel-separator')),
    'resizable against the panel next to it'
  );
  // Closed and opened again: back in its place in the layout.
  await bar.locator('> button').last().click();
  await win.waitFor({ state: 'hidden' });
  await openTool('Live captions');
  await page.waitForFunction(() => {
    const d = document.getElementById('liveCaptionsWindow');
    return d.open && d.parentElement.id === 'dockRight';
  });
  await bar.locator('.uc-float').click();
  await page.waitForFunction(
    () => document.getElementById('liveCaptionsWindow').parentElement === document.body
  );
  assert.equal(await win.evaluate(d => d.dataset.dock), undefined);
  const floated = await win.boundingBox();
  assert.ok(Math.abs(floated.x - after.x) <= 2, 'back where it floated before');
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('uc-windows-v1')).liveCaptionsWindow.pinned),
    undefined
  );
  // Kept on screen when the app window gets smaller.
  await page.setViewportSize({ width: 900, height: 600 });
  await page.waitForTimeout(300);
  const small = await win.boundingBox();
  assert.ok(small.x + small.width <= 900 + 1 || small.x < 900 - 100, 'reachable');
  assert.ok(small.height <= 600, 'fits');
  // Yes/no prompts still block; the status bar's details is not made a window.
  const modal = await page.evaluate(() => {
    const d = document.createElement('dialog');
    d.dataset.modal = 'true';
    d.textContent = 'Sure?';
    document.body.append(d);
    d.showModal();
    const m = d.matches(':modal');
    d.close();
    return m;
  });
  assert.equal(modal, true);
  assert.equal(await page.evaluate(() => document.getElementById('statusDetails').dataset.popup), 'true');
  assert.deepEqual(errors, []);
  console.log(
    'PASS tool windows: not blocking, move, resize, scroll, remember, front, pin and float, kept on screen.'
  );
} finally {
  await browser.close();
}
