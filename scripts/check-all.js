/**
 * SocialX V5 - Repository Syntax, Browser-Safety & Secret-Leak Verifier
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const EXCLUDE_DIRS = new Set(['node_modules', 'dist', '.git']);

function collectJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

const jsFiles = collectJsFiles(ROOT);
let failed = false;

console.log(`🔎 فحص الصياغة (node --check) لـ ${jsFiles.length} ملف JavaScript...`);
for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(`❌ خطأ صياغة في ${path.relative(ROOT, file)}:\n${res.stderr}`);
    failed = true;
  }
}

console.log('🔎 فحص خلو ملفات المتصفح من أي متغيرات خادم أو مفاتيح سرية...');
const browserFiles = [
  'appwrite/config.js',
  'appwrite/shadow-init.js',
  'appwrite/auth-v1.js',
  'appwrite/sb-adapter.js',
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

const forbiddenPatterns = [
  { name: 'APPWRITE_API_KEY', re: /APPWRITE_API_KEY/ },
  { name: '.setKey(', re: /\.setKey\s*\(/ },
  { name: 'x-appwrite-key', re: /x-appwrite-key/i },
  { name: 'server-config.js', re: /server-config\.js/ },
  { name: 'node-appwrite', re: /node-appwrite/ }
];

const appwriteBrowserFiles = [
  'appwrite/config.js',
  'appwrite/shadow-init.js',
  'appwrite/auth-v1.js',
  'appwrite/sb-adapter.js',
  'appwrite/sdk/browser-client.js',
  'auth.js'
];
for (const rel of appwriteBrowserFiles) {
  const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  if (/\bprocess\b/.test(content)) {
    console.error(`❌ الملف المتصفحي ${rel} ما زال يشير إلى process!`);
    failed = true;
  }
}

for (const rel of browserFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  for (const pat of forbiddenPatterns) {
    if (pat.re.test(content)) {
      console.error(`❌ تم العثور على [${pat.name}] داخل الملف المتصفحي ${rel}!`);
      failed = true;
    }
  }
}

console.log('🔎 اختبار تشغيل ملفات Appwrite المتصفحية (config + shadow-init + browser-client + auth-v1 + sb-adapter) بدون كائن process تماماً...');
const browserExec = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `
      delete globalThis.process;
      const cfg = await import('./appwrite/config.js');
      const bc = await import('./appwrite/sdk/browser-client.js');
      const sh = await import('./appwrite/shadow-init.js');
      await import('./appwrite/auth-v1.js');
      await import('./appwrite/sb-adapter.js');
      const sbBridge = globalThis.SocialXAppwriteBridge;
      if (!cfg.APPWRITE_PUBLIC_CONFIG?.projectId) throw new Error('Missing projectId');
      if (cfg.APPWRITE_PUBLIC_CONFIG?.endpoint !== 'https://fra.cloud.appwrite.io/v1') throw new Error('Wrong endpoint');
      if (typeof bc.createBrowserAppwriteClient !== 'function') throw new Error('Missing adapter');
      if (typeof sh.initAppwriteShadow !== 'function') throw new Error('Missing shadow-init');
      if (!globalThis.SocialXAuthV1 || typeof globalThis.SocialXAuthV1.createAppwriteAuthService !== 'function') throw new Error('Missing SocialXAuthV1');
      if (!sbBridge || typeof sbBridge.createAppwriteSupabaseBridge !== 'function') throw new Error('Missing sb-adapter');
    `
  ],
  { cwd: ROOT, encoding: 'utf8' }
);

if (browserExec.status !== 0) {
  console.error(`❌ فشل اختبار تشغيل ملفات المتصفح بدون process:\n${browserExec.stderr}`);
  failed = true;
}

console.log('🔎 فحص appwrite.json وتغليف الوظائف الـ 12 ومزامنة shared/* بدون استيرادات خارجية أو أسرار...');
try {
  const appwriteJsonPath = path.join(ROOT, 'appwrite.json');
  if (!fs.existsSync(appwriteJsonPath)) {
    throw new Error('ملف appwrite.json مفقود في الجذر');
  }
  const appwriteJsonRaw = fs.readFileSync(appwriteJsonPath, 'utf8');
  if (/(api_key|apiKey|x-appwrite-key|setKey\(|sk_live|eyJ[A-Za-z0-9_-]{20,})/i.test(appwriteJsonRaw)) {
    throw new Error('appwrite.json يحتوي مؤشراً على سر أو مفتاح حساس');
  }
  const appwriteCfg = JSON.parse(appwriteJsonRaw);
  if (appwriteCfg.endpoint !== 'https://fra.cloud.appwrite.io/v1') {
    throw new Error(`appwrite.json يجب أن يحدد endpoint المعتمد (الحالي: ${appwriteCfg.endpoint || 'مفقود'})`);
  }
  const fnList = Array.isArray(appwriteCfg.functions) ? appwriteCfg.functions : [];
  if (fnList.length !== 12) {
    throw new Error(`يجب أن يحتوي appwrite.json على 12 وظيفة بالضبط (الحالي: ${fnList.length})`);
  }

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const expectedSdkRange = rootPkg.dependencies?.['node-appwrite'];
  if (!expectedSdkRange) {
    throw new Error('node-appwrite يجب أن يكون ضمن dependencies في package.json الرئيسي');
  }

  const sharedPairs = [
    ['appwrite/config.js', 'shared/config.js'],
    ['appwrite/server-config.js', 'shared/server-config.js'],
    ['appwrite/permissions.js', 'shared/permissions.js'],
    ['appwrite/sdk/server.js', 'shared/sdk/server.js']
  ];

  const os = await import('node:os');
  const isoRoot = fs.mkdtempSync(path.join(os.default.tmpdir(), 'sx-fn-iso-'));
  try {
    for (const fnDef of fnList) {
      const fnDir = path.join(ROOT, fnDef.path || '');
      const mainFile = path.join(fnDir, fnDef.entrypoint || 'main.js');
      const pkgFile = path.join(fnDir, 'package.json');

      if (!fs.existsSync(fnDir) || !fs.existsSync(mainFile) || !fs.existsSync(pkgFile)) {
        throw new Error(`مجلد أو ملفات الوظيفة ${fnDef.$id} غير مكتملة في ${fnDef.path}`);
      }

      const fnPkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      if (fnPkg.type !== 'module' || fnPkg.main !== 'main.js' || fnPkg.dependencies?.['node-appwrite'] !== expectedSdkRange) {
        throw new Error(`package.json للوظيفة ${fnDef.$id} لا يطابق node-appwrite (${expectedSdkRange}) أو type=module`);
      }

      const scopes = Array.isArray(fnDef.scopes) ? fnDef.scopes : [];
      if (!scopes.includes('rows.read') || !scopes.includes('rows.write')) {
        throw new Error(`الوظيفة ${fnDef.$id} تفتقد صلاحيات TablesDB للصفوف (rows.read وrows.write) في appwrite.json`);
      }

      const mainSrc = fs.readFileSync(mainFile, 'utf8');
      if (/from\s+['"]\.\.\/\.\.\//.test(mainSrc) || /import\s*\(\s*['"]\.\.\/\.\.\//.test(mainSrc)) {
        throw new Error(`الوظيفة ${fnDef.$id} ما زالت تحتوي على استيراد نسبي خارج مجلدها`);
      }
      if (fnDef.$id === 'sx_clean_expired_stories') {
        if (fnDef.schedule !== '0 * * * *' || (Array.isArray(fnDef.execute) && fnDef.execute.length > 0)) {
          throw new Error('sx_clean_expired_stories يجب أن يكون مجدولاً (0 * * * *) وبـ execute فارغ');
        }
      }

      for (const [srcRel, destRel] of sharedPairs) {
        const srcBuf = fs.readFileSync(path.join(ROOT, srcRel), 'utf8');
        const destPath = path.join(fnDir, destRel);
        if (!fs.existsSync(destPath)) {
          throw new Error(`الملف المشترك ${destRel} مفقود داخل ${fnDef.path}`);
        }
        const destBuf = fs.readFileSync(destPath, 'utf8');
        if (srcBuf !== destBuf) {
          throw new Error(`عدم تطابق بين ${srcRel} و${fnDef.path}/${destRel} — شغّل npm run sync-functions`);
        }
      }

      // اختبار البناء/التحميل المعزول لكل وظيفة في مجلد مؤقت مستقل دون أي ملفات من خارج مجلدها
      const isoFnDir = path.join(isoRoot, path.basename(fnDir));
      fs.cpSync(fnDir, isoFnDir, { recursive: true });
      fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(isoFnDir, 'node_modules'), 'dir');
      const isoExec = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
            import mod from './main.js';
            import { handle } from './main.js';
            if (typeof mod !== 'function' || typeof handle !== 'function') {
              throw new Error('Missing default/handle export');
            }
          `
        ],
        { cwd: isoFnDir, encoding: 'utf8' }
      );
      if (isoExec.status !== 0) {
        throw new Error(`فشل التحميل المعزول للوظيفة ${fnDef.$id}: ${isoExec.stderr}`);
      }
    }
  } finally {
    fs.rmSync(isoRoot, { recursive: true, force: true });
  }
} catch (pkgErr) {
  console.error(`❌ ${pkgErr.message}`);
  failed = true;
}

if (failed) {
  console.error('\n❌ فشل الفحص الشامل check-all.js');
  process.exit(1);
}

console.log(`✅ نجح الفحص الشامل (${jsFiles.length} ملف + تغليف الوظائف الـ 12 + عزل المتصفح عن process والأسرار 100%).`);
