// Conservative speech correction for app-launch requests only. Never rewrite ordinary conversation.
const COMMAND = /^\s*(?:(?:hey|please|can you|could you)\s+)*(?:open|launch|start|switch to|go to|kholo|chalao|open kar(?:o|do))\s+(.+?)\s*[.!?।]*\s*$/iu;
const REVERSE_COMMAND = /^\s*(.+?)\s+(?:kholo|khol(?:o|do)|chalao|open kar(?:o|do))\s*[.!?।]*\s*$/iu;
const ALIASES = new Map([
  ['whatsapp', ['whatsapp', 'what app', 'whats app', 'what up', 'whats up', "what's up", 'watts app', 'watsapp', 'wats app', 'wots app', 'व्हाट्सएप', 'व्हाट्स ऐप']],
  ['visual studio code', ['visual studio code', 'vs code', 'v s code', 'vscode']],
  ['google chrome', ['google chrome', 'chrome', 'crome']],
  ['telegram', ['telegram', 'tele gram']],
]);
const norm = (s) => String(s ?? '').normalize('NFKC').toLocaleLowerCase('en').replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Return {text, app, corrected}; ambiguity is explicit and must be clarified before opening anything. */
export function resolveAppCommand(value, installedNames = []) {
  const text = String(value ?? ''), m = COMMAND.exec(text), reverse = !m && REVERSE_COMMAND.exec(text), match = m ?? reverse;
  if (!match) return { text, app: null, corrected: false, ambiguous: [] };
  const heard = norm(match[1]);
  const candidates = new Set();
  for (const [app, names] of ALIASES) if (names.some((name) => norm(name) === heard)) candidates.add(app);
  for (const name of installedNames) {
    const label = String(name ?? '').trim();
    if (!label) continue;
    const n = norm(label);
    if (n === heard || (n.length > 4 && (heard.includes(n) || n.includes(heard)))) candidates.add(label);
  }
  const matches = [...candidates];
  if (matches.length > 1) return { text, app: null, corrected: false, ambiguous: matches };
  if (!matches.length) return { text, app: null, corrected: false, ambiguous: [] };
  const app = matches[0];
  const corrected = norm(app) !== heard;
  const start = match.index + match[0].indexOf(match[1]);
  const output = reverse ? `Open ${app}` : corrected ? `${text.slice(0, start)}${app}${text.slice(start + match[1].length)}` : text;
  return { text: corrected || reverse ? output : text, app, corrected: corrected || !!reverse, ambiguous: [] };
}
