// Builds the "UniversalCollab POV" Windows installer: a small app that only sends your POV to a UniversalCollab relay.
//   node build/build-pov.mjs --base <folder> --out <folder outside this repo>
// --base is the Windows app from an earlier "with OBS" release, provided privately (the same as build-with-obs.mjs);
// only its Electron runtime is used: no OBS (the POV app uses your own OBS), no UniversalCollab app, no private build
// files. The app is PovApp/ plus the UniversalCollab modules it shares (obs-link, obs-controls and what they need,
// relay-video), copied into shared/. Needs NSIS (makensis). Hand the installer over as a file: never commit or
// upload it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const arg = name => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const fail = text => {
  console.error(text);
  process.exit(1);
};
const base = arg('base') && path.resolve(arg('base')),
  out = arg('out') && path.resolve(arg('out'));
if (!base || !out || out === repo || out.startsWith(repo + path.sep))
  fail('Usage: node build/build-pov.mjs --base <earlier with-OBS app folder> --out <folder outside this repo>');
for (const f of ['StreamRelay.exe', 'resources.pak', 'version'])
  if (!fs.existsSync(path.join(base, f))) fail('The base folder is missing ' + f + '.');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'PovApp/package.json'), 'utf8'));
const m = /^(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?$/.exec(pkg.version);
if (!m) fail('Unexpected version ' + pkg.version);

const stage = path.join(out, 'pov-stage');
fs.rmSync(stage, { recursive: true, force: true });
const copy = (from, to) => {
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

// The Electron runtime only: not OBS, the UniversalCollab app, its uninstaller or its notes.
const SKIP = /^(obs-studio\/|resources\/app\/|resources\/app-previous\/|\$PLUGINSDIR\/|Uninstall\.exe$|installed-files\.txt$|[A-Z-]+[-.0-9]*\.(md|txt)$)/;
for (const f of walk(base))
  if (!SKIP.test(f) || f === 'LICENSE')
    copy(path.join(base, f), path.join(stage, f === 'StreamRelay.exe' ? 'UniversalCollab POV.exe' : f));
fs.rmSync(path.join(stage, 'StreamRelay.exe'), { force: true });

// The app, and the UniversalCollab modules it needs (followed through their require('./…') calls).
const app = path.join(stage, 'resources/app');
for (const f of walk(path.join(repo, 'PovApp'))) copy(path.join(repo, 'PovApp', f), path.join(app, f));
const src = path.join(repo, 'DesktopSource');
const need = new Set(['obs-link.cjs', 'obs-controls.cjs', 'relay-video.cjs']);
for (const f of walk(src, 'vendor/ws')) need.add(f);
const queue = [...need];
while (queue.length) {
  const f = queue.shift();
  if (!/\.c?js$/.test(f)) continue;
  for (const [, r] of fs.readFileSync(path.join(src, f), 'utf8').matchAll(/require\('(\.\/[^']+)'\)/g)) {
    let dep = path.posix.normalize(path.posix.join(path.posix.dirname(f), r));
    if (fs.existsSync(path.join(src, dep)) && fs.statSync(path.join(src, dep)).isDirectory()) dep += '/index.js';
    else if (!fs.existsSync(path.join(src, dep)) && fs.existsSync(path.join(src, dep + '.js'))) dep += '.js';
    if (!need.has(dep) && fs.existsSync(path.join(src, dep))) {
      need.add(dep);
      queue.push(dep);
    }
  }
}
for (const f of need) copy(path.join(src, f), path.join(app, 'shared', f));

const outFile = path.join(out, `UniversalCollab-POV-Setup-${pkg.version}.exe`);
const r = spawnSync(
  process.env.MAKENSIS || 'makensis',
  [
    '-V2',
    `-DSTAGE=${stage}`,
    `-DVERSION=${pkg.version}`,
    `-DVIVERSION=${m[1]}.${m[2]}.${m[3]}.${m[4] || 0}`,
    `-DOUTFILE=${outFile}`,
    path.join(repo, 'build/installer-pov.nsi')
  ],
  { stdio: 'inherit' }
);
if (r.error || r.status !== 0) fail('makensis failed.');
console.log(`UniversalCollab POV ${pkg.version}: ${outFile} (${need.size} shared files)`);
