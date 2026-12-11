// Capture change alert (1.2.0): the size each capture source delivers (and the frame rate set in it) is remembered;
// a change is said in the notice line (with a word about 4K), no signal is not a change, and the first sight of
// a source says nothing.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openStudio } from './helpers/studio-page.mjs';
const { compare } = createRequire(import.meta.url)('../DesktopSource/capture-watch.js');

const elgato = (width, height, fps = 'match') => ({ name: 'Elgato 4K Pro', width, height, fps });
let r = compare({}, [elgato(2560, 1440)]);
assert.deepEqual(r.changes, [], 'first sight: nothing to say');
assert.deepEqual(r.remember, { 'Elgato 4K Pro': { width: 2560, height: 1440, fps: 'match' } });
r = compare(r.remember, [elgato(3840, 2160)]);
assert.equal(r.changes.length, 1);
assert.match(
  r.changes[0],
  /^"Elgato 4K Pro" now captures at 3840×2160 \(it was 2560×1440\)\. 4K is a lot more work and can make the stream lag/
);
assert.equal(r.remember['Elgato 4K Pro'].width, 3840);
assert.deepEqual(compare(r.remember, [elgato(3840, 2160)]).changes, [], 'said once');
assert.match(
  compare(r.remember, [elgato(1920, 1080)]).changes[0],
  /now captures at 1920×1080 \(it was 3840×2160\)\.$/
);
// No signal: not a change, and the last real size is kept.
r = compare({ 'Elgato 4K Pro': { width: 2560, height: 1440, fps: 'match' } }, [elgato(0, 0)]);
assert.deepEqual(r.changes, []);
assert.equal(r.remember['Elgato 4K Pro'].width, 2560);
// Frame rate set in the source.
assert.deepEqual(
  compare({ 'Elgato 4K Pro': { width: 2560, height: 1440, fps: 60 } }, [elgato(2560, 1440, 120)]).changes,
  ['"Elgato 4K Pro" frame rate changed from 60 fps to 120 fps.']
);
// Other sources are left as they were.
assert.ok(compare({ Webcam: { width: 1280, height: 720 } }, [elgato(2560, 1440)]).remember.Webcam);

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => {
    localStorage.setItem(
      'uc-capture-sizes',
      JSON.stringify({ 'Elgato 4K Pro': { width: 2560, height: 1440, fps: 'match' } })
    );
    window.fakeCaptures = [
      { name: 'Elgato 4K Pro', kind: 'dshow_input', width: 3840, height: 2160, fps: 'match' }
    ];
  });
  await page.waitForFunction(
    () => /Elgato 4K Pro" now captures at 3840×2160/.test(document.getElementById('notice').textContent),
    null,
    {
      timeout: 15000
    }
  );
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('uc-capture-sizes'))['Elgato 4K Pro'].width),
    3840
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS capture change alert: sizes remembered, changes said once, no signal ignored, in the window.'
  );
} finally {
  await browser.close();
}
