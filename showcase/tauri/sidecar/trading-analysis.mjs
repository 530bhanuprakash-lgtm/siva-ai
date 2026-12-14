// Deterministic calculations for the analysis-only Groww workflow. No order code lives here.
const finite = (n) => Number.isFinite(Number(n));
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const sma = (xs, n) => xs.length >= n ? mean(xs.slice(-n)) : null;
const emaSeries = (xs, n) => {
  if (xs.length < n) return [];
  const k = 2 / (n + 1), out = [mean(xs.slice(0, n))];
  for (let i = n; i < xs.length; i++) out.push(xs[i] * k + out.at(-1) * (1 - k));
  return out;
};

export function normalizeCandles(raw) {
  const rows = Array.isArray(raw) ? raw : raw?.candles;
  if (!Array.isArray(rows)) throw new Error('Groww returned no candle series.');
  const candles = rows.map((r) => {
    if (!Array.isArray(r) || r.length < 5) return null;
    const [stamp, open, high, low, close, volume = 0] = r.map(Number);
    if (![stamp, open, high, low, close].every(Number.isFinite) || open <= 0 || high < low || low <= 0 || close <= 0) return null;
    return { at: stamp < 1e12 ? stamp * 1000 : stamp, open, high, low, close, volume: finite(volume) && volume >= 0 ? Number(volume) : 0 };
  }).filter(Boolean).sort((a, b) => a.at - b.at);
  if (candles.length < 2) throw new Error('At least two valid Groww candles are needed for market analysis.');
  return candles;
}

export function technicalIndicators(input) {
  const candles = normalizeCandles(input), closes = candles.map((x) => x.close);
  const changes = closes.slice(1).map((x, i) => x - closes[i]);
  const gains = changes.map((x) => Math.max(0, x)), losses = changes.map((x) => Math.max(0, -x));
  let rsi = null;
  if (changes.length >= 14) {
    const gain = mean(gains.slice(-14)), loss = mean(losses.slice(-14));
    rsi = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  const e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26);
  const macdSeries = e26.length ? e12.slice(-e26.length).map((x, i) => x - e26[i]) : [];
  const signal = emaSeries(macdSeries, 9), macd = macdSeries.at(-1) ?? null, macdSignal = signal.at(-1) ?? null;
  const trs = candles.slice(1).map((c, i) => Math.max(c.high - c.low, Math.abs(c.high - candles[i].close), Math.abs(c.low - candles[i].close)));
  const atr = trs.length >= 14 ? mean(trs.slice(-14)) : mean(trs);
  const returns = closes.slice(1).map((x, i) => x / closes[i] - 1);
  const avgReturn = mean(returns) ?? 0;
  const volatility = returns.length > 1 ? Math.sqrt(returns.reduce((s, x) => s + (x - avgReturn) ** 2, 0) / (returns.length - 1)) : null;
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
  const sessionDay = dayFmt.format(new Date(candles.at(-1).at));
  const session = candles.filter((x) => dayFmt.format(new Date(x.at)) === sessionDay);
  const volume = session.reduce((s, x) => s + x.volume, 0);
  const vwap = volume > 0 ? session.reduce((s, x) => s + ((x.high + x.low + x.close) / 3) * x.volume, 0) / volume : null;
  const window = candles.slice(-20), current = candles.at(-1);
  const indicatorData = {
    timestamp: current.at, currentPrice: current.close, candleCount: candles.length,
    sma20: sma(closes, 20), sma50: sma(closes, 50), ema12: e12.at(-1) ?? null, ema26: e26.at(-1) ?? null,
    rsi14: rsi, macd, macdSignal, macdHistogram: macd != null && macdSignal != null ? macd - macdSignal : null,
    vwap, atr14: atr, volatilityPerCandle: volatility,
    support20: Math.min(...window.map((x) => x.low)), resistance20: Math.max(...window.map((x) => x.high)),
    volume: current.volume, volumeWindow: window.reduce((s, x) => s + x.volume, 0),
  };
  return { candles, indicators: indicatorData };
}

export function calculateScenarios(indicators, { availableFunds = null, deployFraction = 0.1, riskFraction = 0.01 } = {}) {
  const price = Number(indicators?.currentPrice), atr = Number(indicators?.atr14);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(atr) || atr <= 0) throw new Error('A verified current price and ATR are required for scenario calculations.');
  const deploy = finite(availableFunds) && Number(availableFunds) > 0 ? Number(availableFunds) * Math.min(0.25, Math.max(0.01, deployFraction)) : null;
  const riskBudget = finite(availableFunds) && Number(availableFunds) > 0 ? Number(availableFunds) * Math.min(0.02, Math.max(0.001, riskFraction)) : null;
  const unitRisk = atr, targetDistance = atr * 2;
  const quantity = deploy == null ? null : Math.floor(deploy / price);
  const riskQty = riskBudget == null ? null : Math.floor(riskBudget / unitRisk);
  const finalQty = quantity == null ? null : Math.min(quantity, riskQty ?? quantity);
  return {
    label: 'Hypothetical scenarios, not recommendations or orders',
    allocationFraction: deploy == null ? null : (availableFunds ? deploy / Number(availableFunds) : null),
    estimatedInvestment: finalQty == null ? null : finalQty * price,
    quantity: finalQty,
    long: { entry: price, stop: Math.max(0, price - unitRisk), target: price + targetDistance, potentialLoss: finalQty == null ? null : finalQty * unitRisk, potentialGain: finalQty == null ? null : finalQty * targetDistance, riskReward: 2 },
    short: { entry: price, stop: price + unitRisk, target: Math.max(0, price - targetDistance), potentialLoss: finalQty == null ? null : finalQty * unitRisk, potentialGain: finalQty == null ? null : finalQty * targetDistance, riskReward: 2 },
    remainingFunds: deploy == null || finalQty == null ? null : Number(availableFunds) - finalQty * price,
  };
}

export async function askDeepSeek({ apiKey, model = 'deepseek-chat', snapshot, fetchImpl = globalThis.fetch }) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Connect a DeepSeek API key in SIVA Model settings to request interpretation.');
  if (typeof model !== 'string' || !/^deepseek[-/][A-Za-z0-9._/-]{1,120}$/.test(model) && !/^deepseek-[A-Za-z0-9._-]+$/.test(model)) throw new Error('The selected DeepSeek model is invalid.');
  const response = await fetchImpl('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${apiKey.trim()}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ model, temperature: 0.2, max_tokens: 900, messages: [
      { role: 'system', content: 'You interpret market data for educational analysis only. Use only the supplied timestamped market data and deterministic indicators. Never invent prices, news, indicators, events, or certainty. Discuss bullish, bearish, and sideways possibilities, uncertainty, limitations, and invalidation. Do not tell the user to buy or sell; do not place or imply an order. Distinguish hypothetical scenarios from actual P&L.' },
      { role: 'user', content: JSON.stringify(snapshot) },
    ] }),
  });
  let body;
  try { body = await response.json(); } catch { throw new Error(`DeepSeek returned an unreadable response (HTTP ${Number(response.status) || 0}).`); }
  if (!response.ok) throw new Error(`DeepSeek analysis failed with HTTP ${Number(response.status) || 0}. Check the DeepSeek API key, model access, and quota.`);
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('DeepSeek returned no analysis text.');
  return text.slice(0, 6000);
}
