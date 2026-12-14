// Read-only Groww Trading API client. No order-writing endpoints are exposed here.
import { createHash } from 'node:crypto';

export const GROWW_API_ORIGIN = 'https://api.groww.in';
export const GROWW_API_VERSION = '1.0';

const isSegment = (v) => ['CASH', 'FNO'].includes(v);
const isExchange = (v) => ['NSE', 'BSE'].includes(v);
const isSymbol = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9&._-]{0,39}$/.test(v);
const rateWindows = new Map();
async function rateGate(group) {
  const [perSecond, perMinute] = group === 'auth' ? [4, 20] : group === 'live' ? [8, 240] : [16, 400];
  let attempts = rateWindows.get(group) ?? [];
  for (;;) {
    const now = Date.now(); attempts = attempts.filter((at) => now - at < (group === 'auth' ? 86_400_000 : 60_000));
    const second = attempts.filter((at) => now - at < 1000), minute = attempts.filter((at) => now - at < 60_000);
    const dailyBlocked = group === 'auth' && attempts.length >= 140;
    if (second.length < perSecond && minute.length < perMinute && !dailyBlocked) { attempts.push(now); rateWindows.set(group, attempts); return; }
    const delay = dailyBlocked ? Math.max(1, 86_400_000 - (now - attempts[0]) + 5) : second.length >= perSecond ? Math.max(1, 1000 - (now - second[0]) + 5) : Math.max(1, 60_000 - (now - minute[0]) + 5);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
const safePayload = async (response) => {
  if (!response?.ok) throw new Error(`Groww request failed with HTTP ${Number(response?.status) || 0}.`);
  let body;
  try { body = await response.json(); } catch { throw new Error('Groww returned an unreadable response.'); }
  if (body?.status !== 'SUCCESS' || body?.payload == null) {
    const code = String(body?.error?.code ?? '').replace(/[^A-Z0-9_-]/gi, '').slice(0, 20);
    throw new Error(code ? `Groww rejected the request (${code}). Check authentication, subscription, and API permissions.` : 'Groww returned an unsuccessful response.');
  }
  return body.payload;
};

export function generateGrowwChecksum(apiSecret, timestamp) {
  if (typeof apiSecret !== 'string' || !apiSecret.trim() || !/^\d{10}$/.test(String(timestamp))) throw new Error('Groww API secret or timestamp is invalid.');
  return createHash('sha256').update(apiSecret + String(timestamp), 'utf8').digest('hex');
}

export async function requestGrowwAccessToken({ apiKey, apiSecret, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || typeof apiSecret !== 'string' || !apiSecret.trim()) throw new Error('Enter both Groww API key and API secret.');
  const timestamp = String(Math.floor(now / 1000));
  await rateGate('auth');
  const response = await fetchImpl(`${GROWW_API_ORIGIN}/v1/token/api/access`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${apiKey.trim()}`, 'x-api-version': GROWW_API_VERSION },
    body: JSON.stringify({ key_type: 'approval', checksum: generateGrowwChecksum(apiSecret, timestamp), timestamp }),
  });
  if (!response?.ok) throw new Error(`Groww token request failed with HTTP ${Number(response?.status) || 0}. Check API approval and credentials.`);
  let body;
  try { body = await response.json(); } catch { throw new Error('Groww returned an unreadable token response.'); }
  if (body?.status === 'FAILURE') throw new Error('Groww did not issue an access token. Complete any required daily approval and check API access.');
  const payload = body?.payload ?? body;
  if (typeof payload.token !== 'string' || !payload.token.trim()) throw new Error('Groww did not return an access token. Complete any required daily approval in Groww and try again.');
  return { accessToken: payload.token, expiresAt: typeof payload.expiry === 'string' && Number.isFinite(Date.parse(payload.expiry)) ? Date.parse(payload.expiry) : null };
}

export function createGrowwReadClient({ accessToken, fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('A Groww API access token is required.');
  if (typeof fetchImpl !== 'function') throw new Error('Groww API transport is unavailable.');
  const token = accessToken.trim();
  async function get(path, query = {}, group = 'nonTrading') {
    await rateGate(group);
    const url = new URL(path, GROWW_API_ORIGIN);
    for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, String(v));
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'x-api-version': GROWW_API_VERSION },
    });
    return safePayload(response);
  }
  return Object.freeze({
    profile: () => get('/v1/user/detail'),
    async quote({ exchange = 'NSE', segment = 'CASH', symbol } = {}) {
      if (!isExchange(exchange) || !isSegment(segment) || !isSymbol(symbol)) throw new Error('Enter a supported NSE/BSE symbol and CASH/FNO segment.');
      return get('/v1/live-data/quote', { exchange, segment, trading_symbol: symbol.toUpperCase() }, 'live');
    },
    async ltp({ segment = 'CASH', symbols } = {}) {
      if (!isSegment(segment) || !Array.isArray(symbols) || !symbols.length || symbols.length > 50 || symbols.some((x) => typeof x !== 'string' || !/^(NSE|BSE)_[A-Z0-9][A-Z0-9&._-]{0,39}$/.test(x))) throw new Error('LTP accepts 1–50 exchange-qualified symbols for CASH or FNO.');
      return get('/v1/live-data/ltp', { segment, exchange_symbols: symbols.join(',') }, 'live');
    },
    async ohlc({ segment = 'CASH', symbols } = {}) {
      if (!isSegment(segment) || !Array.isArray(symbols) || !symbols.length || symbols.length > 50 || symbols.some((x) => typeof x !== 'string' || !/^(NSE|BSE)_[A-Z0-9][A-Z0-9&._-]{0,39}$/.test(x))) throw new Error('OHLC accepts 1–50 exchange-qualified symbols for CASH or FNO.');
      return get('/v1/live-data/ohlc', { segment, exchange_symbols: symbols.join(',') }, 'live');
    },
    async candles({ exchange = 'NSE', segment = 'CASH', growwSymbol, startTime, endTime, interval = '5minute' } = {}) {
      if (!isExchange(exchange) || !isSegment(segment) || typeof growwSymbol !== 'string' || !/^(NSE|BSE)-[A-Za-z0-9][A-Za-z0-9&._-]{0,79}$/.test(growwSymbol)) throw new Error('A verified Groww symbol and supported exchange/segment are required.');
      if (!Number.isFinite(Date.parse(startTime)) || !Number.isFinite(Date.parse(endTime)) || Date.parse(startTime) >= Date.parse(endTime)) throw new Error('Historical candle range is invalid.');
      if (!['1minute', '2minute', '3minute', '5minute', '10minute', '15minute', '30minute', '1hour', '4hour', '1day', '1week', '1month'].includes(interval)) throw new Error('Unsupported Groww candle interval.');
      return get('/v1/historical/candles', { exchange, segment, groww_symbol: growwSymbol, start_time: startTime, end_time: endTime, candle_interval: interval }, 'live');
    },
    margin: () => get('/v1/margins/detail/user'),
    holdings: () => get('/v1/holdings/user'),
    async positions(segment = 'CASH') { if (!isSegment(segment)) throw new Error('Segment must be CASH or FNO.'); return get('/v1/positions/user', { segment }); },
    // Existing read-only orders method retained for reconciliation; no create/modify/cancel methods exist.
    async listOrders({ segment = 'CASH', page = 0, pageSize = 100 } = {}) {
      if (!isSegment(segment)) throw new Error('Groww segment must be CASH or FNO.');
      if (!Number.isSafeInteger(page) || page < 0) throw new Error('Groww page must be a non-negative integer.');
      if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new Error('Groww page size must be between 1 and 100.');
      const payload = await get('/v1/order/list', { segment, page, page_size: pageSize });
      return Array.isArray(payload.order_list) ? payload.order_list : [];
    },
  });
}
