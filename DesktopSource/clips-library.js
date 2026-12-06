'use strict';
// Clips library (1.2.0), window side: Tools → Clips library. All clips (the ones UniversalCollab saved and OBS replay
// clips in the recordings folder), newest first and grouped by day, with their vertical copies: play, show in the
// folder, rename, delete (to the Recycle Bin), and make a vertical copy (vertical-clip-ui.js). clips-library.cjs does
// the file work.
(() => {
  const size = b =>
    b >= 1073741824
      ? (b / 1073741824).toFixed(1) + ' GB'
      : b >= 1048576
        ? Math.round(b / 1048576) + ' MB'
        : Math.max(1, Math.round(b / 1024)) + ' KB';
  const day = at => {
    const d = new Date(at),
      today = new Date();
    const same = (a, b) => a.toDateString() === b.toDateString();
    if (same(d, today)) return 'Today';
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    if (same(d, y)) return 'Yesterday';
    return d.toLocaleDateString(undefined, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  };
  // [{ day, clips }] in order, for clips already sorted newest first; only those matching the search.
  function group(clips, search = '') {
    const q = search.trim().toLowerCase();
    const out = [];
    for (const c of clips) {
      if (q && !c.name.toLowerCase().includes(q)) continue;
      const d = day(c.at);
      if (out.at(-1)?.day !== d) out.push({ day: d, clips: [] });
      out.at(-1).clips.push(c);
    }
    return out;
  }
  const api = { size, day, group };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  window.clipsLibraryFormat = api;

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const bridge = window.relayDesktop;
    if (!bridge?.clipsLibrary) return;
    const el = (tag, text, cls) => {
      const n = document.createElement(tag);
      if (text) n.textContent = text;
      if (cls) n.className = cls;
      return n;
    };
    const btn = (text, fn, title) => {
      const b = el('button', text);
      b.type = 'button';
      b.onclick = fn;
      if (title) b.title = title;
      return b;
    };
    const call = async input => {
      const r = await bridge.clipsLibrary(input);
      if (!r?.ok) throw Error(r?.error || 'Something went wrong.');
      return r.data;
    };
    let clips = [],
      folder = '';
    const dialog = el('dialog');
    dialog.id = 'clipsLibraryWindow';
    dialog.setAttribute('aria-label', 'Clips library');
    const search = el('input');
    search.id = 'clipsSearch';
    search.type = 'search';
    search.placeholder = 'Search clips by name';
    const status = el('p', null, 'hint');
    status.id = 'clipsStatus';
    status.setAttribute('role', 'status');
    const listBox = el('div', null, 'clips-list');
    listBox.id = 'clipsList';
    const top = el('div', null, 'assist-actions');
    top.append(
      search,
      btn('Refresh', () => load())
    );
    dialog.append(
      el('h2', 'Clips library'),
      el(
        'p',
        'Every clip, newest first, with its vertical copy. Delete moves a clip to the Recycle Bin, so it can be restored from there. Play opens it in your video player.',
        'hint'
      ),
      top,
      status,
      listBox,
      (() => {
        const r = el('div', null, 'assist-actions');
        r.append(btn('Close', () => dialog.close()));
        return r;
      })()
    );
    document.body.append(dialog);

    async function act(fn, done) {
      try {
        const r = await fn();
        if (done) status.textContent = typeof done === 'function' ? done(r) : done;
      } catch (e) {
        status.textContent = e.message;
      }
    }
    function row(c) {
      const li = el('li', null, 'clip-row');
      li.dataset.path = c.path;
      const name = el('strong', c.name, 'clip-name');
      const info = el(
        'span',
        new Date(c.at).toLocaleTimeString() + ' · ' + size(c.size) + (c.vertical ? ' · vertical copy' : ''),
        'hint'
      );
      const text = el('div', null, 'clip-text');
      text.append(name, info);
      const actions = el('div', null, 'clip-actions');
      actions.append(
        btn('Play', () => act(() => call({ op: 'open', path: c.path }))),
        ...(c.vertical
          ? [btn('Play vertical', () => act(() => call({ op: 'open', path: c.path, vertical: true })))]
          : [
              btn('Make vertical', async () => {
                if (!window.makeVerticalClip)
                  return void (status.textContent = 'Vertical copies are unavailable.');
                status.textContent =
                  'Making a vertical copy of ' + c.name + '… (it takes as long as the clip)';
                await act(
                  () => window.makeVerticalClip(c.path),
                  r => 'Vertical copy saved: ' + (r?.file || '')
                );
                await load({ quiet: true });
              })
            ]),
        btn('Show', () => act(() => call({ op: 'show', path: c.path })), 'Show in its folder'),
        btn('Rename', () => {
          // Renamed in place: the name becomes a text box with Save and Cancel (Electron has no prompt()).
          const base = c.name.replace(/\.[^.]+$/, '');
          const input = el('input');
          input.type = 'text';
          input.value = base;
          input.maxLength = 120;
          input.className = 'clip-rename';
          input.setAttribute('aria-label', 'New name for ' + c.name);
          const saveBtn = btn('Save', async () => {
            if (input.value.trim() && input.value.trim() !== base)
              await act(() => call({ op: 'rename', path: c.path, name: input.value }), 'Renamed.');
            await load({ quiet: true });
          });
          const cancel = btn('Cancel', () => paint());
          input.addEventListener('keydown', e => {
            if (e.key === 'Enter') saveBtn.click();
            if (e.key === 'Escape') {
              e.preventDefault();
              cancel.click();
            }
          });
          text.replaceChildren(
            input,
            el('span', c.vertical ? 'Its vertical copy is renamed too.' : '', 'hint')
          );
          actions.replaceChildren(saveBtn, cancel);
          input.focus();
          input.select();
        }),
        btn('Delete', async () => {
          if (
            !confirm(
              'Move "' + c.name + '"' + (c.vertical ? ' and its vertical copy' : '') + ' to the Recycle Bin?'
            )
          )
            return;
          await act(() => call({ op: 'delete', path: c.path }), 'Moved to the Recycle Bin.');
          await load({ quiet: true });
        })
      );
      li.append(text, actions);
      return li;
    }
    function paint() {
      const groups = group(clips, search.value);
      listBox.replaceChildren();
      if (!clips.length) {
        listBox.append(
          el(
            'p',
            'No clips yet. Press Clip while streaming or recording (OBS replay buffer on) to save the last moments.',
            'hint'
          )
        );
        return;
      }
      if (!groups.length) listBox.append(el('p', 'No clips match "' + search.value + '".', 'hint'));
      for (const g of groups) {
        const ul = el('ul');
        for (const c of g.clips) ul.append(row(c));
        listBox.append(el('h3', g.day + ' (' + g.clips.length + ')'), ul);
      }
    }
    // quiet: after an action, its message stays (the list just refreshes).
    async function load({ quiet = false } = {}) {
      if (!quiet) status.textContent = 'Looking for clips…';
      try {
        const r = await call({ op: 'list' });
        clips = r.clips || [];
        folder = r.folder || '';
        if (!quiet)
          status.textContent =
            clips.length +
            ' clip' +
            (clips.length === 1 ? '' : 's') +
            (folder ? ' · recordings folder: ' + folder : '');
      } catch (e) {
        status.textContent = e.message;
      }
      paint();
    }
    search.addEventListener('input', paint);
    // A new clip or vertical copy shows up if the library is open.
    for (const ev of ['obs-clip-saved', 'vertical-clip-saved'])
      window.addEventListener(ev, () => dialog.open && setTimeout(load, 500));
    window.openClipsLibrary = async () => {
      if (!dialog.open) dialog.showModal();
      await load();
    };
  })();
})();
