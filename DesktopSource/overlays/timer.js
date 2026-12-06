'use strict';
// Countdown & BRB overlay: polls data.json for the timer UniversalCollab is running (Tools → Countdown & BRB) and shows
// its title with a countdown ("Starting soon 4:59") or, on a break, how long you have been away ("Be right back 2:13").
// Nothing shows when no timer is running. The clock runs here every second from the end time, so it stays smooth.
(() => {
  const box = document.getElementById('timer'),
    title = document.getElementById('timerTitle'),
    clock = document.getElementById('timerClock'),
    message = document.getElementById('timerMessage');
  let timer = { mode: 'off' };
  const fmt = ms => {
    const s = Math.max(0, Math.round(ms / 1000)),
      h = Math.floor(s / 3600),
      m = Math.floor((s % 3600) / 60),
      ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  function paint() {
    const now = Date.now();
    if (timer.mode === 'countdown') {
      const left = timer.endsAt - now;
      box.hidden = false;
      title.textContent = timer.title;
      clock.textContent = left > 0 ? fmt(left) : '';
      message.textContent = left > 0 ? timer.message : timer.doneText;
    } else if (timer.mode === 'brb') {
      box.hidden = false;
      title.textContent = timer.title;
      clock.textContent = timer.showTime ? fmt(now - timer.since) : '';
      message.textContent = timer.message;
    } else box.hidden = true;
  }
  async function poll() {
    try {
      const r = await fetch('data.json', { cache: 'no-store' });
      if (r.ok) timer = (await r.json()).timer || { mode: 'off' };
    } catch {}
    paint();
  }
  setInterval(paint, 250);
  setInterval(poll, 1000);
  void poll();
})();
