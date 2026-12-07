/**
 * SocialX repository checks: JavaScript syntax and browser/server separation.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const EXCLUDED = new Set(['node_modules', '.git', 'dist']);
const BROWSER_FILES = [
  'appwrite/config.js',
  'appwrite/shadow-init.js',
  'appwrite/sdk/browser-client.js',
  'index.html',
  'auth.js',
  'avatars.js',
  'chat.js',
  'composer.js',
  'follows.js',
  'inbox.js',
  'match.js',
  'nav.js',
  'notifications.js',
  'posts.js',
  'profile.js',
  'settings.js',
  'stories.js'
];
const FORBIDDEN = [
  ['APPWRITE_API_KEY', /APPWRITE_API_KEY/],
  ['setKey()', /\.setKey\s*\(/],
  ['x-appwrite-key', /x-appwrite-key/i],
  ['node-appwrite', /node-appwrite/],
  ['server-config.js', /server-config\.js/]
];

function collectJs(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJs(full, files);
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

let failed = false;
const jsFiles = collectJs(ROOT);
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed = true;
    console.error(`Syntax error in ${path.relative(ROOT, file)}:\n${result.stderr}`);
  }
}

for (const relative of BROWSER_FILES) {
  const full = path.join(ROOT, relative);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  for (const [name, pattern] of FORBIDDEN) {
    if (pattern.test(content)) {
      failed = true;
      console.error(`Forbidden server-only marker [${name}] in browser file ${relative}`);
    }
  }
}

for (const required of [
  'appwrite/server-config.js',
  'appwrite/sdk/server.js',
  'appwrite/sdk/browser-client.js',
  'appwrite/permissions.js',
  'setup-appwrite-schema.js'
]) {
  if (!fs.existsSync(path.join(ROOT, required))) {
    failed = true;
    console.error(`Missing required project file: ${required}`);
  }
}

if (failed) {
  console.error('SocialX checks failed.');
  process.exit(1);
}
console.log(`SocialX checks passed: ${jsFiles.length} JavaScript files checked.`);
