// Opens DesktopSource/portal.html in headless Chromium with a fake desktop bridge:
// a connected relay, a connected OBS with two audio inputs, and setup already completed.
// window.calls records every bridge call; window.emitOBS(event) sends an OBS event to the page.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
// source: the DesktopSource folder to load (default: this repo's). initScript: runs in the page before the app
// starts (with initArg), e.g. to set window.relayHook = async q => reply, which can answer a relay request itself.
// expose: { name: fn } makes Node functions callable from the page (for example to forward requests to a real relay).
export async function openStudio({
  viewport = { width: 1500, height: 1000 },
  source = new URL('../../DesktopSource/', import.meta.url).pathname,
  initScript,
  initArg,
  expose = {}
} = {}) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage({ viewport }),
    errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // The app's stylesheets, as main.cjs hands them to theme.js.
  await page.addInitScript(
    styles => (window.fakeThemeStyles = styles),
    ['portal.css', 'studio-ui-v2.css', 'integrated-assist.css'].map(name => ({
      name,
      text: fs.readFileSync(new URL('../../DesktopSource/' + name, import.meta.url), 'utf8')
    }))
  );
  await page.addInitScript(() => {
    localStorage.setItem('uc-ui5-setup', 'true');
    window.calls = [];
    window.live = false;
    window.obsStreaming = false;
    window.settings = { overlays: [], fallback: [], fallbackTimeoutMinutes: 0 };
    let obsListener = null;
    window.emitOBS = e => obsListener?.(e);
    const mixer = [
      { inputName: 'Mic', inputVolumeDb: -6, inputVolumeMul: 0.5, inputMuted: false },
      { inputName: 'Desktop Audio', inputVolumeDb: 0, inputVolumeMul: 1, inputMuted: false }
    ];
    const account = { accounts: {}, configured: {}, auth: {}, chats: {}, messages: [] };
    window.relayDesktop = {
      loadServers: async () => ({
        schemaVersion: 1,
        selectedKey: 'one',
        servers: [
          {
            key: 'one',
            nickname: 'Home',
            id: 'alice',
            token: 'x'.repeat(32),
            address: 'http://127.0.0.1:25560'
          }
        ]
      }),
      saveServers: async v => {
        window.savedServers = structuredClone(v);
      },
      loadLocalProfile: async () => ({ displayName: 'Bug' }),
      saveLocalProfile: async () => {},
      copy: async () => {},
      // Pictures live in the main process (by content hash); browser pages are captured there too.
      layoutMedia: async input => {
        calls.push({ layoutMedia: input.op });
        window.pictureStore ??= new Map();
        if (input.op === 'put') {
          const hash = [...Array(64)].map((_, i) => ((input.dataUrl.length + i) % 16).toString(16)).join('');
          window.pictureStore.set(hash, input.dataUrl);
          return { ok: true, hash };
        }
        if (input.op === 'get')
          return window.pictureStore.has(input.hash)
            ? { ok: true, dataUrl: window.pictureStore.get(input.hash) }
            : { ok: false, error: 'Picture not found on this computer.' };
        return { ok: false, error: 'Unknown picture action.' };
      },
      browserSource: async input => {
        calls.push({ browserSource: input.op, input });
        return input.op === 'frames' ? { ok: true, frames: [] } : { ok: true, limit: 4, skipped: 0 };
      },
      onPlatforms: () => {},
      platform: async (op, input) => {
        calls.push({ op, input });
        // Stream markers and the post-stream report.
        if (op === 'twitch-marker') {
          if (window.twitchMarkerFail) throw Error(window.twitchMarkerFail);
          return { position: 65 };
        }
        if (op === 'live-viewers') return window.fakeViewers || { twitch: null, youtube: null };
        return op === 'categories' || op === 'youtube-categories' || op === 'broadcasts' ? [] : account;
      },
      studio: async (op, input = {}) => {
        calls.push({ op, input });
        return { custom: [], drafts: [] };
      },
      themeStyles: () => window.fakeThemeStyles,
      // Go-live announcements: tests set window.fakeDiscord ({ id }) or window.announceFail (an error text).
      announce: async input => {
        calls.push({ announce: input.op, input });
        if (input.op === 'save-discord')
          window.fakeDiscord = { configured: true, id: '123456789', thread: false };
        if (input.op === 'remove-discord') window.fakeDiscord = null;
        if (input.op === 'post' && window.announceFail) return { ok: false, error: window.announceFail };
        return {
          ok: true,
          data: input.op === 'post' ? { posted: true } : { discord: window.fakeDiscord || null }
        };
      },
      onOBS: fn => {
        obsListener = fn;
        return () => {
          obsListener = null;
        };
      },
      // Stream Deck control: tests drive window.remoteCommand and read window.remoteReplies / remoteStateLast.
      remote: async input => {
        calls.push({ remote: input.op });
        return {
          ok: true,
          enabled: input.op === 'enable',
          port: 18750,
          clients: 0,
          paired: input.op === 'enable'
        };
      },
      onRemoteCommand: callback => {
        window.remoteCommand = callback;
      },
      remoteReply: result => (window.remoteReplies ||= []).push(result),
      remoteState: state => {
        window.remoteStateLast = state;
      },
      themeStyles: () => window.fakeThemeStyles,
      // Chat voice for the stream: tests set window.chatVoiceFail (an error text) to make it fail.
      chatVoice: async input => {
        calls.push({ chatVoice: input.op, input });
        if (window.chatVoiceFail) return { ok: false, error: window.chatVoiceFail };
        return { ok: true, data: { queued: true } };
      },
      // End credits and alerts overlays: tests read window.overlayUpdates.
      overlays: async input => {
        calls.push({ overlays: input.op, input });
        if (input.op === 'update') (window.overlayUpdates ||= []).push(input);
        if (input.op === 'timer') (window.timerUpdates ||= []).push(input.timer);
        return {
          ok: true,
          data: {
            urls: {
              credits: 'http://127.0.0.1:18752/o/t/credits',
              alerts: 'http://127.0.0.1:18752/o/t/alerts',
              timer: 'http://127.0.0.1:18752/o/t/timer'
            }
          }
        };
      },
      // Keyboard shortcuts: tests press keys with window.pressHotkey({ action, name }).
      hotkeys: async input => {
        calls.push({ hotkeys: input.op, input });
        window.hotkeyState ||= {
          enabled: false,
          keys: {
            clip: 'Ctrl+Alt+C',
            record: 'Ctrl+Alt+R',
            afk: 'Ctrl+Alt+A',
            'studio-mode': '',
            transition: 'Ctrl+Alt+T',
            mute: 'Ctrl+Alt+M'
          },
          muteSource: '',
          failed: [],
          actions: ['clip', 'record', 'afk', 'studio-mode', 'transition', 'mute']
        };
        if (input.op === 'set') {
          if ('enabled' in input) window.hotkeyState.enabled = input.enabled;
          if (input.keys) Object.assign(window.hotkeyState.keys, input.keys);
          if ('muteSource' in input) window.hotkeyState.muteSource = input.muteSource;
        }
        return { ok: true, data: window.hotkeyState };
      },
      onHotkey: callback => {
        window.pressHotkey = callback;
      },
      // Free space on this PC: tests set window.fakeDisk.
      diskSpace: async () =>
        window.fakeDisk ? { ok: true, data: window.fakeDisk } : { ok: false, error: 'n/a' },
      // App updates: tests set window.appUpdateState and push changes through window.appUpdatePush.
      appUpdate: async input => {
        calls.push({ appUpdate: input.op, input });
        if (input.op === 'backups')
          return { ok: true, data: window.fakeBackups || { restored: null, backups: [] } };
        if (input.op === 'restore-backup') return { ok: true, data: null };
        window.appUpdateState ||= {
          version: '1.2.0-preview.2',
          repo: 'JBug20/universalcollab-app',
          auto: true,
          signed: true,
          state: 'idle'
        };
        if (input.op === 'set-auto') window.appUpdateState.auto = input.auto;
        return { ok: true, data: window.appUpdateState };
      },
      onAppUpdate: callback => {
        window.appUpdatePush = callback;
      },
      // Vertical clips: tests set window.verticalFail (an error text).
      verticalClip: async input => {
        calls.push({ vertical: input });
        const push = d => window.verticalClipPush?.(d);
        const file = input.file.replace(/\.mp4$/, ' (vertical).mp4');
        push({ state: 'making', file: input.file, waiting: 0 });
        push({ state: 'progress', file: input.file, t: 42, d: 60, waiting: 1 });
        if (window.verticalFail) {
          push({ state: 'failed', file: input.file, error: window.verticalFail, waiting: 0 });
          return { ok: false, error: window.verticalFail };
        }
        if (window.verticalHold) await window.verticalHold;
        push({ state: 'done', file: input.file, out: file, name: file.split(/[\\/]/).pop(), waiting: 0 });
        return { ok: true, data: { file: file.split(/[\\/]/).pop(), path: file } };
      },
      onVerticalClip: fn => {
        window.verticalClipPush = fn;
      },
      // Post-stream reports: kept in window.fakeReports.
      streamReports: async input => {
        calls.push({ reports: input.op, input });
        window.fakeReports ||= [];
        if (input.op === 'save') {
          window.fakeReports.unshift({
            report: input.report,
            text: input.text,
            path: 'D:\\Rec\\Stream report.txt'
          });
          return { ok: true, data: { file: 'Stream report.txt', path: 'D:\\Rec\\Stream report.txt' } };
        }
        // Where report files go: window.fakeReportFolder; Change… picks window.fakeReportPick.
        if (input.op === 'folder') return { ok: true, data: { folder: window.fakeReportFolder || '' } };
        if (input.op === 'choose-folder') {
          if (window.fakeReportPick) window.fakeReportFolder = window.fakeReportPick;
          return {
            ok: true,
            data: {
              folder: window.fakeReportFolder || '',
              ...(window.fakeReportPick ? {} : { canceled: true })
            }
          };
        }
        if (input.op === 'reset-folder') {
          window.fakeReportFolder = '';
          return { ok: true, data: { folder: '' } };
        }
        if (input.op === 'list')
          return {
            ok: true,
            data: window.fakeReports.map(r => ({
              id: r.report.id,
              title: r.report.title,
              startedAt: r.report.startedAt,
              endedAt: r.report.endedAt
            }))
          };
        const r = window.fakeReports.find(r => r.report.id === input.id);
        if (input.op === 'get')
          return { ok: true, data: { report: r.report, path: r.path, file: 'Stream report.txt' } };
        return { ok: true, data: {} };
      },
      // Gaming PC helper: window.fakeGamePc holds the state.
      gamePc: async input => {
        calls.push({ gamePc: input.op });
        const g = (window.fakeGamePc ||= {
          enabled: false,
          port: 18752,
          paired: false,
          addresses: ['192.168.1.20'],
          helpers: [],
          covered: false,
          coverError: '',
          lastChange: 0,
          error: '',
          settings: { modifier: 'shift', key: 'Tab', guide: true, hide: '', text: 'One moment…' },
          keys: ['Tab', 'F1', 'F2'],
          modifiers: ['none', 'shift', 'ctrl', 'alt']
        });
        if (input.op === 'enable') g.enabled = g.paired = true;
        if (input.op === 'disable') g.enabled = false;
        if (input.op === 'settings') g.settings = { ...g.settings, ...input.settings };
        if (input.op === 'uncover') g.covered = false;
        if (input.op === 'save-helper')
          return { ok: true, data: { ...g, saved: 'E:\\UniversalCollab game helper' } };
        return { ok: true, data: { ...g } };
      },
      onGamePc: callback => (window.gamePcEvent = callback),
      // Connection test: tests set window.fakeUpload ({ mbps } or { error }).
      connectionTest: async input => {
        calls.push({ connection: input.op });
        const u = window.fakeUpload || { mbps: 20 };
        return u.error
          ? { ok: false, error: u.error }
          : { ok: true, data: { mbps: u.mbps, bytes: 1, seconds: 8 } };
      },
      // Clips library: window.fakeClips holds the clips.
      clipsLibrary: async input => {
        calls.push({ clips: input.op, input });
        window.fakeClips ||= [];
        const c = window.fakeClips.find(x => x.path === input.path);
        if (input.op === 'list') return { ok: true, data: { clips: window.fakeClips, folder: 'D:\\Rec' } };
        if (!c) return { ok: false, error: 'That clip is not in the library. Press Refresh.' };
        if (input.op === 'rename') {
          c.name = input.name + '.mp4';
          c.path = 'D:\\Rec\\' + c.name;
          return { ok: true, data: { path: c.path } };
        }
        if (input.op === 'delete') {
          window.fakeClips = window.fakeClips.filter(x => x !== c);
          return { ok: true, data: { removed: true } };
        }
        return { ok: true, data: {} };
      },
      // Stream labels: the files written are kept in window.labelFiles; Add to OBS is recorded.
      streamLabels: async input => {
        calls.push({ labels: input.op, input });
        if (input.op === 'write') window.labelFiles = { ...(window.labelFiles || {}), ...input.labels };
        if (input.op === 'add-to-obs') {
          if (window.labelsOBSFail) return { ok: false, error: window.labelsOBSFail };
          return { ok: true, data: { source: 'Label: ' + input.id, scene: 'Live', file: 'x.txt' } };
        }
        return { ok: true, data: { folder: 'C:\\Users\\me\\Documents\\UniversalCollab\\Stream Labels' } };
      },
      // Go-live announcements: tests set window.fakeDiscord ({ id }) or window.announceFail (an error text).
      announce: async input => {
        calls.push({ announce: input.op, input });
        if (input.op === 'save-discord')
          window.fakeDiscord = { configured: true, id: '123456789', thread: false };
        if (input.op === 'remove-discord') window.fakeDiscord = null;
        if (input.op === 'post' && window.announceFail) return { ok: false, error: window.announceFail };
        return {
          ok: true,
          data: input.op === 'post' ? { posted: true } : { discord: window.fakeDiscord || null }
        };
      },
      obs: async (op, input = {}) => {
        calls.push({ obs: op, input });
        if (op === 'state' || op === 'connect' || op === 'auto-connect')
          return { connected: !window.obsDown };
        if (op === 'scene-switch') {
          window.fakeCurrent = input.sceneName;
          return {};
        }
        if (op === 'snapshot')
          return {
            connected: true,
            scenes: (window.fakeScenes || ['Main']).map(sceneName => ({ sceneName })),
            current: window.fakeCurrent || 'Main',
            preview: window.fakePreview || '',
            sceneName: window.fakeCurrent || 'Main',
            items: [],
            inputs: mixer.map(m => ({ inputName: m.inputName })),
            mixer,
            stream: { outputActive: window.obsStreaming, ...window.obsStreamExtra },
            record: {
              outputActive: !!window.obsRecording,
              outputPaused: !!window.obsPaused,
              outputDuration: window.obsRecording ? (window.recordMs ?? 90000) : 0,
              programActive: !!window.obsRecording && window.obsRecordingWhat !== 'scene',
              scene:
                window.obsRecording && input.recordScene && window.obsRecordingWhat !== 'program'
                  ? { scene: input.recordScene, active: true, since: Date.now() }
                  : null
            },
            virtualCam: window.obsVirtualCam ?? null,
            // Studio mode: window.obsStudio = { enabled, preview } makes OBS report it.
            ...(window.obsStudio
              ? {
                  studioMode: !!window.obsStudio.enabled,
                  preview: window.obsStudio.preview || window.fakePreview || null
                }
              : {}),
            available: window.obsStudio ? ['SetStudioModeEnabled'] : []
          };
        if (op === 'game-cover-sources')
          return { sources: ['Elgato 4K Pro', 'Webcam'], guess: 'Elgato 4K Pro' };
        if (op === 'game-cover-setup') return { sceneName: window.fakeCurrent || 'Main', text: input.text };
        if (op === 'game-cover') return { covered: input.on, how: 'cover' };
        if (op === 'studio-mode') {
          window.obsStudio = { ...window.obsStudio, enabled: !!input.enabled };
          return { studioMode: !!input.enabled };
        }
        if (op === 'virtualcam') {
          window.obsVirtualCam = !!input.enabled;
          return { active: !!input.enabled, startedByApp: true };
        }
        if (op === 'start') {
          window.obsStreaming = true;
          return {};
        }
        if (op === 'stream-stop') {
          window.obsStreaming = false;
          return {};
        }
        // Plugin and recordings drive checks (main.cjs pcChecks): tests set window.fakePcChecks.
        // Live performance (obs-perf.js): tests set window.fakePerf, a function giving the next sample.
        if (op === 'perf') return window.fakePerf ? window.fakePerf() : null;
        // POV feed (pov-feed.js): window.fakePov is OBS's POV state.
        if (op === 'pov-status')
          return {
            installed: true,
            scenes: (window.fakeScenes || ['Main']).slice(),
            on: false,
            ...(window.fakePov || {})
          };
        if (op === 'pov-setup') {
          const h = input.height || 720;
          window.fakePov = {
            on: true,
            scene: input.scene,
            width: Math.round((h * 16) / 9 / 2) * 2,
            height: h,
            fps: input.fps || 30,
            bitrate: { 540: 1500, 720: 2500, 1080: 4500 }[h]
          };
          return { scene: input.scene, ...window.fakePov };
        }
        if (op === 'pov-preview') {
          if (window.fakePov?.on) window.fakePov = { ...window.fakePov, preview: !!input.enabled };
          return { on: !!window.fakePov?.on, preview: !!(window.fakePov?.on && input.enabled) };
        }
        if (op === 'pov-off') {
          window.fakePov = { on: false };
          return { on: false, removed: [] };
        }
        if (op === 'pov-make-scene') {
          const name = input.from + ' POV';
          window.fakeScenes = [...(window.fakeScenes || ['Main']), name];
          return { scene: name, left: input.leaveOut || [] };
        }
        // Capture sources and their sizes (capture-watch.js, readiness): tests set window.fakeCaptures.
        if (op === 'captures') return window.fakeCaptures || [];
        if (op === 'pc-checks') return window.fakePcChecks || { plugins: [], drive: null };
        if (op === 'readiness')
          return (
            window.fakeReadiness || {
              mode: 'Simple',
              encoder: 'x264',
              audioEncoder: '',
              video: { outputWidth: 1920, outputHeight: 1080, fpsNumerator: 60, fpsDenominator: 1 },
              streaming: !!window.obsStreaming,
              recording: !!window.obsRecording,
              replay: { supported: true, enabled: true, active: false },
              recordFolder: { ok: true, folder: 'D:\\Rec' }
            }
          );
        if (op === 'record-start') {
          window.obsRecording = true;
          window.obsRecordingWhat = input.recordScene ? input.recordWhat || 'program' : 'program';
          // Vertical recording (Aitum Vertical): tests set window.fakeVertical ({ installed, canvas, error }).
          if (input.recordVertical) {
            const v = window.fakeVertical || { installed: true, canvas: true };
            return {
              vertical: v.error ? { active: false, error: v.error } : { active: true }
            };
          }
          return {};
        }
        // Live captions (LocalVocal): window.fakeCaptions holds the state; tests set installed: false to remove it.
        if (op.startsWith('captions-')) {
          const c = (window.fakeCaptions ||= { installed: true, mic: '', on: false, model: '' });
          if (op === 'captions-setup') {
            c.mic = input.mic;
            c.model = 'Whisper Tiny English (74Mb)';
            c.setupInput = input;
          }
          if (op === 'captions-on' || op === 'captions-off' || op === 'captions-toggle') {
            if (!c.mic) throw Error('Set up live captions first (Tools → Live captions).');
            c.on = op === 'captions-toggle' ? !c.on : op === 'captions-on';
            return { on: c.on, mic: c.mic };
          }
          if (op === 'captions-reset') {
            if (!c.on) throw Error('Captions are off, so there is nothing to reset.');
            c.resets = (c.resets || 0) + 1;
            return { on: true, mic: c.mic, reset: true };
          }
          if (op === 'captions-add-scene') return { scene: 'Main', added: true };
          if (op === 'captions-style')
            return {
              font: 'Arial',
              size: 56,
              bold: true,
              color: '#ffffff',
              outline: true,
              outlineColor: '#000000',
              background: false,
              backgroundColor: '#000000',
              backgroundOpacity: 60,
              canBackground: true,
              ...(c.look || {})
            };
          if (op === 'captions-style-set') {
            c.look = { ...input };
            delete c.look.serverKey;
            return { ...c.look, canBackground: true };
          }
          if (op === 'captions-live')
            return {
              setUp: !!c.mic,
              on: !!c.on,
              text: c.text || '',
              translated: c.translated || '',
              muted: !!c.muted,
              mic: c.mic
            };
          if (op === 'captions-page') return {};
          return {
            installed: c.installed,
            inputs: ['Mic/Aux', 'Desktop Audio'],
            suggested: 'Mic/Aux',
            setUp: !!c.mic,
            on: c.on,
            mic: c.mic,
            model: c.model,
            textSource: !!c.mic
          };
        }
        if (op === 'vertical-info')
          return {
            installed: true,
            canvas: true,
            version: '1.6.2',
            recording: false,
            page: 'https://obsproject.com/forum/resources/aitum-vertical.1715/',
            ...(window.fakeVertical || {})
          };
        // Recording scene (Source Record): tests set window.fakeSourceRecord.
        if (op === 'scene-record-info')
          return {
            installed: true,
            page: 'https://obsproject.com/forum/resources/source-record.1285/',
            ...(window.fakeSourceRecord || {}),
            ...(input.recordScene ? { scene: input.recordScene, active: !!window.obsRecording } : {})
          };
        if (op === 'record-pause') {
          window.obsPaused = !window.obsPaused;
          return { paused: window.obsPaused };
        }
        if (op === 'record-split') {
          window.splits = (window.splits || 0) + 1;
          if (window.splitFail) throw Error(window.splitFail);
          return { program: true, scene: false };
        }
        // Clip: tests set window.clipPath for a saved clip.
        if (op === 'clip' && window.clipPath)
          return { supported: true, active: true, saved: true, path: window.clipPath };
        if (op === 'record-chapter') return { program: !!window.obsRecording, scene: false };
        if (op === 'record-stop') {
          window.obsRecording = false;
          window.obsPaused = false;
          return {};
        }
        if (op === 'preview') return { image: 'data:image/jpeg;base64,AAAA' };
        // OBS scene editor: tests set window.fakeEditor = { base, items } for the scene being edited.
        const fe = window.fakeEditor;
        const feItem = () => fe?.items.find(i => i.sceneItemId === input.id);
        if (op === 'editor-state')
          return { sceneName: input.sceneName, base: fe.base, items: structuredClone(fe.items) };
        if (op === 'scene-image') return { image: 'data:image/jpeg;base64,AAAA' };
        if (op === 'item-transform') {
          if (feItem().sceneItemLocked) throw Error('This source is locked. Unlock it to move or resize it.');
          Object.assign(feItem().sceneItemTransform, input.transform);
          return {};
        }
        if (fe && op === 'source-lock') feItem().sceneItemLocked = input.locked;
        if (fe && op === 'source-delete') fe.items = fe.items.filter(i => i.sceneItemId !== input.id);
        if (fe && op === 'source-order') {
          const it = feItem();
          fe.items = fe.items.filter(i => i !== it);
          fe.items.splice(input.index, 0, it);
          fe.items.forEach((i, n) => (i.sceneItemIndex = n));
        }
        if (fe && op === 'source-visible') feItem().sceneItemEnabled = input.enabled;
        if (op === 'settings')
          return {
            video: {
              baseWidth: 1920,
              baseHeight: 1080,
              outputWidth: 1920,
              outputHeight: 1080,
              fpsNumerator: 30,
              fpsDenominator: 1
            },
            // Tests set window.fakeRecordDir for OBS's recordings folder.
            record: window.fakeRecordDir ? { recordDirectory: window.fakeRecordDir } : null
          };
        return {};
      },
      request: async q => {
        calls.push(q);
        if (window.relayHook) {
          const reply = await window.relayHook(q);
          if (reply !== undefined) return reply;
        }
        if (q.route.endsWith('/secrets'))
          return {
            obsServer: 'rtmp://secret/live',
            obsKey: 'SECRET',
            loginToken: 'x'.repeat(32),
            destinationBaseUrl: '',
            destinationStreamKey: ''
          };
        if (q.route.endsWith('/recordings')) return { items: [] };
        // Relay health: tests set window.fakeHealth.
        if (q.route.endsWith('/health') && window.fakeHealth) return window.fakeHealth;
        if (q.route.endsWith('/settings')) settings = { ...settings, ...q.body };
        if (q.route.endsWith('/end')) live = false;
        // Manual fallback ("Show fallback now", AFK).
        if (q.route.endsWith('/force-fallback')) window.forcedFallback = true;
        if (q.route.endsWith('/restore-primary')) window.forcedFallback = false;
        // 1.2.0 media-sources routes: frames for text, picture and browser sources.
        if (q.route.endsWith('/media-frame')) return { ok: true, accepted: (q.body?.frames || []).length };
        return {
          capabilities: {
            production: 1,
            verifiedProduction: 2,
            streamCanvas: 1,
            recording: true,
            multipleDestinations: true,
            pictureInPicture: true,
            chatOverlays: true,
            collaboratorFallback: true,
            manualFallback: true,
            fallbackTimeout: true,
            povLabels: true,
            streamHealth: true,
            // 1.2.0 relay: text, picture and browser sources (media-sources API). A test can override
            // these with window.relayCaps, e.g. { mediaSourcesApi: undefined } for a relay without them.
            mediaSourcesApi: 1,
            mediaSources: true,
            ...window.relayCaps
          },
          me: { id: 'alice', settings, destinationConfigured: true },
          status: {
            state: live ? 'live' : 'ready',
            broadcast: live,
            held: false,
            forcedFallback: !!window.forcedFallback,
            source: window.forcedFallback ? 'fallback' : 'primary',
            pictureInPicture: true,
            collabFallback: true,
            width: 1920,
            height: 1080,
            fps: 30,
            ...window.statusExtra
          },
          peers: [
            { id: 'bob', online: true },
            { id: 'cat', online: true },
            { id: 'dan', online: true }
          ],
          requests: [
            { owner: 'alice', peer: 'bob', kind: 'fallback', status: 'approved' },
            // Picture-in-picture approvals, for layout tests.
            ...['bob', 'cat', 'dan'].map(peer => ({
              owner: 'alice',
              peer,
              kind: 'video',
              status: 'approved'
            }))
          ]
        };
      }
    };
  });
  for (const [name, fn] of Object.entries(expose)) await page.exposeFunction(name, fn);
  if (initScript) await page.addInitScript(initScript, initArg);
  await page.goto('file://' + source.replace(/\/?$/, '/') + 'portal.html');
  return { browser, page, errors };
}

// Tools → a group window (On screen, Going live, Recording & clips, Controls) → a tool in its list.
export async function openFromTools(page, label) {
  const hub = await page.evaluate(
    label =>
      Object.values(window.toolWindows.hubs).find(h => h.tools.some(t => t[1].startsWith(label)))?.title,
    label
  );
  if (!hub) throw Error('No Tools group has ' + label);
  if (!(await page.locator('.app-menu[open]').count()))
    await page.locator('.app-menu > summary', { hasText: 'Tools' }).click();
  await page.locator('.app-menu[open] .menu-popup button.menu-group > strong', { hasText: hub }).click();
  await page.locator('dialog.uc-hub-window[open] .uc-hub-item', { hasText: label }).click();
}
