// Bounded Windows installed-app inventory. It reads Start Apps and the known Start Menu/Desktop shortcut
// folders once per cache interval; it never crawls the whole disk. Browser profile names come from Chromium's
// non-secret Local State metadata only.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const norm = (s) => String(s ?? '').normalize('NFKC').toLocaleLowerCase('en').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const aliases = new Map([
  ['google chrome', ['chrome', 'google chrome']], ['visual studio code', ['vs code', 'v s code', 'vscode']],
  ['file explorer', ['explorer', 'windows explorer']], ['notepad', ['notepad.exe']],
  ['calculator', ['calc', 'calc.exe']], ['whatsapp', ['whatsapp desktop', 'whats app']],
  ['fusion 360', ['autodesk fusion', 'fusion']], ['arduino ide', ['arduino']],
]);

// This constant script receives no user text. It only reads the supported application catalogs and bounded
// shortcut folders. Start Menu entries preserve AUMIDs and PWA shortcut arguments for the native shell launcher.
const DISCOVER_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$rows = [System.Collections.Generic.List[object]]::new()
$seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
foreach ($a in @(Get-StartApps)) {
  if (-not $a.Name -or -not $a.AppID) { continue }
  $type = if ($a.AppID -match '!') { 'packaged' } else { 'win32' }
  $key = "$($a.Name)|$($a.AppID)"
  if ($seen.Add($key)) { $rows.Add([pscustomobject]@{name=[string]$a.Name; type=$type; appId=[string]$a.AppID; shortcut=''; executable=''; arguments=''; source='start-apps'}) }
}
$shell = New-Object -ComObject WScript.Shell
$folders = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktop')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique
foreach ($root in $folders) {
  foreach ($file in @(Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue)) {
    $shortcut = $shell.CreateShortcut($file.FullName)
    $exe = [string]$shortcut.TargetPath
    if (-not $exe) { continue }
    $args = [string]$shortcut.Arguments
    $name = [IO.Path]::GetFileNameWithoutExtension($file.Name)
    $key = "$name|$($file.FullName)"
    if ($seen.Add($key)) {
      $type = if ($args -match '(?i)--app-id=|--app=') { 'pwa' } else { 'win32' }
      $rows.Add([pscustomobject]@{name=$name; type=$type; appId=''; shortcut=$file.FullName; executable=$exe; arguments=$args; source='shortcut'})
    }
  }
}
# Registered application paths are a second system catalog for apps that do not publish a Start Menu entry.
# Read only these small registry keys; never inspect arbitrary installation folders or uninstall commands.
$appPathRoots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths')
foreach ($root in $appPathRoots) {
  foreach ($key in @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue)) {
    $registryKey = Get-Item -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
    $exe = [string]$registryKey.GetValue('')
    if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { continue }
    $name = [IO.Path]::GetFileNameWithoutExtension($key.PSChildName)
    $identity = "$name|$exe"
    if ($seen.Add($identity)) { $rows.Add([pscustomobject]@{name=$name; type='win32'; appId=''; shortcut=''; executable=$exe; arguments=''; source='registered-app-path'}) }
  }
}
$rows | ConvertTo-Json -Depth 4 -Compress
`;

export function normalizeAppName(value) { return norm(value); }

export function resolveInstalledApp(entries, query, { preferExecutable = false } = {}) {
  const q = norm(query);
  if (!q) return { entry: null, matches: [] };
  const expanded = new Set([q]);
  for (const [canonical, names] of aliases) if ([canonical, ...names].some((name) => norm(name) === q)) expanded.add(norm(canonical));
  const exact = entries.filter((e) => expanded.has(norm(e.name)) || expanded.has(norm(e.appId)));
  const list = [...new Map(exact.map((e) => [`${e.name}\0${e.appId}\0${e.shortcut}`, e])).values()];
  if (list.length === 1) return { entry: list[0], matches: list };
  if (list.length > 1) {
    const executable = list.filter((e) => e.executable);
    if (preferExecutable && executable.length === 1) return { entry: executable[0], matches: executable };
    const pwa = list.filter((e) => e.type === 'pwa');
    if (pwa.length === 1) return { entry: pwa[0], matches: pwa };
    // A packaged AUMID is the supported activation target; a registered package executable may be protected by
    // WindowsApps and must not displace the Shell's application registration for the same display name.
    const primary = list.filter((e) => e.appId);
    if (primary.length === 1) return { entry: primary[0], matches: primary };
    const sameDisplayName = new Set(list.map((e) => norm(e.name))).size === 1;
    if (sameDisplayName && executable.length === 1) return { entry: executable[0], matches: executable };
    return { entry: null, matches: list };
  }
  // Conservative token match: only a full multiword app name can match; short/ambiguous names require exact input.
  const partial = entries.filter((e) => {
    const n = norm(e.name);
    return q.length >= 5 && (n.startsWith(`${q} `) || q.startsWith(`${n} `));
  });
  const unique = [...new Map(partial.map((e) => [`${e.name}\0${e.appId}\0${e.shortcut}`, e])).values()];
  return unique.length === 1 ? { entry: unique[0], matches: unique } : { entry: null, matches: unique };
}

export function createWindowsAppRegistry({ platform = process.platform, runner = null, ttlMs = 300_000, now = () => Date.now(), env = process.env, home = os.homedir() } = {}) {
  let cache = null, cachedAt = 0, inflight = null;
  const run = runner ?? (async () => {
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', DISCOVER_PS], { windowsHide: true, timeout: 30_000, maxBuffer: 8 << 20 });
    return { stdout };
  });
  async function list({ refresh = false } = {}) {
    if (platform !== 'win32') return [];
    if (!refresh && cache && now() - cachedAt < ttlMs) return cache;
    if (inflight) return inflight;
    inflight = (async () => {
      const result = await run();
      if (result?.err) throw new Error('Windows application discovery failed.');
      let rows;
      try { rows = JSON.parse(String(result?.stdout ?? '[]').trim() || '[]'); } catch { throw new Error('Windows returned an unreadable application list.'); }
      if (!Array.isArray(rows)) rows = rows && typeof rows === 'object' ? [rows] : [];
      cache = rows.filter((e) => typeof e.name === 'string' && e.name.trim() && ['packaged', 'win32', 'pwa'].includes(e.type))
        .map((e) => ({ name: e.name.trim(), canonicalName: e.name.trim(), aliases: [], type: e.type, appId: String(e.appId ?? ''), shortcut: String(e.shortcut ?? ''), executable: String(e.executable ?? ''), arguments: String(e.arguments ?? ''), source: String(e.source ?? '') }));
      cachedAt = now();
      return cache;
    })();
    try { return await inflight; } finally { inflight = null; }
  }
  async function profiles(browser = 'chrome') {
    if (platform !== 'win32' || !/^chrome$/i.test(browser)) return [];
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const state = path.join(local, 'Google', 'Chrome', 'User Data', 'Local State');
    try {
      const data = JSON.parse(await fs.readFile(state, 'utf8'));
      const items = data?.profile?.info_cache;
      return Object.entries(items ?? {}).filter(([directory, item]) => /^[\w -]{1,80}$/.test(directory) && item && typeof item.name === 'string')
        .map(([directory, item]) => ({ directory, name: item.name.slice(0, 80) }));
    } catch { return []; }
  }
  return { list, profiles, resolve: async (name, options) => resolveInstalledApp(await list(), name, options), invalidate: () => { cache = null; cachedAt = 0; } };
}

const LAUNCH_PS = String.raw`
$ErrorActionPreference = 'Stop'
try {
  if ($env:SIVA_APP_ID -and -not $env:SIVA_APP_URL -and -not $env:SIVA_APP_PROFILE) { Start-Process -FilePath ("shell:AppsFolder\" + $env:SIVA_APP_ID) -ErrorAction Stop }
  elseif ($env:SIVA_APP_SHORTCUT -and -not $env:SIVA_APP_URL -and -not $env:SIVA_APP_PROFILE) { Start-Process -FilePath $env:SIVA_APP_SHORTCUT -ErrorAction Stop }
  else {
    $exe = $env:SIVA_APP_PATH
    if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { throw 'Registered application executable is unavailable.' }
    $args = [System.Collections.Generic.List[string]]::new()
    if ($env:SIVA_PWA_ID) { $args.Add('--app-id=' + $env:SIVA_PWA_ID) }
    if ($env:SIVA_APP_PROFILE) { $args.Add('--profile-directory="' + $env:SIVA_APP_PROFILE.Replace('"','') + '"') }
    if ($env:SIVA_APP_URL) { $args.Add('"' + $env:SIVA_APP_URL.Replace('"','') + '"') }
    if ($env:SIVA_APP_SHORTCUT -and -not $env:SIVA_APP_PROFILE -and -not $env:SIVA_APP_URL) { Start-Process -FilePath $env:SIVA_APP_SHORTCUT -ErrorAction Stop }
    else { Start-Process -FilePath $exe -ArgumentList ($args -join ' ') -ErrorAction Stop }
  }
  exit 0
} catch { [Console]::Error.WriteLine('Unable to launch registered application.'); exit 1 }
`;

export async function launchInstalledApp(entry, { url = '', profile = '', runner = null, env = process.env } = {}) {
  if (!entry || !['packaged', 'win32', 'pwa'].includes(entry.type)) return { err: new Error('No verified installed application was selected.'), stderr: 'Unable to find application' };
  const invoke = runner ?? ((script, vars) => new Promise((resolve) => exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: vars, windowsHide: true, timeout: 30_000 }).then(({ stdout, stderr }) => resolve({ stdout, stderr }), (err) => resolve({ err, stdout: '', stderr: 'Unable to launch registered application.' }))));
  const pwaId = entry.type === 'pwa' ? entry.arguments.match(/(?:^|\s)--app-id=([A-Za-z0-9_-]+)/i)?.[1] ?? '' : '';
  const pwaProfile = entry.type === 'pwa' ? entry.arguments.match(/(?:^|\s)--profile-directory=(?:"([^"]+)"|(\S+))/i)?.slice(1).find(Boolean) ?? '' : '';
  const result = await invoke(LAUNCH_PS, { ...env, SIVA_APP_ID: entry.appId, SIVA_APP_SHORTCUT: entry.shortcut, SIVA_APP_PATH: entry.executable, SIVA_APP_PROFILE: profile || pwaProfile, SIVA_APP_URL: url, SIVA_PWA_ID: pwaId });
  return result?.err ? { ...result, stderr: String(result.stderr ?? 'Unable to launch registered application.') } : result;
}

export async function openChromeProfileNames(registry) { return (await registry.profiles()).map((p) => p.name); }
