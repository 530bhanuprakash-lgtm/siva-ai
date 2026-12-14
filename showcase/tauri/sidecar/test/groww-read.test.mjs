import assert from 'node:assert/strict';
import { createGrowwReadClient, generateGrowwChecksum, GROWW_API_ORIGIN, GROWW_API_VERSION, requestGrowwAccessToken } from '../groww-read.mjs';

const calls = [];
const client = createGrowwReadClient({ accessToken: 'test-token-never-logged', fetchImpl: async (url, options) => {
  calls.push({ url: String(url), options });
  return { ok: true, json: async () => ({ status: 'SUCCESS', payload: { order_list: [{ order_status: 'OPEN' }], last_price: 123.45, candles: [[1764576000, 100, 125, 99, 123, 900]], clear_cash: 5000, holdings: [] } }) };
} });
assert.deepEqual(await client.listOrders({ segment: 'FNO', page: 2, pageSize: 25 }), [{ order_status: 'OPEN' }]);
assert.equal(calls.length, 1);
assert.equal(calls[0].url, `${GROWW_API_ORIGIN}/v1/order/list?segment=FNO&page=2&page_size=25`);
assert.equal(calls[0].options.method, 'GET', 'the adapter exposes only read requests');
assert.equal(calls[0].options.redirect, 'error', 'the credential is not forwarded through redirects');
assert.equal(calls[0].options.headers.authorization, 'Bearer test-token-never-logged');
assert.equal(calls[0].options.headers['x-api-version'], GROWW_API_VERSION);
assert.deepEqual(await client.profile(), { order_list: [{ order_status: 'OPEN' }], last_price: 123.45, candles: [[1764576000, 100, 125, 99, 123, 900]], clear_cash: 5000, holdings: [] });
assert.equal((await client.quote({ symbol: 'RELIANCE' })).last_price, 123.45);
assert.deepEqual(await client.candles({ growwSymbol: 'NSE-RELIANCE', startTime: '2026-12-01 09:15:00', endTime: '2026-12-02 15:30:00' }), { order_list: [{ order_status: 'OPEN' }], last_price: 123.45, candles: [[1764576000, 100, 125, 99, 123, 900]], clear_cash: 5000, holdings: [] });
assert.equal((await client.margin()).clear_cash, 5000);
assert.deepEqual((await client.holdings()).holdings, []);
await assert.rejects(client.listOrders({ segment: 'MCX' }), /segment must be CASH or FNO/);
await assert.rejects(client.quote({ symbol: 'bad symbol' }), /supported NSE\/BSE symbol/);
await assert.rejects(client.candles({ growwSymbol: 'NSE-RELIANCE', startTime: 'bad', endTime: '2026-12-02' }), /range is invalid/);
await assert.rejects(client.listOrders({ page: -1 }), /non-negative integer/);
await assert.rejects(client.listOrders({ pageSize: 101 }), /between 1 and 100/);
assert.throws(() => createGrowwReadClient({ accessToken: '' }), /access token is required/);
const failed = createGrowwReadClient({ accessToken: 'opaque', fetchImpl: async () => ({ ok: false, status: 401 }) });
await assert.rejects(failed.listOrders(), /HTTP 401/);
assert.equal(generateGrowwChecksum('secret', '1764576000').length, 64);
const authCalls = [];
const issued = await requestGrowwAccessToken({ apiKey: 'mock-key', apiSecret: 'mock-secret', now: 1764576000000, fetchImpl: async (url, options) => {
  authCalls.push({ url: String(url), options });
  return { ok: true, json: async () => ({ token: 'mock-access', expiry: '2026-12-01T23:59:00Z' }) };
} });
assert.equal(issued.accessToken, 'mock-access');
assert.equal(issued.expiresAt, Date.parse('2026-12-01T23:59:00Z'));
assert.equal(authCalls[0].options.method, 'POST');
assert.equal(JSON.parse(authCalls[0].options.body).key_type, 'approval');
console.log('Groww read adapter tests: passed');
