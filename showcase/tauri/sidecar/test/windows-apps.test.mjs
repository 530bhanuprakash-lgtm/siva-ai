import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWindowsAppRegistry, launchInstalledApp, normalizeAppName, resolveInstalledApp } from '../windows-apps.mjs';

const entries = [
  { name: 'Google Chrome', type: 'win32', appId: '', shortcut: 'C:\\Menu\\Google Chrome.lnk', executable: 'C:\\Apps\\chrome.exe', arguments: '', source: 'shortcut' },
  { name: 'YouTube', type: 'pwa', appId: '', shortcut: 'C:\\Menu\\YouTube.lnk', executable: 'C:\\Apps\\chrome.exe', arguments: '--app-id=abc123 --profile-directory="Profile 2"', source: 'shortcut' },
  { name: 'VS Code', type: 'win32', appId: 'VSCode', shortcut: '', executable: '', arguments: '', source: 'start-apps' },
  { name: 'Arduino IDE', type: 'win32', appId: 'Arduino.A', shortcut: '', executable: '', arguments: '', source: 'start-apps' },
  { name: 'Arduino IDE', type: 'packaged', appId: 'Arduino.B!App', shortcut: '', executable: '', arguments: '', source: 'start-apps' },
];

assert.equal(normalizeAppName('Visual Studio Code'), 'visual studio code');
assert.equal(resolveInstalledApp(entries, 'Chrome', { preferExecutable: true }).entry.name, 'Google Chrome', 'explicit Chrome can launch the registered executable to pass a URL/profile');
assert.equal(resolveInstalledApp(entries, 'YouTube').entry.type, 'pwa', 'PWA entries win over generic browser fallback');
assert.equal(resolveInstalledApp(entries, 'VS Code').entry.appId, 'VSCode', 'Start Apps aliases resolve to their registered app id');
assert.equal(resolveInstalledApp(entries, 'Arduino IDE').entry, null, 'different matching installations require a choice');
assert.equal(resolveInstalledApp(entries, 'HP').entry, null, 'short ambiguous words are not guessed');

let now = 1, calls = 0;
const registry = createWindowsAppRegistry({ platform: 'win32', now: () => now, ttlMs: 100, runner: async () => { calls++; return { stdout: JSON.stringify(entries) }; } });
assert.equal((await registry.list()).length, entries.length);
await registry.list(); assert.equal(calls, 1, 'inventory is cached');
now = 102; await registry.list(); assert.equal(calls, 2, 'inventory refreshes after its TTL');
await registry.list({ refresh: true }); assert.equal(calls, 3, 'manual refresh invalidates the cache');
const otherOs = createWindowsAppRegistry({ platform: 'linux', runner: async () => { throw new Error('must not run'); } });
assert.deepEqual(await otherOs.list(), [], 'Windows app discovery remains Windows-only');

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'siva-chrome-profile-'));
try {
  const userData = path.join(temp, 'Google', 'Chrome', 'User Data');
  await fs.mkdir(userData, { recursive: true });
  await fs.writeFile(path.join(userData, 'Local State'), JSON.stringify({ profile: { info_cache: {
    Default: { name: 'Personal' }, 'Profile 2': { name: 'Work' },
  } } }));
  const profileRegistry = createWindowsAppRegistry({ platform: 'win32', env: { LOCALAPPDATA: temp } });
  assert.deepEqual(await profileRegistry.profiles(), [{ directory: 'Default', name: 'Personal' }, { directory: 'Profile 2', name: 'Work' }], 'only visible Chrome profile names and folder ids are read');
} finally { await fs.rm(temp, { recursive: true, force: true }); }

let launchCall;
const launched = await launchInstalledApp(entries[1], { url: 'https://youtube.com/watch?v=demo', runner: async (script, env) => { launchCall = { script, env }; return { stdout: '' }; } });
assert.equal(launched.err, undefined);
assert.equal(launchCall.env.SIVA_APP_URL, 'https://youtube.com/watch?v=demo');
assert.equal(launchCall.env.SIVA_APP_PROFILE, 'Profile 2', 'a registered PWA preserves its shortcut profile');
assert.equal(launchCall.env.SIVA_PWA_ID, 'abc123', 'PWA launch uses the app id from the registered shortcut');
assert.match(launchCall.script, /Start-Process/);
console.log('Windows app registry tests: passed');
