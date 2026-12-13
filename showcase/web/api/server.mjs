import { createServer } from 'node:http';

const port = Number(process.env.PORT || 10000);
const allowedOrigins = new Set((process.env.CORS_ORIGINS || '').split(',').map((v) => v.trim().replace(/\/$/, '')).filter(Boolean));
const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const hits = new Map();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const MAX_BODY = 60_000;

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { size += Buffer.byteLength(chunk); if (size > MAX_BODY) { reject(Object.assign(new Error('Request is too large.'), { status: 413 })); req.destroy(); } else body += chunk; });
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch { reject(Object.assign(new Error('Send a valid JSON request.'), { status: 400 })); } });
    req.on('error', reject);
  });
}

async function chat(contents) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('The AI service is not configured.'), { status: 503 });
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ system_instruction: { parts: [{ text: 'You are SIVA, Smart Innovative Virtual AI: warm, practical, curious, and concise. You are the browser companion version. You cannot access the user’s device, files, screen, or desktop apps. Be clear about that when relevant.' }] }, contents, generationConfig: { maxOutputTokens: 1200, temperature: 0.7 } }),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const status = response.status === 429 ? 429 : 502;
    throw Object.assign(new Error(response.status === 429 ? 'SIVA is busy. Please try again shortly.' : 'The AI provider could not complete that reply.'), { status });
  }
  const reply = data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
  if (!reply) throw Object.assign(new Error('SIVA did not receive a reply. Please try again.'), { status: 502 });
  return reply;
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin.replace(/\/$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  } else if (origin) return json(res, 403, { error: 'This website is not allowed to use the SIVA service.' });
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, service: 'siva-web-api' });
  if (req.method !== 'POST' || url.pathname !== '/api/chat') return json(res, 404, { error: 'Not found.' });
  if (!origin || !allowedOrigins.has(origin.replace(/\/$/, ''))) return json(res, 403, { error: 'This website is not allowed to use the SIVA service.' });
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) return json(res, 415, { error: 'Send a JSON request.' });
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const now = Date.now(), prior = hits.get(ip) || { start: now, count: 0 };
  if (now - prior.start >= WINDOW_MS) { prior.start = now; prior.count = 0; }
  prior.count++; hits.set(ip, prior);
  if (prior.count > MAX_PER_WINDOW) return json(res, 429, { error: 'Please wait a minute before sending another message.' });
  if (hits.size > 5_000) for (const [key, value] of hits) if (now - value.start >= WINDOW_MS) hits.delete(key);
  try {
    const body = await readBody(req);
    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12 || body.messages.some((m) => !m || !['user', 'model'].includes(m.role) || typeof m.text !== 'string' || !m.text.trim() || m.text.length > 4_000) || body.messages.at(-1)?.role !== 'user') {
      return json(res, 400, { error: 'Send up to 12 valid conversation messages, ending with your message.' });
    }
    const contents = body.messages.map(({ role, text }) => ({ role, parts: [{ text: text.trim() }] }));
    return json(res, 200, { reply: await chat(contents) });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return json(res, 504, { error: 'SIVA took too long to reply. Please try again.' });
    return json(res, error.status || 500, { error: error.status ? error.message : 'The SIVA service hit a problem. Please try again.' });
  }
});

server.listen(port, '0.0.0.0', () => console.log(`SIVA web API listening on ${port}`));
