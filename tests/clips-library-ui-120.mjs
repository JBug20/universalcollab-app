// Clips library (1.2.0), window side: Tools → Clips library lists clips by day with their vertical copies, searches,
// plays, makes a vertical copy, renames in place and deletes after asking.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(() => window.openClipsLibrary);
  await page.evaluate(() => {
    const now = Date.now();
    window.fakeClips = [
      {
        path: 'D:\\Rec\\Replay a.mp4',
        name: 'Replay a.mp4',
        size: 52428800,
        at: now,
        vertical: 'D:\\Rec\\Replay a (vertical).mp4'
      },
      { path: 'D:\\Rec\\Big play.mp4', name: 'Big play.mp4', size: 31457280, at: now - 60000, vertical: '' },
      {
        path: 'D:\\Rec\\Replay old.mp4',
        name: 'Replay old.mp4',
        size: 1048576,
        at: now - 86400000 * 4,
        vertical: ''
      }
    ];
    window.makeVerticalClip = async file => {
      window.madeVertical = file;
      return { file: 'Big play (vertical).mp4' };
    };
  });
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Clips library').click();
  const win = page.locator('#clipsLibraryWindow');
  await win.waitFor({ state: 'visible' });
  await page.waitForFunction(() => /3 clips · recordings folder: D:\\Rec/.test(clipsStatus.textContent));
  assert.deepEqual(await win.locator('h3').allTextContents(), [
    'Today (2)',
    await win.locator('h3').nth(1).textContent()
  ]);
  assert.match(await win.locator('h3').nth(1).textContent(), /\(1\)$/);
  const row = name => win.locator(`.clip-row[data-path="D:\\\\Rec\\\\${name}"]`);
  assert.match(await row('Replay a.mp4').textContent(), /50 MB · vertical copy/);
  assert.equal(await row('Replay a.mp4').getByRole('button', { name: 'Play vertical' }).count(), 1);
  // Search.
  await page.locator('#clipsSearch').fill('big');
  assert.equal(await win.locator('.clip-row').count(), 1);
  await page.locator('#clipsSearch').fill('');
  // Play.
  await row('Replay a.mp4').getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => calls.some(c => c.clips === 'open' && !c.input.vertical));
  // Make vertical.
  await row('Big play.mp4').getByRole('button', { name: 'Make vertical' }).click();
  await page.waitForFunction(() =>
    /Vertical copy saved: Big play \(vertical\)\.mp4/.test(clipsStatus.textContent)
  );
  assert.equal(await page.evaluate(() => window.madeVertical), 'D:\\Rec\\Big play.mp4');
  // Rename in place.
  await row('Big play.mp4').getByRole('button', { name: 'Rename' }).click();
  const input = win.locator('.clip-rename');
  await input.fill('Clutch win');
  await input.press('Enter');
  await page.waitForFunction(() =>
    document.querySelector('.clip-row[data-path="D:\\\\Rec\\\\Clutch win.mp4"]')
  );
  // Delete asks first.
  page.once('dialog', d => d.dismiss());
  await row('Replay old.mp4').getByRole('button', { name: 'Delete' }).click();
  assert.equal(await row('Replay old.mp4').count(), 1, 'kept when not confirmed');
  page.once('dialog', d => d.accept());
  await row('Replay old.mp4').getByRole('button', { name: 'Delete' }).click();
  await page.waitForFunction(() => /Moved to the Recycle Bin/.test(clipsStatus.textContent));
  await page.waitForFunction(
    () => !document.querySelector('.clip-row[data-path="D:\\\\Rec\\\\Replay old.mp4"]')
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS clips library window: by day, search, play, make vertical, rename in place, delete after asking.'
  );
} finally {
  await browser.close();
}
