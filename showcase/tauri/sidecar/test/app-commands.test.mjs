import assert from 'node:assert/strict';
import { resolveAppCommand } from '../app-commands.mjs';

for (const phrase of ['Open WhatsApp', 'Open WHAT UP', "Open WHAT'S UP", 'Open WATTS APP', 'Please launch what up']) {
  const r = resolveAppCommand(phrase);
  assert.equal(r.app, 'whatsapp', phrase);
  assert.equal(r.corrected, !/whatsapp/i.test(phrase), phrase);
}
assert.equal(resolveAppCommand('Open V S code').app, 'visual studio code');
assert.equal(resolveAppCommand('Launch Crome').app, 'google chrome');
assert.equal(resolveAppCommand('Open tele gram').app, 'telegram');
assert.equal(resolveAppCommand('I think that was what up yesterday').corrected, false, 'ordinary conversation is untouched');
assert.equal(resolveAppCommand('Open Alpha', ['Alpha']).app, 'Alpha', 'installed app labels can be matched exactly');
assert.deepEqual(resolveAppCommand('Open Messenger', ['Facebook Messenger', 'Messenger']).ambiguous, ['Facebook Messenger', 'Messenger']);
assert.equal(resolveAppCommand('व्हाट्सएप kholo').app, 'whatsapp', 'Hindi mixed with English launch phrasing is recognized');
console.log('app command correction tests: passed');
