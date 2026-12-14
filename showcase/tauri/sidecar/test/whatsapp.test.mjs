import assert from 'node:assert/strict';
import { isWhatsAppWindow, whatsappDraft, whatsappSendConfirmation } from '../whatsapp.mjs';

assert.equal(isWhatsAppWindow({ app: 'WhatsApp' }), true);
assert.equal(isWhatsAppWindow({ app: 'Chrome', title: 'Rahul - WhatsApp' }), true);
assert.equal(isWhatsAppWindow({ app: 'Chrome', title: 'GitHub' }), false);
const draft = whatsappDraft({ app: 'WhatsApp', title: 'Rahul - WhatsApp', controls: [{ role: 'text area', label: 'Type a message', value: "I'll call you later." }] });
assert.deepEqual(draft, { ok: true, recipient: 'Rahul', message: "I'll call you later." });
assert.equal(whatsappSendConfirmation(draft), "Send this WhatsApp message to Rahul?\n\nI'll call you later.");
assert.equal(whatsappDraft({ app: 'WhatsApp', title: 'WhatsApp', controls: [] }).ok, false, 'no recipient or message means no sending');
assert.equal(whatsappDraft({ app: 'WhatsApp', title: 'Rahul - WhatsApp', controls: [{ role: 'text area', value: 'draft one' }, { role: 'text area', value: 'draft two' }] }).ok, false, 'multiple message candidates are ambiguous');
console.log('WhatsApp draft safety tests: passed');
