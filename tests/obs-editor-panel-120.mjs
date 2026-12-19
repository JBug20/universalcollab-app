// OBS scenes in the main window (1.2.0 UI rework): the Stream layout panel switches between "OBS scene" and
// "Relay layout". OBS scene puts the OBS scene editor (OBS-style boxes: drag, resize, right-click menu) into the main
// preview, follows the scene on OBS's program, and adds, removes and orders sources from its list. Live video is
// used for the scene on air when OBS's Virtual Camera preview runs; the choice is remembered.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const T = (x = {}) => ({
  positionX: 0,
  positionY: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  alignment: 5,
  boundsType: 'OBS_BOUNDS_NONE',
  boundsWidth: 0,
  boundsHeight: 0,
  cropLeft: 0,
  cropRight: 0,
  cropTop: 0,
  cropBottom: 0,
  sourceWidth: 1920,
  sourceHeight: 1080,
  ...x
});
const { browser, page, errors } = await openStudio({ viewport: { width: 1600, height: 1000 } });
try {
  const items = [
    {
      sceneItemId: 1,
      sourceName: 'Background',
      sceneItemIndex: 0,
      sceneItemEnabled: true,
      sceneItemLocked: false,
      sceneItemTransform: T()
    },
    {
      sceneItemId: 2,
      sourceName: 'Webcam',
      sceneItemIndex: 1,
      sceneItemEnabled: true,
      sceneItemLocked: false,
      sceneItemTransform: T({
        positionX: 300,
        positionY: 200,
        scaleX: 0.5,
        scaleY: 0.5,
        sourceWidth: 1280,
        sourceHeight: 720
      })
    }
  ];
  await page.evaluate(items => {
    window.fakeScenes = ['Main', 'Gaming'];
    window.fakeEditor = { base: { width: 1920, height: 1080 }, items };
  }, items);
  await page.waitForFunction(() => window.obsLayoutView && window.obsConnected);
  // The switch sits on the Stream layout panel's title bar; Relay layout until OBS scene is chosen.
  const obsView = page.locator('#canvasPanel #layoutViewObs');
  await obsView.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#layoutViewRelay').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#layoutPreview').isVisible(), true);
  await obsView.click();
  await page.waitForFunction(() => document.querySelector('#obsPanelHost .obs-editor-root.in-panel'));
  assert.equal(await page.locator('#layoutPreview').isVisible(), false, 'relay layout out of the way');
  assert.equal(await page.locator('#obsEditor').evaluate(d => d.open), false, 'no separate window');
  assert.equal(await page.evaluate(() => localStorage.getItem('uc-layout-view')), 'obs', 'remembered');
  // The scene on OBS's program is edited, and its sources get boxes inside the panel.
  await page.waitForFunction(() => document.querySelectorAll('#canvasPanel .obs-ebox').length === 2);
  assert.equal(await page.locator('#obsEditorScene').inputValue(), 'Main');
  const stage = await page.locator('#canvasPanel #obsEditorStage').boundingBox();
  const panel = await page.locator('#canvasPanel').boundingBox();
  assert.ok(stage.width > 600 && stage.y + stage.height <= panel.y + panel.height + 1, 'fills the preview');
  // Drag the webcam: OBS gets the new position.
  const cam = await page.locator('.obs-ebox[data-id="2"]').boundingBox();
  await page.mouse.move(cam.x + cam.width / 2, cam.y + cam.height / 2);
  await page.mouse.down();
  await page.mouse.move(cam.x + cam.width / 2 + 80, cam.y + cam.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => window.fakeEditor.items[1].sceneItemTransform.positionX > 330);
  // Order and remove from the list under the sources.
  await page.locator('.obs-editor-list button', { hasText: 'Background' }).click();
  await page.locator('#obsEditorUp').click();
  await page.waitForFunction(
    () => window.fakeEditor.items.map(i => i.sourceName).join() === 'Webcam,Background'
  );
  page.once('dialog', d => d.accept());
  await page.locator('#obsEditorRemove').click();
  await page.waitForFunction(() => window.fakeEditor.items.length === 1);
  await page.waitForFunction(() => document.querySelectorAll('#canvasPanel .obs-ebox').length === 1);
  // + Add opens the Add OBS source window for this scene.
  await page.locator('#obsEditorAdd').click();
  await page.locator('#obsSourceAddWindow').waitFor({ state: 'visible' });
  await page.evaluate(() => document.getElementById('obsSourceAddWindow').close());
  // The program scene changes in OBS: the panel follows it.
  await page.evaluate(() => (window.fakeCurrent = 'Gaming'));
  await page.waitForFunction(() => document.getElementById('obsEditorScene').value === 'Gaming', null, {
    timeout: 8000
  });
  // Live video for the scene on air when OBS's Virtual Camera preview runs; pictures otherwise.
  await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    c.getContext('2d').fillRect(0, 0, 10, 10);
    window.obsLiveStream = c.captureStream(5);
    window.dispatchEvent(new Event('obs-live-stream'));
  });
  await page.waitForFunction(() => !document.getElementById('obsEditorVideo').hidden);
  assert.equal(await page.locator('#obsEditorImage').isHidden(), true);
  await page.locator('#obsEditorScene').selectOption('Main');
  await page.waitForFunction(() => document.getElementById('obsEditorVideo').hidden, null, { timeout: 5000 });
  // Tools → Edit OBS scene on screen while the panel shows OBS: edits there, no extra window.
  await page.evaluate(() => window.openObsSceneEditor('Gaming'));
  await page.waitForFunction(() => document.getElementById('obsEditorScene').value === 'Gaming');
  assert.equal(await page.locator('#obsEditor').evaluate(d => d.open), false);
  // Studio Mode: the editor is Preview (following OBS's preview scene), Program sits beside it, Transition on the
  // panel's title bar; off again, Program goes back.
  await page.evaluate(() => (window.fakePreview = 'Main'));
  await page.locator('#studioModeToggle').click();
  await page.waitForFunction(() => document.querySelector('#obsPanelHost.with-program #programView'));
  assert.equal(await page.locator('.obs-editor-preview-tag').isVisible(), true);
  assert.equal(await page.locator('#canvasPanel .dock-handle #studioTransition').isVisible(), true);
  await page.waitForFunction(() => document.getElementById('obsEditorScene').value === 'Main', null, {
    timeout: 8000
  });
  const [pv, pg] = await Promise.all([
    page.locator('#obsEditorStage').boundingBox(),
    page.locator('#programView').boundingBox()
  ]);
  assert.ok(Math.abs(pv.width - pg.width) <= 3 && Math.abs(pv.y - pg.y) <= 3, 'same size, level');
  await page.locator('#studioModeToggle').click();
  await page.waitForFunction(() => !document.querySelector('#obsPanelHost #programView'));
  assert.equal(await page.locator('.obs-editor-preview-tag').isVisible(), false);
  // Back to the relay layout; the editor window works on its own again.
  await page.locator('#layoutViewRelay').click();
  await page.waitForFunction(() => !document.getElementById('canvasPanel').classList.contains('obs-mode'));
  assert.equal(await page.locator('#layoutPreview').isVisible(), true);
  await page.evaluate(() => window.openObsSceneEditor('Main'));
  await page.locator('#obsEditor').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#obsEditor #obsEditorStage').isVisible(), true);
  assert.deepEqual(errors, []);
  console.log(
    'PASS OBS scene in the main window: switch, edit, follow program, add/remove/order, live video, Studio Mode, back.'
  );
} finally {
  await browser.close();
}
