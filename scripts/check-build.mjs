import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const read = p => readFileSync(p, 'utf8');
const cfg = JSON.parse(read('wrangler.jsonc'));
assert.equal(cfg.name, 'mikroshamel-admin');
assert.equal(cfg.assets.directory, './public');
const html = read('public/radius/index.html');
const local = url => resolve('public', url.split('?')[0].replace(/^\//, ''));
const required = new Set(['/radius/index.html','/radius/service-worker.js','/radius/operations-print.css']);
for (const m of html.matchAll(/<(?:script|link|img)\b[^>]*?\s(?:src|href)=["'](\/radius\/[^"']+)["']/gi)) required.add(m[1]);
const manifest = JSON.parse(read('public/radius/manifest.webmanifest'));
for (const icon of manifest.icons) required.add(icon.src);
for (const url of required) {
  assert(existsSync(local(url)), 'Missing asset: ' + url);
  if (url.split('?')[0].endsWith('.js')) new vm.Script(read(local(url)), {filename:url});
}
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if (/\bsrc\s*=/.test(m[1]) || /type\s*=\s*["'](?:application\/ld\+json|application\/json)["']/.test(m[1])) continue;
  new vm.Script(m[2], {filename:'radius inline script'});
}
const shares = read('public/radius/network-shares.js');
assert(shares.includes('radius_share_activate_pair_v1'));
assert(shares.includes('production_ready'));
assert(shares.includes('radius_share_owner_set_v1'));
assert(shares.includes('radius_share_owner_status_v1'));
assert(shares.includes('return legacy(alive)'));
const key = html.match(/"anonKey"\s*:\s*"([^"]+)"/)?.[1];
assert(key, 'Missing client key');
if (key.startsWith('eyJ')) assert.equal(JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role, 'anon');
else assert(key.startsWith('sb_publishable_'), 'Client key must be public');
console.log('Static RADIUS asset, syntax and configuration checks passed.');
