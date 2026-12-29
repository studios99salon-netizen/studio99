import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listScreens, publishScreens, writePackedList } from '../scripts/build-screens.mjs';

test('publishes a signed list whose files are named by their hash', () => {
  const dir = mkdtempSync(join(tmpdir(), 'screens-'));
  try {
    const from = join(dir, 'from'), to = join(dir, 'to');
    mkdirSync(join(from, 'login'), { recursive: true });
    writeFileSync(join(from, 'index.html'), 'home');
    writeFileSync(join(from, 'login/index.html'), 'login');
    writeFileSync(join(from, '_headers'), 'not a screen');
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const { id } = publishScreens(from, to, { minBuild: 45, key: privateKey });
    const { list, signature } = JSON.parse(readFileSync(join(to, 'manifest.json'), 'utf8'));
    assert.ok(verify('sha256', Buffer.from(list), publicKey, Buffer.from(signature, 'base64')));
    const { files, minBuild } = JSON.parse(list);
    assert.equal(minBuild, 45);
    assert.deepEqual(Object.keys(files), ['index.html', 'login/index.html']);
    for (const sha of Object.values(files)) assert.ok(existsSync(join(to, 'files', `${sha}.html`)));
    // The APK's own list does not change the id, and any other change does.
    writePackedList(from);
    assert.equal(listScreens(from).id, id);
    writeFileSync(join(from, 'index.html'), 'new home');
    assert.notEqual(listScreens(from).id, id);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
