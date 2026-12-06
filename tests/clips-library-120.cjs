// Clips library (1.2.0), app side: clips UniversalCollab saved plus OBS replay clips in the recordings folder, with
// their vertical copies; open, show, rename (vertical copy too) and delete (to the Recycle Bin) only for clips in the
// library; names are checked.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { create, cleanName, looksLikeClip } = require('../DesktopSource/clips-library.cjs');
const F = require('../DesktopSource/clips-library.js');

(async () => {
  assert.equal(looksLikeClip('Replay 2026-12-05 20-00-00.mp4'), true);
  assert.equal(
    looksLikeClip('Replay 2026-12-05 20-00-00 (vertical).mp4'),
    false,
    'a vertical copy is not a clip'
  );
  assert.equal(looksLikeClip('2026-12-05 20-00-00.mkv'), false, 'recordings are not clips');
  assert.equal(cleanName('  Big play.mp4 '), 'Big play');
  for (const bad of ['', '../x', 'a/b', 'a:b', 'what?', '...'])
    assert.throws(() => cleanName(bad), /Choose a name/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-clips-'));
  try {
    const rec = path.join(dir, 'Recordings'),
      user = path.join(dir, 'user');
    fs.mkdirSync(rec);
    const put = (n, body = 'video') => {
      fs.writeFileSync(path.join(rec, n), body);
      return path.join(rec, n);
    };
    const old = put('Replay 2026-12-01 10-00-00.mp4', 'old clip');
    fs.utimesSync(old, new Date('2026-12-01T10:00:00'), new Date('2026-12-01T10:00:00'));
    const v = put('Replay 2026-12-01 10-00-00 (vertical).mp4', 'v');
    put('2026-12-01 09-00-00.mkv', 'a recording');
    const custom = put('My own name 1.mp4', 'custom-named clip');
    const trashed = [],
      opened = [],
      shown = [];
    const shell = {
      openPath: async p => (opened.push(p), ''),
      showItemInFolder: p => shown.push(p),
      trashItem: async p => {
        trashed.push(p);
        fs.rmSync(p);
      }
    };
    let t = Date.parse('2026-12-05T20:00:00');
    const lib = create({ userData: user, shell, now: () => t });
    // The custom-named clip was saved by UniversalCollab: it is in the library although its name is not "Replay…".
    lib.add(custom);
    lib.add(path.join(rec, 'gone.mp4')); // later deleted outside the app: not listed
    lib.add(v); // vertical copies are not clips themselves
    let list = await lib.list(rec);
    assert.deepEqual(
      list.map(c => [c.name, c.vertical && path.basename(c.vertical)]),
      [
        ['My own name 1.mp4', ''],
        ['Replay 2026-12-01 10-00-00.mp4', 'Replay 2026-12-01 10-00-00 (vertical).mp4']
      ],
      'newest first; the recording is not a clip'
    );
    assert.equal(list[0].size, 'custom-named clip'.length);
    // Remembered after a restart.
    assert.equal((await create({ userData: user, shell }).list('')).length, 1);
    // Open, show.
    await lib.open(old);
    await lib.open(old, true);
    assert.deepEqual(opened, [old, v]);
    await assert.rejects(lib.open(custom, true), /no vertical copy yet/);
    lib.show(custom);
    assert.deepEqual(shown, [custom]);
    // Only library clips can be touched.
    await assert.rejects(lib.open(path.join(rec, '2026-12-01 09-00-00.mkv')), /not in the library/);
    assert.throws(() => lib.show('C:\\Windows\\notepad.exe'), /not in the library/);
    // Rename: the vertical copy follows; an existing name is refused.
    const r = await lib.rename(old, 'Clutch win');
    assert.equal(path.basename(r.path), 'Clutch win.mp4');
    assert.equal(path.basename(r.vertical), 'Clutch win (vertical).mp4');
    assert(fs.existsSync(path.join(rec, 'Clutch win (vertical).mp4')));
    await assert.rejects(lib.rename(r.path, 'My own name 1'), /already a file called "My own name 1\.mp4"/);
    await assert.rejects(lib.rename(r.path, 'bad/name'), /Choose a name/);
    list = await lib.list(rec);
    assert(list.some(c => c.name === 'Clutch win.mp4' && c.vertical));
    // Delete: to the Recycle Bin with its vertical copy.
    await lib.remove(r.path);
    assert.deepEqual(
      trashed.map(p => path.basename(p)),
      ['Clutch win.mp4', 'Clutch win (vertical).mp4']
    );
    list = await lib.list(rec);
    assert.deepEqual(
      list.map(c => c.name),
      ['My own name 1.mp4']
    );
    assert.equal(lib.isLibraryClip(custom), true);
    assert.equal(lib.isLibraryClip(path.join(rec, '2026-12-01 09-00-00.mkv')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // The window's grouping by day and search.
  const now = Date.now();
  const g = F.group(
    [
      { name: 'Replay a.mp4', at: now },
      { name: 'Big play.mp4', at: now - 1000 },
      { name: 'Replay b.mp4', at: now - 86400000 * 3 }
    ],
    ''
  );
  assert.deepEqual(g.map(x => [x.day, x.clips.length]).slice(0, 1), [['Today', 2]]);
  assert.equal(g.length, 2);
  assert.deepEqual(
    F.group(
      [
        { name: 'Big play.mp4', at: now },
        { name: 'Replay a.mp4', at: now }
      ],
      'big'
    )[0].clips.length,
    1
  );
  assert.equal(F.size(1572864), '2 MB');
  assert.equal(F.size(3221225472), '3.0 GB');
  console.log(
    'PASS clips library: saved and found clips, vertical copies, open, show, rename, delete to the Recycle Bin.'
  );
})().catch(e => {
  console.error(e);
  process.exit(1);
});
