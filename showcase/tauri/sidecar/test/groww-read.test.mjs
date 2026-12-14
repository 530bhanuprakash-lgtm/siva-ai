import assert from 'node:assert/strict';
import { createGrowwReadClient, GROWW_API_ORIGIN, GROWW_API_VERSION } from '../groww-read.mjs';

const calls = [];
const client = createGrowwReadClient({ accessToken: 'test-token-never-logged', fetchImpl: async (url, options) => {
  calls.push({ url: String(url), options });
  return { ok: true, json: async () => ({ status: 'SUCCESS', payload: { order_list: [{ order_status: 'OPEN' }] } }) };
} });
assert.deepEqual(await client.listOrders({ segment: 'FNO', page: 2, pageSize: 25 }), [{ order_status: 'OPEN' }]);
assert.equal(calls.length, 1);
assert.equal(calls[0].url, `${GROWW_API_ORIGIN}/v1/order/list?segment=FNO&page=2&page_size=25`);
assert.equal(calls[0].options.method, 'GET', 'the adapter exposes only read requests');
assert.equal(calls[0].options.redirect, 'error', 'the credential is not forwarded through redirects');
assert.equal(calls[0].options.headers.authorization, 'Bearer test-token-never-logged');
assert.equal(calls[0].options.headers['x-api-version'], GROWW_API_VERSION);
await assert.rejects(client.listOrders({ segment: 'MCX' }), /segment must be CASH or FNO/);
await assert.rejects(client.listOrders({ page: -1 }), /non-negative integer/);
await assert.rejects(client.listOrders({ pageSize: 101 }), /between 1 and 100/);
assert.throws(() => createGrowwReadClient({ accessToken: '' }), /access token is required/);
const failed = createGrowwReadClient({ accessToken: 'opaque', fetchImpl: async () => ({ ok: false, status: 401 }) });
await assert.rejects(failed.listOrders(), /HTTP 401/);
console.log('Groww read adapter tests: passed');
