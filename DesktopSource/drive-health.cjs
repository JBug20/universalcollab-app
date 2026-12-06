'use strict';
// Recordings drive health (1.2.0): asks Windows about the disk the recordings folder is on (Get-Disk,
// Get-PhysicalDisk, Get-StorageReliabilityCounter) and turns that into a warning for the readiness check and a
// notice when OBS connects. A failing drive (e.g. reallocated sectors) makes recordings stall and OBS and
// UniversalCollab freeze, so it is said before going live or recording.
// Windows reports less than tools like CrystalDiskInfo: "Healthy" here does not prove the drive is fine, but a
// warning from Windows is always worth acting on. Checked at most every 10 minutes per drive, in the background,
// never longer than 20 seconds.
const path = require('node:path'),
  { execFile } = require('node:child_process');

// PowerShell for one drive letter; prints one line of JSON.
function script(letter) {
  const L = String(letter || '').toUpperCase();
  if (!/^[A-Z]$/.test(L)) throw Error('Not a drive letter.');
  return [
    "$ErrorActionPreference = 'Stop'",
    `$p = Get-Partition -DriveLetter ${L}`,
    '$d = Get-Disk -Number $p.DiskNumber',
    '$pd = Get-PhysicalDisk | Where-Object { $_.DeviceId -eq [string]$d.Number } | Select-Object -First 1',
    '$rc = $null; if ($pd) { try { $rc = $pd | Get-StorageReliabilityCounter } catch {} }',
    '[pscustomobject]@{ model = [string]$d.FriendlyName; bus = [string]$d.BusType; health = [string]$d.HealthStatus;',
    "  status = (@($d.OperationalStatus) -join ','); physical = [string]$pd.HealthStatus;",
    "  physicalStatus = (@($pd.OperationalStatus) -join ','); media = [string]$pd.MediaType;",
    '  readErrors = $rc.ReadErrorsUncorrected; writeErrors = $rc.WriteErrorsUncorrected; wear = $rc.Wear;',
    '  temperature = $rc.Temperature } | ConvertTo-Json -Compress'
  ].join('\n');
}

const num = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
function parse(out) {
  const line = String(out || '')
    .trim()
    .split(/\r?\n/)
    .pop();
  const j = JSON.parse(line);
  return {
    model: String(j.model || '').slice(0, 80),
    bus: String(j.bus || ''),
    health: String(j.health || ''),
    status: String(j.status || ''),
    physical: String(j.physical || ''),
    physicalStatus: String(j.physicalStatus || ''),
    media: String(j.media || ''),
    readErrors: num(j.readErrors),
    writeErrors: num(j.writeErrors),
    wear: num(j.wear),
    temperature: num(j.temperature)
  };
}

// { level: 'ok' | 'warn' | 'bad' | 'unknown', text }
function evaluate(info, drive = '') {
  if (!info) return { level: 'unknown', text: '' };
  const name = (drive ? drive + ' ' : '') + (info.model ? '(' + info.model + ')' : '');
  const all = [info.health, info.status, info.physical, info.physicalStatus].join(' ');
  const backUp = ' Back up your recordings from it and record to another drive (Tools → Recordings folder).';
  if (/Unhealthy|Failed|Predictive Failure|Lost Communication/i.test(all))
    return {
      level: 'bad',
      text:
        `Windows reports the recordings drive ${name} is failing (${all.trim().replace(/\s+/g, ' ')}).` +
        backUp
    };
  if (/Warning|Degraded|Stressed|Abnormal/i.test(all))
    return {
      level: 'warn',
      text:
        `Windows reports a problem with the recordings drive ${name} (${all.trim().replace(/\s+/g, ' ')}).` +
        backUp
    };
  const errors = (info.readErrors || 0) + (info.writeErrors || 0);
  if (errors > 0)
    return {
      level: 'warn',
      text:
        `The recordings drive ${name} has had ${errors} read or write error${errors === 1 ? '' : 's'} it could not correct.` +
        backUp
    };
  if (info.wear !== null && info.wear >= 90)
    return {
      level: 'warn',
      text: `The recordings drive ${name} is ${info.wear}% worn out. Plan to replace it soon.`
    };
  return { level: 'ok', text: `The recordings drive ${name} reports no problems.` };
}

function create({ platform = process.platform, run = null, ttl = 10 * 60000, timeout = 20000 } = {}) {
  const cache = new Map(); // letter -> { at, result }
  const waiting = new Map(); // letter -> promise
  const exec =
    run ||
    (s =>
      new Promise((resolve, reject) =>
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', s],
          { windowsHide: true, timeout },
          (e, out) => (e ? reject(e) : resolve(out))
        )
      ));
  // folder → { drive, level, text, info }
  return async function check(folder) {
    if (platform !== 'win32') return { drive: '', level: 'unknown', text: '' };
    const m = /^([A-Za-z]):/.exec(path.win32.resolve(String(folder || '')));
    if (!m) return { drive: '', level: 'unknown', text: '' }; // network folders (\\server\share) have no drive health
    const letter = m[1].toUpperCase();
    const hit = cache.get(letter);
    if (hit && Date.now() - hit.at < ttl) return hit.result;
    if (waiting.has(letter)) return waiting.get(letter);
    const job = (async () => {
      let result;
      try {
        const info = parse(await exec(script(letter)));
        result = { drive: letter + ':', info, ...evaluate(info, letter + ':') };
      } catch {
        result = { drive: letter + ':', level: 'unknown', text: '' };
      }
      cache.set(letter, { at: Date.now(), result });
      return result;
    })().finally(() => waiting.delete(letter));
    waiting.set(letter, job);
    return job;
  };
}

module.exports = { script, parse, evaluate, create };
