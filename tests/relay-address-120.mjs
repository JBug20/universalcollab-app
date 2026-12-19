// Change address (Settings → Relay): a saved relay that moved (e.g. the host gave it a new IP) gets its new address;
// its login, name and key stay; an address without http:// is accepted; this PC's relay-owner key is kept for it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openStudio } from './helpers/studio-page.mjs';
const { OwnerKeys } = createRequire(import.meta.url)('../DesktopSource/relay-owner.cjs');

// The owner key follows the relay to its new address (and stays at the old one).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-owner-'));
try {
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: s => Buffer.from(s),
    decryptString: b => b.toString()
  };
  const keys = new OwnerKeys({ directory: dir, safeStorage });
  const entry = keys.ensure('http://174.136.203.159:25567', 'wolf');
  assert.equal(keys.copy('http://174.136.203.159:25567', 'http://66.59.211.162:25567', 'wolf'), true);
  assert.deepEqual(keys.get('http://66.59.211.162:25567', 'wolf'), entry);
  assert.deepEqual(keys.get('http://174.136.203.159:25567', 'wolf'), entry, 'the old one stays');
  assert.equal(
    keys.copy('http://174.136.203.159:25567', 'http://66.59.211.162:25567', 'wolf'),
    false,
    'never overwrites'
  );
  assert.equal(keys.copy('http://nowhere:1', 'http://x:2', 'wolf'), false);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const { browser, page, errors } = await openStudio();
try {
  await page.waitForFunction(() => window.workspaceUI && selected());
  await page.evaluate(() => window.workspaceUI.openSettings('relay'));
  const before = await page.evaluate(() => structuredClone(selected()));
  await page.locator('#changeAddress').click();
  await page.locator('#addressForm').waitFor({ state: 'visible' });
  assert.equal(
    await page.locator('#addressValue').inputValue(),
    before.address,
    'starts with the current address'
  );
  await page.locator('#addressValue').fill('66.59.211.162:25567');
  await page.locator('#addressForm button', { hasText: 'Save address' }).click();
  await page.waitForFunction(() => window.savedServers);
  const saved = await page.evaluate(() =>
    window.savedServers.servers.find(s => s.key === window.savedServers.selectedKey)
  );
  assert.equal(saved.address, 'http://66.59.211.162:25567');
  for (const k of ['key', 'id', 'token', 'nickname']) assert.equal(saved[k], before[k], k + ' kept');
  assert.equal(await page.locator('#addressForm').isHidden(), true);
  assert.match(
    await page.locator('#notice').textContent(),
    /Relay address saved: http:\/\/66\.59\.211\.162:25567/
  );
  // Nonsense is refused.
  await page.locator('#changeAddress').click();
  await page.locator('#addressValue').fill('ftp://bad');
  await page.locator('#addressForm button', { hasText: 'Save address' }).click();
  assert.match(await page.locator('#notice').textContent(), /Enter the relay address/);
  assert.deepEqual(errors, []);
  console.log(
    'PASS change address: new address saved, login and name kept, owner key kept, bad input refused.'
  );
} finally {
  await browser.close();
}
