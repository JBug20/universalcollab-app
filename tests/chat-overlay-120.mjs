// Combined chat overlay (1.2.0): messages from UniversalCollab's chat and Stream Assist (history and bots left out,
// no doubles when both read the same platform), published to the overlay server (checked), shown by the overlay page
// with the platform's colour, and Tools → Chat overlay's settings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openStudio } from './helpers/studio-page.mjs';
const require = createRequire(import.meta.url);
const overlays = require('../DesktopSource/overlays.cjs');
const L = require('../DesktopSource/chat-overlay.js');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

// What is shown.
const s = { hideBots: true, hideCommands: true, extraBots: 'MyBot' };
assert.equal(L.keep({ author: 'Ada', text: 'hi' }, s), true);
assert.equal(L.keep({ author: 'Nightbot', text: 'Follow!' }, s), false);
assert.equal(L.keep({ author: 'mybot', text: 'x' }, s), false, 'extra names, any case');
assert.equal(L.keep({ author: 'Ada', text: '!discord' }, s), false);
assert.equal(L.keep({ author: 'Ada', text: '!discord' }, { ...s, hideCommands: false }), true);
assert.equal(L.keep({ author: '', text: 'x' }, s), false);
assert.deepEqual(['Twitch', 'YouTube', 'Kick', 'TikTok'].map(L.platformOf), [
  'twitch',
  'youtube',
  'kick',
  'other'
]);
// The server checks what it serves.
const c = overlays.cleanChat({
  messages: [{ platform: 'kick', author: 'x'.repeat(100), text: 'hi', at: 5, html: '<b>' }],
  config: { seconds: 9999, max: 0 }
});
assert.equal(c.messages[0].author.length, 60);
assert.equal(c.messages[0].html, undefined);
assert.deepEqual([c.config.seconds, c.config.max], [600, 1]);

// The overlay page: newest last, platform colour, text only, fades.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-chat-'));
const handlers = {};
const ov = overlays.start({
  app: { getPath: () => dir, on() {} },
  ipcMain: { handle: (ch, fn) => (handlers[ch] = fn) },
  guard: () => {},
  clipboard: { writeText() {} },
  port: 0
});
const call = input => handlers.overlays({}, input);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
try {
  for (let i = 0; i < 50 && !call({ op: 'status' }).data.urls; i++) await new Promise(r => setTimeout(r, 20));
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(call({ op: 'status' }).data.urls.chat);
  const now = Date.now();
  call({
    op: 'chat',
    chat: {
      messages: [
        { id: '1', platform: 'twitch', author: 'Ada', text: 'first', at: now },
        { id: '2', platform: 'kick', author: 'Bo', text: '<img src=x onerror=alert(1)>', at: now },
        { id: '3', platform: 'youtube', author: 'Cy', text: 'third', at: now }
      ],
      config: { seconds: 2, max: 2, size: 30, badges: true }
    }
  });
  await page.waitForFunction(() => document.querySelectorAll('.chat-line').length === 2, null, {
    timeout: 5000
  });
  const lines = await page.locator('.chat-line').evaluateAll(n => n.map(x => [x.className, x.textContent]));
  assert.deepEqual(lines, [
    ['chat-line kick', 'KickBo<img src=x onerror=alert(1)>'],
    ['chat-line youtube', 'YouTubeCythird']
  ]);
  assert.equal(await page.locator('img').count(), 0, 'text only, never HTML');
  assert.equal(await page.evaluate(() => document.body.style.fontSize), '30px');
  await page.waitForFunction(() => document.querySelectorAll('.chat-line').length === 0, null, {
    timeout: 6000
  });
  assert.deepEqual(errs, []);
} finally {
  await browser.close();
  ov.server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

// The window: collects, leaves out history and bots, publishes; settings.
const { browser: b2, page, errors } = await openStudio();
try {
  await page.waitForFunction(() => window.openChatOverlay && window.chatOverlay);
  const plat = (messages, chats = {}) =>
    page.evaluate(
      ([m, c]) =>
        window.dispatchEvent(new CustomEvent('platform-state', { detail: { messages: m, chats: c } })),
      [messages, chats]
    );
  const assist = alerts =>
    page.evaluate(
      a => window.dispatchEvent(new CustomEvent('integrated-assist-state', { detail: { alerts: a } })),
      alerts
    );
  await plat([{ id: 'old', platform: 'twitch', author: 'Early', text: 'before' }], {
    twitch: { running: true },
    youtube: { running: false }
  });
  await assist([{ id: 'k0', kind: 'Chat', platform: 'Kick', name: 'Earlier', detail: 'before' }]);
  await plat(
    [
      { id: 'old', platform: 'twitch', author: 'Early', text: 'before' },
      { id: 't1', platform: 'twitch', author: 'Ada', text: 'hello' },
      { id: 't2', platform: 'twitch', author: 'Nightbot', text: 'Follow us' },
      { id: 't3', platform: 'twitch', author: 'Bo', text: '!lurk' }
    ],
    { twitch: { running: true }, youtube: { running: false } }
  );
  await assist([
    { id: 'k1', kind: 'Chat', platform: 'Kick', name: 'Kai', detail: 'hi from kick' },
    { id: 'tw', kind: 'Chat', platform: 'Twitch', name: 'Ada', detail: 'hello' },
    { id: 'f1', kind: 'Follow', platform: 'Twitch', name: 'F' },
    { id: 'k0', kind: 'Chat', platform: 'Kick', name: 'Earlier', detail: 'before' }
  ]);
  await page.waitForFunction(() => window.chatOverlay.messages().length === 2);
  const got = await page.evaluate(() =>
    window.chatOverlay.messages().map(m => [m.platform, m.author, m.text])
  );
  assert.deepEqual(
    got,
    [
      ['twitch', 'Ada', 'hello'],
      ['kick', 'Kai', 'hi from kick']
    ],
    "history, bots, !commands and Assist's copy of Twitch left out"
  );
  // Tools → Chat overlay.
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Chat overlay').click();
  await page.locator('#chatOverlayWindow').waitFor({ state: 'visible' });
  assert.match(await page.locator('#chatOverlayCount').textContent(), /2 recent messages/);
  await page.locator('#chatOverlayHideCommands').uncheck();
  await page.locator('#chatOverlaySeconds').fill('0');
  await page.locator('#chatOverlaySeconds').dispatchEvent('change');
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('uc-chat-overlay')));
  assert.deepEqual([saved.hideCommands, saved.seconds], [false, 0]);
  await page.locator('#chatOverlayTest').click();
  await page.waitForFunction(() =>
    calls.some(
      c =>
        c.overlays === 'chat' &&
        c.input.chat.messages.some(m => m.text === 'This is a test message.') &&
        c.input.chat.config.seconds === 0
    )
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS chat overlay: all platforms, no history/bots/doubles, checked, shown as text with colours, settings.'
  );
} finally {
  await b2.close();
}
