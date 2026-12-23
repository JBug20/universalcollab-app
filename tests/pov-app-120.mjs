// UniversalCollab POV app (PovApp/): sign in to the relay, connect OBS, send the POV (Automatic: the scene on air
// without the model), see whether the relay receives it, put a collaborator's POV into OBS, stop; reopening carries on.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const page_ = new URL('../PovApp/index.html', import.meta.url).href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 520, height: 900 } });
  await ctx.addInitScript(() => {
    const calls = (window.calls = []);
    const saved = JSON.parse(sessionStorage.getItem('fake') || '{}');
    const st = (window.fake = {
      account: saved.account || null,
      pov: { on: false },
      scenes: ['Game', 'Just chatting'],
      relay: {
        povFeed: false,
        povPreviews: [],
        povNeedsCollab: [],
        peers: [{ id: 'jbug', name: 'JBug' }],
        live: false
      }
    });
    const keep = () => sessionStorage.setItem('fake', JSON.stringify({ account: st.account }));
    window.povBridge = {
      onEvent: () => {},
      relayVideo: async input => {
        calls.push({ video: input.op, input });
        return input.op === 'pov-start'
          ? { ok: true, url: 'http://127.0.0.1:5000/' + 'a'.repeat(64) }
          : { ok: true };
      },
      call: async (op, i = {}) => {
        calls.push({ op, i });
        const ok = data => ({ ok: true, data });
        switch (op) {
          case 'account':
            return ok(st.account);
          case 'sign-in':
            if (!i.token && !i.joinPassword) return { ok: false, error: 'Paste your personal token.' };
            st.account = { address: i.address, id: i.id };
            keep();
            return ok(i.joinPassword ? { ...st.account, newToken: 'J'.repeat(32) } : st.account);
          case 'sign-out':
            st.account = null;
            keep();
            return ok({});
          case 'relay':
            return ok(st.relay);
          case 'obs-connect':
            return ok({ connected: true });
          case 'pov-status':
            return ok({ installed: true, scenes: st.scenes, ...st.pov });
          case 'snapshot':
            return ok({ current: 'Game' });
          case 'editor-state':
            return ok({ items: [{ sourceName: 'Elgato 4K Pro' }, { sourceName: 'VTube Studio' }] });
          case 'pov-make-scene':
            st.scenes = [...st.scenes, i.from + ' POV'];
            return ok({ scene: i.from + ' POV', left: i.leaveOut });
          case 'pov-setup':
            st.pov = { on: true, scene: i.scene, width: 1280, height: 720, fps: 30 };
            return ok({ scene: i.scene, width: 1280, height: 720, fps: 30 });
          case 'pov-off':
            st.pov = { on: false };
            return ok({ on: false });
          case 'personal-token':
            return ok({ id: st.account.id, token: 't'.repeat(32) });
          case 'video-token':
            return ok({ token: 'wolf:' + 't'.repeat(32) });
          case 'rec-pov-add':
            return ok({ added: ['UC collab POV - JBug'] });
          case 'rec-pov-remove':
            return ok({ removed: [] });
        }
        return { ok: false, error: 'unknown ' + op };
      }
    };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(page_);
  const calls = op => page.evaluate(op => calls.filter(c => c.op === op).map(c => c.i), op);
  // Not signed in: the sign-in form; a missing token is explained.
  assert.equal(await page.locator('#signedOut').isVisible(), true);
  await page.fill('#address', 'http://66.59.211.162:25567');
  await page.fill('#username', 'wolf');
  await page.click('#signIn');
  await page.waitForFunction(() => /personal token/.test(document.getElementById('relayInfo').textContent));
  await page.fill('#token', 't'.repeat(32));
  await page.click('#signIn');
  await page.waitForFunction(() => /Signed in as wolf/.test(document.getElementById('who').textContent));
  assert.equal(await page.inputValue('#token'), '', 'the token is not left in the form');
  // OBS, then Automatic: the scene on air copied without the model, sent at 720p 30.
  await page.click('#obsConnect');
  await page.waitForFunction(() => document.querySelectorAll('#povScene option').length === 3);
  await page.click('#povStart');
  await page.waitForFunction(() => window.fake.pov.on);
  assert.deepEqual((await calls('pov-make-scene'))[0], { from: 'Game', leaveOut: ['VTube Studio'] });
  const setup = (await calls('pov-setup'))[0];
  assert.deepEqual([setup.scene, setup.height, setup.fps], ['Game POV', 720, 30]);
  await page.waitForFunction(() =>
    /Sending "Game POV" at 1280×720, 30 fps\. Waiting/.test(document.getElementById('povInfo').textContent)
  );
  // The relay receives it.
  await page.evaluate(() => (window.fake.relay.povFeed = true));
  await page.waitForFunction(
    () => /The relay is receiving it/.test(document.getElementById('povInfo').textContent),
    null,
    { timeout: 10000 }
  );
  assert.equal(await page.getAttribute('#povDot', 'data-state'), 'on');
  // Watch my POV: shown once the relay receives it; plays your own feed (window slot), and stops again.
  await page.waitForFunction(() => !document.getElementById('povWatch').hidden);
  // The fake link cannot play; keep it open so the Stop button can be checked.
  await page.evaluate(() => (document.getElementById('povVideo').onerror = null));
  await page.click('#povWatch');
  await page.waitForFunction(() => calls.some(c => c.video === 'pov-start' && c.input.slot === 'window'));
  const mine = await page.evaluate(() => calls.find(c => c.video === 'pov-start' && c.input.slot === 'window').input);
  assert.deepEqual([mine.user, mine.feed], ['wolf', undefined]);
  assert.equal(await page.locator('#povWatchBox').isVisible(), true);
  assert.match(await page.getAttribute('#povVideo', 'src'), /^http:\/\/127\.0\.0\.1:5000\//);
  assert.equal(await page.textContent('#povWatch'), 'Stop watching');
  await page.click('#povWatch');
  await page.waitForFunction(() => calls.some(c => c.video === 'pov-stop' && c.input.slot === 'window'));
  assert.equal(await page.locator('#povWatchBox').isHidden(), true);
  // Show my personal token, with Copy; Hide clears it.
  await page.click('#showToken');
  await page.waitForFunction(() => !document.getElementById('tokenBox').hidden);
  assert.equal(await page.inputValue('#tokenValue'), 't'.repeat(32));
  assert.match(await page.textContent('#tokenBox'), /Reset login/);
  await page.click('#tokenHide');
  assert.equal(await page.inputValue('#tokenValue'), '');
  // A collaborator's POV into my OBS: their feed (any) through the local link, in the chosen scene.
  await page.evaluate(() => (window.fake.relay.povPreviews = ['jbug']));
  await page.waitForFunction(() => document.querySelector('#theirWho option')?.value === 'jbug', null, {
    timeout: 10000
  });
  await page.waitForFunction(() => document.querySelectorAll('#theirScene option').length >= 2, null, {
    timeout: 10000
  });
  await page.selectOption('#theirScene', 'Just chatting');
  await page.click('#theirAdd');
  await page.waitForFunction(() =>
    /JBug's POV is in "Just chatting"/.test(document.getElementById('theirInfo').textContent)
  );
  const start = await page.evaluate(() => calls.find(c => c.video === 'pov-start' && c.input.slot === 'rec').input);
  assert.deepEqual(
    [start.slot, start.feed, start.user, start.token],
    ['rec', 'any', 'jbug', 'wolf:' + 't'.repeat(32)]
  );
  const add = (await calls('rec-pov-add'))[0];
  assert.equal(add.scene, 'Just chatting');
  assert.equal(add.boxes[0].user, 'jbug');
  await page.click('#theirRemove');
  await page.waitForFunction(() => calls.some(c => c.video === 'pov-stop' && c.input.slot === 'rec'));
  // Reopened: signed in, OBS connected, sending again as before.
  await page.reload();
  await page.waitForFunction(() => calls.some(c => c.op === 'pov-setup'), null, { timeout: 10000 });
  await page.waitForFunction(
    () => /Sending your POV again/.test(document.getElementById('povInfo').textContent),
    null,
    { timeout: 10000 }
  );
  // Stop.
  await page.click('#povStop');
  await page.waitForFunction(() => /Not sending/.test(document.getElementById('povInfo').textContent));
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('uc-pov-app'))).sending, false);
  // A new account made with the join password: its personal token is shown once to keep.
  await page.click('#signOut');
  await page.waitForFunction(() => !document.getElementById('signedOut').hidden);
  await page.fill('#username', 'newbie');
  await page.evaluate(() => (document.getElementById('joinBox').open = true));
  await page.fill('#joinPassword', 'join-secret');
  await page.click('#signIn');
  await page.waitForFunction(() => !document.getElementById('tokenBox').hidden);
  assert.equal(await page.inputValue('#tokenValue'), 'J'.repeat(32));
  assert.match(await page.textContent('#tokenNote'), /Keep a copy/);
  assert.deepEqual(errors, []);
  console.log(
    'PASS POV app: sign in, personal token shown after joining and on request, Watch my POV, OBS, Automatic POV without the model, relay receiving, collaborator POV into OBS, carries on after reopening, stop.'
  );
} finally {
  await browser.close();
}
