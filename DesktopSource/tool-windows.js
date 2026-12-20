'use strict';
// Tool windows (1.2.0 UI rework). Every tool window (Live captions, Stream labels, Settings, …) is a floating window:
// - it does not block the rest of the app, so it can stay open while you work;
// - move it by its title bar, resize it from any edge or corner; its contents scroll under a title bar that stays put,
//   with × at the top;
// - where it was and how big it was are remembered (per window) and it is kept on screen when the app is resized;
// - Pin puts it into the layout as a panel (left, right or bottom column) next to Chat, Stream controls and the rest;
//   Float takes it out again. A pinned window opens in its place in the layout the next time it is opened.
// Only real yes/no prompts stay blocking: a dialog with data-modal="true". Small popups (data-popup="true") are
// left as they are.
(() => {
  const KEY = 'uc-windows-v1';
  const MIN_W = 300,
    MIN_H = 160,
    KEEP = 120; // pixels of a window that always stay on screen
  const COLUMNS = { dockLeft: 'Left', dockRight: 'Right', dockBottom: 'Bottom' };
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {}
  const store = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {}
  };
  const keyOf = d => d.id || d.dataset.windowKey || '';
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const button = (text, label, fn) => {
    const b = make('button', 'uc-window-button', text);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = e => {
      e.stopPropagation();
      fn(e);
    };
    return b;
  };
  let top = 200;
  const front = d => {
    if (d.classList.contains('uc-pinned')) return;
    const highest = Math.max(
      top,
      ...[...document.querySelectorAll('dialog.uc-window[open]')].map(x => Number(x.style.zIndex) || 0)
    );
    if (Number(d.style.zIndex) !== highest) d.style.zIndex = String((top = highest + 1));
  };
  const titleOf = d =>
    (
      d.querySelector(':scope > .uc-window-body > h2, :scope > .uc-window-body > header h2, :scope > h2') ||
      d.querySelector('h2')
    )?.textContent?.trim() ||
    d.getAttribute('aria-label') ||
    'Window';

  // ---- Making a dialog a window ----
  function manage(d) {
    if (!(d instanceof HTMLDialogElement) || d.dataset.modal === 'true' || d.dataset.popup === 'true')
      return d;
    if (d.classList.contains('uc-window')) return d;
    d.classList.add('uc-window');
    d.classList.remove('floating-window');
    // Title bar: an existing one (made by workspace-ui.js) is reused.
    let bar = d.querySelector(':scope > .window-title');
    if (bar) {
      bar.onpointerdown = bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
    } else {
      bar = make('div', 'window-title');
      bar.append(make('strong', '', titleOf(d)));
      const x = button('×', 'Close window', () => d.close());
      bar.append(x);
    }
    bar.classList.add('uc-window-bar');
    const tools = make('span', 'uc-window-tools');
    const pin = button('Pin', 'Pin this window into the layout as a panel', () => pinMenu(d, pin));
    pin.classList.add('uc-pin');
    const float = button('Float', 'Take this panel out of the layout as a window', () => unpin(d));
    float.classList.add('uc-float');
    tools.append(pin, float);
    const close = [...bar.querySelectorAll(':scope > button')].at(-1);
    if (close) bar.insertBefore(tools, close);
    else bar.append(tools);
    // Everything else goes in a scrolling body; things added later go there too.
    const body = make('div', 'uc-window-body');
    for (const n of [...d.childNodes]) if (n !== bar) body.append(n);
    d.append(bar, body);
    new MutationObserver(list => {
      for (const m of list)
        for (const n of m.addedNodes)
          if (n.parentNode === d && n !== bar && n !== body && !n.classList?.contains('uc-edge'))
            body.append(n);
    }).observe(d, { childList: true });
    // The bar's name follows the window's own heading (some windows change it).
    const name = bar.querySelector('strong');
    const heading = body.querySelector(':scope > h2, :scope > header h2');
    if (heading && name) {
      heading.classList.add('uc-window-heading');
      const sync = () => (name.textContent = heading.textContent.trim() || name.textContent);
      sync();
      new MutationObserver(sync).observe(heading, { childList: true, characterData: true, subtree: true });
    }
    if (!d.getAttribute('aria-label') && name) d.setAttribute('aria-label', name.textContent);
    for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
      const h = make('div', 'uc-edge uc-edge-' + edge);
      h.setAttribute('aria-hidden', 'true');
      h.onpointerdown = e => resizeStart(d, edge, e);
      d.append(h);
    }
    bar.addEventListener('pointerdown', e => moveStart(d, e));
    bar.addEventListener('dblclick', e => {
      if (!e.target.closest('button') && !d.classList.contains('uc-pinned')) center(d, true);
    });
    d.addEventListener('pointerdown', () => front(d), true);
    d.addEventListener('close', () => {
      if (d.classList.contains('uc-pinned')) window.dispatchEvent(new Event('panels-changed'));
    });
    return d;
  }

  // ---- Floating: place, move, resize ----
  function clamp(d) {
    if (!d.open || d.classList.contains('uc-pinned')) return;
    const r = d.getBoundingClientRect();
    const w = Math.min(r.width, innerWidth - 16),
      h = Math.min(r.height, innerHeight - 16);
    if (w < r.width) d.style.width = w + 'px';
    if (h < r.height) {
      d.style.height = h + 'px';
      d.style.maxHeight = 'none';
    }
    const left = Math.max(KEEP - w, Math.min(innerWidth - KEEP, r.left)),
      topPx = Math.max(0, Math.min(innerHeight - 40, r.top));
    d.style.left = Math.round(left) + 'px';
    d.style.top = Math.round(topPx) + 'px';
  }
  function center(d, reset) {
    if (reset) {
      d.style.width = d.style.height = d.style.maxHeight = '';
      delete saved[keyOf(d)];
      store();
    }
    const r = d.getBoundingClientRect();
    let left = Math.max(8, Math.round((innerWidth - r.width) / 2)),
      topPx = Math.max(8, Math.round((innerHeight - r.height) / 3));
    // Not exactly on top of another window: a little down and to the right of it.
    const others = [...document.querySelectorAll('dialog.uc-window[open]:not(.uc-pinned)')]
      .filter(x => x !== d)
      .map(x => x.getBoundingClientRect());
    for (
      let i = 0;
      i < 8 && others.some(o => Math.abs(o.left - left) < 16 && Math.abs(o.top - topPx) < 16);
      i++
    ) {
      left = Math.min(innerWidth - KEEP, left + 28);
      topPx = Math.min(innerHeight - 80, topPx + 28);
    }
    d.style.left = left + 'px';
    d.style.top = topPx + 'px';
  }
  function place(d) {
    const s = saved[keyOf(d)];
    d.style.margin = '0';
    if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) {
      if (s.w >= MIN_W) d.style.width = s.w + 'px';
      if (s.h >= MIN_H) {
        d.style.height = s.h + 'px';
        d.style.maxHeight = 'none';
      }
      d.style.left = s.x + 'px';
      d.style.top = s.y + 'px';
      clamp(d);
    } else {
      if (d.classList.contains('panel-window')) {
        d.style.width = Math.min(460, innerWidth - 40) + 'px';
        d.style.height = Math.min(560, innerHeight - 60) + 'px';
        d.style.maxHeight = 'none';
      } else if (d.classList.contains('uc-hub-window')) {
        d.style.width = Math.min(1040, innerWidth - 40) + 'px';
        d.style.height = Math.min(800, innerHeight - 60) + 'px';
        d.style.maxHeight = 'none';
      }
      center(d);
    }
  }
  function remember(d) {
    const k = keyOf(d);
    if (!k || d.classList.contains('uc-pinned')) return;
    const r = d.getBoundingClientRect();
    saved[k] = {
      ...(saved[k] || {}),
      x: Math.round(r.left),
      y: Math.round(r.top),
      ...(d.style.width ? { w: Math.round(r.width) } : {}),
      ...(d.style.height ? { h: Math.round(r.height) } : {})
    };
    delete saved[k].pinned;
    store();
  }
  function moveStart(d, e) {
    if (e.button !== 0 || e.target.closest('button, input, select, a') || d.classList.contains('uc-pinned'))
      return;
    if (window.onboardingActive && d.id === 'settingsPageWindow') return;
    const r = d.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    e.preventDefault();
    d.classList.add('uc-moving');
    const move = ev => {
      d.style.left =
        Math.round(Math.max(KEEP - r.width, Math.min(innerWidth - KEEP, start.left + ev.clientX - start.x))) +
        'px';
      d.style.top =
        Math.round(Math.max(0, Math.min(innerHeight - 40, start.top + ev.clientY - start.y))) + 'px';
    };
    const end = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', end);
      bar.removeEventListener('pointercancel', end);
      d.classList.remove('uc-moving');
      remember(d);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
  }
  function resizeStart(d, edge, e) {
    if (e.button !== 0 || d.classList.contains('uc-pinned')) return;
    const r = d.getBoundingClientRect();
    const s = { ...r.toJSON(), mx: e.clientX, my: e.clientY };
    const h = e.currentTarget;
    h.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
    front(d);
    d.classList.add('uc-moving');
    const move = ev => {
      const dx = ev.clientX - s.mx,
        dy = ev.clientY - s.my;
      let { left, top: t, width: w, height: hh } = s;
      if (edge.includes('e')) w = Math.max(MIN_W, Math.min(innerWidth - left, s.width + dx));
      if (edge.includes('s')) hh = Math.max(MIN_H, Math.min(innerHeight - t, s.height + dy));
      if (edge.includes('w')) {
        w = Math.max(MIN_W, Math.min(s.right, s.width - dx));
        left = s.right - w;
      }
      if (edge.includes('n')) {
        hh = Math.max(MIN_H, Math.min(s.bottom, s.height - dy));
        t = s.bottom - hh;
      }
      Object.assign(d.style, {
        left: Math.round(left) + 'px',
        top: Math.round(t) + 'px',
        width: Math.round(w) + 'px',
        height: Math.round(hh) + 'px',
        maxHeight: 'none',
        maxWidth: 'none'
      });
    };
    const end = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', end);
      h.removeEventListener('pointercancel', end);
      d.classList.remove('uc-moving');
      remember(d);
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
  }

  // ---- Pinned into the layout ----
  let menu = null;
  function pinMenu(d, anchor) {
    menu?.remove();
    menu = make('div', 'uc-pin-menu');
    menu.setAttribute('role', 'menu');
    for (const [col, label] of Object.entries(COLUMNS)) {
      const b = button(
        'Pin ' + label.toLowerCase(),
        'Pin into the ' + label.toLowerCase() + ' column',
        () => {
          menu.remove();
          menu = null;
          pin(d, col);
        }
      );
      b.setAttribute('role', 'menuitem');
      menu.append(b);
    }
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(innerWidth - 170, r.left)) + 'px';
    menu.style.top = r.bottom + 4 + 'px';
    menu.style.zIndex = String(top + 10);
    menu.querySelector('button')?.focus();
    const away = ev => {
      if (menu && !menu.contains(ev.target)) {
        menu.remove();
        menu = null;
      }
      if (!menu) document.removeEventListener('pointerdown', away, true);
    };
    setTimeout(() => document.addEventListener('pointerdown', away, true));
  }
  function pin(d, column) {
    const col = document.getElementById(column);
    if (!col) return false;
    if (d.classList.contains('uc-in-hub')) return false;
    manage(d);
    const k = keyOf(d);
    if (!k) return false;
    if (!d.classList.contains('uc-pinned')) remember(d);
    d.classList.add('uc-pinned');
    d.dataset.dock = 'win-' + k;
    const titles = window.workspaceUI?.titles;
    if (titles) titles[d.dataset.dock] = d.querySelector('.uc-window-bar strong')?.textContent || 'Window';
    for (const p of ['left', 'top', 'width', 'height', 'maxHeight', 'maxWidth', 'zIndex', 'margin'])
      d.style[p] = '';
    col.append(d);
    if (!d.open) realShow.call(d);
    saved[k] = { ...(saved[k] || {}), pinned: column };
    store();
    window.dispatchEvent(new Event('panels-changed'));
    return true;
  }
  function unpin(d) {
    if (!d.classList.contains('uc-pinned')) return;
    d.classList.remove('uc-pinned');
    delete d.dataset.dock;
    d.style.flex = '';
    document.body.append(d);
    const k = keyOf(d);
    if (saved[k]) delete saved[k].pinned;
    store();
    window.dispatchEvent(new Event('panels-changed'));
    place(d);
    front(d);
  }

  // ---- Tool groups ----
  // The Tools menu has four windows, each with a list of its tools down the side: picking one shows that tool in the
  // window (one at a time). The tools are the same windows as before, shown inside the group's window; one that was
  // pinned into the layout on its own stays pinned.
  const HUBS = {
    hubOnScreen: {
      title: 'On screen',
      tools: [
        ['liveCaptionsWindow', 'Live captions', 'openLiveCaptions'],
        ['streamLabelsWindow', 'Stream labels', 'openStreamLabels'],
        ['endCreditsWindow', 'End credits & alerts', 'openEndCredits'],
        ['countdownWindow', 'Countdown & BRB', 'openCountdown'],
        ['chatOverlayWindow', 'Chat overlay', 'openChatOverlay']
      ]
    },
    hubGoingLive: {
      title: 'Going live',
      tools: [
        ['readinessWindow', 'Check stream readiness', 'openReadiness'],
        ['connectionTestWindow', 'Connection test', 'openConnectionTest'],
        ['announceWindow', 'Go-live announcements', 'openAnnouncements'],
        ['streamReportWindow', 'Stream reports', 'openStreamReports'],
        ['povPreviewWindow', "Collaborators' POV", 'openPovPreview']
      ]
    },
    hubRecording: {
      title: 'Recording & clips',
      tools: [
        ['clipsLibraryWindow', 'Clips library', 'openClipsLibrary'],
        ['autoMarkersWindow', 'Automatic markers', 'openAutoMarkers'],
        ['', 'Recordings folder (Settings)', 'openRecordingsFolder']
      ]
    },
    hubControls: {
      title: 'Controls',
      tools: [
        ['streamDeckWindow', 'Stream Deck & phone remote', 'openStreamDeckSettings'],
        ['keyboardShortcutsWindow', 'Keyboard shortcuts', 'openKeyboardShortcuts'],
        ['gamePcWindow', 'Gaming PC helper', 'openGamePc']
      ]
    }
  };
  const HUB_OF = {};
  for (const [hub, h] of Object.entries(HUBS)) for (const [id] of h.tools) if (id) HUB_OF[id] = hub;
  let switching = false;
  function hubWindow(key) {
    let hub = document.getElementById(key);
    if (hub) return hub;
    const h = HUBS[key];
    hub = make('dialog', 'uc-hub-window');
    hub.id = key;
    const heading = make('h2', '', h.title);
    const nav = make('nav', 'uc-hub-nav');
    nav.setAttribute('aria-label', h.title + ' tools');
    for (const [id, label, opener] of h.tools) {
      const b = make('button', 'uc-hub-item', label);
      b.type = 'button';
      b.dataset.tool = id;
      b.onclick = () => {
        const fn = window[opener];
        if (typeof fn === 'function') fn();
        else if (typeof note === 'function') note(label + ' is not available yet. Try again in a moment.');
      };
      nav.append(b);
    }
    const content = make('div', 'uc-hub-content');
    const empty = make('p', 'hint uc-hub-empty', 'Choose a tool on the left.');
    content.append(empty);
    const grid = make('div', 'uc-hub');
    grid.append(nav, content);
    hub.append(heading, grid);
    document.body.append(hub);
    manage(hub);
    // Closing the window closes its tool at once, so opening the tool again straight away opens both.
    hub.close = function (...args) {
      const tool = content.querySelector(':scope > dialog');
      if (tool?.open) tool.close();
      return HTMLDialogElement.prototype.close.apply(this, args);
    };
    hub.addEventListener('close', () => {
      // A late "closed" notice after the window was opened again is ignored.
      if (hub.open) return;
      const tool = content.querySelector(':scope > dialog');
      if (tool) tool.close();
    });
    return hub;
  }
  function openInHub(d, key) {
    const hub = hubWindow(key);
    const content = hub.querySelector('.uc-hub-content');
    const current = content.querySelector(':scope > dialog');
    if (current && current !== d) {
      switching = true;
      try {
        current.close();
      } finally {
        switching = false;
      }
    }
    if (!d.dataset.hubBound) {
      d.dataset.hubBound = 'true';
      d.addEventListener('close', () => {
        if (d.open || !d.classList.contains('uc-in-hub')) return;
        d.classList.remove('uc-in-hub');
        document.body.append(d);
        const h = d.dataset.inHub && document.getElementById(d.dataset.inHub);
        delete d.dataset.inHub;
        // The tool's own Close (or Escape in it) closes the group window too; switching tools does not.
        if (h?.open && !switching && !h.querySelector('.uc-hub-content > dialog')) h.close();
      });
    }
    d.classList.add('uc-in-hub');
    d.dataset.inHub = key;
    if (d.parentElement !== content) content.append(d);
    if (!d.open) realShow.call(d);
    const name = HUBS[key].tools.find(t => t[0] === d.id)?.[1] || '';
    hub.querySelector(':scope > .uc-window-body > h2, :scope > h2').textContent =
      HUBS[key].title + (name ? ' · ' + name : '');
    for (const b of hub.querySelectorAll('.uc-hub-item'))
      b.setAttribute('aria-current', String(b.dataset.tool === d.id));
    if (!hub.open || hub.classList.contains('uc-pinned')) open(hub);
    else front(hub);
  }
  // Opens a group window on its first tool (or the one last used).
  function openHub(key) {
    const hub = hubWindow(key);
    const shown = hub.querySelector('.uc-hub-content > dialog');
    if (shown && hub.open) return front(hub);
    let last = '';
    try {
      last = localStorage.getItem('uc-hub-last-' + key) || '';
    } catch {}
    const tools = HUBS[key].tools;
    const pick =
      tools.find(t => t[0] && t[0] === last && window[t[2]]) || tools.find(t => t[0] && window[t[2]]);
    if (pick) window[pick[2]]();
    else open(hub);
  }

  // ---- Opening ----
  function open(d) {
    manage(d);
    if (d.dataset.modal === 'true') return realShowModal.call(d);
    const hubKey = HUB_OF[d.id];
    if (hubKey && !d.classList.contains('uc-pinned') && !saved[keyOf(d)]?.pinned) {
      try {
        localStorage.setItem('uc-hub-last-' + hubKey, d.id);
      } catch {}
      return openInHub(d, hubKey);
    }
    const col = saved[keyOf(d)]?.pinned;
    if (col && (d.classList.contains('uc-pinned') || pin(d, col))) {
      if (!d.open) realShow.call(d);
      window.dispatchEvent(new Event('panels-changed'));
      d.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    const was = d.open;
    if (!was) realShow.call(d);
    if (!was) place(d);
    front(d);
  }
  const realShowModal = HTMLDialogElement.prototype.showModal,
    realShow = HTMLDialogElement.prototype.show;
  // A dialog with data-popup="true" (the status bar's details) keeps its own place and look.
  HTMLDialogElement.prototype.showModal = function () {
    if (this.dataset.popup === 'true') return realShow.call(this);
    if (this.dataset.modal === 'true' || !this.isConnected) return realShowModal.call(this);
    open(this);
  };
  HTMLDialogElement.prototype.show = function () {
    if (this.dataset.popup === 'true' || this.dataset.modal === 'true' || !this.isConnected)
      return realShow.call(this);
    open(this);
  };
  // Escape closes the window you are in (the topmost floating one when focus is on the page).
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.querySelector('.uc-pin-menu')) {
      menu?.remove();
      menu = null;
      return;
    }
    const inside = e.target.closest?.('dialog.uc-window[open]');
    const target =
      inside ||
      (e.target === document.body
        ? [...document.querySelectorAll('dialog.uc-window[open]:not(.uc-pinned)')].sort(
            (a, b) => (Number(b.style.zIndex) || 0) - (Number(a.style.zIndex) || 0)
          )[0]
        : null);
    if (!target || (window.onboardingActive && target.id === 'settingsPageWindow')) return;
    // Escape in a text box with something typed in it is left to the text box.
    if (
      inside &&
      e.target.matches?.('textarea, input:not([type]), input[type=text], input[type=search]') &&
      e.target.value
    )
      return;
    target.close();
    e.preventDefault();
  });
  addEventListener('resize', () => document.querySelectorAll('dialog.uc-window[open]').forEach(clamp));
  window.toolWindows = { manage, open, pin, unpin, clamp, saved: () => saved, hubs: HUBS, openHub };
})();
