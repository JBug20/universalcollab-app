// Recording scene (1.2.0), Settings → OBS: choose what Start Recording records and which scene; the choice is sent
// with every OBS call, says whether Source Record is installed (with Get Source Record when it is not), is locked
// while recording, and Start Recording reports the scene it records.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';
const { browser, page, errors } = await openStudio();
const obsCalls = op => page.evaluate(op => window.calls.filter(c => c.obs === op), op);
try {
  await page.evaluate(() => {
    window.fakeScenes = ['Main', 'Recording'];
    window.fakeRecordDir = 'D:\\Rec';
    document.getElementById('serverConnect').click();
  });
  await page.waitForFunction(() => connected && window.obsConnected && window.streamControls);
  await page.waitForFunction(() => !document.getElementById('obsVideoFields').hidden);
  await page.evaluate(() => window.workspaceUI.openSettings('obs-recscene'));
  await page.locator('#obsRecordWhat').waitFor({ state: 'visible' });
  const info = () => page.locator('#obsRecordSceneInfo').textContent();
  const sc = (fn, ...a) => page.evaluate(([fn, a]) => window.streamControls[fn](...a), [fn, a]);

  // Default: the normal recording.
  assert.equal(await page.locator('#obsRecordWhat').inputValue(), 'program');
  await page.waitForFunction(() => /Source Record is installed/.test(obsRecordSceneInfo.textContent));
  assert.match(await info(), /records what is on stream, as usual/);
  assert.equal(await page.locator('#obsSourceRecordGet').isHidden(), true);
  await page.waitForFunction(() => document.querySelectorAll('#obsRecordSceneName option').length === 3);
  const options = await page.locator('#obsRecordSceneName option').allTextContents();
  assert.deepEqual(options, ['Choose a scene…', 'Main', 'Recording']);

  // Recording scene only: asks for a scene, then explains.
  await page.locator('#obsRecordWhat').selectOption('scene');
  await page.waitForFunction(() => /Choose the scene to record/.test(obsRecordSceneInfo.textContent));
  assert.equal(await page.locator('#obsRecordSceneInfo').evaluate(n => n.classList.contains('bad')), true);
  await page.locator('#obsRecordSceneName').selectOption('Recording');
  await page.waitForFunction(() => /records "Recording" on its own/.test(obsRecordSceneInfo.textContent));
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('uc-record-scene'))), {
    scene: 'Recording',
    what: 'scene',
    audio: 1,
    vertical: false
  });
  // Sound: the same as the stream (OBS audio Track 1) unless chosen otherwise.
  assert.equal(await page.locator('#obsRecordAudio').inputValue(), '1');
  assert.match(await info(), /same sound as the stream \(OBS audio Track 1\)/);
  await page.locator('#obsRecordAudio').selectOption('0');
  await page.waitForFunction(() =>
    /only the sound of the sources inside/.test(obsRecordSceneInfo.textContent)
  );
  // All tracks, kept separate for editing.
  await page.locator('#obsRecordAudio').selectOption('-1');
  await page.waitForFunction(() =>
    /all six OBS audio tracks, each kept separate in the file/.test(obsRecordSceneInfo.textContent)
  );
  await page.locator('#obsRecordAudio').selectOption('2');
  await page.waitForFunction(() => /OBS audio Track 2/.test(obsRecordSceneInfo.textContent));

  // Start Recording sends the choice and says what it records; the settings are locked meanwhile.
  assert.equal(await sc('record'), 'Recording "Recording" started.');
  const start = (await obsCalls('record-start')).at(-1);
  assert.equal(start.input.recordScene, 'Recording');
  assert.equal(start.input.recordWhat, 'scene');
  assert.equal(start.input.recordAudio, 2);
  assert.equal((await obsCalls('snapshot')).at(-1).input.recordScene, 'Recording');
  await page.waitForFunction(() => document.getElementById('obsRecordSceneName').disabled);
  assert.equal(await page.locator('#obsRecordWhat').isDisabled(), true);
  assert.equal(await page.locator('#obsRecordAudio').isDisabled(), true);
  assert.equal(await sc('record'), 'Recording stopped.');
  await page.waitForFunction(() => !document.getElementById('obsRecordSceneName').disabled);

  // The game in file names: the New stream game, else the Twitch category; nothing with the option off.
  assert.equal(start.input.recordGame, '', 'no game set');
  await page.evaluate(() => {
    document.getElementById('twitchCategory').replaceChildren(new Option('Elden Ring', '1'));
    document.getElementById('productionGame').replaceChildren(new Option('Monster Hunter Wilds', '2'));
  });
  assert.equal(await sc('record'), 'Recording "Recording" started.');
  assert.equal((await obsCalls('record-start')).at(-1).input.recordGame, 'Monster Hunter Wilds');
  await sc('record');
  await page.evaluate(() => document.getElementById('productionGame').replaceChildren());
  await sc('record');
  assert.equal((await obsCalls('record-start')).at(-1).input.recordGame, 'Elden Ring', 'the Twitch category');
  await sc('record');
  await page.evaluate(() => window.workspaceUI.openSettings('obs'));
  await page.waitForFunction(() =>
    /Next recording: ".+ Elden Ring"/.test(document.getElementById('obsRecordGameInfo').textContent)
  );
  await page.locator('#obsRecordGame').uncheck();
  await sc('record');
  assert.equal((await obsCalls('record-start')).at(-1).input.recordGame, '', 'option off');
  await sc('record');
  await page.locator('#obsRecordGame').check();
  await page.evaluate(() => window.workspaceUI.openSettings('obs-recscene'));

  // Both.
  await page.locator('#obsRecordWhat').selectOption('both');
  await page.waitForFunction(() =>
    /and what is on stream, as two files/.test(obsRecordSceneInfo.textContent)
  );
  assert.equal(await sc('record'), 'Recording started (also recording "Recording").');
  await sc('record');

  // Source Record missing: says how to install it and offers Get Source Record.
  await page.evaluate(() => (window.fakeSourceRecord = { installed: false }));
  await page.locator('#obsRecordSceneCheck').click();
  await page.waitForFunction(() => /not installed in OBS/.test(obsRecordSceneInfo.textContent));
  assert.equal(await page.locator('#obsSourceRecordGet').isVisible(), true);
  await page.locator('#obsSourceRecordGet').click();
  await page.waitForFunction(() => window.calls.some(c => c.obs === 'source-record-page'));

  // Readiness gets the choice too.
  await page.evaluate(() =>
    window.relayDesktop.obs('readiness', { recordScene: 'Recording', recordWhat: 'both' })
  );
  // OBS opened recording the scene by itself: UniversalCollab stopped it and says so.
  await page.evaluate(() =>
    window.emitOBS({ type: 'scene-rec-leftovers', stopped: ['Recording'], adopted: '' })
  );
  await page.waitForFunction(() =>
    /OBS had started recording the scene "Recording" by itself.*UniversalCollab stopped it/.test(
      notice.textContent
    )
  );
  await page.evaluate(() =>
    window.emitOBS({ type: 'scene-rec-leftovers', stopped: [], adopted: 'Recording' })
  );
  await page.waitForFunction(() =>
    /"Recording" is still recording from before the restart/.test(notice.textContent)
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS recording scene settings: choice saved and sent, plugin status, locked while recording, leftover notices.'
  );
} finally {
  await browser.close();
}
