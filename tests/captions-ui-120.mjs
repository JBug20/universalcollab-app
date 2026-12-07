// Live captions (1.2.0), window side: Tools → Live captions says whether LocalVocal is installed, sets captions up with
// the chosen microphone, language, speed and transcript (remembered), turns them on and off, and the shortcut /
// remote action (window.liveCaptions.toggle) does the same.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => document.getElementById('serverConnect').click());
  await page.waitForFunction(() => connected && window.obsConnected && window.openLiveCaptions);
  // Tools → Live captions.
  await page.evaluate(() => {
    const menu = [...document.querySelectorAll('.app-menu')].find(
      d => d.querySelector('summary').textContent === 'Tools'
    );
    menu.open = true;
  });
  await page.locator('.app-menu[open] .menu-popup').getByText('Live captions').click();
  const win = page.locator('#liveCaptionsWindow');
  await win.waitFor({ state: 'visible' });
  await page.waitForFunction(() =>
    /LocalVocal is installed\. Choose your microphone/.test(captionsState.textContent)
  );
  assert.equal(await page.locator('#captionsMic').inputValue(), 'Mic/Aux', 'the mic is suggested');
  assert.equal(await page.locator('#captionsOnOff').isDisabled(), true, 'nothing to switch on yet');
  assert.equal(await page.locator('#captionsGet').isHidden(), true);
  // Set up with choices.
  await page.locator('#captionsLanguage').selectOption('es');
  await page.locator('#captionsQuality').selectOption('balanced');
  await page.locator('#captionsTranscript').check();
  await page.locator('#captionsTranslate').selectOption('fr');
  await page.locator('#captionsSetup').click();
  await page.waitForFunction(() => /Captions are set up on "Mic\/Aux"/.test(captionsStatus.textContent));
  assert.match(
    await page.locator('#captionsStatus').textContent(),
    /OBS downloads the speech model the first time/
  );
  assert.match(
    await page.locator('#captionsStatus').textContent(),
    /translated line appears just above the captions/
  );
  const setup = await page.evaluate(() => window.fakeCaptions.setupInput);
  assert.deepEqual(
    [setup.mic, setup.language, setup.quality, setup.transcript, setup.translate],
    ['Mic/Aux', 'es', 'balanced', true, 'fr']
  );
  await page.waitForFunction(() => /Captions are off, from "Mic\/Aux"/.test(captionsState.textContent));
  // On and off.
  await page.locator('#captionsOnOff').click();
  await page.waitForFunction(() => /Captions are on/.test(captionsState.textContent));
  assert.equal(await page.locator('#captionsOnOff').textContent(), 'Captions off');
  // Reset (catch up): button, shortcut / Stream Deck action, remembered automatic choice.
  await page.locator('#captionsReset').click();
  await page.waitForFunction(() => window.fakeCaptions.resets === 1);
  assert.match(
    await page
      .locator('#captionsStatus, .captions-status, [role=status]')
      .allTextContents()
      .then(t => t.join(' ')),
    /Captions reset/
  );
  assert.match(await page.evaluate(() => window.runControlAction('captions-reset')), /Captions reset/);
  assert.equal(await page.evaluate(() => window.fakeCaptions.resets), 2);
  await page.locator('#captionsAutoReset').selectOption('10');
  assert.equal(await page.evaluate(() => localStorage.getItem('uc-captions-auto-reset')), '10');
  await page.locator('#captionsOnOff').click();
  await page.waitForFunction(() => /Captions are off/.test(captionsState.textContent));
  // Captions now: the words as they appear, a muted mic, and nothing heard yet.
  await page.locator('#captionsOnOff').click();
  await page.waitForFunction(() => /Captions are on/.test(captionsState.textContent));
  await page.evaluate(() =>
    Object.assign(window.fakeCaptions, { text: 'hola chat', translated: 'salut le chat' })
  );
  await page.waitForFunction(() => captionsNowText.textContent === 'hola chat\nsalut le chat');
  await page.evaluate(() =>
    Object.assign(window.fakeCaptions, { text: 'hello chat, welcome in', translated: '' })
  );
  await page.waitForFunction(() => captionsNowText.textContent === 'hello chat, welcome in');
  await page.waitForFunction(() =>
    /Working: these are the words on screen now/.test(captionsNowHint.textContent)
  );
  await page.evaluate(() => (window.fakeCaptions.muted = true));
  await page.waitForFunction(() =>
    /"Mic\/Aux" is muted in OBS, so LocalVocal is not listening/.test(captionsNowHint.textContent)
  );
  assert.equal(await page.locator('#captionsNow').evaluate(n => n.classList.contains('bad')), true);
  await page.evaluate(() => Object.assign(window.fakeCaptions, { muted: false, text: '' }));
  await page.waitForFunction(() => /Listening/.test(captionsNowHint.textContent));
  await page.locator('#captionsOnOff').click();
  await page.waitForFunction(() => /Captions are off\. Press Captions on/.test(captionsNowHint.textContent));
  // Look: shown once set up, filled from OBS, changes go to OBS (after a short pause) and show in the preview.
  await page.locator('#captionsLook').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('captionsFont').value === 'Arial');
  await page.locator('#captionsFont').selectOption('Impact');
  await page.locator('#captionsColor').fill('#ffd700');
  await page.locator('#captionsBackground').check();
  await page.waitForFunction(
    () => window.fakeCaptions.look?.font === 'Impact' && window.fakeCaptions.look?.background === true
  );
  const look = await page.evaluate(() => window.fakeCaptions.look);
  assert.equal(look.color, '#ffd700');
  assert.equal(look.size, 56);
  await page.waitForFunction(() => /Look updated in OBS/.test(captionsStatus.textContent));
  const pv = await page
    .locator('#captionsPreview span')
    .evaluate(n => [n.style.fontFamily, n.style.color, n.style.backgroundColor]);
  assert.match(pv[0], /Impact/);
  assert.equal(pv[1], 'rgb(255, 215, 0)');
  assert.notEqual(pv[2], 'rgba(0, 0, 0, 0)', 'box shown in the preview');
  // Reset look.
  await page.locator('#captionsLookReset').click();
  await page.waitForFunction(
    () => window.fakeCaptions.look?.font === 'Arial' && window.fakeCaptions.look?.background === false
  );
  // Add to this scene.
  await page.locator('#captionsAddScene').click();
  await page.waitForFunction(() => /Captions added to the scene "Main"/.test(captionsStatus.textContent));
  // The shortcut / remote action.
  assert.equal(await page.evaluate(() => window.liveCaptions.toggle()), 'Live captions on.');
  await page.waitForFunction(() => /Captions are on/.test(captionsState.textContent));
  assert.equal(await page.evaluate(() => window.runControlAction('captions')), 'Live captions off.');
  // Remembered.
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('uc-live-captions')));
  assert.deepEqual([saved.language, saved.quality, saved.transcript], ['es', 'balanced', true]);
  // LocalVocal missing: says what to do, offers Get LocalVocal, no Set up.
  await page.evaluate(() => (window.fakeCaptions = { installed: false, mic: '', on: false }));
  await page.locator('#captionsCheck').click();
  await page.waitForFunction(() => /LocalVocal is not installed in OBS/.test(captionsState.textContent));
  assert.equal(await page.locator('#captionsGet').isHidden(), false);
  assert.equal(await page.locator('#captionsSetup').isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log(
    'PASS live captions window: status, set up with choices, on/off, add to scene, shortcut, missing plugin.'
  );
} finally {
  await browser.close();
}
