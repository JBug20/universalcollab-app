'use strict';
// Clips library (1.2.0), app side: every clip UniversalCollab saved (kept in clips.json) and OBS replay clips found in
// the recordings folder, each with its vertical copy when there is one. Tools → Clips library (clips-library.js) lists
// them and can play, show, rename and delete them (to the Recycle Bin) and make a vertical copy. Only files in the
// library can be touched, and all file work on the recordings drive is limited in time (slow-drive.cjs).
const fs = require('node:fs'),
  path = require('node:path');
const { limit, exists } = require('./slow-drive.cjs');

const VIDEO = /\.(mp4|mkv|mov|flv|webm|ts)$/i;
const VERTICAL = / \(vertical\)\.(mp4|webm)$/i;
// OBS's default replay file name starts with "Replay"; a different OBS file name setting is still found through
// the clips UniversalCollab saved itself.
const looksLikeClip = name => /^Replay[ _-]/i.test(name) && VIDEO.test(name) && !VERTICAL.test(name);
const verticalOf = file => {
  const p = path.parse(file);
  return ['mp4', 'webm'].map(ext => path.join(p.dir, p.name + ' (vertical).' + ext));
};
// A new name from the window: no folders, no characters Windows does not allow, not empty.
function cleanName(name) {
  const n = String(name || '')
    .trim()
    .replace(/\.(mp4|mkv|mov|flv|webm|ts)$/i, '');
  if (!n || n.length > 120 || /[\\/:*?"<>|\0]/.test(n) || /^\.+$/.test(n))
    throw Error('Choose a name without \\ / : * ? " < > |.');
  return n;
}

function create({ userData, shell, now = () => Date.now() }) {
  const file = path.join(userData, 'clips.json');
  let index = [];
  try {
    index = JSON.parse(fs.readFileSync(file, 'utf8')).clips || [];
  } catch {}
  let known = new Set(index.map(c => c.path));
  const save = () => {
    index = index.slice(0, 2000);
    known = new Set(index.map(c => c.path));
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ clips: index }));
    fs.renameSync(file + '.tmp', file);
  };
  // A clip UniversalCollab just saved.
  function add(clip) {
    if (typeof clip !== 'string' || !path.isAbsolute(clip) || !VIDEO.test(clip) || VERTICAL.test(clip))
      return;
    index = [{ path: clip, at: now() }, ...index.filter(c => c.path !== clip)];
    save();
  }
  let lastList = new Map(); // path -> entry, from the last list: what may be touched
  async function list(recordDir = '') {
    const entries = new Map();
    for (const c of index) entries.set(c.path, { path: c.path, at: c.at });
    // OBS replay clips in the recordings folder (also ones made before the library existed).
    if (recordDir)
      try {
        const names = await limit(fs.promises.readdir(recordDir), 6000, recordDir);
        for (const n of names)
          if (looksLikeClip(n)) {
            const p = path.join(recordDir, n);
            if (!entries.has(p)) entries.set(p, { path: p, at: 0 });
          }
      } catch {}
    const out = [];
    for (const e of entries.values()) {
      let st = null;
      try {
        st = await limit(fs.promises.stat(e.path), 4000, path.dirname(e.path));
      } catch {}
      if (!st) continue; // deleted or moved outside UniversalCollab
      let vertical = '';
      for (const v of verticalOf(e.path)) if (await exists(v, 2000)) vertical = v;
      out.push({
        path: e.path,
        name: path.basename(e.path),
        size: st.size,
        at: e.at || st.mtimeMs,
        vertical
      });
    }
    out.sort((a, b) => b.at - a.at);
    lastList = new Map(out.map(c => [c.path, c]));
    return out.slice(0, 500);
  }
  // Only clips (and their vertical copies) from the last list can be touched.
  function entry(p) {
    const e = lastList.get(p);
    if (!e) throw Error('That clip is not in the library. Press Refresh.');
    return e;
  }
  const isLibraryClip = p => lastList.has(p) || known.has(p);
  return {
    add,
    list,
    isLibraryClip,
    async open(p, vertical = false) {
      const e = entry(p);
      const target = vertical ? e.vertical : e.path;
      if (!target) throw Error('This clip has no vertical copy yet.');
      const failed = await shell.openPath(target);
      if (failed) throw Error(failed);
      return { opened: target };
    },
    show(p) {
      shell.showItemInFolder(entry(p).path);
      return { shown: true };
    },
    // Renames the clip, and its vertical copy to match.
    async rename(p, name) {
      const e = entry(p);
      const base = cleanName(name);
      const ext = path.extname(e.path);
      const to = path.join(path.dirname(e.path), base + ext);
      if (to === e.path) return { path: to };
      if (await exists(to, 3000)) throw Error('There is already a file called "' + base + ext + '".');
      await limit(fs.promises.rename(e.path, to), 8000, path.dirname(e.path));
      let vertical = '';
      if (e.vertical) {
        vertical = path.join(path.dirname(e.vertical), base + ' (vertical)' + path.extname(e.vertical));
        await limit(fs.promises.rename(e.vertical, vertical), 8000, path.dirname(e.vertical)).catch(
          () => (vertical = e.vertical)
        );
      }
      const i = index.findIndex(c => c.path === e.path);
      if (i >= 0) index[i] = { ...index[i], path: to };
      else index.unshift({ path: to, at: e.at });
      save();
      lastList.delete(e.path);
      lastList.set(to, { ...e, path: to, name: base + ext, vertical });
      return { path: to, vertical };
    },
    // To the Recycle Bin (it can be restored from there), with its vertical copy unless keepVertical.
    async remove(p, { keepVertical = false } = {}) {
      const e = entry(p);
      await limit(shell.trashItem(e.path), 15000, path.dirname(e.path));
      if (e.vertical && !keepVertical)
        await limit(shell.trashItem(e.vertical), 15000, path.dirname(e.vertical)).catch(() => {});
      index = index.filter(c => c.path !== e.path);
      save();
      lastList.delete(e.path);
      return { removed: true };
    }
  };
}

exports.create = create;
exports.cleanName = cleanName;
exports.looksLikeClip = looksLikeClip;
exports.start = ({ app, ipcMain, guard, shell, recordingsFolder }) => {
  const lib = create({ userData: app.getPath('userData'), shell });
  ipcMain.handle('clips-library', async (e, input = {}) => {
    guard(e);
    try {
      const p = typeof input.path === 'string' ? input.path : '';
      if (input.op === 'list') {
        let dir = '';
        try {
          dir = (await recordingsFolder()) || '';
        } catch {}
        return { ok: true, data: { clips: await lib.list(dir), folder: dir } };
      }
      if (input.op === 'open') return { ok: true, data: await lib.open(p, input.vertical === true) };
      if (input.op === 'show') return { ok: true, data: lib.show(p) };
      if (input.op === 'rename') return { ok: true, data: await lib.rename(p, input.name) };
      if (input.op === 'delete')
        return { ok: true, data: await lib.remove(p, { keepVertical: input.keepVertical === true }) };
      return { ok: false, error: 'Unknown request.' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  return lib;
};
