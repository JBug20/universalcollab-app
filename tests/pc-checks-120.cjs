// PC checks (1.2.0): OBS plugins that did not load (read from OBS's log, OBS's own modules ignored) and the health
// of the drive recordings go to (asked from Windows), turned into readiness items.
const assert = require('node:assert/strict');
const D = require('../DesktopSource/obs-diagnose.cjs');
const H = require('../DesktopSource/drive-health.cjs');

(async () => {
  // ---- Plugins ----
  const log = `10:00:00.100: Module '../../obs-plugins/64bit/advanced-scene-switcher.dll' compiled with newer libobs 32.1
10:00:00.200: LoadLibrary failed for '../../obs-plugins/64bit/obs-localvocal.dll': The specified module could not be found. (126)
10:00:00.300: Module '../../obs-plugins/64bit/obs-localvocal.dll' not loaded
10:00:00.400: Failed to initialize module 'move-transition.dll'
10:00:00.500: Failed to initialize module 'obs-qsv11.dll'
10:00:00.550: Failed to load module file '../../obs-plugins/64bit/old-thing.dll', incompatible version
10:00:00.600: Skipping module 'source-record', is disabled
10:00:02.000: ==== Startup complete ===============================================`;
  const p = D.pluginProblems(log);
  assert.deepEqual(
    p.map(x => [x.name, x.reason]),
    [
      ['advanced-scene-switcher', 'newer'],
      ['obs-localvocal', 'missing'],
      ['old-thing', 'incompatible'],
      ['move-transition', 'failed']
    ],
    "one entry per plugin, OBS's own modules and plugins turned off in OBS left out"
  );
  assert.match(
    D.pluginText(p[0]),
    /"advanced-scene-switcher" was made for a newer OBS \(32\.1\): update OBS/
  );
  assert.match(D.pluginText(p[1]), /"obs-localvocal" is missing a file it needs: reinstall it/);
  assert.match(
    D.pluginText(p[3]),
    /"move-transition" started but stopped itself, often because it is out of date/
  );
  assert.deepEqual(D.analyseLog(log).plugins, p, 'part of what the log says');
  assert.deepEqual(D.pluginProblems('==== Startup complete'), []);
  // Windows paths.
  assert.equal(
    D.pluginProblems(
      "Failed to initialize module 'C:\\\\OBS\\\\obs-plugins\\\\64bit\\\\source-record.dll'"
    )[0].name,
    'source-record'
  );

  // ---- Recordings drive health ----
  assert.match(H.script('d'), /Get-Partition -DriveLetter D/);
  assert.throws(() => H.script('D; Remove-Item C:\\'), /Not a drive letter/);
  const healthy = {
    model: 'Seagate Expansion',
    bus: 'USB',
    health: 'Healthy',
    status: 'Online',
    physical: 'Healthy',
    physicalStatus: 'OK',
    media: 'HDD',
    readErrors: 0,
    writeErrors: 0,
    wear: null,
    temperature: 38
  };
  assert.equal(H.parse('noise\n' + JSON.stringify(healthy)).model, 'Seagate Expansion');
  assert.equal(H.evaluate(healthy, 'E:').level, 'ok');
  let e = H.evaluate({ ...healthy, health: 'Warning', physicalStatus: 'Predictive Failure' }, 'E:');
  assert.equal(e.level, 'bad', 'predictive failure');
  assert.match(e.text, /recordings drive E: \(Seagate Expansion\) is failing.*Back up your recordings/);
  e = H.evaluate({ ...healthy, physical: 'Warning' }, 'E:');
  assert.equal(e.level, 'warn');
  e = H.evaluate({ ...healthy, readErrors: 3, writeErrors: 1 }, 'E:');
  assert.equal(e.level, 'warn');
  assert.match(e.text, /4 read or write errors it could not correct/);
  assert.equal(H.evaluate({ ...healthy, wear: 95 }, 'C:').level, 'warn');
  assert.equal(H.evaluate(null).level, 'unknown');

  // Checking: once per 10 minutes per drive, network folders and other systems skipped, failures quiet.
  let runs = 0;
  const check = H.create({
    platform: 'win32',
    run: async () => (runs++, JSON.stringify({ ...healthy, readErrors: 2 }))
  });
  const r = await check('E:\\Recordings');
  assert.deepEqual([r.drive, r.level], ['E:', 'warn']);
  await check('e:\\Other');
  assert.equal(runs, 1, 'same drive: asked once');
  await Promise.all([check('F:\\a'), check('F:\\b')]);
  assert.equal(runs, 2, 'asked once even when two checks overlap');
  assert.equal((await check('\\\\nas\\share')).level, 'unknown');
  assert.equal((await H.create({ platform: 'linux' })('/home/me')).level, 'unknown');
  const broken = H.create({
    platform: 'win32',
    run: async () => {
      throw Error('Access denied');
    }
  });
  assert.equal((await broken('D:\\')).level, 'unknown', 'a failed check is not a warning');

  // ---- Readiness ----
  const { evaluate } = require('../DesktopSource/readiness.js');
  const items = evaluate({
    relay: { connected: true },
    obs: {
      connected: true,
      readiness: {
        encoder: 'jim_nvenc',
        plugins: p.map(x => ({ ...x, text: D.pluginText(x) })),
        drive: { drive: 'E:', level: 'bad', text: H.evaluate({ ...healthy, health: 'Unhealthy' }, 'E:').text }
      }
    },
    autoRecord: true
  });
  assert(
    items.some(i => i.level === 'block' && /recordings drive E: .* is failing/.test(i.text)),
    'auto-record: blocks'
  );
  assert.equal(items.filter(i => /The OBS plugin/.test(i.text)).length, 4);
  assert(
    evaluate({
      relay: { connected: true },
      obs: { connected: true, readiness: { encoder: 'x264', drive: { level: 'ok', text: 'fine' } } }
    }).some(i => i.level === 'ok' && i.text === 'fine')
  );
  console.log(
    'PASS PC checks: out-of-date OBS plugins named, recordings drive health from Windows, in readiness.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
