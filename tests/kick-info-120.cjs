// Kick stream information (1.2.0): Kick account sign-in with its own app (OAuth 2.1, PKCE and client secret, answered
// at the registered redirect URL), the channel's title and category read and changed through Kick's public API,
// category search (with the newer endpoint as fallback), token renewal, disconnect, nothing secret in snapshots,
// and Create & prepare / Update platform info setting Kick together with Twitch and YouTube.
'use strict';
const assert = require('node:assert/strict'),
  http = require('node:http');
const { PlatformService, KICK_SCOPES, kickRedirect } = require('../DesktopSource/platforms/service.cjs');
const { StudioService, isKick } = require('../DesktopSource/platforms/studio.cjs');
const wait = async fn => {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  throw Error('Timed out');
};
const get = url =>
  new Promise((resolve, reject) =>
    http
      .get(url, r => {
        let body = '';
        r.on('data', d => (body += d));
        r.on('end', () => resolve({ status: r.statusCode, body }));
      })
      .on('error', reject)
  );
const response = (data = {}, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof data === 'string' ? data : JSON.stringify(data))
});

(async () => {
  let saved = null,
    opened = [],
    calls = [],
    channel = { title: 'Old title', category: { id: 15, name: 'Just Chatting' } },
    v1Categories = true,
    now = Date.now();
  async function fetch(url, opt = {}) {
    calls.push({ url, opt });
    const u = new URL(url);
    const auth = opt.headers?.Authorization;
    if (u.origin === 'https://id.kick.com' && u.pathname === '/oauth/token') {
      const f = new URLSearchParams(opt.body);
      assert.equal(f.get('client_id'), 'KICK_CLIENT');
      assert.equal(f.get('client_secret'), 'KICK_SECRET');
      if (f.get('grant_type') === 'authorization_code') {
        assert.equal(f.get('code'), 'THE_CODE');
        assert.equal(f.get('redirect_uri'), redirect);
        assert.match(f.get('code_verifier'), /^[A-Za-z0-9_-]{43,128}$/);
        return response({
          access_token: 'KA1',
          refresh_token: 'KR1',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: KICK_SCOPES.join(' ')
        });
      }
      assert.equal(f.get('grant_type'), 'refresh_token');
      assert.equal(f.get('refresh_token'), 'KR1');
      return response({ access_token: 'KA2', refresh_token: 'KR2', expires_in: 3600 });
    }
    if (u.origin === 'https://id.kick.com' && u.pathname === '/oauth/revoke') {
      assert.equal(opt.method, 'POST');
      return response('OK');
    }
    assert.equal(u.origin, 'https://api.kick.com');
    assert.match(auth, /^Bearer KA[12]$/);
    if (u.pathname === '/public/v1/users')
      return response({ data: [{ user_id: 777, name: 'wolfie', email: 'x@y.z' }] });
    if (u.pathname === '/public/v1/channels' && (opt.method || 'GET') === 'GET')
      return response({
        data: [
          {
            broadcaster_user_id: 777,
            slug: 'wolfie',
            stream_title: channel.title,
            category: channel.category,
            stream: { is_live: false }
          }
        ]
      });
    if (u.pathname === '/public/v1/channels' && opt.method === 'PATCH') {
      const b = JSON.parse(opt.body);
      assert.equal(opt.headers['Content-Type'], 'application/json');
      channel.title = b.stream_title;
      if (b.category_id) channel.category = { id: b.category_id, name: 'Cat ' + b.category_id };
      return { ok: true, status: 204, text: async () => '' };
    }
    if (u.pathname === '/public/v1/categories') {
      if (!v1Categories) return response({ message: 'gone' }, 404);
      assert.equal(u.searchParams.get('q'), 'minec');
      return response({ data: [{ id: 9, name: 'Minecraft', thumbnail: 'x' }] });
    }
    if (u.pathname === '/public/v2/categories') {
      assert.equal(u.searchParams.get('name'), 'minec');
      return response({
        data: [
          { id: 9, name: 'Minecraft' },
          { id: null, name: 'bad' }
        ]
      });
    }
    throw Error('unexpected ' + url);
  }
  const port = 20000 + Math.floor(Math.random() * 20000);
  const redirect = `http://localhost:${port}/kick/callback`;
  const service = new PlatformService({
    vault: {
      load: () => ({ version: 1, clients: {}, accounts: {} }),
      save: d => (saved = structuredClone(d))
    },
    fetchImpl: fetch,
    openExternal: async url => opened.push(url),
    now: () => now
  });
  try {
    // Redirect URLs: only http on this PC.
    assert.equal(kickRedirect(''), 'http://localhost:18754/kick/callback');
    for (const bad of [
      'https://example.com/cb',
      'http://192.168.1.2:80/cb',
      'http://localhost:1/cb?x=1',
      'nope'
    ])
      assert.throws(() => kickRedirect(bad), /redirect URL/);
    // Setup: the client secret is required.
    await assert.rejects(service.handle('connect', { platform: 'kick' }), /Kick sign-in is not set up yet/);
    await assert.rejects(
      service.handle('configure', { platform: 'kick', clientId: 'KICK_CLIENT' }),
      /Client Secret/
    );
    let s = await service.handle('configure', {
      platform: 'kick',
      clientId: 'KICK_CLIENT',
      clientSecret: 'KICK_SECRET',
      redirect
    });
    assert.equal(s.configured.kick, true);
    assert.equal(s.kickRedirect, redirect);
    // Kick chat is not handled here.
    await assert.rejects(service.handle('chat-start', { platform: 'kick' }), /Stream Assist/);

    // Sign-in: the browser opens Kick's approval page; Kick answers at the redirect URL.
    await service.handle('connect', { platform: 'kick' });
    assert.equal(opened.length, 1);
    const a = new URL(opened[0]);
    assert.equal(a.origin + a.pathname, 'https://id.kick.com/oauth/authorize');
    assert.equal(a.searchParams.get('client_id'), 'KICK_CLIENT');
    assert.equal(a.searchParams.get('response_type'), 'code');
    assert.equal(a.searchParams.get('redirect_uri'), redirect);
    assert.equal(a.searchParams.get('scope'), 'user:read channel:read channel:write');
    assert.match(opened[0], /scope=user%3Aread%20channel%3Aread%20channel%3Awrite/, 'spaces as %20');
    assert.equal(a.searchParams.get('code_challenge_method'), 'S256');
    assert(!opened[0].includes('KICK_SECRET'), 'the secret never goes to the browser');
    const state = a.searchParams.get('state');
    assert.equal(
      (await get(`${redirect}?code=THE_CODE&state=wrong`)).status,
      400,
      'a wrong state is refused'
    );
    const r = await get(`${redirect}?code=THE_CODE&state=${state}`);
    assert.equal(r.status, 200);
    await wait(() => service.snapshot().accounts.kick);
    s = service.snapshot();
    assert.deepEqual(s.accounts.kick, { id: '777', name: 'wolfie' });
    const text = JSON.stringify(s);
    for (const secret of ['KA1', 'KR1', 'KICK_SECRET', 'KICK_CLIENT']) assert(!text.includes(secret), secret);
    assert.equal(saved.accounts.kick.refreshToken, 'KR1');
    assert.equal(s.chats.kick, undefined);

    // Stream information.
    assert.deepEqual(await service.handle('kick-info'), {
      title: 'Old title',
      categoryId: '15',
      categoryName: 'Just Chatting',
      slug: 'wolfie',
      live: false
    });
    assert.deepEqual(await service.handle('kick-categories', { query: 'minec' }), [
      { id: '9', name: 'Minecraft' }
    ]);
    v1Categories = false;
    assert.deepEqual(await service.handle('kick-categories', { query: 'minec' }), [
      { id: '9', name: 'Minecraft' }
    ]);
    const info = await service.handle('kick-save', { title: 'Speedrun night', categoryId: '9' });
    assert.deepEqual([info.title, info.categoryId], ['Speedrun night', '9']);
    const patch = calls.filter(c => c.opt.method === 'PATCH').at(-1);
    assert.deepEqual(JSON.parse(patch.opt.body), { stream_title: 'Speedrun night', category_id: 9 });
    // Title only: the category is kept.
    await service.handle('kick-save', { title: 'Just the title', categoryId: '' });
    assert.deepEqual(JSON.parse(calls.filter(c => c.opt.method === 'PATCH').at(-1).opt.body), {
      stream_title: 'Just the title'
    });
    await assert.rejects(
      service.handle('kick-save', { title: '  ', categoryId: '' }),
      /Check the Kick title/
    );
    await assert.rejects(
      service.handle('kick-save', { title: 'x', categoryId: '9; drop' }),
      /Check the Kick title/
    );

    // An expired token is renewed first.
    now += 2 * 3600000;
    await service.handle('kick-info');
    assert.equal(saved.accounts.kick.accessToken, 'KA2');
    assert.equal(saved.accounts.kick.refreshToken, 'KR2');

    // Create & prepare / Update platform info: Kick is set when a Kick destination is chosen.
    service.db.customConnections = [
      { id: 'kick-oauth', name: 'Kick · wolfie', url: 'rtmps://x.live-video.net:443/app', key: 'k' },
      { id: 'rumble1', name: 'Rumble', url: 'rtmp://r/live', key: 'k' }
    ];
    assert.equal(isKick({ id: 'other', name: 'Kick backup' }), true);
    assert.equal(isKick({ id: 'x', name: 'Kickstarter' }), false);
    assert.equal(isKick({ id: 'x', name: 'Rumble' }), false);
    const studio = new StudioService(service);
    const base = {
      id: '12345678-1234-1234-1234-123456789abc',
      title: 'Big stream',
      description: '',
      selected: ['kick-oauth'],
      kickCategoryId: '9'
    };
    let u = await studio.update(base);
    assert.deepEqual(u.results, [{ platform: 'kick', ok: true }]);
    assert.equal(channel.title, 'Big stream');
    // Separate titles: Kick's own.
    await studio.update({ ...base, sync: false, kickTitle: 'Kick only title' });
    assert.equal(channel.title, 'Kick only title');
    // No Kick destination chosen: Kick is left alone.
    u = await studio.update({ ...base, selected: ['rumble1'], title: 'Not for Kick' });
    assert.deepEqual(u.results, []);
    assert.equal(channel.title, 'Kick only title');
    assert.throws(() => studio.validate({ ...base, kickCategoryId: 'abc' }), /Kick category/);

    // Disconnect: removed here and revoked at Kick.
    s = await service.handle('disconnect', { platform: 'kick' });
    assert.equal(s.accounts.kick, null);
    const revoke = new URL(calls.find(c => c.url.includes('/oauth/revoke')).url);
    assert.equal(revoke.searchParams.get('token'), 'KR2');
    assert.equal(s.kickError, '', 'the plain "OK" answer counts as revoked');
    // Kick not connected: updates skip it.
    assert.deepEqual((await studio.update(base)).results, []);
    console.log(
      'PASS Kick stream info: sign-in (PKCE + secret, redirect), title/category read, search, save, renewal, prepare/update, disconnect.'
    );
  } finally {
    service.dispose();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
