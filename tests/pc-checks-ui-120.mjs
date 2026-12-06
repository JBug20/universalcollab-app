// PC checks (1.2.0), window side: when OBS connects, an out-of-date plugin or a recordings drive Windows reports a
// problem with is said in the notice line, once per app start.
import assert from 'node:assert/strict';
import { openStudio } from './helpers/studio-page.mjs';

const { browser, page, errors } = await openStudio();
try {
  await page.evaluate(() => {
    window.fakePcChecks = {
      plugins: [
        {
          name: 'move-transition',
          reason: 'failed',
          text: 'The OBS plugin "move-transition" started but stopped itself, often because it is out of date: update it.'
        }
      ],
      drive: {
        drive: 'E:',
        level: 'bad',
        text: 'Windows reports the recordings drive E: (Seagate) is failing (Unhealthy). Back up your recordings from it.'
      }
    };
    document.getElementById('serverConnect').click();
  });
  await page.waitForFunction(() => window.obsConnected === true);
  // In this test page OBS connects as the page opens, before the fakes above: check again as on a new connection.
  await page.evaluate(() => window.obsPcNotice());
  await page.waitForFunction(() =>
    /recordings drive E: \(Seagate\) is failing.*\(and 1 more: see Tools → Check stream readiness\)/.test(
      document.getElementById('notice').textContent
    )
  );
  // Said once: checking again does not repeat it.
  await page.evaluate(() => (document.getElementById('notice').textContent = ''));
  await page.evaluate(() => window.obsPcNotice());
  assert.equal(await page.evaluate(() => document.getElementById('notice').textContent), '');
  assert.deepEqual(errors, []);
  console.log(
    'PASS PC checks notice: a failing recordings drive and an out-of-date plugin said when OBS connects.'
  );
} finally {
  await browser.close();
}
