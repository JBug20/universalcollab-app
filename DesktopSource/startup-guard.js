'use strict';
window.appStartupErrors = [];
window.addEventListener('error', e => {
  // Chromium's ResizeObserver notice (a resize caused another resize; it catches up next frame) is not a problem.
  if (/^ResizeObserver loop/.test(e.message || '')) return;
  window.appStartupErrors.push(e.message);
  const message = document.getElementById('bootMessage');
  if (message) {
    message.textContent = 'App startup problem: ' + e.message;
    document.getElementById('bootStatus').hidden = false;
  }
});
document.getElementById('resetStudioUI').onclick = () => {
  if (!confirm('Reset only the new studio layout? Saved servers, platform logins and scenes are kept.'))
    return;
  for (const key of ['uc-ui8-workspace', 'uc-ui8-dock-sizes', 'uc-ui8-panel-weights', 'uc-ui5-workspace'])
    localStorage.removeItem(key);
  location.reload();
};
