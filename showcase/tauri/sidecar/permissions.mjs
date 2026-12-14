// User-configured desktop permissions. This is only an optional approval layer: BLOCK rules, platform consent,
// capability switches, Groww's dedicated checks, and one-operation protected-gallery approvals remain independent.
export const PERMISSION_MODES = Object.freeze(['ask', 'selected', 'all']);
export const PERMISSION_ACTIONS = Object.freeze([
  'app.open', 'app.read', 'app.control', 'files.read', 'files.search', 'files.edit', 'command.run',
]);

const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\\/g, '/').replace(/\s+/g, ' ').trim();
const appNorm = (s) => {
  const n = norm(s).replace(/\.(exe|app)$/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (/^(vs code|vscode|visual studio code|code)$/.test(n)) return 'visual studio code';
  if (/^(cmd|command prompt|powershell|windows terminal|terminal)$/.test(n)) return 'terminal';
  if (/^(windows photos|microsoft photos|photos|photo gallery|gallery|google photos|icloud photos)$/.test(n)) return 'photos';
  if (/^(file explorer|windows explorer|explorer|finder|files)$/.test(n)) return 'files';
  return n;
};

export function cleanPermissionGrants(value) {
  if (!Array.isArray(value)) return [];
  const out = [], seen = new Set();
  for (const row of value.slice(0, 100)) {
    if (!row || typeof row !== 'object' || !PERMISSION_ACTIONS.includes(row.action)) continue;
    const app = String(row.app ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (!app) continue;
    const key = `${appNorm(app)}|${row.action}`;
    if (!seen.has(key)) { seen.add(key); out.push({ app, action: row.action }); }
  }
  return out;
}

export function isGrowwScope(target = '', detail = '') {
  return /\bgroww\b/i.test(`${target} ${detail}`);
}

// Paths, app names and known gallery web endpoints. This deliberately errs toward asking when a target is vague.
export function protectedGalleryScope(target = '', detail = '', { uncertain = false } = {}) {
  const raw = `${target} ${detail}`;
  const s = norm(raw);
  const url = /(?:photos\.google\.com|photos\.app\.goo\.gl|icloud\.com\/photos|onedrive\.live\.com\/.*(?:photo|picture)|photos\.live\.com|photos\.microsoft\.com)/i.test(s);
  const app = /\b(photos?|photo gallery|gallery|camera roll|google photos|icloud photos|windows photos|microsoft photos|google photos|onedrive photos)\b/i.test(s);
  const folder = /(?:^|\/)(pictures?|photos?|videos?|movies?|dcim|camera roll|saved pictures|photo library|photos library\.photoslibrary)(?:\/|$)/i.test(s);
  const mediaFile = /\.(?:jpe?g|png|gif|heic|heif|tiff?|bmp|webp|dng|raw|mp4|mov|m4v|avi|mkv|wmv|3gp)(?:$|[?#\s])/i.test(s);
  const vague = uncertain && /^(?:front|screen|browser|window(?::\d+)?)$/i.test(String(target).trim());
  return { protected: url || app || folder || mediaFile || vague, uncertain: vague, scope: String(target || detail || 'current target').slice(0, 240) };
}

const intent = {
  'app.open': /\b(open|launch|start|run|show|switch to)\b/i,
  'app.read': /\b(read|view|look at|inspect|check|review|screenshot|see)\b/i,
  'app.control': /\b(edit|change|update|modify|type|fill|click|choose|save|close|control|interact|send|delete|remove)\b/i,
  'files.read': /\b(read|open|view|look at|inspect|check|review)\b/i,
  'files.search': /\b(find|search|locate|look for)\b/i,
  'files.edit': /\b(edit|change|update|modify|write|create|save|replace|implement|fix)\b/i,
  'command.run': /\b(run|test|build|execute|command|terminal|script|npm|cargo|pytest|vitest|jest)\b/i,
};

function requestCovers(action, target, request) {
  const text = String(request ?? '').slice(0, 8000);
  if (!text.trim() || !intent[action]?.test(text)) return false;
  if (['files.read', 'files.search', 'files.edit', 'command.run'].includes(action)) return true;
  const t = appNorm(target);
  if (!t || ['front', 'browser', 'screen', 'files', 'terminal'].includes(t)) return true;
  // Require the app name from the user's own message; don't infer scope from page or command output.
  const aliases = t === 'visual studio code' ? ['visual studio code', 'vs code', 'vscode'] : t === 'photos' ? ['photos', 'gallery'] : [t];
  return aliases.some((a) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(text));
}

export function permissionDecision({ mode = 'ask', grants = [], action, target = '', request = '', detail = '', protectedGallery = false, groww = false } = {}) {
  const safeMode = PERMISSION_MODES.includes(mode) ? mode : 'ask';
  if (groww || isGrowwScope(target, detail)) return { permit: false, prompt: false, protected: true, reason: 'Groww stays under its existing dedicated checks.' };
  if (protectedGallery) return { permit: false, prompt: true, protected: true, reason: `Allow this one ${action} operation on ${String(target || detail || 'the selected gallery content').slice(0, 240)}? This approval will not carry forward.` };
  if (safeMode === 'all' && requestCovers(action, target, request)) return { permit: true, prompt: false, source: 'request' };
  if (safeMode === 'selected' && cleanPermissionGrants(grants).some((g) => appNorm(g.app) === appNorm(target) && g.action === action)) {
    return { permit: true, prompt: false, source: 'selection' };
  }
  if (safeMode === 'ask') return { permit: true, prompt: false, source: 'existing-prompts' };
  return { permit: false, prompt: true, reason: `Allow ${action.replace('.', ' ')} for ${String(target || 'this target').slice(0, 180)}? This approval covers this operation only.` };
}
