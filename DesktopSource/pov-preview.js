'use strict';
// Collaborators' POV (1.2.0): watch a collaborator's POV feed before either of you goes live. They turn on "Let
// "Send my POV to the relay when I'm not live" (pov-feed.js); the relay then lists them in status.povPreviews
// for people allowed to show their video, and serves the feed muted as MP4 (relay: /api/v3/pov-preview.mp4).
// Tools → Going live → Collaborators' POV, or Preview POV in the Collab menu.
(async () => {
  await window.portalReady;
  if (!window.workspaceUI) await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
  const api = window.relayDesktop?.relayVideo;
  if (!api) return;
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const btn = (text, fn) => {
    const b = el('button', text);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };

  const dialog = el('dialog', null, 'pov-preview-window');
  dialog.id = 'povPreviewWindow';
  dialog.setAttribute('aria-label', "Collaborators' POV");
  const heading = el('h2', "Collaborators' POV");
  const intro = el(
    'p',
    'See a collaborator\'s POV before going live. They turn it on in Settings → OBS → POV feed → "Send my POV to the relay when I\'m not live".',
    'hint'
  );
  const list = el('div', null, 'pov-preview-list');
  list.id = 'povPreviewList';
  const stage = el('div', null, 'pov-preview-stage');
  const video = el('video');
  video.id = 'povPreviewVideo';
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.hidden = true;
  video.setAttribute('aria-label', "Collaborator's POV");
  stage.append(video);
  const status = el('p', '', 'hint');
  status.id = 'povPreviewStatus';
  status.setAttribute('role', 'status');
  const stopButton = btn('Stop preview', () => stop('Preview stopped.'));
  stopButton.hidden = true;
  dialog.append(heading, intro, list, stage, status, stopButton);
  document.body.append(dialog);

  const available = () => {
    const ids = connected && Array.isArray(view?.status?.povPreviews) ? view.status.povPreviews : [];
    return ids.filter(id => typeof id === 'string');
  };
  const nameOf = id =>
    id === profile?.id ? 'You' : view?.peers?.find(p => p.id === id)?.displayName || id;
  // "Your POV" / "Jbug's POV": your own POV can be watched too (relay 1.2.0-preview.7), to check it works.
  const whose = id => (id === profile?.id ? 'Your' : nameOf(id) + "'s");
  const self = () => !!(connected && profile?.id && view?.status?.povFeed);
  const watchable = () => (self() ? [profile.id] : []).concat(available());
  let watching = '',
    generation = 0,
    lastProgress = 0,
    lastTime = -1;

  function stop(text) {
    generation++;
    watching = '';
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.hidden = true;
    stopButton.hidden = true;
    void api({ op: 'pov-stop' });
    if (text !== undefined) status.textContent = text;
    paintList();
  }
  async function watch(id) {
    if (!profile?.token) return;
    stop();
    const ticket = generation;
    watching = id;
    status.textContent = `Connecting to ${whose(id).replace(/^Your/, 'your')} POV…`;
    stopButton.hidden = false;
    paintList();
    const r = await api({
      op: 'pov-start',
      address: profile.address,
      token: profile.id + ':' + profile.token,
      user: id
    }).catch(() => null);
    if (ticket !== generation) return;
    if (!r?.ok) return stop(`${whose(id)} POV could not be shown.` + (id === profile?.id ? ' Your relay may need the 1.2.0-preview.7 update to show your own POV.' : ''));
    video.hidden = false;
    video.src = r.url;
    lastProgress = Date.now();
    video.play().catch(() => {});
  }
  video.onplaying = () => {
    if (watching) status.textContent = `${whose(watching)} POV · muted · a few seconds behind.`;
  };
  video.onerror = () => {
    if (watching) stop(`${whose(watching)} POV stopped.` + (watching === profile?.id ? '' : ' They may have turned preview off.'));
  };
  video.onended = video.onerror;

  let signature = '';
  function paintList(force) {
    const ids = available();
    const mine = self();
    const supported = 'povPreviews' in (view?.status || {});
    // Sending a POV, but you may not show their video: Collab is not active between you (relay 1.2.0-preview.6).
    const needsCollab = (
      connected && Array.isArray(view?.status?.povNeedsCollab) ? view.status.povNeedsCollab : []
    ).filter(id => typeof id === 'string' && !ids.includes(id));
    const sig = JSON.stringify([
      connected,
      supported,
      ids,
      needsCollab,
      watching,
      mine,
      !!profile?.token,
      ids.map(nameOf)
    ]);
    if (!force && sig === signature) return;
    signature = sig;
    list.replaceChildren();
    if (!connected) {
      list.append(el('p', 'Connect to a relay to see collaborators’ POV.', 'hint'));
      return;
    }
    if (mine) {
      const row = el('div', null, 'pov-preview-row');
      const b = btn(watching === profile.id ? 'Showing' : 'Watch my POV', () => void watch(profile.id));
      b.disabled = watching === profile.id;
      b.id = 'povPreviewSelf';
      row.append(el('strong', 'Your POV (the relay is receiving it)'), b);
      list.append(row);
    }
    for (const id of needsCollab)
      list.append(
        el(
          'p',
          `${nameOf(id)} is sending a POV, but Collab is not active between you, so it cannot be shown. Start Collab with ${nameOf(id)} (Collab button).`,
          'hint bad'
        )
      );
    if (!ids.length) {
      if (needsCollab.length || mine) return;
      list.append(
        el(
          'p',
          !supported
            ? 'This relay needs the 1.2.0-preview.3 server update for POV previews.'
            : 'No collaborator is sharing a POV preview right now.',
          'hint'
        )
      );
      return;
    }
    for (const id of ids) {
      const row = el('div', null, 'pov-preview-row');
      const b = btn(watching === id ? 'Showing' : 'Preview POV', () => void watch(id));
      b.disabled = watching === id;
      b.setAttribute('aria-label', 'Preview POV of ' + nameOf(id));
      row.append(el('strong', nameOf(id)), b);
      list.append(row);
    }
  }

  // Keep it current while open: stop when the person stops sharing, and when the window closes.
  setInterval(() => {
    if (!dialog.open) {
      if (watching) stop('');
      return;
    }
    paintList();
    if (watching && !watchable().includes(watching))
      return stop(
        watching === profile?.id
          ? 'The relay is no longer receiving your POV.'
          : `${nameOf(watching)} is no longer sharing a POV preview.`
      );
    if (watching && !video.hidden) {
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        lastProgress = Date.now();
      } else if (Date.now() - lastProgress > 12000) {
        const id = watching;
        status.textContent = 'Preview stalled. Reconnecting…';
        void watch(id);
      }
    }
  }, 1000);
  dialog.addEventListener('close', () => {
    if (watching) stop('');
  });
  window.addEventListener('relay-state', () => {
    if (!connected && watching) stop('Disconnected from the relay.');
    if (dialog.open) paintList();
  });

  window.openPovPreview = id => {
    if (!dialog.open) dialog.show();
    paintList(true);
    if (typeof id === 'string' && watchable().includes(id)) void watch(id);
  };

  // POV boxes in the relay layout: while nobody is live, a collaborator sharing a POV preview is shown live in their
  // box (stream-canvas.js redraws boxes often, so each person's video is kept here and put back after a redraw).
  const layout = $('layoutPreview');
  const boxVideos = new Map(); // user → { video, ticket }
  function boxVideo(id) {
    let entry = boxVideos.get(id);
    if (entry) return entry;
    const v = el('video', null, 'pov-box-video');
    v.muted = true;
    v.autoplay = true;
    v.playsInline = true;
    v.disablePictureInPicture = true;
    v.setAttribute('aria-label', nameOf(id) + "'s POV");
    entry = { video: v, started: false, failedAt: 0 };
    boxVideos.set(id, entry);
    v.onerror = () => {
      entry.started = false;
      entry.failedAt = Date.now();
      v.removeAttribute('src');
      void api({ op: 'pov-stop', slot: 'box', user: id });
    };
    return entry;
  }
  async function startBox(id, entry) {
    if (entry.started || !profile?.token || Date.now() - entry.failedAt < 10000) return;
    entry.started = true;
    const r = await api({
      op: 'pov-start',
      slot: 'box',
      address: profile.address,
      token: profile.id + ':' + profile.token,
      user: id
    }).catch(() => null);
    if (!r?.ok || boxVideos.get(id) !== entry) {
      entry.started = false;
      entry.failedAt = Date.now();
      return;
    }
    entry.video.src = r.url;
    entry.video.play().catch(() => {});
  }
  function dropBox(id) {
    const entry = boxVideos.get(id);
    if (!entry) return;
    boxVideos.delete(id);
    entry.video.pause();
    entry.video.removeAttribute('src');
    entry.video.load();
    entry.video.remove();
    void api({ op: 'pov-stop', slot: 'box', user: id });
  }
  function placeBoxes() {
    if (!layout) return;
    const live = !!view?.status?.broadcast;
    const want = live || document.hidden ? [] : available();
    for (const id of [...boxVideos.keys()]) if (!want.includes(id)) dropBox(id);
    for (const id of want) {
      const tile = layout.querySelector(`.canvas-item[data-item="${CSS.escape('video:' + id)}"]`);
      if (!tile) {
        dropBox(id);
        continue;
      }
      const entry = boxVideo(id);
      if (entry.video.parentElement !== tile) {
        const label = tile.querySelector(':scope > .canvas-label');
        if (label) label.after(entry.video);
        else tile.prepend(entry.video);
        if (entry.started) entry.video.play().catch(() => {});
      }
      void startBox(id, entry);
    }
  }
  if (layout) new MutationObserver(() => placeBoxes()).observe(layout, { childList: true });
  setInterval(placeBoxes, 1000);

  // As little delay as possible: a POV video that falls behind the newest video it has catches up (a jump when
  // well behind, slightly faster playback when a little behind).
  function liveEdge(v) {
    const b = v.buffered;
    if (!b.length || v.paused) return;
    const end = b.end(b.length - 1),
      behind = end - v.currentTime;
    if (behind > 1.2) v.currentTime = Math.max(b.start(b.length - 1), end - 0.25);
    else v.playbackRate = behind > 0.5 ? 1.08 : 1;
  }
  setInterval(() => {
    if (watching && !video.hidden) liveEdge(video);
    for (const entry of boxVideos.values()) if (entry.started) liveEdge(entry.video);
  }, 500);

  window.addEventListener('relay-state', placeBoxes);

  // Collab menu: a Preview POV button for each collaborator sharing one.
  const collabBox = el('div', null, 'pov-preview-collab');
  collabBox.id = 'povPreviewCollab';
  $('mutualPeople')?.before(collabBox);
  let collabSig = '';
  setInterval(() => {
    const ids = available();
    const sig = JSON.stringify([ids, ids.map(nameOf)]);
    if (sig === collabSig) return;
    collabSig = sig;
    collabBox.replaceChildren(
      ...ids.map(id => {
        const b = btn(`Preview ${nameOf(id)}'s POV`, () => window.openPovPreview(id));
        b.className = 'pov-preview-open';
        return b;
      })
    );
    collabBox.hidden = !ids.length;
  }, 1000);
})().catch(() => {});
