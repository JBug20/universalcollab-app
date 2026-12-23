'use strict';
// Caption transcript for recording-scene recordings (1.2.0). LocalVocal writes its own transcript only while OBS's
// own recording runs, so a recording made with the recording scene (Source Record) got none. While the recording
// scene records and "Save a transcript" is ticked (Tools → Live captions), UniversalCollab writes the .srt itself
// from the captions on screen: each time the caption text changes, the text shown until then becomes one subtitle,
// timed from the start of the recording. When the recording stops, the file is named like the recording
// ("2026-12-19 20-15-03 Recording scene.srt" next to the .mkv), so video players show it as subtitles.
const fs = require('node:fs'),
  path = require('node:path');

const MAX_CUE_MS = 8000; // words left on screen longer than this end there, so old lines do not hang in players
const MIN_CUE_MS = 150; // text that flickered past is left out
const pad = (n, w = 2) => String(n).padStart(w, '0');
function stamp(ms) {
  const t = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(t / 3600000))}:${pad(Math.floor(t / 60000) % 60)}:${pad(Math.floor(t / 1000) % 60)},${pad(t % 1000, 3)}`;
}
// The file name Source Record gives a recording started at `at` (obs-controls.cjs: '%CCYY-%MM-%DD %hh-%mm-%ss
// Recording scene'), without its extension.
function baseName(at) {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())} Recording scene`;
}
// The recording-scene video in `dir` that started closest to `since` (within 15 s): its name without extension.
const VIDEO =
  /^(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d) (?:.+ )?Recording scene\.(mkv|mp4|mov|flv|ts|m4v|webm|hybrid_mp4|hybrid_mov)$/i;
function matchRecording(dir, since) {
  let best = null;
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return '';
  }
  for (const name of names) {
    const m = VIDEO.exec(name);
    if (!m) continue;
    const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    const off = Math.abs(t - since);
    if (off <= 15000 && (!best || off < best.off)) best = { off, base: name.slice(0, name.lastIndexOf('.')) };
  }
  return best ? best.base : '';
}

class Transcript {
  // read(): the caption text now. dir: where the recording is saved. since: when it started (ms).
  constructor({ read, dir, since, now = Date.now, every = 300 }) {
    Object.assign(this, { read, dir, since, now, every });
    this.file = path.join(dir, baseName(since) + '.srt');
    this.text = '';
    this.cue = null;
    this.count = 0;
    this.busy = null;
    this.eol = process.platform === 'win32' ? '\r\n' : '\n';
  }
  start() {
    this.timer = setInterval(() => void this.tick(), this.every);
    this.timer.unref?.();
    return this;
  }
  async tick() {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      try {
        const text = await this.read();
        if (typeof text === 'string') this.see(text, this.now());
      } catch {
        /* OBS busy or gone for a moment: the text on screen is taken as unchanged */
      } finally {
        this.busy = null;
      }
    })();
    return this.busy;
  }
  // The caption text at time `at`.
  see(raw, at) {
    const text = String(raw || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .join('\n');
    if (text === this.text) {
      if (this.cue && at - this.cue.start >= MAX_CUE_MS) this.close(at);
      return;
    }
    this.close(at);
    this.text = text;
    if (text) this.cue = { start: at, text };
  }
  close(at) {
    const c = this.cue;
    this.cue = null;
    if (!c) return;
    const end = Math.min(at, c.start + MAX_CUE_MS);
    if (end - c.start < MIN_CUE_MS) return;
    const n = ++this.count;
    const eol = this.eol;
    try {
      fs.appendFileSync(
        this.file,
        `${n}${eol}${stamp(c.start - this.since)} --> ${stamp(end - this.since)}${eol}${c.text.split('\n').join(eol)}${eol}${eol}`
      );
    } catch {
      this.count--;
    }
  }
  // Stopped: the last words are written and the file is named like the recording. { file, cues } (file '' when
  // nothing was said, and no file is left behind).
  async stop() {
    clearInterval(this.timer);
    if (this.busy) await this.busy;
    this.close(this.now());
    if (!this.count) {
      fs.rmSync(this.file, { force: true });
      return { file: '', cues: 0 };
    }
    let file = this.file;
    const base = matchRecording(this.dir, this.since);
    const wanted = base && path.join(this.dir, base + '.srt');
    if (wanted && wanted !== file && !fs.existsSync(wanted))
      try {
        fs.renameSync(file, wanted);
        file = wanted;
      } catch {}
    return { file, cues: this.count };
  }
}

module.exports = { Transcript, stamp, baseName, matchRecording, MAX_CUE_MS };
