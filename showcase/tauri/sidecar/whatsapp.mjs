const APP = /\bwhats\s*app\b|\bwhatsapp\b/i;
const EMPTY = /^(?:whatsapp|whatsapp web|whatsapp desktop|chrome|google chrome|edge|microsoft edge|browser)$/i;
export const isWhatsAppWindow = ({ target = '', app = '', title = '' } = {}) => APP.test(`${target} ${app} ${title}`);

/** Extract a high-confidence recipient and exact draft from a fresh UI Automation snapshot. */
export function whatsappDraft({ app = '', title = '', controls = [], texts = [] } = {}) {
  if (!isWhatsAppWindow({ app, title })) return { ok: false, reason: 'The current window is not identified as WhatsApp.' };
  const heading = String(title).replace(/\s*[-|—]\s*(?:WhatsApp(?: Web| Desktop)?|Google Chrome|Microsoft Edge).*$/i, '').trim();
  const recipient = !EMPTY.test(heading) ? heading : '';
  const editable = controls.filter((c) => /text (?:field|area)|edit|textbox/i.test(String(c.role ?? '')) && String(c.value ?? '').trim());
  const messages = [...new Set(editable.map((c) => String(c.value).trim()).filter((x) => x.length <= 4000))];
  const message = messages.length === 1 ? messages[0] : '';
  if (!recipient) return { ok: false, reason: 'WhatsApp’s selected contact could not be identified from the window title. Read the conversation and select a unique contact before sending.' };
  if (!message) return { ok: false, reason: 'The exact unsent message could not be verified from the WhatsApp message field. Read the draft before sending.' };
  return { ok: true, recipient, message };
}

export function whatsappSendConfirmation(draft) {
  if (!draft?.ok) throw new Error(draft?.reason || 'WhatsApp recipient and draft must be verified before sending.');
  return `Send this WhatsApp message to ${draft.recipient}?\n\n${draft.message}`;
}
