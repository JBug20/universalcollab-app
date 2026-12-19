'use strict';
// The window title, About box, footer and welcome screen show the installed version (from the app itself), not a
// version written into the page when it was made.
(async () => {
  const bridge = window.relayDesktop;
  if (!bridge?.appUpdate) return;
  let version = '';
  try {
    const r = await bridge.appUpdate({ op: 'status' });
    version = r?.ok && typeof r.data?.version === 'string' ? r.data.version : '';
  } catch {}
  if (!/^[0-9A-Za-z.+-]{1,40}$/.test(version)) return;
  const swap = text => text.replace(/\d+\.\d+\.\d+(?:-[A-Za-z]+\.\d+)?/, version);
  const apply = () => {
    document.title = 'UniversalCollab · ' + version;
    for (const n of document.querySelectorAll('footer, #welcome .eyebrow, #aboutApp h2'))
      for (const t of n.childNodes)
        if (t.nodeType === 3 && /\d+\.\d+\.\d+/.test(t.textContent)) t.textContent = swap(t.textContent);
  };
  apply();
  // The About box is made after the workspace starts.
  window.addEventListener('studio-ready', apply, { once: true });
  setTimeout(apply, 3000);
  window.appVersion = version;
})();
