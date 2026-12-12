/**
 * SocialX V5 - Self-Contained Appwrite Functions Packager
 * يولّد ويُزامن package.json وshared/* داخل كل مجلد دالة في appwrite/functions/*
 * بحيث تكون كل دالة مستقلة تماماً للبناء والنشر بدون استيرادات خارجية.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const FUNCTIONS_DIR = path.join(ROOT, 'appwrite', 'functions');
const ROOT_PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NODE_APPWRITE_VERSION = ROOT_PKG.dependencies?.['node-appwrite'] || '^32.6.0';

export const SHARED_FILE_MAP = [
  { src: 'appwrite/config.js', dest: 'shared/config.js' },
  { src: 'appwrite/server-config.js', dest: 'shared/server-config.js' },
  { src: 'appwrite/permissions.js', dest: 'shared/permissions.js' },
  { src: 'appwrite/sdk/server.js', dest: 'shared/sdk/server.js' }
];

export function syncAllFunctions() {
  const dirs = fs.readdirSync(FUNCTIONS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort();

  const updated = [];
  for (const slug of dirs) {
    const fnDir = path.join(FUNCTIONS_DIR, slug);
    const pkgPath = path.join(fnDir, 'package.json');
    const pkgContent = JSON.stringify({
      name: `sx-${slug}`,
      version: '1.0.0',
      private: true,
      type: 'module',
      main: 'main.js',
      dependencies: {
        'node-appwrite': NODE_APPWRITE_VERSION
      }
    }, null, 2) + '\n';
    fs.writeFileSync(pkgPath, pkgContent, 'utf8');

    for (const item of SHARED_FILE_MAP) {
      const srcPath = path.join(ROOT, item.src);
      const destPath = path.join(fnDir, item.dest);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(srcPath, destPath);
    }
    updated.push(slug);
  }
  return updated;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const synced = syncAllFunctions();
  console.log(`✅ تم تغليف ومزامنة ${synced.length} وظيفة Appwrite بنجاح (${synced.join(', ')}).`);
}
