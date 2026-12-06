'use strict';
// A drive that stops answering (a USB drive asleep or failing, a network drive that dropped) must never freeze
// UniversalCollab (1.2.0). File work on the recordings drive goes through these: asynchronous, and given up after a
// few seconds with a clear message instead of waiting for Windows forever.
const fs = require('node:fs');

const notAnswering = where =>
  `The drive for ${where} is not answering. If it is a USB or network drive, check it is connected.`;

// promise, or an error after ms.
function limit(promise, ms, where) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(Error(notAnswering(where)), { code: 'ETIMEDOUT' })), ms);
    })
  ]).finally(() => clearTimeout(timer));
}
// Does it exist? false when the drive is not answering in time.
const exists = (p, ms = 5000) =>
  limit(fs.promises.access(p), ms, p).then(
    () => true,
    () => false
  );

module.exports = { limit, exists, notAnswering };
