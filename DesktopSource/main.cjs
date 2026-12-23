const {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  safeStorage,
  session,
  shell,
  dialog,
  globalShortcut,
  protocol
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
// Preserve legacy credentials and Chromium localStorage during the rename.
app.setPath('userData', path.join(app.getPath('appData'), 'Stream Relay'));
app.setName('UniversalCollab');
// Vertical clips (vertical-clips.cjs) read clips over a private address; it must be declared before the app is ready.
require('./vertical-clips.cjs').registerScheme(protocol);
// Automatic settings backups (settings-backup.cjs); a restore asked for last time is done now, before settings load.
const settingsBackups = require('./settings-backup.cjs').create(app.getPath('userData'));
let restoredBackup = null;
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  try {
    restoredBackup = settingsBackups.applyPendingRestore();
  } catch {}
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      win.restore();
      win.show();
      win.focus();
    } else if (win) {
      // Opened again while this copy is still closing (e.g. waiting for OBS to close): start again once it has.
      relaunchAfterQuit = true;
    }
  });
}
let relaunchAfterQuit = false;
const localProfiles = require('./local-profile.cjs').createLocalProfileStore(app.getPath('userData'));

const servers = require('./server-store.cjs').createServerStore(
  app.getPath('userData'),
  safeStorage,
  process.platform
);
const relayOwner = require('./relay-owner.cjs'),
  ownerLabel = relayOwner.label;
let ownerKeys = null;
const home = path.join(__dirname, 'portal.html');
let win, platforms, studio;
let clipsLibrary = null; // clips-library.cjs
let obs,
  bundledOBS = null,
  ownOBS = null,
  appUpdate = null,
  obsControls,
  obsPrevious,
  obsCredentials,
  obsQueue = Promise.resolve();
let studioQueue = Promise.resolve(),
  studioBusy = false,
  backupBusy = false,
  layoutMedia = null;
const { PlatformService, PlatformError } = require('./platforms/service.cjs');
const { StudioService } = require('./platforms/studio.cjs');
const { createVault } = require('./platforms/vault.cjs');
const valid = e => e.sender === win?.webContents && e.senderFrame?.url === pathToFileURL(home).href;
const guard = e => {
  if (!valid(e)) throw Error('Request rejected.');
};
const profilePath = () => path.join(app.getPath('userData'), 'profile.bin');
const parseAddress = v => {
  const u = new URL(v);
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.search ||
    u.hash
  )
    throw Error();
  return u.origin;
};
function getPlatforms() {
  if (!platforms) {
    platforms = new PlatformService({
      vault: createVault(app.getPath('userData'), safeStorage),
      openExternal: url => shell.openExternal(url),
      notify: data => {
        if (win && !win.isDestroyed()) win.webContents.send('platform-state', data);
      }
    });
    try {
      const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'release-oauth.json'), 'utf8'));
      // Private builds may also carry a Kick app (clientId, clientSecret, redirect); the repository copy stays blank.
      for (const p of ['twitch', 'youtube', 'kick'])
        try {
          if (!platforms.db.clients[p] && c[p]?.clientId) platforms.configure(p, c[p]);
        } catch {}
    } catch {}
  }
  return platforms;
}
app.whenReady().then(() => {
  // Camera access is limited to the app's own top-level page, video only. It is used for the live OBS Virtual Camera preview.
  const appFrame = (wc, url, mainFrame) =>
    !!win &&
    !win.isDestroyed() &&
    wc === win.webContents &&
    mainFrame !== false &&
    /^file:/i.test(String(url || ''));
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details = {}) =>
    callback(
      permission === 'media' &&
        appFrame(wc, details.requestingUrl, details.isMainFrame) &&
        Array.isArray(details.mediaTypes) &&
        details.mediaTypes.length > 0 &&
        details.mediaTypes.every(t => t === 'video')
    )
  );
  session.defaultSession.setPermissionCheckHandler(
    (wc, permission, origin, details = {}) =>
      permission === 'media' &&
      details.mediaType !== 'audio' &&
      appFrame(wc, origin || details.requestingUrl, details.isMainFrame)
  );
  win = new BrowserWindow({
    width: 1240,
    height: 920,
    minWidth: 460,
    minHeight: 640,
    title: 'UniversalCollab · ' + app.getVersion(),
    backgroundColor: '#101017',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  require('./relay-video.cjs').start({ app, ipcMain, guard });
  require('./browser-sources.cjs').start({ app, ipcMain, guard, BrowserWindow, session, mainWindow: win });
  layoutMedia = require('./layout-media.cjs').start({ app, ipcMain, guard });
  require('./assist-engine.cjs').start({ app, ipcMain, guard, getWindow: () => win });
  require('./remote-control.cjs').start({
    app,
    ipcMain,
    guard,
    getWindow: () => win,
    safeStorage,
    clipboard
  });
  require('./collaboration-service.cjs').start({ app, ipcMain, guard, servers });
  require('./local-storage.cjs').start({ app, ipcMain, guard, getOBS: () => obs });
  // Appearance themes (theme.js): the app's three stylesheets, read-only.
  ipcMain.on('theme-styles', e => {
    try {
      guard(e);
      e.returnValue = {
        ok: true,
        data: ['portal.css', 'studio-ui-v2.css', 'integrated-assist.css'].map(name => ({
          name,
          text: fs.readFileSync(path.join(__dirname, name), 'utf8')
        }))
      };
    } catch {
      e.returnValue = { ok: false };
    }
  });
  // Chat voice (tts.cjs / chat-voice.js): speech files for the OBS browser source served by the overlays.
  const chatVoice = require('./tts.cjs').start({ app, ipcMain, guard });
  require('./overlays.cjs').start({ app, ipcMain, guard, clipboard, voice: chatVoice });
  // Go-live announcements to Discord (announce.cjs / announce.js).
  require('./announce.cjs').start({ app, ipcMain, guard, safeStorage });
  // Stream labels (stream-labels.cjs / stream-labels.js): text files for OBS Text sources.
  require('./stream-labels.cjs').start({
    app,
    ipcMain,
    guard,
    dialog,
    shell,
    getWindow: () => win,
    obsRequest: () => (obs?.ready ? (type, data) => obs.request(type, data) : null)
  });
  // Gaming PC helper (game-pc.cjs / game-pc.js): keeps the Steam overlay off stream on a 2-PC setup by covering the
  // game in OBS while the overlay is open (game-cover.cjs).
  require('./game-pc.cjs').start({
    app,
    ipcMain,
    guard,
    safeStorage,
    dialog,
    getWindow: () => win,
    cover: async (on, s) => {
      if (!obs?.ready || !obsControls) throw Error('OBS is not connected, so the game could not be covered.');
      return obsControls.handle('game-cover', { on, hide: s.hide });
    },
    notify: event => win && !win.isDestroyed() && win.webContents.send('game-pc-event', event)
  });
  // Connection test (connection-test.cjs / connection-test.js): Tools → Connection test.
  require('./connection-test.cjs').start({ ipcMain, guard });
  // Clips library (clips-library.cjs / clips-library.js): Tools → Clips library.
  clipsLibrary = require('./clips-library.cjs').start({
    app,
    ipcMain,
    guard,
    shell,
    recordingsFolder: async () =>
      obs?.ready ? (await obsControls.handle('settings')).record?.recordDirectory || '' : ''
  });
  // Vertical (9:16) copies of clips (vertical-clips.cjs / vertical-clip-ui.js): this stream's clips, and clips in
  // the library.
  require('./vertical-clips.cjs').start({
    ipcMain,
    guard,
    BrowserWindow,
    session,
    isClip: file => !!obsControls?.clips?.includes(file) || !!clipsLibrary?.isLibraryClip(file),
    getWindow: () => win,
    logFile: path.join(app.getPath('userData'), 'vertical-clips.log'),
    addClip: file => obsControls && (obsControls.clips = [file, ...(obsControls.clips || [])].slice(0, 50))
  });
  // Post-stream reports (stream-reports.cjs / stream-report.js): saved in the chosen folder, else next to OBS's
  // recordings.
  require('./stream-reports.cjs').start({
    app,
    ipcMain,
    guard,
    shell,
    recordingsFolder: async () =>
      obs?.ready ? (await obsControls.handle('settings')).record?.recordDirectory || '' : '',
    chooseFolder: async current => {
      const r = await dialog.showOpenDialog(win, {
        title: 'Choose where stream reports are saved',
        defaultPath: current || app.getPath('videos'),
        properties: ['openDirectory', 'createDirectory', 'promptToCreate']
      });
      return r.canceled ? '' : r.filePaths[0] || '';
    }
  });
  require('./hotkeys.cjs').start({ app, ipcMain, guard, getWindow: () => win, globalShortcut });
  // App updates from GitHub Releases (app-update.cjs): checked shortly after start and every 6 hours when
  // automatic checks are on, installed when the app closes or with Restart to update.
  appUpdate = require('./app-update.cjs').create({
    appDir: __dirname,
    userData: app.getPath('userData'),
    currentVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    notify: state => {
      if (win && !win.isDestroyed()) win.webContents.send('app-update-state', state);
    }
  });
  ipcMain.handle('app-update', async (e, input = {}) => {
    guard(e);
    try {
      if (input.op === 'status') return { ok: true, data: appUpdate.status() };
      if (input.op === 'check') return { ok: true, data: await appUpdate.check() };
      if (input.op === 'set-auto') return { ok: true, data: appUpdate.setAuto(input.auto) };
      if (input.op === 'backups')
        return {
          ok: true,
          data: {
            restored: restoredBackup && { label: restoredBackup.label, at: restoredBackup.at },
            backups: settingsBackups.list().map(({ id, label, at, bytes }) => ({ id, label, at, bytes }))
          }
        };
      if (input.op === 'restore-backup') {
        if (typeof input.id !== 'string') throw Error('Choose a backup.');
        settingsBackups.requestRestore(input.id);
        app.relaunch();
        app.quit();
        return { ok: true, data: null };
      }
      if (input.op === 'open-page') {
        const page = appUpdate.status().latest?.page;
        if (page) await shell.openExternal(page);
        return { ok: true, data: appUpdate.status() };
      }
      if (input.op === 'restart') {
        if (appUpdate.status().state !== 'ready') throw Error('No update is ready.');
        app.relaunch();
        app.quit();
        return { ok: true, data: appUpdate.status() };
      }
      throw Error('Unknown request.');
    } catch (err) {
      return { ok: false, error: err.message || 'Update failed.' };
    }
  });
  {
    const auto = () => appUpdate.status().auto && void appUpdate.check();
    setTimeout(auto, 20000);
    setInterval(auto, 6 * 60 * 60 * 1000);
  }
  // Recover from a crashed or frozen display process instead of leaving a blank window. Reasons are logged to userData/renderer-problems.log.
  {
    let crashes = 0,
      hangTimer = null;
    const note = text => {
      try {
        fs.appendFileSync(
          path.join(app.getPath('userData'), 'renderer-problems.log'),
          new Date().toISOString() + ' ' + text + '\n'
        );
      } catch {}
    };
    // Closing always works, even with a crashed or frozen window (shutdown.cjs); it is never reloaded while closing.
    const { closing } = require('./shutdown.cjs').closeGuard({ win, app, note });
    win.webContents.on('render-process-gone', (_e, d) => {
      note('gone ' + d.reason + ' ' + d.exitCode);
      if (d.reason === 'clean-exit' || win.isDestroyed()) return;
      if (closing()) return win.destroy();
      if (++crashes > 3) {
        note('not reloading after 3 recoveries');
        return;
      }
      setTimeout(() => {
        if (!win.isDestroyed()) win.loadFile(home);
      }, 500);
    });
    win.on('unresponsive', () => {
      note('unresponsive');
      if (closing()) return win.destroy();
      clearTimeout(hangTimer);
      hangTimer = setTimeout(() => {
        if (!win.isDestroyed()) {
          note('forcing reload after hang');
          win.webContents.forcefullyCrashRenderer();
        }
      }, 10000);
    });
    win.on('responsive', () => {
      clearTimeout(hangTimer);
      hangTimer = null;
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain) note('load failed ' + code + ' ' + desc);
    });
  }
  win.setMenu(null);
  // Panels in their own windows, e.g. on a second monitor (panel-windows.cjs).
  require('./panel-windows.cjs').start(win);
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  ownerKeys = new relayOwner.OwnerKeys({ directory: app.getPath('userData'), safeStorage });
  // Installs the relay release bundled with this app on the selected relay (owner only, signed).
  ipcMain.handle('relay-update', async (e, input = {}) => {
    guard(e);
    try {
      const release = relayOwner.bundledRelease(__dirname);
      if (input.op === 'bundled')
        return { ok: true, data: release ? { version: release.version, build: release.build } : null };
      if (input.op !== 'install') throw Error();
      if (!release) return { ok: false, error: 'This app does not include a relay update.' };
      return await relayOwner.installRelease(ownerKeys, {
        appDir: __dirname,
        origin: parseAddress(input.address),
        token: input.token
      });
    } catch {
      return { ok: false, error: 'Could not reach the relay to update it.' };
    }
  });
  ipcMain.handle('relay-request', async (e, input) => {
    guard(e);
    try {
      const origin = parseAddress(input.address);
      if (
        !/^\/api\/(v3\/(info|register|view|secrets|destination|settings|request|respond|collab-warning|collab-request|collab-respond|display-name|chat-frame|media-frame|production|production-clear|output-control|recordings|recording-delete|invites|invite|invite-revoke|host-claim|host-claim-device|host-device|host-view|host-settings|host-member|host-action|host-rotate|host-reset-login|health)|end|allow|pip-on|pip-off|collab-on|collab-off|force-fallback|restore-primary)$/.test(
          input.route
        )
      )
        throw Error();
      let body = input.body === undefined ? undefined : JSON.stringify(input.body);
      if (
        body &&
        body.length >
          (input.route === '/api/v3/chat-frame'
            ? 2500000
            : input.route === '/api/v3/media-frame'
              ? 9000000
              : input.route === '/api/v3/settings'
                ? 262144
                : 65536)
      )
        throw Error();
      if (input.token && !/^[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{24,64}$/.test(input.token)) throw Error();
      // Owner requests are signed with this PC's owner key for the relay (see relay-owner.cjs).
      const prepared = relayOwner.prepareOwnerRequest(ownerKeys, {
        origin,
        route: input.route,
        token: input.token,
        body,
        input: input.body
      });
      if (prepared.error) return { ok: false, error: prepared.error };
      body = prepared.body;
      const ownerHeaders = prepared.headers;
      const response = await fetch(origin + input.route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Origin: origin,
          ...(input.token ? { Authorization: 'Bearer ' + input.token } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...ownerHeaders
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      });
      const reader = response.body.getReader();
      let size = 0,
        chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 262144) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(Buffer.from(value));
      }
      const data = JSON.parse(Buffer.concat(chunks).toString());
      // Never display arbitrary server strings: they could contain a secret or address.
      if (!response.ok) {
        const reasons = {
          HOST_HTTPS:
            'Owner tools need this PC to hold the relay owner key (relay 1.2.0 or newer, claimed from this PC) or an HTTPS relay address.',
          CLAIM_CODE_NEEDED:
            'Only the first account created on this relay can claim it with one click. Enter the setup code from data/host-setup-code.txt instead.',
          CLAIM_CODE_WRONG: 'That setup code is not correct.',
          CLAIMED: 'This relay already has an owner.',
          OWNER_CLOCK: 'Your PC clock is more than 5 minutes off. Correct the time and try again.',
          OWNER_SIGNATURE: 'The relay did not accept this PC as its owner.',
          UPDATE_BUSY: 'A relay update is already running.',
          UPDATE_LIVE: 'End all broadcasts on this relay before updating it.',
          UPDATE_UNSUPPORTED:
            'This relay cannot update itself yet. Upload the update files to the server once.',
          UPDATE_REJECTED: 'The relay rejected the update files and kept its current version.',
          HOST_ONLY: 'Sign in with the relay owner account.',
          MEMBER_LIMIT: 'All host-configured member slots are occupied.',
          GUEST_LIMIT: 'Guest slots are reserved or full.'
        };
        if (reasons[data.reason]) return { ok: false, error: reasons[data.reason] };
        const errors = {
          400: 'Check the entered values and collaboration approvals.',
          401: 'Check your username, join password or personal token.',
          403: 'This action is not permitted. Check the server address or approval.',
          409: 'Username is taken, server is full, or a stream must be stopped first.',
          429: 'Too many attempts. Wait one minute.'
        };
        return { ok: false, error: errors[response.status] || 'Server could not complete the request.' };
      }
      return { ok: true, data };
    } catch {
      return { ok: false, error: 'Could not connect. Check the address, control port and server status.' };
    }
  });
  ipcMain.handle('obs-command', (e, op, input = {}) => {
    guard(e);
    const job = obsQueue.then(async () => {
      try {
        if (!obs) {
          obs = new (require('./obs-link.cjs').OBSLink)(data => {
            if (win && !win.isDestroyed()) win.webContents.send('obs-event', data);
            // Each time OBS connects: stop a recording-scene recording OBS started by itself (obs-controls.cjs).
            if (data?.type === 'connection' && data.connected)
              setTimeout(() => {
                obsQueue = obsQueue.then(async () => {
                  try {
                    const r = await obsControls.sceneLeftovers();
                    if ((r.stopped.length || r.adopted) && win && !win.isDestroyed())
                      win.webContents.send('obs-event', { type: 'scene-rec-leftovers', ...r });
                  } catch {}
                  // LocalVocal's own "LocalVocal Subtitles" box, made again as OBS loads (captions.cjs).
                  try {
                    await obsControls.handle('captions-hide-duplicate');
                  } catch {}
                });
              }, 0);
          });
          obsControls = new (require('./obs-controls.cjs').OBSControls)(obs);
          obsControls.onClip = file => clipsLibrary?.add(file);
          const markFile = path.join(app.getPath('userData'), 'scene-recording.json');
          obsControls.marker = {
            get: () => {
              try {
                const v = JSON.parse(fs.readFileSync(markFile, 'utf8'));
                return v && typeof v.scene === 'string' ? v : null;
              } catch {
                return null;
              }
            },
            set: v => {
              try {
                if (v) fs.writeFileSync(markFile, JSON.stringify({ scene: v.scene, since: v.since }));
                else fs.rmSync(markFile, { force: true });
              } catch {}
            }
          };
          // The user's own OBS recording name format, and the game added after it (obs-controls.cjs nameRecordings).
          const namesFile = path.join(app.getPath('userData'), 'recording-names.json');
          obsControls.names = {
            get: () => {
              try {
                const v = JSON.parse(fs.readFileSync(namesFile, 'utf8'));
                return typeof v?.base === 'string' && typeof v.suffix === 'string' ? v : null;
              } catch {
                return null;
              }
            },
            set: v => {
              try {
                fs.writeFileSync(namesFile, JSON.stringify({ base: v.base, suffix: v.suffix }));
              } catch {}
            }
          };
        }
        if (JSON.stringify(input).length > 16384) throw Error('OBS request is too large.');
        const file = path.join(app.getPath('userData'), 'obs-link.bin');
        const read = () => {
          try {
            return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
          } catch {
            return {};
          }
        };
        const save = value => {
          if (
            !safeStorage.isEncryptionAvailable() ||
            (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
          )
            throw Error('Unlock your desktop keyring to save OBS settings securely.');
          fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600 });
          fs.renameSync(file + '.tmp', file);
        };
        if (op === 'state') return { ok: true, data: { connected: obs.ready } };
        // "With OBS" builds: the included copy of OBS (see bundled-obs.cjs).
        // The screens now, so an off-screen OBS window position is reset before OBS starts (bundled-obs.cjs).
        bundledOBS ||= new (require('./bundled-obs.cjs').BundledOBS)({
          nearWindow: () => {
            // UniversalCollab's window handle, so OBS is shown on the screen it is on.
            const h = win && !win.isDestroyed() ? win.getNativeWindowHandle() : null;
            return h && h.length >= 8
              ? Number(h.readBigUInt64LE(0))
              : h && h.length >= 4
                ? h.readUInt32LE(0)
                : 0;
          },
          displays: () =>
            require('electron')
              .screen.getAllDisplays()
              .map(d => d.bounds)
        });
        if (op === 'bundled-info') return { ok: true, data: bundledOBS.info() };
        // The user's own OBS: optional start with UniversalCollab, minimized to the tray (own-obs.cjs).
        // Is OBS open (the included one, or any OBS on this PC)? Used to explain a connection that keeps failing.
        if (op === 'obs-process')
          return {
            ok: true,
            data: {
              running: input.bundled ? !!bundledOBS?.running : await require('./own-obs.cjs').running()
            }
          };
        // OBS open but not accepting connections: why, from OBS's log, its windows and the connection error
        // (obs-diagnose.cjs).
        if (op === 'obs-diagnose') {
          const bundled = !!input.bundled;
          const isRunning = bundled ? !!bundledOBS?.running : await require('./own-obs.cjs').running();
          if (!isRunning) return { ok: true, data: { running: false } };
          const data = await require('./obs-diagnose.cjs').diagnose({
            bundledRoot: bundled ? bundledOBS.found?.root || '' : '',
            includedRoot: bundledOBS?.found?.root || '',
            pid: bundled ? bundledOBS.child?.pid || 0 : 0,
            failure: obs?.lastFailure || '',
            expectedPort: bundled ? bundledOBS.credentials?.port || 0 : read().credentials?.port || 0
          });
          return { ok: true, data: { running: true, ...data } };
        }
        // Restart OBS (the included one): close it (forcefully if it does not answer); reconnecting starts it again.
        if (op === 'bundled-reset-window') {
          obs.close();
          const removed = await bundledOBS.resetWindow();
          return { ok: true, data: { removed, ...bundledOBS.info() } };
        }
        if (op === 'bundled-restart') {
          obs.close();
          await bundledOBS.stop();
          bundledOBS.closedByUser = false;
          return { ok: true, data: bundledOBS.info() };
        }
        if (op.startsWith('own-obs-')) {
          ownOBS ||= require('./own-obs.cjs').create({
            app,
            dialog,
            getWindow: () => win,
            displays: () =>
              require('electron')
                .screen.getAllDisplays()
                .map(d => d.bounds)
          });
          const data = await ownOBS.handle(op, input);
          if (data) return { ok: true, data };
        }
        // Show OBS's window, whichever OBS is in use: the included one, or any OBS running on this PC (your own).
        if (op === 'obs-window-show') {
          if (input.bundled && bundledOBS?.running)
            return { ok: true, data: { shown: await bundledOBS.show(), how: bundledOBS.lastWindow || '' } };
          const h = win && !win.isDestroyed() ? win.getNativeWindowHandle() : null;
          const near =
            h && h.length >= 8 ? Number(h.readBigUInt64LE(0)) : h && h.length >= 4 ? h.readUInt32LE(0) : 0;
          return { ok: true, data: await require('./bundled-obs.cjs').showAnyOBS({ near }) };
        }
        // Crash recovery (obs-ui.js): OBS went away while live or recording. Was it a crash (a crash report, or its
        // log does not end with OBS shutting down) or closed on purpose? After a crash OBS is started again: the
        // included OBS, or your own OBS when UniversalCollab knows where it is.
        if (op === 'obs-recover') {
          const diag = require('./obs-diagnose.cjs');
          const bundled = !!input.bundled && !!bundledOBS?.available;
          if (bundled ? bundledOBS.running : await require('./own-obs.cjs').running())
            return { ok: true, data: { running: true } };
          const dir = diag.configDir({ bundledRoot: bundled ? bundledOBS.found?.root || '' : '' });
          const facts = dir ? diag.readFacts(dir) : { shutDown: false, crashedRecently: false };
          const crashed = !!facts.crashedRecently || !facts.shutDown;
          // Closed on purpose: a recording-scene recording it had is not carried on when OBS opens again.
          if (!crashed) {
            obsControls?.marker.set(null);
            return { ok: true, data: { running: false, crashed: false } };
          }
          let restarted = false,
            why = '';
          try {
            if (bundled) {
              bundledOBS.closedByUser = false;
              await bundledOBS.start();
              restarted = true;
            } else {
              ownOBS ||= require('./own-obs.cjs').create({
                app,
                dialog,
                getWindow: () => win,
                displays: () =>
                  require('electron')
                    .screen.getAllDisplays()
                    .map(d => d.bounds)
              });
              restarted = !!(await ownOBS.handle('own-obs-launch', {}))?.started;
            }
          } catch (e) {
            why = e.message;
          }
          return { ok: true, data: { running: false, crashed: true, restarted, why } };
        }
        if (op === 'bundled-show')
          return { ok: true, data: { shown: await bundledOBS.show(), how: bundledOBS.lastWindow || '' } };
        if (op === 'bundled-hide')
          return { ok: true, data: { hidden: await bundledOBS.hide(), how: bundledOBS.lastWindow || '' } };
        if (op === 'bundled-stop') {
          obs.close();
          await bundledOBS.stop();
          return { ok: true, data: bundledOBS.info() };
        }
        if (op === 'connect' && input.bundled === true && bundledOBS.available) {
          // Retries do not reopen OBS after the user closed it; Connect and Start do.
          if (input.retry && bundledOBS.closedByUser && !bundledOBS.running)
            throw Error('The included OBS was closed. Start it again from Settings → OBS.');
          const creds = await bundledOBS.start();
          obsCredentials = creds;
          await obs.connect(creds);
          obsControls.available = null;
          const data = await obsControls.init();
          await firstRunScene().catch(() => {});
          return { ok: true, data: { ...data, bundled: true } };
        }
        if (op === 'connect') {
          const creds = input.discover
            ? obsCredentials ||
              read().credentials ||
              require('./obs-discovery.cjs').discover() || { port: 4455, password: '' }
            : input.retry
              ? obsCredentials || read().credentials || require('./obs-discovery.cjs').discover()
              : input.saved
                ? read().credentials
                : { port: Number(input.port), password: input.password || '' };
          if (!creds) throw Error('Enter your OBS WebSocket password.');
          obsCredentials = creds;
          await obs.connect(creds);
          obsControls.available = null;
          const data = await obsControls.init();
          if (input.remember) save({ ...read(), credentials: creds });
          return { ok: true, data };
        }
        if (op === 'disconnect') {
          if (bundledOBS?.available && obsCredentials === bundledOBS.credentials) obsCredentials = null;
          obs.close();
          return { ok: true, data: { connected: false } };
        }
        if (op === 'restore') {
          const old = obsPrevious || read().previous;
          if (!old) throw Error('No previous OBS destination saved.');
          await obs.idle();
          await obs.request('SetStreamServiceSettings', old);
          return { ok: true, data: { restored: true } };
        }
        // Show a saved clip in Explorer: only paths OBS reported for clips saved in this session.
        if (op === 'clip-show') {
          const file = typeof input.path === 'string' ? input.path : '';
          if (!file || !obsControls?.clips?.includes(file)) throw Error('That clip is not available.');
          // OBS may run on another computer; then the file is there, not on this PC.
          if (!fs.existsSync(file)) return { ok: true, data: { shown: false, path: file } };
          shell.showItemInFolder(file);
          return { ok: true, data: { shown: true, path: file } };
        }
        // Recordings folder (record-folder.cjs): checked on this PC before OBS is told to use it.
        if (op === 'record-directory' || op === 'record-dir-browse') {
          let directory = input.directory;
          if (op === 'record-dir-browse') {
            const current =
              (await obsControls.handle('settings')).record?.recordDirectory || app.getPath('videos');
            const r = await dialog.showOpenDialog(win, {
              title: 'Choose where recordings and clips are saved',
              defaultPath: current,
              properties: ['openDirectory', 'createDirectory', 'promptToCreate']
            });
            if (r.canceled || !r.filePaths[0]) return { ok: true, data: { canceled: true } };
            directory = r.filePaths[0];
          }
          directory = await require('./record-folder.cjs').check(directory);
          await obsControls.handle('record-directory', { directory });
          return { ok: true, data: { directory } };
        }
        // New image or media source (obs-sources.cjs): the file is chosen in the Windows file picker.
        if (op === 'source-pick-file') {
          const t = require('./obs-sources.cjs').TYPES[input.type];
          if (!t?.file) throw Error('That kind of source has no file.');
          const r = await dialog.showOpenDialog(win, {
            title: 'Choose the ' + t.label.toLowerCase(),
            properties: ['openFile'],
            filters: [{ name: t.label, extensions: t.file }]
          });
          return { ok: true, data: r.canceled ? { canceled: true } : { file: r.filePaths[0] } };
        }
        // Pre-stream readiness: read-only.
        if (op === 'readiness') {
          const data = await obsControls.handle('readiness', input);
          const dir = (await obsControls.handle('settings').catch(() => null))?.record?.recordDirectory;
          return {
            ok: true,
            data: {
              ...data,
              recordFolder: await require('./record-folder.cjs').status(dir),
              ...(await pcChecks(dir))
            }
          };
        }
        // Checked when OBS connects (obs-ui.js): OBS plugins that did not load, and the recordings drive's health.
        if (op === 'pc-checks') {
          const dir = (await obsControls.handle('settings').catch(() => null))?.record?.recordDirectory;
          return { ok: true, data: await pcChecks(dir) };
        }
        // Settings → OBS → Recording scene → Get Source Record: the plugin's page on obsproject.com.
        if (op === 'captions-page') {
          await shell.openExternal(require('./captions.cjs').PAGE);
          return { ok: true, data: {} };
        }
        if (op === 'vertical-page') {
          await shell.openExternal(require('./obs-controls.cjs').VERTICAL_PAGE);
          return { ok: true, data: {} };
        }
        if (op === 'source-record-page') {
          await shell.openExternal(require('./obs-controls.cjs').SOURCE_RECORD_PAGE);
          return { ok: true, data: {} };
        }
        if (op === 'record-dir-open') {
          const dir = (await obsControls.handle('settings')).record?.recordDirectory;
          if (!dir || !fs.existsSync(dir)) throw Error('The recordings folder does not exist yet.');
          const failed = await shell.openPath(dir);
          if (failed) throw Error(failed);
          return { ok: true, data: { directory: dir } };
        }
        if (!['configure', 'start', 'pov-setup'].includes(op))
          return { ok: true, data: await obsControls.handle(op, input) };
        const saved = servers.load(),
          server = saved.servers.find(s => s.key === saved.selectedKey);
        if (!server || server.key !== input.serverKey) throw Error('Connect to the selected relay first.');
        const origin = parseAddress(server.address),
          headers = { Origin: origin, Authorization: 'Bearer ' + server.id + ':' + server.token };
        const request = async route => {
          const response = await fetch(origin + route, {
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(10000)
          });
          if (!response.ok) throw Error('Relay verification failed.');
          return response.json();
        };
        const view = await request('/api/v3/view'),
          secrets = await request('/api/v3/secrets');
        if (servers.load().selectedKey !== server.key) throw Error('Selected relay changed.');
        if (op === 'start' && (!view.me?.destinationConfigured || view.me.canStart === false))
          throw Error('Prepare your stream destinations before starting OBS.');
        if (
          op === 'configure' &&
          (view.status?.broadcast || ['starting', 'ending', 'held'].includes(view.status?.state))
        )
          throw Error('End the relay broadcast before changing OBS settings.');
        const u = new URL(secrets.obsServer);
        if (
          !['rtmp:', 'rtmps:'].includes(u.protocol) ||
          typeof secrets.obsKey !== 'string' ||
          secrets.obsKey.length > 4096
        )
          throw Error('Invalid relay OBS settings.');
        // POV feed (obs-controls.cjs povSetup): the same relay address, with "/pov" after the key.
        if (op === 'pov-setup')
          return {
            ok: true,
            data: await obsControls.handle('pov-setup', {
              ...input,
              server: secrets.obsServer,
              key: secrets.obsKey
            })
          };
        const configured =
          op === 'start' && input.automatic === false
            ? null
            : await obs.configure(secrets.obsServer, secrets.obsKey, old => {
                obsPrevious = old;
                try {
                  save({ ...read(), previous: old });
                } catch {
                  /* Session restoration works without a desktop keyring. */
                }
              });
        if (servers.load().selectedKey !== server.key) throw Error('Selected relay changed.');
        const data = op === 'configure' ? configured : await obs.start(secrets.obsServer, secrets.obsKey);
        return { ok: true, data };
      } catch (error) {
        return { ok: false, error: error.message || 'OBS setup failed.' };
      }
    });
    obsQueue = job.catch(() => {});
    return job;
  });
  ipcMain.handle('app-maintenance', async (e, op) => {
    guard(e);
    try {
      if (op !== 'uninstall') throw Error('Unknown app action.');
      if (studioBusy || backupBusy) throw Error('Wait for the current operation to finish.');
      return { ok: true, data: await require('./maintenance.cjs').uninstall({ app, win, dialog, shell }) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  ipcMain.handle('servers-load', e => {
    guard(e);
    return servers.load();
  });
  ipcMain.handle('servers-save', (e, v) => {
    guard(e);
    let before = null;
    try {
      before = servers.load();
    } catch {}
    const saved = servers.save(v);
    // Settings → Relay → Change address: the relay keeps this PC's owner key at its new address.
    try {
      for (const s of v?.servers || []) {
        const old = before?.servers.find(o => o.key === s.key && o.id === s.id);
        const origin = new URL(s.address).origin;
        if (old && old.address !== origin) ownerKeys?.copy(old.address, origin, s.id);
      }
    } catch {}
    return saved;
  });
  ipcMain.handle('relay-copy', (e, text) => {
    guard(e);
    if (typeof text !== 'string' || text.length > 8192) throw Error('Copy rejected.');
    clipboard.writeText(text);
  });
  ipcMain.handle('local-profile-load', e => {
    guard(e);
    return localProfiles.load();
  });
  ipcMain.handle('local-profile-save', (e, value) => {
    guard(e);
    return localProfiles.save(value);
  });
  ipcMain.handle('relay-load', e => {
    guard(e);
    if (!fs.existsSync(profilePath())) return null;
    try {
      return JSON.parse(safeStorage.decryptString(fs.readFileSync(profilePath())));
    } catch {
      throw Error('Saved login could not be unlocked.');
    }
  });
  ipcMain.handle('relay-save', (e, profile) => {
    guard(e);
    if (
      !safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    )
      throw Error('Unlock your desktop keyring to remember this login.');
    parseAddress(profile.address);
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(profile.id) || !/^[A-Za-z0-9_-]{24,64}$/.test(profile.token))
      throw Error('Invalid profile.');
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(profilePath(), safeStorage.encryptString(JSON.stringify(profile)), { mode: 0o600 });
  });
  ipcMain.handle('relay-clear', e => {
    guard(e);
    fs.rmSync(profilePath(), { force: true });
  });
  ipcMain.handle('backup-command', async (e, op, input = {}) => {
    guard(e);
    if (studioBusy || backupBusy)
      return { ok: false, error: 'Wait for the current preparation or backup to finish.' };
    backupBusy = true;
    const backup = require('./backup.cjs'),
      reminders = require('./reminder-backup.cjs'),
      reminderDirectory = path.join(app.getPath('userData'), 'collaboration-reminders');
    try {
      if (op === 'export') {
        const chosen = await dialog.showSaveDialog(win, {
          title: 'Save encrypted UniversalCollab backup',
          defaultPath: 'UniversalCollab-backup.ucbackup',
          filters: [{ name: 'Encrypted backup', extensions: ['ucbackup'] }]
        });
        if (chosen.canceled) return { ok: true, data: { cancelled: true } };
        const workspaceValue = backup.workspace(input.workspace),
          pictures = layoutMedia
            ? layoutMedia.read(
                [...JSON.stringify(workspaceValue).matchAll(/\\"media\\":\\"([a-f0-9]{64})\\"/g)].map(
                  m => m[1]
                )
              )
            : { media: {}, skipped: 0 };
        const payload = {
          version: 1,
          local: localProfiles.load(),
          servers: servers.load(),
          platforms: getPlatforms().db,
          workspace: workspaceValue,
          reminders: reminders.read(reminderDirectory),
          layoutMedia: pictures.media
        };
        const encrypted = backup.seal(payload, input.password);
        fs.writeFileSync(chosen.filePath, encrypted, { mode: 0o600 });
        return { ok: true, data: { saved: true, picturesSkipped: pictures.skipped } };
      }
      if (op === 'import') {
        const selected = servers.load().servers.find(s => s.key === servers.load().selectedKey);
        if (selected) {
          try {
            const response = await fetch(parseAddress(selected.address) + '/api/v3/view', {
              headers: { Authorization: 'Bearer ' + selected.id + ':' + selected.token },
              redirect: 'error',
              signal: AbortSignal.timeout(5000)
            });
            if (response.ok) {
              const v = await response.json();
              if (v.status?.broadcast || ['starting', 'ending', 'held'].includes(v.status?.state))
                throw new PlatformError('End your broadcast before restoring a backup.');
            }
          } catch (e) {
            if (e instanceof PlatformError) throw e;
          }
        }
        const chosen = await dialog.showOpenDialog(win, {
          title: 'Restore encrypted UniversalCollab backup',
          properties: ['openFile'],
          filters: [{ name: 'Encrypted backup', extensions: ['ucbackup'] }]
        });
        if (chosen.canceled) return { ok: true, data: { cancelled: true } };
        const file = chosen.filePaths[0];
        if (fs.statSync(file).size > 16 * 1024 * 1024) throw Error('Backup is too large.');
        const v = backup.open(fs.readFileSync(file, 'utf8'), input.password);
        if (
          v.version !== 1 ||
          !v.local ||
          v.local.schemaVersion !== 1 ||
          typeof v.local.displayName !== 'string' ||
          !v.local.displayName.trim() ||
          v.local.displayName.length > 48
        )
          throw Error('Invalid local profile.');
        require('./server-store.cjs').validate(v.servers);
        backup.validatePlatforms(v.platforms);
        const workspace = backup.workspace(v.workspace);
        if (v.reminders !== undefined) reminders.validate(v.reminders);
        const pictures = layoutMedia ? layoutMedia.validate(v.layoutMedia) : {};
        const result = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: ['Cancel', 'Replace my local settings'],
          defaultId: 0,
          cancelId: 0,
          message: 'Restore this backup?',
          detail:
            'This replaces local accounts, saved servers and workspace settings. Your relay server files are not changed.'
        });
        if (result.response !== 1) return { ok: true, data: { cancelled: true } };
        const vault = createVault(app.getPath('userData'), safeStorage),
          old = {
            servers: servers.load(),
            local: localProfiles.load(),
            platforms: getPlatforms().db,
            reminders: reminders.read(reminderDirectory)
          };
        try {
          servers.save(v.servers);
          localProfiles.save(v.local);
          vault.save(v.platforms);
          if (v.reminders !== undefined) reminders.write(reminderDirectory, v.reminders);
          try {
            layoutMedia?.write(pictures);
          } catch {}
        } catch (error) {
          try {
            servers.save(old.servers);
            if (old.local) localProfiles.save(old.local);
            vault.save(old.platforms);
            reminders.write(reminderDirectory, old.reminders);
          } catch {}
          throw Error('Restore failed. Existing settings were kept where possible; unlock your keyring.');
        }
        platforms?.dispose();
        platforms = null;
        studio = null;
        return { ok: true, data: { workspace, restored: true } };
      }
      throw Error('Unknown backup action.');
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof PlatformError
            ? error.message
            : op === 'import'
              ? 'Backup could not be restored. Check its password, format and your desktop keyring.'
              : 'Backup could not be saved. Use at least 12 password characters and check disk access.'
      };
    } finally {
      backupBusy = false;
    }
  });
  ipcMain.handle('platform-command', async (e, op, input) => {
    guard(e);
    try {
      if (typeof op !== 'string' || JSON.stringify(input || {}).length > 16384)
        throw new PlatformError('Invalid platform command.');
      if ((studioBusy || backupBusy) && ['disconnect', 'connect', 'configure'].includes(op))
        throw new PlatformError('Wait for stream preparation to finish before changing accounts.');
      getPlatforms();
      const data = await platforms.handle(op, input || {});
      return { ok: true, data };
    } catch (e) {
      return {
        ok: false,
        error:
          e instanceof PlatformError
            ? e.message
            : 'Platform operation failed. Check your desktop keyring and connection; saved data was kept.'
      };
    }
  });
  ipcMain.handle('studio-command', (e, op, input = {}) => {
    guard(e);
    const task = studioQueue.then(async () => {
      try {
        if (backupBusy && op !== 'state') throw new PlatformError('Wait for the settings backup to finish.');
        if (JSON.stringify(input).length > 32768) throw new PlatformError('Request too large.');
        studio ??= new StudioService(getPlatforms());
        if (op === 'state') return { ok: true, data: studio.snapshot() };
        if (op === 'kick-connect') {
          let details;
          try {
            details = await require('./kick-connect.cjs').connectKick(url => shell.openExternal(url));
          } catch (e) {
            throw new PlatformError(e.message);
          }
          const data = studio.custom({
            id: 'kick-oauth',
            name: 'Kick · ' + details.name,
            url: details.url,
            key: details.key
          });
          if (win && !win.isDestroyed()) {
            win.restore();
            win.show();
            win.focus();
          }
          return { ok: true, data };
        }
        if (op === 'custom') return { ok: true, data: studio.custom(input) };
        if (op === 'remove-custom') return { ok: true, data: studio.remove(input.id) };
        if (op === 'open-tool') {
          const u = new URL(input.url);
          if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password)
            throw new PlatformError('Invalid tool URL.');
          await shell.openExternal(u.href);
          return { ok: true, data: {} };
        }
        if (op === 'open-youtube') {
          await shell.openExternal('https://studio.youtube.com');
          return { ok: true, data: {} };
        }
        if (op === 'metadata') return { ok: true, data: await studio.update(input) };
        const saved = servers.load(),
          server = saved.servers.find(s => s.key === input.serverKey);
        if (!server || saved.selectedKey !== server.key)
          throw new PlatformError('Select and connect to this server first.');
        const origin = parseAddress(server.address),
          headers = { Origin: origin, Authorization: 'Bearer ' + server.id + ':' + server.token };
        const request = async (route, body) => {
          const r = await fetch(origin + route, {
            method: body ? 'POST' : 'GET',
            headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            redirect: 'error',
            signal: AbortSignal.timeout(20000)
          });
          if (!r.ok)
            throw new PlatformError(
              'Relay rejected the request. Check its status, host features and destination settings.'
            );
          return r.json();
        };
        if (op === 'prepare') {
          studioBusy = true;
          const view = await request('/api/v3/view');
          const chosen = (input.draft.selected || []).map(id => ({
            r: input.draft.resolutions?.[id] || '',
            q: input.draft.qualities?.[id] || {}
          }));
          if (chosen.some(x => x.r) && !view.capabilities?.destinationResolution)
            throw new PlatformError(
              'Update the relay to support per-destination resolution before preparing this stream.'
            );
          if (
            chosen.some(
              x => x.q.bitrateKbps || x.q.fps || ['2560x1440', '1600x900', '640x360'].includes(x.r)
            ) &&
            !(view.capabilities?.destinationQuality >= 2)
          )
            throw new PlatformError(
              'Update the relay to 1.2.0 to use per-destination bitrate, frame rate, 1440p, 900p or 360p.'
            );
          if (view.capabilities?.verifiedProduction !== 2)
            throw new PlatformError('Update your relay server to 0.7.1 first.');
          if (view.status.broadcast || ['starting', 'ending', 'held'].includes(view.status.state))
            throw new PlatformError('End the current stream and stop OBS before preparing another.');
          if (input.draft.record && !view.capabilities.recording)
            throw new PlatformError('Server recording is disabled by its host.');
          if (input.draft.selected.length > 1 && view.capabilities.multipleDestinations === false)
            throw new PlatformError('Multiple destinations disabled by host.');
          const report = value => win.webContents.send?.('studio-progress', value);
          report({ message: 'Checking platform access…' });
          studio.validate(input.draft);
          if (!/^[a-f0-9-]{36}$/.test(input.draft.id)) throw new PlatformError('Click New stream first.');
          await request('/api/v3/production-clear', {});
          // Kick's title result stays here; the relay gets only the stream's destinations.
          const { kick, ...production } = await studio.prepare(input.draft, report);
          const current = servers.load();
          if (current.selectedKey !== server.key)
            throw new PlatformError('Selected server changed. Reconnect and retry.');
          report({ message: 'Saving selected destinations to the server…' });
          await request('/api/v3/production', production);
          report({ message: 'Verifying the server saved your destinations…' });
          const confirmed = (await request('/api/v3/view')).me?.production;
          if (
            confirmed &&
            JSON.stringify(
              confirmed.destinations.map(d => [d.resolution || null, d.bitrateKbps ?? null, d.fps ?? null])
            ) !==
              JSON.stringify(
                production.destinations.map(d => [d.resolution || null, d.bitrateKbps ?? null, d.fps ?? null])
              )
          )
            throw new PlatformError('Relay resolution settings could not be confirmed. Do not start OBS.');
          if (
            !confirmed ||
            confirmed.id !== production.id ||
            confirmed.title !== production.title ||
            confirmed.record !== production.record ||
            JSON.stringify(confirmed.destinations.map(d => d.id)) !==
              JSON.stringify(production.destinations.map(d => d.id))
          )
            throw new PlatformError(
              'Server destinations could not be confirmed. Do not start OBS; retry preparation.'
            );
          return {
            ok: true,
            data: {
              ...studio.snapshot(),
              ready: true,
              ...(kick ? { kick } : {}),
              destinations: confirmed.destinations,
              broadcastId: input.draft.selected.includes('youtube')
                ? studio.db.streamDrafts[input.draft.id].broadcastId || ''
                : ''
            }
          };
        }
        if (op === 'download') {
          if (!/^[a-f0-9-]{36}$/.test(input.id)) throw new PlatformError('Invalid recording.');
          const chosen = await dialog.showSaveDialog(win, {
            title: 'Download recording',
            defaultPath:
              (String(input.title || 'stream')
                .replace(/[^a-zA-Z0-9 _-]/g, '')
                .slice(0, 70) || 'stream') + '.ts',
            filters: [{ name: 'MPEG-TS video', extensions: ['ts'] }]
          });
          if (chosen.canceled) return { ok: true, data: { cancelled: true } };
          const tmp = chosen.filePath + '.partial-' + require('node:crypto').randomUUID();
          try {
            const r = await fetch(origin + '/api/v3/recordings/' + input.id + '/download', {
              headers,
              redirect: 'error',
              signal: AbortSignal.timeout(3600000)
            });
            if (!r.ok || !r.body) throw Error();
            const { pipeline } = require('node:stream/promises'),
              { Readable } = require('node:stream');
            await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
            fs.renameSync(tmp, chosen.filePath);
            return { ok: true, data: { saved: true } };
          } catch {
            fs.rmSync(tmp, { force: true });
            throw new PlatformError('Download did not complete. Retry when the server is available.');
          }
        }
        throw new PlatformError('Unknown studio command.');
      } catch (e) {
        return {
          ok: false,
          error:
            e instanceof PlatformError
              ? e.message
              : 'Studio action failed. Saved account settings were kept.',
          platform: ['twitch', 'youtube'].includes(e.platform) ? e.platform : '',
          reconnect: e.reason === 'reconnect'
        };
      } finally {
        if (op === 'prepare') studioBusy = false;
      }
    });
    studioQueue = task.catch(() => {});
    return task;
  });
  win.loadFile(home);
});
// OBS plugins that did not load (from the running OBS's newest log: the included OBS's or the user's own), and the
// health of the drive recordings go to (drive-health.cjs). Neither ever takes long or throws.
let driveHealth = null;
async function pcChecks(recordDir) {
  const diag = require('./obs-diagnose.cjs');
  let plugins = [];
  try {
    const dir = diag.configDir({ bundledRoot: bundledOBS?.running ? bundledOBS.found?.root || '' : '' });
    if (dir) plugins = diag.readFacts(dir).plugins || [];
  } catch {}
  driveHealth ||= require('./drive-health.cjs').create();
  const drive = await Promise.race([
    driveHealth(recordDir || app.getPath('videos')).catch(() => null),
    new Promise(r => setTimeout(r, 25000, null))
  ]);
  return {
    plugins: plugins.map(p => ({ ...p, text: diag.pluginText(p) })),
    drive: drive && { drive: drive.drive, level: drive.level, text: drive.text }
  };
}
// First start of the included OBS: add a Display Capture to the empty default scene so the
// stream shows something straight away. Runs once (marker file in the OBS config folder).
async function firstRunScene() {
  const marker = path.join(bundledOBS.found.root, 'config', 'obs-studio', 'universalcollab-setup.json');
  if (fs.existsSync(marker)) return;
  const { currentProgramSceneName: sceneName } = await obs.request('GetCurrentProgramScene');
  const { sceneItems } = await obs.request('GetSceneItemList', { sceneName });
  if (!sceneItems.length) {
    const kind = process.platform === 'win32' ? 'monitor_capture' : 'xshm_input';
    await obs.request('CreateInput', {
      sceneName,
      inputName: 'Display Capture',
      inputKind: kind,
      inputSettings: {}
    });
  }
  fs.writeFileSync(marker, JSON.stringify({ setup: new Date().toISOString() }));
}
let quitAfterCamera = false,
  quitAfterOBS = false;
// Quitting never hangs: once the app is closing OBS (or OBS is not answering), it exits within 20 seconds whatever
// happens (shutdown.cjs). A downloaded update is still installed, and the app reopens when that was asked for.
const forceQuitSoon = require('./shutdown.cjs').forceQuit({
  app,
  note: text => {
    try {
      fs.appendFileSync(
        path.join(app.getPath('userData'), 'renderer-problems.log'),
        new Date().toISOString() + ' ' + text + '\n'
      );
    } catch {}
  },
  before: () => {
    try {
      appUpdate?.apply();
    } catch {}
    if (relaunchAfterQuit) app.relaunch();
  }
});
app.on('before-quit', e => {
  // Close OBS with the app: the included OBS always, your own OBS when "Close my OBS when UniversalCollab
  // closes" is on (own-obs.cjs). Stop its stream and recording first so files are finished.
  let closeOwn = false;
  try {
    closeOwn =
      !bundledOBS?.running &&
      (ownOBS ||= require('./own-obs.cjs').create({
        app,
        dialog,
        getWindow: () => win,
        displays: () =>
          require('electron')
            .screen.getAllDisplays()
            .map(d => d.bounds)
      })).closeOnQuit;
  } catch {}
  if (!quitAfterOBS && (bundledOBS?.running || closeOwn)) {
    quitAfterOBS = true;
    e.preventDefault();
    (async () => {
      let busy = false;
      // OBS crashed or frozen: asking it can take a while; the question to the user is not timed.
      const asked = setTimeout(forceQuitSoon, 12000);
      if (obs?.ready)
        try {
          const [st, rec] = await Promise.all([
            obs.request('GetStreamStatus'),
            obs.request('GetRecordStatus')
          ]);
          busy = !!(st.outputActive || rec.outputActive || obsControls?.sceneRec);
        } catch {}
      clearTimeout(asked);
      if (busy) {
        const { response } = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
          type: 'question',
          // No Cancel: the window may already be closed when the app quits.
          buttons: ['Stop and quit', 'Keep OBS running'],
          defaultId: 0,
          cancelId: 1,
          title: 'UniversalCollab',
          message: 'OBS is still streaming or recording.',
          detail:
            'Stop and quit ends the stream and recording and closes OBS. Keep OBS running leaves it going in the system tray; the app reconnects to it next time.'
        });
        if (response === 1) return app.quit();
        forceQuitSoon();
        await Promise.race([
          Promise.all([
            obs.request('StopStream').catch(() => {}),
            obs.request('StopRecord').catch(() => {}),
            // The recording scene (Source Record), so its file is finished too.
            obsControls?.sceneStop(obsControls.sceneRec?.scene).catch(() => {})
          ]),
          new Promise(r => setTimeout(r, 3000))
        ]);
      }
      forceQuitSoon();
      obs?.close();
      if (bundledOBS?.running) await bundledOBS.stop();
      else await ownOBS.close();
      app.quit();
    })().catch(() => app.quit());
    return;
  }
  if (!quitAfterCamera && obsControls?.ownVirtualCam && obs?.ready) {
    quitAfterCamera = true;
    e.preventDefault();
    Promise.race([
      obs.request('StopVirtualCam').catch(() => {}),
      new Promise(r => setTimeout(r, 1500))
    ]).finally(() => app.quit());
    return;
  }
  obs?.close();
  platforms?.dispose();
});
// Install a downloaded app update once everything else has closed.
app.on('will-quit', () => {
  if (relaunchAfterQuit) app.relaunch();
  try {
    // Back up the settings first (settings-backup.cjs), so they can be restored if the new version has a problem.
    const pendingUpdate = appUpdate?.status();
    if (pendingUpdate?.state === 'ready') {
      try {
        session.defaultSession.flushStorageData();
      } catch {}
      try {
        settingsBackups.snapshot('Before updating to ' + pendingUpdate.latest.version, {
          from: app.getVersion(),
          to: pendingUpdate.latest.version
        });
      } catch {}
    }
    appUpdate?.apply();
  } catch (e) {
    try {
      fs.appendFileSync(
        path.join(app.getPath('userData'), 'app-update.log'),
        new Date().toISOString() + ' ' + e.message + '\n'
      );
    } catch {}
  }
});
app.on('window-all-closed', () => app.quit());
