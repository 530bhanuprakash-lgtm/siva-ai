// Read-only Groww Trading API adapter. It is intentionally incapable of creating, modifying, or cancelling orders.
// Callers must supply credentials from the OS secret store; this module never persists or logs a token.
export const GROWW_API_ORIGIN = 'https://api.groww.in';
export const GROWW_API_VERSION = '1.0';

export function createGrowwReadClient({ accessToken, fetchImpl = globalThis.fetch } = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) throw new Error('A Groww API access token is required.');
  if (typeof fetchImpl !== 'function') throw new Error('Groww API transport is unavailable.');
  const token = accessToken.trim();
  async function get(url) {
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error',
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'x-api-version': GROWW_API_VERSION },
    });
    if (!response.ok) throw new Error(`Groww read request failed with HTTP ${response.status}.`);
    const body = await response.json();
    if (body?.status !== 'SUCCESS' || !body?.payload) throw new Error('Groww returned an unsuccessful read response.');
    return body.payload;
  }
  return Object.freeze({
    async listOrders({ segment = 'CASH', page = 0, pageSize = 100 } = {}) {
      if (!['CASH', 'FNO'].includes(segment)) throw new Error('Groww segment must be CASH or FNO.');
      if (!Number.isSafeInteger(page) || page < 0) throw new Error('Groww page must be a non-negative integer.');
      if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new Error('Groww page size must be between 1 and 100.');
      const query = new URLSearchParams({ segment, page: String(page), page_size: String(pageSize) });
      const payload = await get(`${GROWW_API_ORIGIN}/v1/order/list?${query}`);
      return Array.isArray(payload.order_list) ? payload.order_list : [];
    },
  });
}
