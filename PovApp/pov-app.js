'use strict';
// UniversalCollab POV window: sign in to the relay, connect OBS, send your POV (always while the app is open), and
// optionally put a collaborator's POV into one of your OBS scenes.
(() => {
  const bridge = window.povBridge;
  const $ = id => document.getElementById(id);
  const KEY = 'uc-pov-app';
  // Sources usually left out of a POV scene: VTuber/PNGtuber models, alerts and chat boxes (as UniversalCollab).
  const LEAVE = /vtube|vts\b|model|avatar|live2d|veado|vnyan|warudo|vseeface|pngtuber|alert|chat/i;
  let pref = { address: '', username: '', port: 4455, height: 720, fps: 30, scene: '', sending: false };
  try {
    pref = { ...pref, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(pref));
    } catch {}
  };
  const call = async (op, input) => {
    const r = await bridge.call(op, input);
    if (!r?.ok) throw Error(r?.error || 'Something went wrong.');
    return r.data;
  };
  const say = (id, text, bad = false) => {
    $(id).textContent = text;
    $(id).classList.toggle('bad', bad);
  };
  const dot = (id, state) => ($(id).dataset.state = state);
  let account = null,
    obsOn = false,
    status = null,
    relayState = null,
    sendingSince = 0,
    busy = false,
    theirs = null, // { user, scene } while a collaborator's POV is in OBS
    watching = 0, // Watch my POV: a ticket while it is open
    watchProgress = 0,
    watchTime = -1;

  // ---- 1. Relay ----
  function paintAccount() {
    $('signedOut').hidden = !!account;
    $('signedIn').hidden = !account;
    $('who').textContent = account ? `Signed in as ${account.id} on ${account.address}` : '';
    dot('relayDot', account ? 'on' : 'off');
  }
  $('address').value = pref.address;
  $('username').value = pref.username;
  $('signIn').onclick = () =>
    act('relayInfo', async () => {
      const join = $('joinBox').open && $('joinPassword').value;
      account = await call('sign-in', {
        address: $('address').value,
        id: $('username').value,
        token: $('token').value,
        joinPassword: join || ''
      });
      pref.address = account.address;
      pref.username = account.id;
      save();
      $('token').value = $('joinPassword').value = '';
      paintAccount();
      if (account.newToken) showToken(account.id, account.newToken, true);
      delete account.newToken;
      say('relayInfo', join ? 'Account made and signed in.' : 'Signed in.');
      await tick();
    });
  function showToken(id, token, isNew) {
    $('tokenNote').textContent = isNew
      ? `Your personal token for ${id}. Keep a copy somewhere safe: with your username it signs you in on another PC or in UniversalCollab.`
      : `Personal token for ${id}. Anyone with it can sign in as you; don't share it.`;
    $('tokenValue').value = token;
    $('tokenBox').hidden = false;
  }
  $('showToken').onclick = () =>
    act('relayInfo', async () => {
      const r = await call('personal-token');
      showToken(r.id, r.token, false);
    });
  $('tokenCopy').onclick = () => {
    $('tokenValue').select();
    navigator.clipboard?.writeText($('tokenValue').value).then(
      () => say('relayInfo', 'Personal token copied.'),
      () => document.execCommand('copy')
    );
  };
  $('tokenHide').onclick = () => {
    $('tokenBox').hidden = true;
    $('tokenValue').value = '';
  };
  $('signOut').onclick = () =>
    act('relayInfo', async () => {
      $('tokenHide').onclick();
      stopWatching('');
      await stopSending();
      await call('sign-out');
      account = null;
      relayState = null;
      paintAccount();
      say('relayInfo', 'Signed out.');
    });

  // ---- 2. OBS ----
  $('obsPort').value = String(pref.port);
  async function connectObs(quiet) {
    const port = Number($('obsPort').value) || 4455;
    await call('obs-connect', { port, password: $('obsPassword').value });
    pref.port = port;
    save();
    obsOn = true;
    dot('obsDot', 'on');
    if (!quiet) say('obsInfo', 'Connected to OBS.');
    await refreshObs();
  }
  $('obsConnect').onclick = () => act('obsInfo', () => connectObs(false));
  bridge.onEvent(e => {
    if (e?.obs?.type === 'connection' && e.obs.connected === false) {
      obsOn = false;
      dot('obsDot', 'off');
      say('obsInfo', 'OBS disconnected. Open OBS and Connect again.', true);
      paintPov();
    }
  });
  async function refreshObs() {
    if (!obsOn) return;
    try {
      status = await call('pov-status');
    } catch {
      status = null;
    }
    const names = status?.scenes || [];
    for (const id of ['povScene', 'theirScene']) {
      const sel = $(id);
      const keep = sel.value || (id === 'povScene' ? pref.scene : '');
      const sig = names.join('\n');
      if (sel.dataset.sig === sig) continue;
      sel.dataset.sig = sig;
      sel.replaceChildren(
        ...(id === 'povScene' ? [new Option('Automatic: my current scene without the model', '')] : []),
        ...names.map(n => new Option(n, n))
      );
      sel.value = names.includes(keep) ? keep : id === 'povScene' ? '' : names[0] || '';
    }
    if (status?.on && status.scene && $('povScene').value !== status.scene)
      $('povScene').value = status.scene;
    paintPov();
  }

  // ---- 3. Your POV: sent whenever OBS runs while this app is open ----
  function paintPov() {
    paintWatch();
    const on = !!(obsOn && status?.on);
    $('povStart').textContent = on ? 'Apply changes' : 'Start sending my POV';
    $('povStop').disabled = !on || busy;
    $('povStart').disabled = busy || !obsOn || !account;
    if (!obsOn) return void (dot('povDot', 'off'), say('povInfo', 'Connect to OBS first.'));
    if (status?.installed === false)
      return void (dot('povDot', 'bad'),
      say(
        'povInfo',
        'Source Record is not installed in this OBS. Install it for your OBS version (Windows: the Source Record download; Linux: the Linux build or the AUR), restart OBS, then come back.',
        true
      ));
    if (!on) return void (dot('povDot', 'off'), say('povInfo', 'Not sending.'));
    const base = `Sending "${status.scene}" at ${status.width}×${status.height}${status.fps ? ', ' + status.fps + ' fps' : ''}.`;
    if (relayState?.povFeed)
      return void (dot('povDot', 'on'), say('povInfo', base + ' The relay is receiving it.'));
    const waited = sendingSince ? (Date.now() - sendingSince) / 1000 : 0;
    if (waited < 20)
      return void (dot('povDot', 'wait'), say('povInfo', base + ' Waiting for the relay to receive it…'));
    dot('povDot', 'bad');
    say(
      'povInfo',
      base +
        ' The relay is not receiving it. In OBS, the scene\'s filter "UniversalCollab POV feed" should be on with Stream mode Always; OBS\'s log (Help → Log Files) says why Source Record could not send.',
      true
    );
  }
  // Watch my POV: your POV as the relay receives it (relay 1.2.0-preview.7), to check it works.
  function paintWatch() {
    $('povWatch').hidden = !(account && relayState?.povFeed) && !watching;
    $('povWatch').textContent = watching ? 'Stop watching' : 'Watch my POV';
  }
  function stopWatching(text) {
    if (!watching) return;
    watching = 0;
    const v = $('povVideo');
    v.pause();
    v.removeAttribute('src');
    v.load();
    void bridge.relayVideo({ op: 'pov-stop', slot: 'window' });
    if (text) say('povWatchInfo', text);
    else $('povWatchBox').hidden = true;
    paintWatch();
  }
  $('povWatch').onclick = () => {
    if (watching) return stopWatching('');
    act('povInfo', async () => {
      const ticket = ++watching;
      $('povWatchBox').hidden = false;
      say('povWatchInfo', 'Connecting to your POV on the relay…');
      paintWatch();
      const link = await bridge.relayVideo({
        op: 'pov-start',
        slot: 'window',
        address: account.address,
        token: await tokenFor(),
        user: account.id
      });
      if (ticket !== watching) return;
      if (!link?.ok) {
        stopWatching('Your POV could not be shown. The relay may need the 1.2.0-preview.7 update for this.');
        return;
      }
      watchProgress = Date.now();
      $('povVideo').src = link.url;
      $('povVideo').play().catch(() => {});
    });
  };
  $('povVideo').onplaying = () => {
    if (watching) say('povWatchInfo', 'Your POV as the relay receives it · muted · a moment behind.');
  };
  $('povVideo').onerror = () => {
    if (watching) stopWatching('Your POV stopped reaching the relay.');
  };
  setInterval(() => {
    if (!watching) return;
    const v = $('povVideo');
    if (v.currentTime !== watchTime) {
      watchTime = v.currentTime;
      watchProgress = Date.now();
    } else if (Date.now() - watchProgress > 15000) stopWatching('Your POV stalled. Click Watch my POV to try again.');
  }, 1000);

  for (const [id, k] of [
    ['povSize', 'height'],
    ['povFps', 'fps']
  ]) {
    $(id).value = String(pref[k]);
    $(id).onchange = () => {
      pref[k] = Number($(id).value);
      save();
    };
  }
  $('povScene').onchange = () => {
    pref.scene = $('povScene').value;
    save();
  };
  async function startSending() {
    let scene = $('povScene').value;
    if (!scene) {
      // Automatic: the scene on air, copied without models, alerts and chat (made once, then reused).
      const snap = await call('snapshot');
      const from = snap.current;
      if (!from) throw Error('Switch OBS to your main scene first, or choose a scene.');
      if (/ POV( \d+)?$/.test(from)) scene = from;
      else {
        const existing = (status?.scenes || []).find(n => n === from + ' POV');
        if (existing) scene = existing;
        else {
          const items = (await call('editor-state', { sceneName: from })).items || [];
          const made = await call('pov-make-scene', {
            from,
            leaveOut: items.map(it => it.sourceName).filter(n => LEAVE.test(n))
          });
          scene = made.scene;
        }
      }
    }
    const r = await call('pov-setup', { scene, height: pref.height, fps: pref.fps });
    pref.scene = scene;
    pref.sending = true;
    save();
    sendingSince = Date.now();
    await refreshObs();
    $('povScene').value = r.scene;
    return r;
  }
  async function stopSending() {
    if (!obsOn) return;
    await call('pov-off').catch(() => {});
    pref.sending = false;
    save();
    sendingSince = 0;
    await refreshObs();
  }
  $('povStart').onclick = () =>
    act('povInfo', async () => {
      const r = await startSending();
      say('povInfo', `Sending "${r.scene}". Waiting for the relay…`);
    });
  $('povStop').onclick = () => act('povInfo', stopSending);

  // ---- 4. A collaborator's POV in my OBS ----
  function paintTheirs() {
    const ids = relayState?.povPreviews || [];
    const sel = $('theirWho');
    const sig = JSON.stringify([ids, relayState?.peers]);
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      const name = id => relayState?.peers?.find(p => p.id === id)?.name || id;
      const keep = sel.value;
      sel.replaceChildren(
        ...(ids.length
          ? ids.map(id => new Option(name(id), id))
          : [new Option('Nobody is sending a POV right now', '')])
      );
      if (ids.includes(keep)) sel.value = keep;
    }
    $('theirAdd').disabled = busy || !obsOn || !ids.length || !!theirs;
    $('theirRemove').disabled = busy || !theirs;
    if (relayState && relayState.povPreviews === null)
      say('theirInfo', 'This relay needs the 1.2.0-preview.3 server update for this.', true);
    else if (theirs && !ids.includes(theirs.user) && !relayState?.live)
      say('theirInfo', 'They stopped sending; their box in OBS shows nothing until they send again.');
  }
  $('theirAdd').onclick = () =>
    act('theirInfo', async () => {
      const user = $('theirWho').value,
        scene = $('theirScene').value;
      if (!user || !scene) throw Error('Choose a collaborator and an OBS scene.');
      const link = await bridge.relayVideo({
        op: 'pov-start',
        slot: 'rec',
        feed: 'any',
        address: account.address,
        token: await tokenFor(),
        user
      });
      if (!link?.ok) throw Error('Their POV could not be reached through the relay.');
      const name = $('theirWho').selectedOptions[0]?.textContent || user;
      // Bottom right, a quarter of the picture: move and resize it in OBS as you like.
      await call('rec-pov-add', {
        scene,
        boxes: [{ user, name, url: link.url, left: 0.71, top: 0.69, width: 0.27, height: 0.27 }]
      });
      theirs = { user, scene };
      say(
        'theirInfo',
        `${name}'s POV is in "${scene}" (muted), as "UC collab POV - ${name}". Move it in OBS.`
      );
    });
  $('theirRemove').onclick = () =>
    act('theirInfo', async () => {
      await call('rec-pov-remove');
      await bridge.relayVideo({ op: 'pov-stop', slot: 'rec' });
      theirs = null;
      say('theirInfo', 'Removed from OBS.');
    });
  // The personal token stays in the main process; the video link asks it there (relay-video.cjs needs id:token).
  const tokenFor = async () => (await call('video-token')).token;

  // ---- Helpers and the loop ----
  async function act(infoId, fn) {
    if (busy) return;
    busy = true;
    paintPov();
    paintTheirs();
    try {
      await fn();
    } catch (e) {
      say(infoId, e.message || 'Something went wrong.', true);
    } finally {
      busy = false;
      paintPov();
      paintTheirs();
    }
  }
  async function tick() {
    if (!account) return;
    try {
      relayState = await call('relay');
      say('relayInfo', relayState.live ? 'Connected. You are live on the relay.' : 'Connected.');
      dot('relayDot', 'on');
    } catch (e) {
      relayState = null;
      dot('relayDot', 'bad');
      say('relayInfo', e.message, true);
    }
    paintPov();
    paintTheirs();
  }
  setInterval(() => void tick(), 3000);
  setInterval(() => void refreshObs(), 6000);

  (async () => {
    account = await call('account').catch(() => null);
    paintAccount();
    paintPov();
    paintTheirs();
    if (!account) return;
    await tick();
    // Back where it was: OBS (saved port; the password is asked again unless OBS has none), then the POV.
    try {
      await connectObs(true);
      say('obsInfo', 'Connected to OBS.');
      if (pref.sending) {
        await startSending();
        say('povInfo', 'Sending your POV again (as when you closed the app).');
      }
    } catch {
      say('obsInfo', 'Enter the OBS WebSocket password and Connect.');
    }
  })();
  window.povApp = { LEAVE, pref: () => pref };
})();
