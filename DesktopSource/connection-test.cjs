'use strict';
// Connection test (1.2.0), app side: how fast this PC can upload, measured by sending test data (random bytes, never
// anything of yours) to Cloudflare's public speed test (speed.cloudflare.com) for a few seconds over several
// connections at once, as a browser speed test does. connection-test.js turns the result into a bitrate.
const crypto = require('node:crypto');

const URL_UP = 'https://speed.cloudflare.com/__up';

async function uploadTest({
  seconds = 8,
  streams = 4,
  chunkBytes = 2 * 1024 * 1024,
  fetch = globalThis.fetch,
  url = URL_UP,
  now = () => Date.now()
} = {}) {
  const chunk = crypto.randomBytes(chunkBytes); // random: cannot be compressed on the way
  const start = now();
  const until = start + seconds * 1000;
  const abort = new AbortController();
  const guard = setTimeout(() => abort.abort(), seconds * 1000 + 15000);
  let bytes = 0,
    errors = 0,
    lastError = '';
  async function worker() {
    while (now() < until) {
      try {
        const r = await fetch(url, {
          method: 'POST',
          body: chunk,
          headers: { 'content-type': 'application/octet-stream', 'user-agent': 'UniversalCollab' },
          signal: abort.signal
        });
        // The upload counts once the server has had all of it.
        await r.arrayBuffer?.().catch?.(() => {});
        if (r.ok) bytes += chunkBytes;
        else {
          errors++;
          lastError = 'the speed test answered ' + r.status;
        }
      } catch (e) {
        errors++;
        lastError = e?.message || 'no connection';
        if (abort.signal.aborted) break;
        await new Promise(res => setTimeout(res, 300));
      }
      if (errors > 8) break;
    }
  }
  try {
    await Promise.all(Array.from({ length: streams }, worker));
  } finally {
    clearTimeout(guard);
  }
  const elapsed = Math.max(0.001, (now() - start) / 1000);
  if (!bytes)
    throw Error(
      'The upload test could not reach the speed test service (' +
        (lastError || 'no answer') +
        '). Check your internet connection.'
    );
  return {
    mbps: Math.round(((bytes * 8) / elapsed / 1e6) * 10) / 10,
    bytes,
    seconds: Math.round(elapsed * 10) / 10
  };
}

exports.uploadTest = uploadTest;
exports.URL_UP = URL_UP;
exports.start = ({ ipcMain, guard }) => {
  let running = null;
  ipcMain.handle('connection-test', async (e, input = {}) => {
    guard(e);
    try {
      if (input.op === 'upload') {
        running ||= uploadTest().finally(() => (running = null));
        return { ok: true, data: await running };
      }
      return { ok: false, error: 'Unknown request.' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
};
