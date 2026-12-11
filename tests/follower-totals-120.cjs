// Follower totals in the stream labels (1.2.0): Twitch followers, YouTube subscribers and Kick followers read from the
// connected accounts (a platform not connected or without a number is left out), and the labels showing only the
// number: per platform and all platforms together.
'use strict';
const assert = require('node:assert/strict');
const { PlatformService } = require('../DesktopSource/platforms/service.cjs');
const { texts, LABELS } = require('../DesktopSource/stream-labels.js');

(async () => {
  // ---- The labels ----
  for (const id of ['followers_total', 'followers_twitch', 'subscribers_youtube', 'followers_kick'])
    assert(
      LABELS.some(l => l[0] === id && l[1] === 'totals' && l[3] === '{count}'),
      id
    );
  let t = texts({ latest: {}, totals: { twitch: 1234, youtube: 560, kick: null } });
  assert.deepEqual(
    [t.followers_total, t.followers_twitch, t.subscribers_youtube, t.followers_kick],
    ['1794', '1234', '560', ''],
    'only the number; Kick unknown is left out of the total'
  );
  t = texts({ latest: {}, totals: { twitch: 0 } });
  assert.equal(t.followers_twitch, '0', 'zero is a number');
  assert.equal(t.followers_total, '0');
  t = texts({ latest: {} }, { empty: 'None yet' });
  assert.equal(t.followers_total, 'None yet', 'no totals read yet');
  t = texts(
    { latest: {}, totals: { twitch: 10, youtube: 5 } },
    { formats: { followers_total: '{count} followers' } }
  );
  assert.equal(t.followers_total, '15 followers', 'a format can still add words');

  // ---- Reading them from the platforms ----
  const now = Date.now() + 3600000;
  const calls = [];
  const fetch = async (url, opt = {}) => {
    calls.push(url);
    const u = new URL(url);
    const ok = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
    if (u.origin === 'https://api.twitch.tv' && u.pathname === '/helix/channels/followers') {
      assert.equal(u.searchParams.get('broadcaster_id'), 'tw1');
      assert.equal(opt.headers['Client-Id'], 'twc');
      return ok({ total: 4321, data: [] });
    }
    if (u.origin === 'https://www.googleapis.com' && u.pathname === '/youtube/v3/channels') {
      assert.equal(u.searchParams.get('part'), 'statistics');
      return ok({ items: [{ statistics: { subscriberCount: '987', hiddenSubscriberCount: false } }] });
    }
    if (u.origin === 'https://api.kick.com' && u.pathname === '/public/v1/channels')
      return ok({ data: [{ slug: 'wolf', followers_count: 55 }] });
    throw Error('unexpected ' + url);
  };
  const account = id => ({ id, name: id, accessToken: 'A', refreshToken: 'R', expiresAt: now });
  const db = {
    version: 1,
    clients: {
      twitch: { clientId: 'twc' },
      youtube: { clientId: 'yt', clientSecret: 's' },
      kick: { clientId: 'k', clientSecret: 's' }
    },
    accounts: { twitch: account('tw1'), youtube: account('UC1'), kick: account('77') }
  };
  const service = new PlatformService({
    vault: { load: () => structuredClone(db), save() {} },
    fetchImpl: fetch,
    openExternal: async () => {}
  });
  try {
    assert.deepEqual(await service.handle('follower-counts'), { twitch: 4321, youtube: 987, kick: 55 });
    // A platform failing or not connected: null, the others still read.
    delete service.db.accounts.kick;
    service.fetch = async (url, opt) =>
      url.includes('googleapis') ? { ok: false, status: 403, text: async () => '{}' } : fetch(url, opt);
    assert.deepEqual(await service.handle('follower-counts'), { twitch: 4321, youtube: null, kick: null });
    // YouTube hiding its subscriber count: null.
    service.fetch = async (url, opt) =>
      url.includes('googleapis')
        ? {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ items: [{ statistics: { hiddenSubscriberCount: true } }] })
          }
        : fetch(url, opt);
    assert.equal((await service.handle('follower-counts')).youtube, null);
    console.log(
      'PASS follower totals: Twitch, YouTube and Kick counts read, number-only labels, total of the known ones.'
    );
  } finally {
    service.dispose();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
