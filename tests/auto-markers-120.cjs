// Automatic markers (1.2.0): chat spikes against chat's usual pace (with a floor and at most one per 90 seconds), and
// raids, gifts, cheers, tips and subs from Stream Assist turned into marker labels by their thresholds.
const assert = require('node:assert/strict');
const A = require('../DesktopSource/auto-markers.js');
const L = require('../DesktopSource/stream-labels.js');

// Usual chat: 1 message every 10 s for 5 minutes, then a burst.
{
  const d = A.spikeDetector();
  const t0 = 1_000_000;
  for (let t = 0; t < 300000; t += 10000) d.add(t0 + t);
  let now = t0 + 300000;
  assert.equal(d.check(now).spike, false, 'usual pace');
  for (let i = 0; i < 6; i++) d.add(now + i * 1000);
  assert.equal(d.check(now + 6000).spike, false, 'below the floor of 8');
  for (let i = 0; i < 6; i++) d.add(now + 6000 + i * 500);
  const r = d.check(now + 10000);
  assert.equal(r.spike, true);
  assert.equal(r.recent, 14, '12 in the burst + 2 usual ones in the same 30 s');
  // Still busy right after: no second marker within 90 s.
  for (let i = 0; i < 12; i++) d.add(now + 20000 + i * 500);
  assert.equal(d.check(now + 30000).spike, false);
}
// A chat that is always busy is not a spike; sensitivity changes how big a jump counts.
{
  const d = A.spikeDetector();
  const t0 = 5_000_000;
  for (let t = 0; t < 330000; t += 1500) d.add(t0 + t); // ~20 per 30 s, steady
  assert.equal(d.check(t0 + 330000, 'high').spike, false, 'steady busy chat');
  for (let i = 0; i < 30; i++) d.add(t0 + 330000 + i * 300); // 43 in the last 30 s ≈ 2.15× the usual 20
  assert.equal(d.check(t0 + 340000, 'medium').spike, false, '2.2× is not a clear spike');
  assert.equal(d.check(t0 + 340000, 'high').spike, true, 'but counts on high sensitivity');
}
// Quiet stream (no history): a sudden burst of 8+ counts.
{
  const d = A.spikeDetector();
  for (let i = 0; i < 9; i++) d.add(100 + i * 1000);
  assert.equal(d.check(10000).spike, true);
}

// Stream Assist events → labels.
const s = { ...A.DEFAULTS };
const lab = a => A.eventLabel(a, s, L);
assert.equal(
  lab({ kind: 'Raid', name: 'BigStreamer', detail: '120 viewers' }),
  'Raid from BigStreamer (120 viewers)'
);
assert.equal(
  lab({ kind: 'GiftBomb', name: 'Santa', detail: '10 gifted subscriptions' }),
  'Santa gifted 10 gifted subscriptions'
);
assert.equal(lab({ kind: 'GiftBomb', name: 'Elf', detail: '2 gifted subscriptions' }), '', 'below 5 gifts');
assert.equal(lab({ kind: 'Cheer', name: 'Bitsy', detail: '1000 bits  wow' }), 'Bitsy cheered 1000 bits');
assert.equal(lab({ kind: 'Cheer', name: 'Small', detail: '100 bits' }), '', 'below 500 bits');
assert.equal(lab({ kind: 'Donation', name: 'Fan', detail: '$10.00  hi' }), 'Fan tipped $10.00');
assert.equal(lab({ kind: 'SuperChat', name: 'YT', detail: '£20.00  hey' }), 'YT Super Chat £20.00');
assert.equal(lab({ kind: 'Donation', name: 'Tiny', detail: '$1.00' }), '', 'below 5');
assert.equal(
  lab({ kind: 'KicksGifted', name: 'K', detail: '1000 Kicks  gg' }),
  'K tipped 1000 Kicks',
  '1000 Kicks ≈ $10'
);
assert.equal(lab({ kind: 'KicksGifted', name: 'K2', detail: '100 Kicks' }), '', '100 Kicks ≈ $1');
assert.equal(lab({ kind: 'Subscription', name: 'Newbie' }), '', 'subs are off by default');
assert.equal(
  A.eventLabel({ kind: 'Subscription', name: 'Newbie' }, { ...s, subs: true }, L),
  'New sub: Newbie'
);
assert.equal(lab({ kind: 'Follow', name: 'F' }), '', 'follows are never marked');
assert.equal(A.eventLabel({ kind: 'Raid', name: 'R' }, { ...s, raids: false }, L), '', 'raids off');
assert.equal(
  A.eventLabel({ kind: 'Cheer', name: 'C', detail: '200 bits' }, { ...s, bitsMin: 100 }, L),
  'C cheered 200 bits'
);

console.log(
  'PASS automatic markers: chat spikes against the usual pace, raids, gifts, cheers, tips and subs by threshold.'
);
