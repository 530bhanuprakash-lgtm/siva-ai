import assert from 'node:assert/strict';
import { createTools } from '../tools.mjs';

if (process.platform !== 'win32') {
  console.log('Windows app open tests: skipped (Windows only)');
} else {
  const entries = [
    { name: 'YouTube', type: 'pwa', appId: '', shortcut: 'C:\\Start Menu\\YouTube.lnk', executable: 'C:\\Apps\\chrome.exe', arguments: '--app-id=yt123', source: 'shortcut' },
    { name: 'Google Chrome', type: 'win32', appId: '', shortcut: 'C:\\Start Menu\\Chrome.lnk', executable: 'C:\\Apps\\chrome.exe', arguments: '', source: 'shortcut' },
  ];
  const launches = [], asks = [];
  let preferences = {};
  const registry = {
    list: async () => entries,
    profiles: async () => [{ directory: 'Default', name: 'Personal' }, { directory: 'Profile 2', name: 'Work' }],
  };
  const { tools } = createTools({
    allowActions: () => true, allowScreen: () => false, actionsHalted: () => false,
    ui: () => {}, ask: async (opts) => { asks.push(opts); return opts.choices?.[1] ?? null; },
    openUrl: async () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String,
    commitmentsText: () => '', userName: 'Test', applicationRegistry: registry,
    applicationLauncher: async (entry, options) => { launches.push({ entry, options }); return { stdout: '' }; },
    applicationPreferences: () => preferences,
  });
  const open = tools.find((t) => t.name === 'open');
  const pwa = await open.execute({ target: 'YouTube' });
  assert.match(pwa, /Screen Assistance is off/, 'reports a launch request without claiming visibility when it cannot inspect windows');
  assert.equal(launches[0].entry.name, 'YouTube', 'installed PWA takes priority over opening a website in the default browser');

  const browser = await open.execute({ target: 'youtube.com', app: 'Google Chrome' });
  assert.match(browser, /in Google Chrome \(Profile 2\)/, 'explicit browser and profile selection are honored');
  assert.equal(launches[1].options.url, 'https://youtube.com');
  assert.equal(launches[1].options.profile, 'Profile 2', 'profile choice is passed to the launcher');
  assert.deepEqual(asks[0].choices, ['Personal', 'Work'], 'profile selection is presented as user-visible choices');

  preferences = { preferredBrowser: 'Google Chrome', chromeProfile: 'Default', profileBehavior: 'remember' };
  const preferred = await open.execute({ target: 'youtube.com' });
  assert.match(preferred, /in Google Chrome \(Default\)/, 'saved browser/profile preferences are used only when the request names no browser');
  assert.equal(launches[2].entry.name, 'Google Chrome');
  assert.equal(launches[2].options.profile, 'Default');
  assert.equal(asks.length, 1, 'a remembered Chrome profile does not ask again');

  await assert.rejects(open.execute({ target: 'youtube.com', app: 'Opera' }), /not registered as an installed application/);
  assert.equal(launches.length, 3, 'an unavailable explicitly requested browser is not silently substituted');
  console.log('Windows installed-app-first and browser selection tests: passed');
}
