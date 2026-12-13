import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { blocksTradingBrokerAction, createTradingStore, isTradingIntent, tradingReport } from '../trading.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'siva-trading-'));
const file = path.join(dir, 'trading.enc');
const values = new Map();
const secrets = { get: async (k) => values.get(k) ?? null, set: async (k, v) => values.set(k, v) };
try {
  assert.equal(blocksTradingBrokerAction('Groww', true), true, 'generic desktop actions are barred from Groww');
  assert.equal(blocksTradingBrokerAction('Chrome · groww.in', true), true, 'Groww browser windows are barred');
  assert.equal(blocksTradingBrokerAction('Groww', false), false, 'read-only inspection is not blocked');
  assert.equal(blocksTradingBrokerAction('Blender', true), false, 'other desktop automation remains available');
  assert.equal(isTradingIntent('Should I buy Reliance shares?'), true, 'stock recommendations are intercepted before normal model routing');
  assert.equal(isTradingIntent('Analyze Groww portfolio risk'), true);
  assert.equal(isTradingIntent('What does a stock exchange do?'), false, 'general educational definitions remain available');
  assert.equal(isTradingIntent('(System: a reminder mentions stock trading)'), false, 'system messages do not trigger the user guard');
  const store = createTradingStore({ file, secrets });
  await store.open();
  const row = await store.addTransaction({ symbol: 'TEST', side: 'buy', quantity: 2, price: 100, source: 'groww', verificationRef: 'untrusted-input' });
  assert.equal(row.verified, false, 'a supplied Groww label/reference cannot verify an order');
  await assert.rejects(store.recordAnalysis({ provider: 'gemini', symbol: 'TEST', analysis: 'no', prediction: 'buy' }), /Only DeepSeek/);
  await store.recordAnalysis({ provider: 'deepseek', symbol: 'TEST', analysis: 'sample analysis', prediction: 'hold' });
  await store.setPreferences({ watchlist: ['TEST'], riskLimits: { daily: 5000 } });
  await store.recordApproval({ symbol: 'TEST', side: 'buy', quantity: 2, status: 'cancelled' });
  assert.equal(store.summary().counts.transactions, 1);
  assert.equal(store.summary().counts.analyses, 1);
  assert.equal(store.summary().counts.approvals, 1);
  assert.equal(store.summary().predictions[0].verified, false);
  assert.equal((await fs.readFile(file, 'utf8')).includes('TEST'), false, 'ledger file is encrypted');
  const corrupted = path.join(dir, 'corrupted.enc');
  await fs.copyFile(file, corrupted);
  const damaged = JSON.parse(await fs.readFile(corrupted, 'utf8')); damaged.data = Buffer.from('tampered').toString('base64');
  await fs.writeFile(corrupted, JSON.stringify(damaged));
  const before = await fs.readFile(corrupted, 'utf8');
  await assert.rejects(createTradingStore({ file: corrupted, secrets }).open(), /Trading history is unreadable/);
  assert.equal(await fs.readFile(corrupted, 'utf8'), before, 'unreadable history is not overwritten');
  const restored = createTradingStore({ file, secrets });
  await restored.open();
  assert.equal(restored.summary().transactions[0].status, 'unverified', 'ledger persists without upgrading verification');
  assert.equal(tradingReport(restored.summary().transactions).verifiedTransactions, 0);
  assert.equal(tradingReport(restored.summary().transactions).realizedPnl, null);
  const verified = [
    { symbol: 'XYZ', side: 'buy', quantity: 10, price: 100, charges: 10, at: 1000, verified: true, status: 'verified' },
    { symbol: 'XYZ', side: 'sell', quantity: 5, price: 120, charges: 5, at: 2000, verified: true, status: 'verified' },
  ];
  const report = tradingReport(verified, { from: 1500, to: 2500 });
  assert.equal(report.realizedPnl, 90, 'realized P&L includes allocated buy and sell charges');
  assert.equal(report.turnover, 600);
  assert.equal(report.investedCapital, 505);
  assert.equal(report.unrealizedPnl, null, 'no verified quote means unknown unrealized P&L');
  await assert.rejects(restored.addTransaction({ symbol: 'TEST', side: 'buy', quantity: 1, price: 2, note: 'OTP=1234' }), /cannot contain/);
  await restored.deleteHistory();
  assert.equal(restored.summary().counts.transactions, 0);
  console.log('trading ledger tests: passed');
} finally { await fs.rm(dir, { recursive: true, force: true }); }
