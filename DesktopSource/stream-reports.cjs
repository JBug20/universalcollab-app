'use strict';
// Post-stream reports (1.2.0), main side. stream-report.js makes the report when a relay broadcast ends; this saves
// it twice: as a text file ("Stream report 2026-10-17 19-02.txt") in the folder chosen in Tools → Stream reports, or
// next to the recordings when none is chosen, and in the app's data folder for Tools → Stream reports (the last 50).
const fs = require('node:fs'),
  path = require('node:path');

const KEEP = 50;
const ID = /^\d{8}T\d{6}$/;
const pad = n => String(n).padStart(2, '0');
function fileName(startedAt) {
  const d = new Date(startedAt);
  return `Stream report ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(
    d.getMinutes()
  )}.txt`;
}
function check(report, text) {
  if (!report || typeof report !== 'object' || !ID.test(report.id)) throw Error('Invalid report.');
  if (!Number.isFinite(report.startedAt) || !Number.isFinite(report.endedAt)) throw Error('Invalid report.');
  if (JSON.stringify(report).length > 500000 || typeof text !== 'string' || text.length > 200000)
    throw Error('The report is too large.');
}
exports.fileName = fileName;
exports.start = ({ app, ipcMain, guard, shell, recordingsFolder, chooseFolder }) => {
  const dir = path.join(app.getPath('userData'), 'stream-reports');
  // The folder chosen for the report files ('' = next to the recordings), kept in the app's data folder.
  const settingsFile = path.join(app.getPath('userData'), 'stream-reports-folder.json');
  const chosen = () => {
    try {
      const v = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).folder;
      return typeof v === 'string' && path.isAbsolute(v) ? v : '';
    } catch {
      return '';
    }
  };
  const choose = folder => {
    if (folder) fs.writeFileSync(settingsFile, JSON.stringify({ folder }));
    else fs.rmSync(settingsFile, { force: true });
  };
  const read = id => JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8'));
  const ids = () => {
    try {
      return fs
        .readdirSync(dir)
        .filter(f => /^\d{8}T\d{6}\.json$/.test(f))
        .map(f => f.slice(0, -5))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  };
  ipcMain.handle('stream-reports', async (e, input = {}) => {
    guard(e);
    try {
      if (input.op === 'save') {
        check(input.report, input.text);
        // The text file goes in the chosen folder; else where the recordings are (OBS's recordings folder); else
        // Videos/UniversalCollab. Never waits long on a drive (slow-drive.cjs).
        const { limit, exists } = require('./slow-drive.cjs');
        const fallback = path.join(app.getPath('videos'), 'UniversalCollab');
        let folder = chosen();
        if (folder && !(await exists(folder))) folder = '';
        if (!folder)
          try {
            folder = (await recordingsFolder()) || '';
          } catch {}
        if (!folder || !(await exists(folder))) folder = fallback;
        const body = input.text.replace(/\n/g, process.platform === 'win32' ? '\r\n' : '\n');
        const write = async where => {
          await limit(fs.promises.mkdir(where, { recursive: true }), 8000, where);
          const f = path.join(where, fileName(input.report.startedAt));
          await limit(fs.promises.writeFile(f, body), 8000, where);
          return f;
        };
        let file;
        try {
          file = await write(folder);
        } catch (err) {
          if (folder === fallback) throw err;
          file = await write(fallback);
        }
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, input.report.id + '.json'),
          JSON.stringify({ report: input.report, path: file })
        );
        for (const old of ids().slice(KEEP)) fs.rmSync(path.join(dir, old + '.json'), { force: true });
        return { ok: true, data: { file: path.basename(file), path: file } };
      }
      // Where report files are saved: { folder: the chosen one, or '' for next to the recordings }.
      if (input.op === 'folder') return { ok: true, data: { folder: chosen() } };
      if (input.op === 'choose-folder') {
        const picked = await chooseFolder(chosen() || (await recordingsFolder().catch(() => '')) || '');
        if (!picked) return { ok: true, data: { folder: chosen(), canceled: true } };
        if (!path.isAbsolute(picked)) throw Error('Choose a folder on this PC.');
        fs.mkdirSync(picked, { recursive: true });
        fs.accessSync(picked, fs.constants.W_OK);
        choose(picked);
        return { ok: true, data: { folder: picked } };
      }
      if (input.op === 'reset-folder') {
        choose('');
        return { ok: true, data: { folder: '' } };
      }
      if (input.op === 'list')
        return {
          ok: true,
          data: ids().flatMap(id => {
            try {
              const { report } = read(id);
              return [
                { id, title: report.title || '', startedAt: report.startedAt, endedAt: report.endedAt }
              ];
            } catch {
              return [];
            }
          })
        };
      if (!ID.test(String(input.id || ''))) throw Error('That report does not exist.');
      if (input.op === 'get') {
        const r = read(input.id);
        return { ok: true, data: { report: r.report, path: r.path, file: path.basename(r.path || '') } };
      }
      if (input.op === 'show') {
        const r = read(input.id);
        if (!r.path || !fs.existsSync(r.path)) throw Error('The report file has been moved or deleted.');
        shell.showItemInFolder(r.path);
        return { ok: true, data: {} };
      }
      return { ok: false, error: 'Unknown request.' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
};
