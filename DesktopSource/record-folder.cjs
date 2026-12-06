'use strict';
// Recordings folder (1.2.0): where OBS saves recordings and clips. Before OBS is told to use a folder, it is created
// if needed and checked to be a folder this user can write to, so recordings never fail later without a word.
// OBS always runs on this PC (the app connects to it on 127.0.0.1), so the check is done here.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');

async function check(dir, { timeout = 8000 } = {}) {
  const text = typeof dir === 'string' ? dir.trim() : '';
  if (!text) throw Error('Choose a folder for recordings.');
  if (text.length > 512 || /[\0<>"|?*]/.test(text.replace(/^[A-Za-z]:/, '')))
    throw Error('That is not a valid folder name.');
  if (!path.isAbsolute(text)) throw Error('Use a full folder path, for example D:\\Recordings.');
  const folder = path.resolve(text);
  // Asynchronous and limited in time (slow-drive.cjs): a drive that is not answering is said, not waited for.
  const { limit } = require('./slow-drive.cjs');
  try {
    await limit(
      (async () => {
        await fs.promises.mkdir(folder, { recursive: true });
        if (!(await fs.promises.stat(folder)).isDirectory()) throw Error('not a folder');
        const probe = path.join(folder, '.uc-write-test-' + crypto.randomBytes(4).toString('hex'));
        await fs.promises.writeFile(probe, '');
        await fs.promises.rm(probe, { force: true });
      })(),
      timeout,
      folder
    );
  } catch (e) {
    if (e.code === 'ETIMEDOUT') throw Error(e.message + ' Choose another folder.');
    throw Error(
      'Recordings cannot be saved in ' +
        folder +
        ' (' +
        (e.code === 'EACCES' || e.code === 'EPERM'
          ? 'no permission to write there'
          : e.code === 'ENOENT'
            ? 'the drive is not available'
            : e.code === 'EROFS'
              ? 'the drive is read-only'
              : e.message) +
        '). Choose another folder.'
    );
  }
  return folder;
}

// Read-only version for the readiness check: nothing is created or written. Asynchronous and limited to a few
// seconds, so a recordings drive that is not answering (asleep, failing, disconnected network drive) is reported
// instead of freezing UniversalCollab.
async function status(dir, { timeout = 4000 } = {}) {
  const folder = typeof dir === 'string' ? dir.trim() : '';
  if (!folder) return { ok: false, error: 'OBS has no recordings folder set.' };
  let timer;
  const slow = new Promise(resolve => {
    timer = setTimeout(
      () =>
        resolve({
          ok: false,
          folder,
          error:
            'The drive for ' +
            folder +
            ' is not answering. If it is a USB or network drive, check it is connected.'
        }),
      timeout
    );
  });
  const look = (async () => {
    try {
      if (!(await fs.promises.stat(folder)).isDirectory())
        return { ok: false, folder, error: folder + ' is not a folder.' };
    } catch {
      return { ok: false, folder, error: folder + ' does not exist (is the drive connected?).' };
    }
    try {
      await fs.promises.access(folder, fs.constants.W_OK);
    } catch {
      return { ok: false, folder, error: 'No permission to save recordings in ' + folder + '.' };
    }
    return { ok: true, folder };
  })();
  try {
    return await Promise.race([look, slow]);
  } finally {
    clearTimeout(timer);
  }
}

exports.check = check;
exports.status = status;
