// Settings sidebar sections (UI rework 4): OBS has Recording scene, Vertical (9:16) and POV feed under it; each
// shows only its own settings, OBS's own page shows the rest; the sidebar stays in view while a page scrolls; Ctrl+K
// and openSettings('obs-…') open a section.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';
const { browser, page, errors } = await openStudio({ viewport: { width: 1500, height: 800 } });
const visible = id => page.locator('#' + id).isVisible();
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && window.obsConnected && window.settingsSections);
  await page.evaluate(() => window.workspaceUI.openSettings('obs'));
  await page.locator('#obsVideoFields').waitFor({ state: 'visible' });
  // Under OBS in the sidebar.
  assert.deepEqual(await page.locator('#settingsCategories button').allTextContents(), [
    'General',
    'Platforms',
    'Relay',
    'OBS',
    'Recording scene',
    'Vertical (9:16)',
    'POV feed',
    'Preview',
    'Appearance',
    'Advanced',
    'Fallback & output'
  ]);
  // OBS's own page: video and recordings, not the sections.
  assert.equal(await visible('obsRecordFolder'), true);
  for (const id of ['obsRecordScene', 'obsRecordVerticalBox', 'verticalClips', 'obsPovBox'])
    assert.equal(await visible(id), false, id + ' has its own section');
  // POV feed: only its own settings.
  await page.locator('#settingsCategories button', { hasText: 'POV feed' }).click();
  assert.equal(await visible('obsPovBox'), true);
  for (const id of ['obsRecordFolder', 'obsRecordScene', 'obsSetupChoice'])
    assert.equal(await visible(id), false, id + ' not in POV feed');
  assert.equal(await page.locator('#obsImportantSettings > h2').textContent(), 'POV feed');
  assert.equal(await page.locator('[data-obs-section="pov"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-setting="obs"]').getAttribute('aria-pressed'), 'false');
  // Vertical: both its blocks.
  await page.locator('#settingsCategories button', { hasText: 'Vertical (9:16)' }).click();
  assert.equal(await visible('obsRecordVerticalBox'), true);
  assert.equal(await visible('verticalClips'), true);
  assert.equal(await visible('obsPovBox'), false);
  // Back to OBS: the basics again.
  await page.locator('[data-setting="obs"]').click();
  assert.equal(await visible('obsRecordFolder'), true);
  assert.equal(await visible('obsRecordVerticalBox'), false);
  assert.equal(await page.locator('#obsImportantSettings > h2').textContent(), 'OBS video and recording');
  // Another category hides OBS entirely; opening a section directly works from anywhere.
  await page.locator('[data-setting="relay"]').click();
  assert.equal(await visible('obsImportantSettings'), false);
  await page.evaluate(() => window.workspaceUI.openSettings('obs-recscene'));
  assert.equal(await visible('obsRecordScene'), true);
  assert.equal(await visible('obsRecordFolder'), false);
  // The sidebar stays in view while the page scrolls.
  await page.evaluate(() => window.workspaceUI.openSettings('obs'));
  const before = await page.locator('#settingsCategories').boundingBox();
  await page.evaluate(() => document.querySelector('#settingsPageWindow .uc-window-body').scrollTo(0, 400));
  await page.waitForTimeout(200);
  const after = await page.locator('#settingsCategories').boundingBox();
  assert(Math.abs(after.y - before.y) < 2, 'sidebar stays put');
  // Ctrl+K: the sections are listed and open.
  await page.keyboard.press('Control+k');
  await page.locator('#toolSearch input').fill('pov feed');
  await page.locator('#toolSearch button', { hasText: 'POV feed (what collaborators see)' }).click();
  await page.waitForFunction(() => window.settingsSections.current() === 'obs-pov');
  assert.equal(await visible('obsPovBox'), true);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Settings sections: OBS sub-pages in the sidebar, only their own settings, sticky sidebar, Ctrl+K.'
  );
} finally {
  await browser.close();
}
