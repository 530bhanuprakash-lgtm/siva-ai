import assert from 'node:assert/strict';
import { createGrowwCredentialStore } from '../groww-credentials.mjs';

const records = new Map();
const secrets = {
  async get(key) { return records.get(key) ?? null; },
  async set(key, value) { records.set(key, value); },
  async delete(key) { records.delete(key); },
};
const store = createGrowwCredentialStore(secrets);

await store.save('apiKey', '  key-value  ');
assert.equal(records.get('groww-api-key'), 'key-value');
assert.deepEqual(await store.status(), { hasApiKey: true, hasApiSecret: false, hasApiCredentials: false });
await store.save('apiSecret', 'secret-value');
assert.deepEqual(await store.status(), { hasApiKey: true, hasApiSecret: true, hasApiCredentials: true });
assert.deepEqual(await store.read(), { apiKey: 'key-value', apiSecret: 'secret-value' });
await store.save('apiKey', 'replacement-key');
assert.equal(records.get('groww-api-key'), 'replacement-key', 'saved values can be replaced');
await assert.rejects(store.save('apiKey', '  '), /valid Groww credential/);
await assert.rejects(store.save('password', 'not-allowed'), /Choose a Groww API key/);
assert.deepEqual(await store.status(), { hasApiKey: true, hasApiSecret: true, hasApiCredentials: true }, 'status exposes presence only, not values');
await store.remove('apiKey');
assert.deepEqual(await store.status(), { hasApiKey: false, hasApiSecret: true, hasApiCredentials: false });
await store.removeAll();
assert.deepEqual(await store.status(), { hasApiKey: false, hasApiSecret: false, hasApiCredentials: false });
console.log('Groww credential storage tests: passed');
