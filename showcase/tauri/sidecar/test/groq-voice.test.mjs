import assert from 'node:assert/strict';
import { GROQ_API, GROQ_STT_MODELS, GROQ_TTS_MODEL, GROQ_VOICES, GroqVoice, groqAccount, groqTranscribe, splitSpeech } from '../groq-voice.mjs';

const wav = () => {
  const b = Buffer.alloc(48);
  b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(4, 40); b.writeInt16LE(100, 44); b.writeInt16LE(-100, 46); return b;
};

assert.equal(await groqAccount('gsk-test', { fetchImpl: async () => ({ ok: true }) }).then((x) => x.ok), true);
assert.equal((await groqAccount('bad', { fetchImpl: async () => ({ status: 401, ok: false }) })).reason, 'key');
let sent;
assert.equal(await groqTranscribe(wav(), 'gsk-secret-test', { fetchImpl: async (url, init) => {
  sent = { url, init }; return { ok: true, json: async () => ({ text: 'Open WhatsApp please' }) };
} }), 'Open WhatsApp please');
assert.equal(sent.url, `${GROQ_API}/audio/transcriptions`);
assert.equal(sent.init.method, 'POST');
assert.equal(sent.init.headers.Authorization, 'Bearer gsk-secret-test');
assert.equal(sent.init.body.get('model'), GROQ_STT_MODELS[0]);
assert.match(sent.init.body.get('prompt'), /WhatsApp.*VS Code/);
assert.ok(splitSpeech('x'.repeat(401)).every((s) => s.length <= 200));
assert.equal(GROQ_TTS_MODEL, 'canopylabs/orpheus-v1-english');
assert.deepEqual(GROQ_VOICES, ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy']);

let bodyInput;
const events = { audio: [], end: 0, error: [] };
const v = new GroqVoice({ key: 'gsk-test', voice: 'hannah', fetchImpl: async (url, init) => {
  bodyInput = JSON.parse(init.body);
  return { ok: true, arrayBuffer: async () => wav() };
}, onAudio: (pcm, rate) => events.audio.push({ pcm: [...pcm], rate }), onEnd: () => events.end++, onError: (e) => events.error.push(e) });
v.open(); v.say('Hello Siva.'); v.end();
for (let i = 0; i < 20 && !events.end && !events.error.length; i++) await new Promise((r) => setTimeout(r, 5));
assert.equal(bodyInput.model, GROQ_TTS_MODEL);
assert.equal(bodyInput.voice, 'hannah');
assert.equal(bodyInput.response_format, 'wav');
assert.deepEqual(events.audio, [{ pcm: [100, 0, 156, 255], rate: 24000 }]);
assert.equal(events.end, 1);
assert.equal(events.error.length, 0);
console.log('Groq voice provider tests: passed');
