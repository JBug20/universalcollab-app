'use strict';
const http = require('node:http'),
  https = require('node:https'),
  crypto = require('node:crypto');
exports.start = ({ app, ipcMain, guard }) => {
  // Each video has its own one-time local link: 'main' (your own relay output, preview.mp4) and one per
  // collaborator's POV feed before going live (pov-preview.mp4?user=…), per place it is shown ('pov:<slot>:<user>':
  // the Collaborators' POV window, or their box in the layout).
  const targets = { main: null },
    active = { main: null };
  let server;
  const stop = (kind = 'main') => {
    targets[kind] = null;
    active[kind]?.destroy();
    active[kind] = null;
    if (kind !== 'main') {
      delete targets[kind];
      delete active[kind];
    }
  };
  const MAX_POV = 8;
  const ready = new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      const kind = Object.keys(targets).find(k => targets[k] && req.url === '/' + targets[k].key);
      const t = kind && targets[kind];
      if (!t || req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + server.address().port) {
        res.writeHead(404).end();
        return;
      }
      active[kind]?.destroy();
      const upstream = (t.url.protocol === 'https:' ? https : http).request(
        t.url,
        { headers: { Authorization: 'Bearer ' + t.token, Origin: t.url.origin } },
        response => {
          if (
            response.statusCode !== 200 ||
            !String(response.headers['content-type']).startsWith('video/mp4')
          ) {
            response.resume();
            res.writeHead(502).end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
          response.pipe(res);
          response.on('error', () => res.destroy());
          response.on('close', () => res.destroy());
        }
      );
      active[kind] = upstream;
      upstream.setTimeout(20000, () => upstream.destroy());
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      upstream.end();
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  ipcMain.handle('relay-video', async (e, input) => {
    guard(e);
    const pov = input?.op === 'pov-start' || input?.op === 'pov-stop';
    const slot = /^[a-z]{1,12}$/.test(input?.slot || '') ? input.slot : 'window';
    const kind = pov ? 'pov:' + slot + ':' + (input?.user || '') : 'main';
    if (input?.op === 'pov-stop' && !input.user) {
      // Every POV video in that place (or everywhere with slot 'all').
      for (const k of Object.keys(targets))
        if (k.startsWith(input.slot === 'all' ? 'pov:' : 'pov:' + slot + ':')) stop(k);
      return { ok: true };
    }
    if (input?.op === 'stop' || input?.op === 'pov-stop') {
      stop(kind);
      return { ok: true };
    }
    try {
      const u = new URL(input.address);
      if (
        !['http:', 'https:'].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.pathname !== '/' ||
        u.search ||
        u.hash ||
        !/^[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{24,64}$/.test(input.token) ||
        (pov && !/^[A-Za-z0-9_-]{1,32}$/.test(input.user || ''))
      )
        throw Error();
      await ready;
      stop(kind);
      if (pov && Object.keys(targets).filter(k => k.startsWith('pov:')).length >= MAX_POV) throw Error();
      targets[kind] = {
        url: new URL(
          pov
            ? '/api/v3/pov-preview.mp4?user=' + input.user + (input.feed === 'any' ? '&feed=any' : '')
            : '/api/v3/preview.mp4',
          u
        ),
        token: input.token,
        key: crypto.randomBytes(32).toString('hex')
      };
      return { ok: true, url: 'http://127.0.0.1:' + server.address().port + '/' + targets[kind].key };
    } catch {
      return { ok: false, error: 'Video preview could not start.' };
    }
  });
  app.on('before-quit', () => {
    for (const k of Object.keys(targets)) stop(k);
    server?.close();
  });
};
