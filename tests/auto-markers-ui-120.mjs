// Automatic markers (1.2.0), window side: while live, a raid from Stream Assist and a sudden burst of chat add
// markers through the normal marker code (same list as the Mark button); turned-off triggers do nothing; Tools →
// Automatic markers shows the settings and what was placed.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => {
    window.live = true;
    document.getElementById('serverConnect').click();
  });
  await page.waitForFunction(
    () => connected && view?.status?.broadcast && window.streamMarkers && window.autoMarkers
  );
  const assist = alerts =>
    page.evaluate(
      a => window.dispatchEvent(new CustomEvent('integrated-assist-state', { detail: { alerts: a } })),
      alerts
    );
  // First update: what Assist already lists is from before.
  await assist([{ id: 'old', kind: 'Raid', name: 'Yesterday', detail: '5 viewers', platform: 'Twitch' }]);
  await assist([
    { id: 'r1', kind: 'Raid', name: 'BigStreamer', detail: '120 viewers', platform: 'Twitch' },
    { id: 'c1', kind: 'Cheer', name: 'Small', detail: '100 bits', platform: 'Twitch' },
    { id: 'old', kind: 'Raid', name: 'Yesterday', detail: '5 viewers', platform: 'Twitch' }
  ]);
  await page.waitForFunction(() =>
    window.streamMarkers.list().some(m => m.label === 'Raid from BigStreamer (120 viewers)')
  );
  assert.equal(
    await page.evaluate(() => window.streamMarkers.list().length),
    1,
    'the small cheer and the old raid are not marked'
  );
  // A burst of chat on a quiet stream: a chat-spike marker within a few seconds.
  const chat = msgs =>
    page.evaluate(
      m => window.dispatchEvent(new CustomEvent('platform-state', { detail: { messages: m } })),
      msgs
    );
  await chat([{ id: 'h1', platform: 'twitch', text: 'earlier' }]);
  const burst = [];
  for (let i = 0; i < 10; i++)
    burst.push({ id: 'm' + i, platform: i % 2 ? 'youtube' : 'twitch', text: 'POG ' + i });
  await chat(burst);
  await page.waitForFunction(
    () => window.streamMarkers.list().some(m => /^Chat spike \(10 messages in 30 s\)$/.test(m.label)),
    null,
    { timeout: 15000 }
  );
  // Turned off: a raid is not marked.
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Automatic markers').click();
  const win = page.locator('#autoMarkersWindow');
  await win.waitFor({ state: 'visible' });
  assert.match(await page.locator('#autoMarkersList').textContent(), /Raid from BigStreamer/);
  assert.match(await page.locator('#autoMarkersList').textContent(), /Chat spike/);
  await page.locator('#autoMarkersRaids').uncheck();
  await assist([
    { id: 'r2', kind: 'Raid', name: 'Another', detail: '50 viewers', platform: 'Twitch' },
    { id: 'r1', kind: 'Raid', name: 'BigStreamer', detail: '120 viewers', platform: 'Twitch' }
  ]);
  await page.waitForTimeout(500);
  assert.equal(
    await page.evaluate(() => window.streamMarkers.list().filter(m => /Another/.test(m.label)).length),
    0
  );
  // Thresholds are saved.
  await page.locator('#autoMarkersBitsMin').fill('50');
  await page.locator('#autoMarkersBitsMin').dispatchEvent('change');
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('uc-auto-markers')));
  assert.deepEqual([saved.raids, saved.bitsMin], [false, 50]);
  await assist([
    { id: 'c2', kind: 'Cheer', name: 'Bitsy', detail: '60 bits', platform: 'Twitch' },
    { id: 'r2', kind: 'Raid', name: 'Another', detail: '50 viewers', platform: 'Twitch' }
  ]);
  await page.waitForFunction(() =>
    window.streamMarkers.list().some(m => m.label === 'Bitsy cheered 60 bits')
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS automatic markers window: raid and chat spike marked while live, triggers off, thresholds saved.'
  );
} finally {
  await browser.close();
}
