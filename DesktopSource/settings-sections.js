'use strict';
// Settings sidebar sections (UI rework 4). The OBS page had grown into one long scroll: connection and video,
// recordings, the recording scene, vertical recording and clips, and the POV feed. These now have their own entries
// in the sidebar, under OBS: Recording scene, Vertical (9:16) and POV feed. OBS itself keeps the connection, video
// and recording basics. workspaceUI.openSettings('obs-pov') etc. open a section directly (Ctrl+K, links).
(() => {
  const SECTIONS = [
    ['main', 'OBS', 'OBS video and recording', []],
    ['recscene', 'Recording scene', 'Recording scene', ['obsRecordScene']],
    [
      'vertical',
      'Vertical (9:16)',
      'Vertical recording and clips',
      ['obsRecordVerticalBox', 'verticalClips']
    ],
    ['pov', 'POV feed', 'POV feed', ['obsPovBox']]
  ];
  const ALL = SECTIONS.flatMap(s => s[3]);
  const api = { SECTIONS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }

  (async () => {
    await window.portalReady;
    if (!window.workspaceUI)
      await new Promise(r => window.addEventListener('studio-ready', r, { once: true }));
    const $ = id => document.getElementById(id);
    const page = $('obsImportantSettings'),
      nav = $('settingsCategories'),
      obsButton = nav?.querySelector('[data-setting="obs"]');
    if (!page || !nav || !obsButton) return;
    const title = page.querySelector(':scope > h2');
    let section = 'main';
    let category = 'general';

    // Sub-entries under OBS in the sidebar.
    const subs = new Map();
    let after = obsButton;
    for (const [key, label] of SECTIONS.slice(1)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'settings-subcategory';
      b.dataset.obsSection = key;
      b.textContent = label;
      b.onclick = () => window.workspaceUI.openSettings('obs-' + key);
      after.after(b);
      after = b;
      subs.set(key, b);
    }

    function paint() {
      const inObs = category === 'obs';
      const [, , heading, ids] = SECTIONS.find(s => s[0] === section) || SECTIONS[0];
      page.dataset.section = section;
      // A section shows only its own blocks; OBS's own page shows everything except them.
      for (const id of ALL) $(id)?.classList.toggle('settings-section-off', inObs && !ids.includes(id));
      // In a section, OBS's connection choice and the video and recording basics are left to OBS's own page.
      const sub = inObs && section !== 'main';
      $('obsSetupChoice')?.classList.toggle('settings-section-off', sub);
      for (const el of $('obsVideoFields')?.children || [])
        if (!ALL.includes(el.id)) el.classList.toggle('settings-section-off', sub);
      if (title) title.textContent = inObs ? heading : 'OBS video and recording';
      obsButton.setAttribute('aria-pressed', String(inObs && section === 'main'));
      for (const [key, b] of subs) b.setAttribute('aria-pressed', String(inObs && section === key));
      // A section is part of the OBS page: its entries stay shown together.
      for (const b of subs.values()) b.hidden = !!nav.hidden;
    }

    // openSettings: 'obs' is OBS's own page; 'obs-recscene', 'obs-vertical', 'obs-pov' open a section.
    const ui = window.workspaceUI;
    const original = ui.openSettings;
    ui.openSettings = target => {
      const m = /^obs-(\w+)$/.exec(String(target || ''));
      if (m && SECTIONS.some(s => s[0] === m[1])) {
        section = m[1];
        target = 'obs';
      } else if (target === 'obs') section = 'main';
      category = target;
      const r = original(target);
      paint();
      $('settingsPageWindow')?.querySelector('.uc-window-body')?.scrollTo?.(0, 0);
      return r;
    };
    // The sidebar's own buttons (studio-ui-v2.js) change the category without openSettings.
    nav.addEventListener('click', e => {
      const b = e.target.closest('[data-setting]');
      if (!b) return;
      category = b.dataset.setting;
      if (category === 'obs') section = 'main';
      paint();
    });
    paint();
    window.settingsSections = { current: () => (category === 'obs' ? 'obs-' + section : category) };
  })().catch(() => {});
})();
