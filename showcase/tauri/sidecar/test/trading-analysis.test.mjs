import assert from 'node:assert/strict';
import { askDeepSeek, calculateScenarios, normalizeCandles, technicalIndicators } from '../trading-analysis.mjs';

const candles = Array.from({ length: 60 }, (_, i) => {
  const close = 100 + i * 0.5;
  return [1764576000 + i * 86400, close - 0.2, close + 1, close - 1, close, 1000 + i];
});
const normalized = normalizeCandles(candles);
assert.equal(normalized.length, 60);
const { indicators } = technicalIndicators(candles);
assert.equal(indicators.candleCount, 60);
assert.equal(indicators.currentPrice, 129.5);
assert.equal(indicators.sma20, 124.75);
assert.ok(Number.isFinite(indicators.rsi14));
assert.ok(Number.isFinite(indicators.macd));
assert.ok(Number.isFinite(indicators.atr14));
const scenario = calculateScenarios(indicators, { availableFunds: 100_000 });
assert.equal(scenario.label, 'Hypothetical scenarios, not recommendations or orders');
assert.ok(scenario.quantity > 0 && scenario.quantity < 100_000 / indicators.currentPrice);
assert.equal(scenario.long.riskReward, 2);
assert.ok(scenario.remainingFunds > 0);
assert.throws(() => normalizeCandles([]), /At least two valid/);
assert.throws(() => calculateScenarios({ currentPrice: 10, atr14: 0 }), /verified current price and ATR/);

const seen = [];
const text = await askDeepSeek({ apiKey: 'mock-key', model: 'deepseek-chat', snapshot: { price: 10 }, fetchImpl: async (url, options) => {
  seen.push({ url: String(url), options });
  return { ok: true, json: async () => ({ choices: [{ message: { content: 'Three scenarios from the supplied data only.' } }] }) };
} });
assert.match(text, /supplied data/);
assert.equal(seen[0].url, 'https://api.deepseek.com/chat/completions');
assert.equal(JSON.parse(seen[0].options.body).model, 'deepseek-chat');
assert.equal(JSON.parse(seen[0].options.body).messages[1].content, JSON.stringify({ price: 10 }));
await assert.rejects(askDeepSeek({ apiKey: 'mock-key', model: 'gpt-4o', snapshot: {} }), /selected DeepSeek model is invalid/);
console.log('trading deterministic analysis tests: passed');
