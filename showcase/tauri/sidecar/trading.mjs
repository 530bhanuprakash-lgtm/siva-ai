// A separate encrypted local ledger. This module never places orders or treats a submitted order as executed.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const KEY_NAME = 'trading-db-key';
const AAD = 'siva-trading-ledger-v1';
export const isTradingBrokerTarget = (value = '') => /(?:^|[^a-z0-9])groww(?:\.in)?(?:$|[^a-z0-9])/i.test(String(value));
export const blocksTradingBrokerAction = (target, changesScreen) => changesScreen === true && isTradingBrokerTarget(target);
export const isTradingIntent = (value = '') => {
  const text = String(value).trim();
  if (!text || text.startsWith('(')) return false;
  const action = /\b(?:buy|sell|trade|trading|invest(?:ment)?|analy[sz](?:e|ing|is)?|recommend|target|stop.?loss|order|opportunit(?:y|ies)|evaluate|risk|check|show|fetch|screen|compare|calculate|open|available|explain|estimate|possible)\b/i;
  const market = /\b(?:groww|stocks?|shares?|equities|nifty|sensex|tickers?|portfolio|intraday|f\s*&\s*o|futures?|options?|markets?|balance|funds?|margin|support|resistance|risk|profit|loss|target|stop.?loss|trade|opportunit(?:y|ies))\b/i;
  const symbolAnalysis = /\b(?:analy[sz](?:e|ing|is)?|evaluate|compare|screen)\b/i.exec(text);
  return (market.test(text) && action.test(text))
    || /\b(?:should|could|would|can)\s+i\b.{0,60}\b(?:buy|sell|invest|trade)\b/i.test(text)
    || /\b(?:buy|sell|invest|trade)\s+(?:in\s+)?[A-Z][A-Za-z0-9&._-]{1,30}\b/.test(text)
    || /\b(?:support\s+and\s+resistance|share\s+price|stock\s+price|market\s+analysis|technical\s+analysis|price\s+action)\b/i.test(text)
    || (!!symbolAnalysis && /\b[A-Z][A-Za-z0-9&._-]{1,30}\b/.test(text.slice(symbolAnalysis.index + symbolAnalysis[0].length)));
};
const empty = () => ({ version: 1, transactions: [], analyses: [], predictions: [], approvals: [], preferences: { riskLimits: {}, watchlist: [], strategy: '', manualAvailableFunds: null, liveTradingPreference: false, fnoTradingPreference: false } });
const seal = (key, value) => {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(AAD));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
};
const unseal = (key, box) => {
  if (box?.version !== 1 || typeof box.iv !== 'string' || typeof box.tag !== 'string' || typeof box.data !== 'string') throw new Error('Trading history is unreadable. It was left untouched.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
    decipher.setAAD(Buffer.from(AAD)); decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8'));
  } catch { throw new Error('Trading history is unreadable. It was left untouched.'); }
};
const cleanText = (v, max = 500) => {
  const s = String(v ?? '').trim().slice(0, max);
  if (/(?:password|passwd|otp|one.?time.?password|trading.?pin|api.?key|access.?token|secret)\s*[:=]/i.test(s)) throw new Error('Trading records cannot contain passwords, OTPs, PINs, API keys, or tokens.');
  return s;
};
const safeNumber = (v, name) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number.`); return n; };

/** `secrets` must be SIVA's OS-protected secret store (DPAPI, Keychain or desktop keyring). */
export function createTradingStore({ file, secrets }) {
  let key = null, data = empty(), ready = false;
  const save = async () => {
    if (!ready || !key) throw new Error('Trading history is locked because its OS-protected key is unavailable.');
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(seal(key, data)), { mode: 0o600 });
    await fs.rename(temp, file);
  };
  return {
    async open() {
      let raw = await secrets.get(KEY_NAME);
      if (!raw) { raw = randomBytes(32).toString('base64'); await secrets.set(KEY_NAME, raw); }
      key = Buffer.from(raw, 'base64');
      if (key.length !== 32) throw new Error('Trading history key is invalid; data remains untouched.');
      try { data = unseal(key, JSON.parse(await fs.readFile(file, 'utf8'))); }
      catch (e) {
        if (e.code !== 'ENOENT') throw e;
        data = empty(); ready = true; await save();
      }
      if (data?.version !== 1 || !Array.isArray(data.transactions) || !Array.isArray(data.analyses) || !Array.isArray(data.predictions) || !Array.isArray(data.approvals)) throw new Error('Trading history has an unsupported format; data remains untouched.');
      data.preferences = { ...empty().preferences, ...(data.preferences ?? {}) };
      ready = true; return this.summary();
    },
    get isReady() { return ready; },
    summary() { return { ready, counts: { transactions: data.transactions.length, analyses: data.analyses.length, predictions: data.predictions.length, approvals: data.approvals.length }, preferences: structuredClone(data.preferences), transactions: structuredClone(data.transactions), analyses: structuredClone(data.analyses), predictions: structuredClone(data.predictions), approvals: structuredClone(data.approvals) }; },
    async addTransaction(input) {
      if (!ready) throw new Error('Trading history is locked.');
      const source = ['manual', 'groww'].includes(input?.source) ? input.source : 'manual';
      const note = cleanText(input?.note, 500);
      // No broker adapter is implemented yet, so even entries labelled Groww remain explicitly unverified.
      const at = Date.parse(input?.at);
      if (!Number.isFinite(at)) throw new Error('Transaction date must be a valid date.');
      if (at > Date.now()) throw new Error('Transaction date cannot be in the future.');
      const row = { id: randomBytes(12).toString('hex'), symbol: cleanText(input?.symbol, 24).toUpperCase(), side: input?.side === 'sell' ? 'sell' : input?.side === 'buy' ? 'buy' : '', quantity: safeNumber(input?.quantity, 'Quantity'), price: safeNumber(input?.price, 'Price'), charges: safeNumber(input?.charges ?? 0, 'Charges'), at, source, verified: false, status: 'unverified', note };
      if (!/^[A-Z0-9][A-Z0-9&._-]{0,23}$/.test(row.symbol) || !row.side || !Number.isSafeInteger(row.quantity) || row.quantity <= 0 || row.price <= 0) throw new Error('A transaction needs a valid symbol, buy/sell side, whole positive quantity, and positive price.');
      data.transactions.push(row); await save(); return structuredClone(row);
    },
    async recordAnalysis(input) {
      if (!ready) throw new Error('Trading history is locked.');
      if (input?.provider !== 'deepseek') throw new Error('Only DeepSeek analysis may be stored as a trading analysis.');
      const marketData = input.marketData == null ? null : JSON.stringify(input.marketData);
      if (marketData && marketData.length > 6000) throw new Error('Trading analysis market snapshot is too large to store.');
      const row = { id: randomBytes(12).toString('hex'), provider: 'deepseek', symbol: cleanText(input.symbol, 24).toUpperCase(), at: Date.now(), analysis: cleanText(input.analysis, 8000), marketData: marketData ? JSON.parse(marketData) : null, prediction: cleanText(input.prediction, 1000), outcome: 'pending' };
      data.analyses.push(row); if (row.prediction) data.predictions.push({ id: row.id, symbol: row.symbol, at: row.at, signal: row.prediction, outcome: 'pending', verified: false }); await save(); return structuredClone(row);
    },
    async setPreferences(patch = {}) {
      if (!ready) throw new Error('Trading history is locked.');
      const p = data.preferences;
      if (patch.watchlist) p.watchlist = [...new Set(patch.watchlist.map((x) => cleanText(x, 24).toUpperCase()).filter(Boolean))].slice(0, 200);
      if (patch.strategy != null) p.strategy = cleanText(patch.strategy, 1000);
      if (patch.riskLimits) p.riskLimits = Object.fromEntries(Object.entries(patch.riskLimits).slice(0, 30).map(([k, v]) => [cleanText(k, 50), safeNumber(v, 'Risk limit')]));
      if (Object.hasOwn(patch, 'manualAvailableFunds')) p.manualAvailableFunds = patch.manualAvailableFunds == null ? null : safeNumber(patch.manualAvailableFunds, 'Manual available funds');
      if (Object.hasOwn(patch, 'liveTradingPreference')) p.liveTradingPreference = patch.liveTradingPreference === true;
      if (Object.hasOwn(patch, 'fnoTradingPreference')) p.fnoTradingPreference = patch.fnoTradingPreference === true;
      await save(); return structuredClone(p);
    },
    // Verification is intentionally unavailable until an authenticated Groww reconciliation adapter exists.
    async recordApproval(input) {
      if (!ready) throw new Error('Trading history is locked.');
      const status = ['approved', 'cancelled', 'declined', 'outcome_unknown'].includes(input?.status) ? input.status : 'declined';
      const row = { id: randomBytes(12).toString('hex'), at: Date.now(), symbol: cleanText(input?.symbol, 24).toUpperCase(), side: input?.side === 'sell' ? 'sell' : 'buy', quantity: safeNumber(input?.quantity, 'Quantity'), status, orderId: cleanText(input?.orderId, 100) };
      data.approvals.push(row); await save(); return structuredClone(row);
    },
    async exportJson() { if (!ready) throw new Error('Trading history is locked.'); return JSON.stringify(data, null, 2); },
    async deleteHistory() { if (!ready) throw new Error('Trading history is locked.'); data = empty(); await save(); },
  };
}

/** Verified-only metrics; turnover and invested capital stay distinct from P&L. No quote means unrealized P&L is null. */
export function tradingReport(transactions, { from = 0, to = Date.now(), prices = {} } = {}) {
  const rows = transactions.filter((x) => x.verified && x.status === 'verified');
  const period = rows.filter((x) => x.at >= from && x.at <= to);
  const buys = period.filter((x) => x.side === 'buy'), sells = period.filter((x) => x.side === 'sell');
  const lots = new Map(); let realized = 0, matched = 0;
  for (const t of rows.slice().sort((a, b) => a.at - b.at)) {
    const q = Number(t.quantity), price = Number(t.price), charges = Number(t.charges ?? 0), book = lots.get(t.symbol) ?? [];
    if (t.side === 'buy') book.push({ quantity: q, unit: price + charges / q });
    else {
      let left = q;
      while (left > 0 && book.length) { const lot = book[0], used = Math.min(left, lot.quantity); if (t.at >= from && t.at <= to) { realized += used * (price - (Number(t.charges ?? 0) / q) - lot.unit); matched += used; } left -= used; lot.quantity -= used; if (lot.quantity < 1e-9) book.shift(); }
    }
    lots.set(t.symbol, book);
  }
  const holdings = [...lots].map(([symbol, ls]) => ({ symbol, quantity: ls.reduce((n, l) => n + l.quantity, 0), invested: ls.reduce((n, l) => n + l.quantity * l.unit, 0), price: prices[symbol]?.verified ? Number(prices[symbol].price) : null }));
  const unrealized = holdings.every((h) => h.price != null) ? holdings.reduce((n, h) => n + h.quantity * h.price - h.invested, 0) : null;
  return { buys: buys.length, sells: sells.length, turnover: [...buys, ...sells].reduce((n, x) => n + x.quantity * x.price, 0), buyValue: buys.reduce((n, x) => n + x.quantity * x.price, 0), sellValue: sells.reduce((n, x) => n + x.quantity * x.price, 0), investedCapital: holdings.reduce((n, h) => n + h.invested, 0), charges: period.reduce((n, x) => n + Number(x.charges ?? 0), 0), realizedPnl: matched ? realized : null, unrealizedPnl: unrealized, holdings, verifiedTransactions: period.length, excludedUnverified: transactions.length - rows.length };
}
