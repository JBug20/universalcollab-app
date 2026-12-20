// Builds the "UniversalCollab Private Preview (with OBS Studio)" Windows installer from this repo's app code.
//   node build/build-with-obs.mjs --base <folder> --out <folder outside this repo> [--public-key <base64>]
//     [--source-record <zip or folder>] [--aitum-vertical <zip or folder>]
// --base is the Windows app from an earlier "with OBS" release, provided privately (StreamRelay.exe and the
// Electron runtime, obs-studio, and resources/app). Never download a different Electron or OBS instead.
// The new installer gets: the base's runtime and OBS, this repo's DesktopSource as resources/app, and the base's
// private build files (release-oauth.json with the real client IDs, the relay release, CollabAssistEngine.exe).
// --public-key is the app update key from build/update-keys.mjs; without it the build reuses the base's key, and
// with neither the app can only say that updates exist. --source-record adds the Source Record OBS plugin (exeldro,
// GPL-2.0) to the included OBS, for Settings → OBS → Recording scene: give it the official Windows x64 download
// (zip, or that zip unpacked), never a self-built copy. --aitum-vertical adds Aitum Vertical (Aitum, GPL-2.0) the same
// way, for Settings → OBS → Vertical recording (or --aitum-installer with its official installer, run as an optional
// setup step). --localvocal adds LocalVocal (Locaal, GPL-2.0) with its libraries, for Tools → Live captions: its
// generic Windows x64 zip. Needs NSIS (makensis). The installer is handed over as a
// file: never commit or upload it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { appFiles } from './make-app-update.mjs';
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const arg = name => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const base = arg('base') && path.resolve(arg('base')),
  out = arg('out') && path.resolve(arg('out'));
const fail = text => {
  console.error(text);
  process.exit(1);
};
if (!base || !out || out === repo || out.startsWith(repo + path.sep))
  fail(
    'Usage: node build/build-with-obs.mjs --base <earlier with-OBS app folder> --out <folder outside this repo> [--public-key <base64>] [--source-record <zip or folder>] [--aitum-vertical <zip or folder> | --aitum-installer <exe>] [--localvocal <zip or folder>] [--no-relay]'
  );
for (const f of ['StreamRelay.exe', 'obs-studio/bin/64bit/obs64.exe', 'resources/app/package.json'])
  if (!fs.existsSync(path.join(base, f))) fail('The base folder is missing ' + f + '.');

const version = JSON.parse(fs.readFileSync(path.join(repo, 'DesktopSource/package.json'), 'utf8')).version;
const m = /^(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?$/.exec(version);
if (!m) fail('Unexpected version ' + version);
const obsVersion = (() => {
  try {
    return fs.readFileSync(path.join(base, 'obs-studio/OBS-VERSION.txt'), 'utf8').trim().split(/\s+/).pop();
  } catch {
    return '';
  }
})();

const stage = path.join(out, 'stage');
fs.rmSync(stage, { recursive: true, force: true });
// Hard links where possible: the runtime and OBS are large and unchanged.
const link = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.linkSync(from, to);
  } catch {
    fs.copyFileSync(from, to);
  }
};
const walk = (dir, rel = '') =>
  fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(d => {
    const name = rel ? rel + '/' + d.name : d.name;
    return d.isDirectory() ? walk(dir, name) : d.isFile() ? [name] : [];
  });
const runtime = walk(base).filter(
  f =>
    !f.startsWith('resources/app/') &&
    !f.startsWith('resources/app-previous/') &&
    !f.startsWith('obs-studio/config/') &&
    f !== 'obs-studio/portable_mode.txt' &&
    !['Uninstall.exe', 'installed-files.txt'].includes(f)
);
for (const f of runtime) link(path.join(base, f), path.join(stage, f));
// OBS plugins for the included OBS (optional): an unmodified copy of each plugin's official Windows x64 release zip
// (or its unpacked folder), with a licence note added to OBS-STUDIO-NOTICE.txt.
function addPlugin({ from, id, title, use, licence, sourceUrl, page, libraries = false }) {
  let dir = from;
  if (fs.statSync(from).isFile()) {
    dir = path.join(out, id + '-unpacked');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    // unzip on Linux; Windows 10 and newer have tar, which also reads zip files.
    let r = spawnSync('unzip', ['-q', '-o', from, '-d', dir], { stdio: 'inherit' });
    if (r.error || r.status !== 0) r = spawnSync('tar', ['-xf', from, '-C', dir], { stdio: 'inherit' });
    if (r.error || r.status !== 0) fail('Could not unpack ' + from + '.');
  }
  // The download has obs-plugins/64bit/<id>.dll and data/obs-plugins/<id>, sometimes inside a top folder.
  const rel = 'obs-plugins/64bit/' + id + '.dll';
  const dll = walk(dir).find(f => f.toLowerCase().endsWith(rel) && (f.length === rel.length || f[f.length - rel.length - 1] === '/'));
  if (!dll) fail('No ' + rel + ' in ' + from + '. Use the Windows x64 zip of ' + title + ' (' + page + ').');
  const root = path.join(dir, dll.slice(0, -rel.length));
  // A 64-bit Windows DLL (PE, machine x64).
  const pe = fs.readFileSync(path.join(root, rel));
  const at = pe.readUInt32LE(0x3c);
  if (pe.toString('latin1', 0, 2) !== 'MZ' || pe.toString('latin1', at, at + 4) !== 'PE\0\0' || pe.readUInt16LE(at + 4) !== 0x8664)
    fail(id + '.dll is not a 64-bit Windows plugin.');
  const name = new RegExp('^' + id.replace(/[-.]/g, '\\$&') + '\\.(dll|pdb)$', 'i');
  // libraries: the plugin brings its own DLLs next to it (LocalVocal: whisper, ggml, onnxruntime…); all of them,
  // without debug symbols (.pdb).
  const files = [
    ...walk(path.join(root, 'obs-plugins/64bit'))
      .filter(f => (libraries ? !f.includes('/') && !/\.pdb$/i.test(f) : name.test(f)))
      .map(f => 'obs-plugins/64bit/' + f),
    ...(fs.existsSync(path.join(root, 'data/obs-plugins', id))
      ? walk(path.join(root, 'data/obs-plugins', id)).map(f => 'data/obs-plugins/' + id + '/' + f)
      : [])
  ];
  for (const f of files) {
    fs.rmSync(path.join(stage, 'obs-studio', f), { force: true });
    fs.mkdirSync(path.dirname(path.join(stage, 'obs-studio', f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(stage, 'obs-studio', f));
  }
  // Its licence notice (the staged notice may be a hard link to the base's, so it is replaced, not edited).
  const notice = path.join(stage, 'OBS-STUDIO-NOTICE.txt');
  const text = fs.existsSync(notice) ? fs.readFileSync(notice, 'utf8') : '';
  fs.rmSync(notice, { force: true });
  fs.writeFileSync(
    notice,
    text.trimEnd() +
      `\r\n\r\nThe included OBS also has the ${title} plugin (obs-studio\\obs-plugins\\64bit\\${id}.dll),\r\n` +
      `an unmodified copy of its official Windows release, used for ${use}.\r\n` +
      `${title} is free software licensed under ${licence}.\r\n` +
      'Licence text: obs-studio/data/obs-studio/license/gplv2.txt\r\n' +
      `Source code: ${sourceUrl}\r\n`
  );
  return files.length;
}
const sourceRecord = arg('source-record') && path.resolve(arg('source-record'));
const sourceRecordFiles = sourceRecord
  ? addPlugin({
      from: sourceRecord,
      id: 'source-record',
      title: 'Source Record (by Exeldro)',
      use: 'Settings > OBS > Recording scene',
      licence: 'the GNU General Public License, version 2',
      sourceUrl: 'https://github.com/exeldro/obs-source-record',
      page: 'https://obsproject.com/forum/resources/source-record.1285/'
    })
  : 0;
// Aitum Vertical (obs-vertical-canvas): the 9:16 canvas for Settings > OBS > Vertical recording.
const aitumVertical = arg('aitum-vertical') && path.resolve(arg('aitum-vertical'));
const aitumVerticalFiles = aitumVertical
  ? addPlugin({
      from: aitumVertical,
      id: 'vertical-canvas',
      title: 'Aitum Vertical (by Aitum)',
      use: 'Settings > OBS > Vertical recording',
      licence: 'the GNU General Public License, version 2',
      sourceUrl: 'https://github.com/Aitum/obs-vertical-canvas',
      page: 'https://obsproject.com/forum/resources/aitum-vertical.1715/'
    })
  : 0;
// LocalVocal (obs-localvocal): live captions on this PC, for Tools > Live captions. Its generic Windows x64 zip
// (works on any PC; the nvidia and amd builds are larger), with its own libraries.
const localVocal = arg('localvocal') && path.resolve(arg('localvocal'));
const localVocalFiles = localVocal
  ? addPlugin({
      from: localVocal,
      id: 'obs-localvocal',
      title: 'LocalVocal (by Locaal)',
      use: 'Tools > Live captions',
      licence: 'the GNU General Public License, version 2',
      sourceUrl: 'https://github.com/locaal-ai/obs-localvocal',
      page: 'https://github.com/locaal-ai/obs-localvocal/releases',
      libraries: true
    })
  : 0;
// --aitum-installer: Aitum's own Windows installer (official .exe), when only that is to hand. The setup offers it as
// an optional step and runs it for the included OBS (Inno Setup /DIR=<install folder>\obs-studio). Not copied into
// the install folder.
const aitumInstaller = arg('aitum-installer') && path.resolve(arg('aitum-installer'));
if (aitumInstaller) {
  if (aitumVertical) fail('Give --aitum-vertical or --aitum-installer, not both.');
  const head = Buffer.alloc(2);
  const fd = fs.openSync(aitumInstaller, 'r');
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  if (head.toString('latin1') !== 'MZ' || !/inno setup/i.test(fs.readFileSync(aitumInstaller).toString('latin1')))
    fail('--aitum-installer must be the official Aitum Vertical Windows installer (.exe).');
  fs.appendFileSync(
    path.join(stage, 'OBS-STUDIO-NOTICE.txt'),
    '\r\n\r\nAitum Vertical (by Aitum) can be installed by this setup from its official installer, for Settings > OBS > ' +
      'Vertical recording. It is licensed under the GNU General Public License, version 2. ' +
      'Source code: https://github.com/Aitum/obs-vertical-canvas\r\n'
  );
}
const app = path.join(stage, 'resources/app'),
  source = path.join(repo, 'DesktopSource');
for (const f of appFiles(source)) link(path.join(source, f), path.join(app, f));
// Private build files from the base release.
const baseApp = path.join(base, 'resources/app');
// --no-relay: leave the relay release out (the relay is then only handed over as its own update zip).
const noRelay = process.argv.includes('--no-relay');
const privateFiles = walk(baseApp).filter(
  f => f === 'release-oauth.json' || (!noRelay && f.startsWith('relay-release/')) || /\.exe$/i.test(f)
);
for (const f of privateFiles) {
  fs.rmSync(path.join(app, f), { force: true });
  link(path.join(baseApp, f), path.join(app, f));
}
const update = JSON.parse(fs.readFileSync(path.join(source, 'release-update.json'), 'utf8'));
let baseKey = '';
try {
  baseKey = JSON.parse(fs.readFileSync(path.join(baseApp, 'release-update.json'), 'utf8')).publicKey || '';
} catch {}
update.publicKey = arg('public-key') || baseKey;
fs.rmSync(path.join(app, 'release-update.json'), { force: true });
fs.writeFileSync(path.join(app, 'release-update.json'), JSON.stringify(update) + '\n');
if (!JSON.parse(fs.readFileSync(path.join(app, 'release-oauth.json'), 'utf8')).twitch?.clientId)
  console.warn('Warning: release-oauth.json has no Twitch client ID; Twitch sign-in will not work in this build.');

// Uninstall list: every installed file, then folders deepest first (RMDir only removes empty ones).
const files = walk(stage);
const dirs = [...new Set(files.flatMap(f => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))]
  .sort((a, b) => b.split('/').length - a.split('/').length);
const win = f => f.replace(/\//g, '\\');
const list = path.join(out, 'uninstall-list.nsh');
fs.writeFileSync(
  list,
  '﻿' +
    files.map(f => `  Delete "$INSTDIR\\${win(f)}"`).join('\r\n') +
    '\r\n' +
    dirs.map(d => `  RMDir "$INSTDIR\\${win(d)}"`).join('\r\n') +
    '\r\n'
);
const outFile = path.join(out, `UniversalCollab-Private-Setup-${version}-with-OBS.exe`);
const r = spawnSync(
  process.env.MAKENSIS || 'makensis',
  [
    '-V2',
    `-DSTAGE=${stage}`,
    `-DVERSION=${version}`,
    `-DVIVERSION=${m[1]}.${m[2]}.${m[3]}.${m[4] || 0}`,
    `-DOUTFILE=${outFile}`,
    `-DOBSVERSION=${obsVersion || 'Studio'}`,
    `-DUNINSTALL_LIST=${list}`,
    ...(aitumInstaller ? [`-DAITUM_INSTALLER=${aitumInstaller}`] : []),
    path.join(repo, 'build/installer-with-obs.nsi')
  ],
  { stdio: 'inherit' }
);
if (r.status !== 0) fail('makensis failed.');
console.log(`Built ${outFile}`);
console.log(`App ${version}, ${files.length} files, update key ${update.publicKey ? 'set' : 'NOT set (updates are notify-only)'}.`);
console.log(sourceRecord ? `Source Record added to the included OBS (${sourceRecordFiles} files).` : 'Source Record not included (no --source-record).');
console.log(aitumVertical ? `Aitum Vertical added to the included OBS (${aitumVerticalFiles} files).` : aitumInstaller ? 'Aitum Vertical offered as an optional setup step (its installer).' : 'Aitum Vertical not included (no --aitum-vertical).');
console.log(localVocal ? `LocalVocal added to the included OBS (${localVocalFiles} files).` : 'LocalVocal not included (no --localvocal).');
