import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(here, 'dist');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const name of ['app.css', 'app.js', '_redirects']) await cp(path.join(here, name), path.join(out, name));
const apiUrl = (process.env.SIVA_API_URL || '').trim().replace(/\/$/, '');
if (apiUrl && !/^https:\/\//i.test(apiUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(apiUrl)) throw new Error('SIVA_API_URL must use HTTPS (HTTP is allowed for localhost development).');
const html = (await readFile(path.join(here, 'index.html'), 'utf8')).replace('<!-- SIVA_CONFIG -->', `<script>window.SIVA_API_URL=${JSON.stringify(apiUrl)};</script>`);
await writeFile(path.join(out, 'index.html'), html);
for (const name of ['siva', 'onboarding']) await cp(path.join(root, name), path.join(out, name), { recursive: true });
console.log(`Siva web frontend built at ${out}`);
