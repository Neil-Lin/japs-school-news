import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {digest, snapshotCacheName} from '../data-client.mjs';

// Loading behaviour is covered per school in school-client.test.mjs.
test('published Python hashes agree with browser canonical JSON for real config and all articles', async () => {
  const [settings, payload, manifest] = await Promise.all(['config.json', 'data/articles.json', 'data/version.json'].map(async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url)))));
  assert.equal(await digest(settings), manifest.configVersion);
  assert.equal(await digest(payload.articles), manifest.dataVersion);
});

test('snapshot cache scope prevents collisions between installations on the same origin', () => {
  assert.notEqual(snapshotCacheName('https://example.test/site-a/'), snapshotCacheName('https://example.test/site-b/'));
});
