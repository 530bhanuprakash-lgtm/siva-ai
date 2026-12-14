// Groq Cloud voice APIs: multilingual Whisper transcription and Orpheus English speech.
// Kept separate from Groww's broker integration and from SIVA's model-provider registry.
export const GROQ_API = 'https://api.groq.com/openai/v1';
export const GROQ_STT_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];
export const GROQ_TTS_MODEL = 'canopylabs/orpheus-v1-english';
export const GROQ_VOICES = ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'];
export const GROQ_DEFAULT_VOICE = 'hannah';
const MAX_AUDIO = 25 * 1024 * 1024;

function errorMessage(status, body) {
  let message = '';
  try { message = JSON.parse(body).error?.message ?? ''; } catch {}
  return `Groq: ${String(message || `request failed (${status})`).replace(/(?:Bearer\s+)?[A-Za-z0-9_-]{32,}/g, '[redacted]').slice(0, 240)}`;
}

export async function groqAccount(key, { fetchImpl = fetch, timeout = 7000 } = {}) {
  try {
    const r = await fetchImpl(`${GROQ_API}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeout) });
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    if (!r.ok) return { ok: false, reason: 'network', message: errorMessage(r.status, await r.text().catch(() => '')) };
    return { ok: true };
  } catch { return { ok: false, reason: 'network' }; }
}

export async function groqTranscribe(audio, key, { model = GROQ_STT_MODELS[0], fetchImpl = fetch, timeout = 30_000 } = {}) {
  if (!Buffer.isBuffer(audio)) audio = Buffer.from(audio ?? []);
  if (!audio.length || audio.length > MAX_AUDIO) throw new Error('Groq transcription audio is empty or exceeds the 25 MB upload limit.');
  if (!GROQ_STT_MODELS.includes(model)) throw new Error('Unsupported Groq Whisper model.');
  const form = new FormData();
  form.set('file', new Blob([audio], { type: 'audio/wav' }), 'siva-voice.wav');
  form.set('model', model);
  form.set('response_format', 'json');
  form.set('temperature', '0');
  form.set('prompt', 'Siva, WhatsApp, VS Code, Visual Studio Code, Chrome, Google Chrome, Telegram. Transcribe English and Hindi-English speech in the language spoken.');
  const r = await fetchImpl(`${GROQ_API}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw Object.assign(new Error(errorMessage(r.status, await r.text().catch(() => ''))), { status: r.status });
  const result = await r.json();
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text) throw new Error('Groq returned an empty transcription.');
  return text;
}

function decodeWav(bytes) {
  const b = Buffer.from(bytes);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Groq returned audio that is not a WAV file.');
  let format = 0, channels = 0, rate = 0, bits = 0, pcm = null;
  for (let at = 12; at + 8 <= b.length;) {
    const name = b.toString('ascii', at, at + 4), size = b.readUInt32LE(at + 4), start = at + 8;
    if (size > b.length - start) throw new Error('Groq returned a truncated WAV file.');
    if (name === 'fmt ' && size >= 16) { format = b.readUInt16LE(start); channels = b.readUInt16LE(start + 2); rate = b.readUInt32LE(start + 4); bits = b.readUInt16LE(start + 14); }
    if (name === 'data') pcm = b.subarray(start, start + size);
    at = start + size + (size & 1);
  }
  if (format !== 1 || channels !== 1 || bits !== 16 || rate < 8000 || rate > 48000 || !pcm?.length || pcm.length % 2) throw new Error('Groq WAV format is unsupported (expected mono 16-bit PCM).');
  return { pcm: Buffer.from(pcm), rate };
}

// Implements the same say/end/abort/rebind contract as GeminiVoice and FishVoice.
export class GroqVoice {
  constructor({ key, voice = GROQ_DEFAULT_VOICE, model = GROQ_TTS_MODEL, fetchImpl = fetch, onAudio, onEnd, onError, timeout = 25_000 }) {
    Object.assign(this, { key, voice, model, fetchImpl, onAudio, onEnd, onError, timeout });
    this.state = 'open'; this.queue = []; this.running = false; this.heard = false; this.stopper = new AbortController();
  }
  open() { return this; }
  rebind(callbacks = {}) {
    if (this.state === 'done') return false;
    Object.assign(this, callbacks); return true;
  }
  say(input) {
    if (this.state !== 'open' || !String(input).trim()) return;
    this.queue.push(...splitSpeech(input).map((text) => ({ text })));
    this.pump();
  }
  end() { if (this.state !== 'open') return; this.state = 'ending'; this.pump(); }
  async pump() {
    if (this.running || this.state === 'done') return;
    const job = this.queue.shift();
    if (!job) { if (this.state === 'ending') { this.state = 'done'; this.onEnd?.(); } return; }
    this.running = true;
    try {
      const r = await this.fetchImpl(`${GROQ_API}/audio/speech`, {
        method: 'POST', headers: { Authorization: `Bearer ${this.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.model, voice: this.voice, input: job.text, response_format: 'wav' }),
        signal: this.stopper.signal,
      });
      if (!r.ok) throw Object.assign(new Error(errorMessage(r.status, await r.text().catch(() => ''))), { status: r.status });
      const { pcm, rate } = decodeWav(await r.arrayBuffer());
      if (this.state === 'done') return;
      this.heard = true; this.onAudio?.(pcm, rate);
    } catch (e) {
      if (this.state !== 'done' && e?.name !== 'AbortError') {
        this.state = 'done'; this.stopper.abort();
        e.heard = this.heard; this.onError?.(e);
      }
      return;
    } finally { this.running = false; }
    this.pump();
  }
  abort() { if (this.state === 'done') return; this.state = 'done'; this.queue.length = 0; this.stopper.abort(); }
}

export function splitSpeech(input, max = 200) {
  const text = String(input ?? '').replace(/\s+/g, ' ').trim();
  const out = [];
  let rest = text;
  while (rest.length > max) {
    let at = Math.max(rest.lastIndexOf('. ', max), rest.lastIndexOf('? ', max), rest.lastIndexOf('! ', max), rest.lastIndexOf(', ', max), rest.lastIndexOf(' ', max));
    if (at < 1) at = max;
    else if (rest[at] !== ' ') at++;
    out.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}
