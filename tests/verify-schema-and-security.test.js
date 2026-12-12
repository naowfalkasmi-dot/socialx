/**
 * SocialX V5 - Comprehensive Unit & Mocked Integration Verification Suite
 *
 * تنبيه منهجي:
 * - القسم الأول: اختبارات وحدوية (Unit Tests) للتهيئة والمخطط والصلاحيات والتخزين وعزل المتصفح.
 * - القسم الثاني: اختبارات تكامل محاكاة في الذاكرة (Mocked In-Memory Integration Tests) لجميع الدوال الـ 12.
 * - اختبارات التكامل الحية ضد Appwrite Cloud غير منفذة هنا التزاماً بعدم الاتصال أو التعديل على السحابة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as appwriteSdk from 'node-appwrite';
import { OrderBy, TablesDBIndexType } from 'node-appwrite';

import { APPWRITE_PUBLIC_CONFIG, MATCH_RULES, STORAGE_SPEC, TABLES } from '../appwrite/config.js';
import { getServerAppwriteConfig, getServerDecisionFlags } from '../appwrite/server-config.js';
import {
  buildTablePolicies,
  generateFilePermissions,
  generateRowPermissions,
  getStorageBucketPermissions,
  validatePermissionsConsistency
} from '../appwrite/permissions.js';
import {
  authenticateCaller,
  createServerServices,
  canUserReadStorageFile,
  deleteMatchingRows,
  listAllRows,
  requireMatchEligibility,
  safeDeleteOwnedStorageFile,
  verifyCronExecution
} from '../appwrite/sdk/server.js';
import {
  SCHEMA_DEFINITIONS,
  buildSchemaDefinitions,
  validateSchemaDefinitions,
  parseCliFlags,
  compareTables,
  compareColumns,
  compareIndexes,
  compareStorageBucket,
  runDeepDiff,
  createLedger
} from '../setup-appwrite-schema.js';
import { createBrowserAppwriteClient } from '../appwrite/sdk/browser-client.js';

import { handle as handleProfile } from '../appwrite/functions/manage-profile/main.js';
import { handle as handlePost } from '../appwrite/functions/manage-post/main.js';
import { handle as handleInteraction } from '../appwrite/functions/manage-interaction/main.js';
import { handle as handleNotification } from '../appwrite/functions/create-notification/main.js';
import { handle as handleStory } from '../appwrite/functions/manage-story/main.js';
import { handle as handleCleanStories } from '../appwrite/functions/clean-expired-stories/main.js';
import { handle as handleMatchProfile } from '../appwrite/functions/manage-match-profile/main.js';
import { handle as handleMatchSwipe } from '../appwrite/functions/handle-match-swipe/main.js';
import { handle as handleMatchSafety } from '../appwrite/functions/manage-match-safety/main.js';
import { handle as handleReport } from '../appwrite/functions/submit-report/main.js';
import { handle as handleMessage } from '../appwrite/functions/send-message-secure/main.js';
import { handle as handleUserData } from '../appwrite/functions/manage-user-data/main.js';

// ==========================================
// أداة محاكاة في الذاكرة لـ Appwrite TablesDB و Storage للاختبارات المعزولة
// ==========================================
function createInMemoryAppwriteDeps(customFlags = undefined) {
  let seq = 1;
  const dbStore = new Map();
  const storageFiles = new Map();

  for (const t of Object.values(TABLES)) {
    dbStore.set(t, new Map());
  }

  function matchQueries(rows, queries = []) {
    let result = [...rows];
    let limitCount = null;
    let offsetCount = 0;
    let orderField = null;
    let orderDir = 'asc';

    for (const rawQ of queries) {
      let q = rawQ;
      if (typeof rawQ === 'string') {
        try { q = JSON.parse(rawQ); } catch { continue; }
      }
      if (!q || typeof q !== 'object') continue;
      if (q.method === 'equal') {
        result = result.filter(r => q.values.includes(r[q.attribute]));
      } else if (q.method === 'greaterThan') {
        result = result.filter(r => r[q.attribute] > q.values[0]);
      } else if (q.method === 'lessThanEqual') {
        result = result.filter(r => r[q.attribute] <= q.values[0]);
      } else if (q.method === 'orderAsc') {
        orderField = q.attribute;
        orderDir = 'asc';
      } else if (q.method === 'orderDesc') {
        orderField = q.attribute;
        orderDir = 'desc';
      } else if (q.method === 'limit') {
        limitCount = Number(q.values[0]);
      } else if (q.method === 'offset') {
        offsetCount = Number(q.values[0]);
      }
    }

    if (orderField) {
      result.sort((a, b) => {
        if (a[orderField] === b[orderField]) return 0;
        const cmp = a[orderField] > b[orderField] ? 1 : -1;
        return orderDir === 'asc' ? cmp : -cmp;
      });
    }
    if (offsetCount > 0) {
      result = result.slice(offsetCount);
    }
    if (limitCount !== null) {
      result = result.slice(0, limitCount);
    }
    return result;
  }

  const tablesDB = {
    async createRow({ tableId, rowId, data, permissions = [] }) {
      const table = dbStore.get(tableId);
      if (tableId === TABLES.NOTIFICATIONS && data.event_key) {
        for (const row of table.values()) {
          if (row.event_key === data.event_key) {
            const err = new Error('Document with the requested ID or unique attribute already exists (duplicate)');
            err.code = 409;
            throw err;
          }
        }
      }
      const id = rowId === 'unique()' || !rowId ? `row_${seq++}` : rowId;
      const doc = { $id: id, ...structuredClone(data), $permissions: [...permissions] };
      table.set(id, doc);
      return structuredClone(doc);
    },
    async getRow({ tableId, rowId }) {
      const table = dbStore.get(tableId);
      const found = table.get(rowId);
      if (!found) {
        const err = new Error('Row not found');
        err.statusCode = 404;
        throw err;
      }
      return structuredClone(found);
    },
    async listRows({ tableId, queries = [] }) {
      const table = dbStore.get(tableId);
      const rows = matchQueries([...table.values()], queries);
      return { total: rows.length, rows: structuredClone(rows) };
    },
    async updateRow({ tableId, rowId, data }) {
      const table = dbStore.get(tableId);
      const existing = table.get(rowId);
      if (!existing) throw new Error('Row not found');
      const updated = { ...existing, ...structuredClone(data) };
      table.set(rowId, updated);
      return structuredClone(updated);
    },
    async deleteRow({ tableId, rowId }) {
      const table = dbStore.get(tableId);
      table.delete(rowId);
      return {};
    }
  };

  const storage = {
    seedFile(fileId, ownerId, visibility = 'social', peerId = '', extra = {}) {
      const perms = generateFilePermissions(ownerId, visibility, { peerId });
      storageFiles.set(fileId, {
        $id: fileId,
        name: extra.name || `${fileId}.jpg`,
        mimeType: extra.mimeType !== undefined ? extra.mimeType : 'image/jpeg',
        bytes: extra.bytes || Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        $permissions: perms
      });
    },
    hasFile(fileId) {
      return storageFiles.has(fileId);
    },
    async getFile({ fileId }) {
      const f = storageFiles.get(fileId);
      if (!f) throw new Error('File not found');
      return structuredClone({
        $id: f.$id,
        name: f.name,
        mimeType: f.mimeType,
        $permissions: f.$permissions
      });
    },
    async getFileView({ fileId }) {
      const f = storageFiles.get(fileId);
      if (!f) throw new Error('File not found');
      const buf = Buffer.isBuffer(f.bytes) ? f.bytes : Buffer.from(f.bytes || 'FAKE_IMAGE');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async deleteFile({ fileId }) {
      storageFiles.delete(fileId);
      return {};
    }
  };

  const usersMap = new Map([
    ['jwt_alice', { $id: 'user_alice', labels: [], status: true }],
    ['jwt_bob', { $id: 'user_bob', labels: [], status: true }],
    ['jwt_eve', { $id: 'user_eve', labels: [], status: true }],
    ['jwt_mod', { $id: 'user_mod', labels: ['moderator'], status: true }],
    ['jwt_disabled', { $id: 'user_disabled', labels: [], status: false }]
  ]);

  return {
    databaseId: APPWRITE_PUBLIC_CONFIG.databaseId,
    storageBucketId: APPWRITE_PUBLIC_CONFIG.storageBucketId,
    apiKey: 'test_server_api_key',
    cronSecret: 'test_cron_secret',
    decisionFlags: customFlags || getServerDecisionFlags({}),
    tablesDB,
    storage,
    teams: {
      async listMemberships({ teamId, queries = [] }) {
        if (teamId === 'team_admins' && queries.some(q => JSON.stringify(q).includes('user_mod'))) {
          return { memberships: [{ userId: 'user_mod', confirm: true }] };
        }
        return { memberships: [] };
      }
    },
    verifyJwt: async (jwt) => usersMap.get(jwt) || null
  };
}

function makeReq(jwt, body = {}, extraHeaders = {}) {
  return {
    headers: {
      ...(jwt ? { 'x-appwrite-user-jwt': jwt } : {}),
      ...extraHeaders
    },
    body
  };
}

function makeRes() {
  return {
    json(data, statusCode = 200) {
      return { statusCode, body: data };
    }
  };
}

// =====================================================================
// القسم الأول: الاختبارات الوحدوية (Unit Tests)
// =====================================================================

test('[Unit 01] Browser Safety: ملفات المتصفح تعمل بدون process وخالية تماماً من الأسرار', () => {
  const browserFiles = ['appwrite/config.js', 'appwrite/sdk/browser-client.js'];
  for (const f of browserFiles) {
    const content = fs.readFileSync(path.resolve(f), 'utf8');
    assert.equal(content.includes('APPWRITE_API_KEY'), false);
    assert.equal(content.includes('.setKey('), false);
    assert.equal(/\bprocess\b/.test(content), false, `${f} يجب ألا يشير إلى process`);
  }

  const noProcessExec = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
        delete globalThis.process;
        const cfg = await import('./appwrite/config.js');
        const bc = await import('./appwrite/sdk/browser-client.js');
        if (cfg.APPWRITE_PUBLIC_CONFIG.projectId !== '6b12205b003a632dc9f6') throw new Error('bad project');
        if (typeof bc.createBrowserAppwriteClient !== 'function') throw new Error('bad client');
      `
    ],
    { encoding: 'utf8' }
  );
  assert.equal(noProcessExec.status, 0, noProcessExec.stderr);

  const srvCfg = getServerAppwriteConfig({ APPWRITE_API_KEY: 'k_srv', APPWRITE_CRON_SECRET: 'c_srv' });
  assert.equal(srvCfg.apiKey, 'k_srv');
  assert.equal(srvCfg.cronSecret, 'c_srv');
});

test('[Unit 02] Storage Bucket Security: الباكت بدون قراءة عامة ومفحوص ضد الثغرات الحرجة', () => {
  const bucketPerms = getStorageBucketPermissions();
  assert.equal(bucketPerms.fileSecurity, true);
  assert.deepEqual(bucketPerms.bucketPermissions, ['create("users")']);
  assert.equal(bucketPerms.bucketPermissions.some(p => p.startsWith('read(')), false);

  const insecureBucketAudit = compareStorageBucket(STORAGE_SPEC, {
    $id: 'socialx_media',
    enabled: true,
    fileSecurity: false,
    maximumFileSize: 5 * 1024 * 1024,
    allowedFileExtensions: ['jpg', 'svg', 'html'],
    compression: 'gzip',
    antivirus: false,
    encryption: false,
    transformations: false,
    stripMetadata: false,
    $permissions: ['read("users")', 'read("any")', 'create("users")']
  });
  assert.ok(insecureBucketAudit.criticalSecurityFailures.length >= 3);
  assert.ok(insecureBucketAudit.diffs.some(d => d.includes('تجاوز fileSecurity')));
  assert.ok(insecureBucketAudit.diffs.some(d => d.includes('compression')));
  assert.ok(insecureBucketAudit.diffs.some(d => d.includes('transformations')));
});

test('[Unit 03] File Visibility Permissions: توليد صلاحيات الملفات الأربع ورفض التهيئة الخاطئة', () => {
  assert.deepEqual(generateFilePermissions('u1', 'private'), ['read("user:u1")', 'delete("user:u1")']);
  assert.deepEqual(generateFilePermissions('u1', 'match_media'), ['read("user:u1")', 'delete("user:u1")']);
  assert.deepEqual(
    generateFilePermissions('u1', 'direct_message', { peerId: 'u2' }),
    ['read("user:u1")', 'read("user:u2")', 'delete("user:u1")']
  );
  assert.deepEqual(generateFilePermissions('u1', 'social'), ['read("users")', 'delete("user:u1")']);
  assert.throws(() => generateFilePermissions('u1', 'direct_message', { peerId: 'u1' }), /نفس المرسل/);
  assert.throws(() => generateFilePermissions('u1', 'unknown_mode'), /غير مدعومة/);
});

test('[Unit 04] Browser SDK Fail-Closed Upload: يفرض private افتراضياً ويفحص الصيغ والأحجام', async () => {
  const createdCalls = [];
  const fakeSdk = {
    Client: class { setEndpoint() { return this; } setProject() { return this; } },
    Account: class { async createJWT() { return { jwt: 'fake_jwt' }; } },
    TablesDB: class {},
    Storage: class { async createFile(args) { createdCalls.push(args); return args; } },
    Functions: class {},
    Permission: { read: r => `read(${r})`, delete: r => `delete(${r})` },
    Role: { user: id => `"user:${id}"`, users: () => '"users"', any: () => '"any"' },
    ID: { unique: () => 'unique_file_id' },
    Query: { greaterThan: () => '', orderAsc: () => '', limit: () => '' }
  };

  const client = createBrowserAppwriteClient(fakeSdk);
  await assert.rejects(client.uploadMediaFile({ name: 'evil.exe', size: 100 }, 'u1'), /صيغة الملف غير مدعومة/);
  await assert.rejects(client.uploadMediaFile({ name: 'huge.mp4', size: 35 * 1024 * 1024 }, 'u1', { mediaKind: 'video' }), /يتجاوز الحد الأقصى/);

  // الوضع الافتراضي Fail-Closed => private
  const defaultPriv = await client.uploadMediaFile({ name: 'secret.jpg', size: 500_000 }, 'u1');
  assert.deepEqual(defaultPriv.permissions, ['read("user:u1")', 'delete("user:u1")']);

  // رسالة خاصة => المالك + المستلم فقط
  const dmRes = await client.uploadMediaFile({ name: 'chat.png', size: 200_000 }, 'u1', { visibility: 'direct_message', peerId: 'u2' });
  assert.deepEqual(dmRes.permissions, ['read("user:u1")', 'read("user:u2")', 'delete("user:u1")']);

  // ملف اجتماعي => users
  const socialRes = await client.uploadMediaFile({ name: 'post.jpg', size: 300_000 }, 'u1', { visibility: 'social' });
  assert.deepEqual(socialRes.permissions, ['read("users")', 'delete("user:u1")']);
  assert.equal(createdCalls.length, 3);
});

test('[Unit 05] All 16 Table Policies & Open Decisions: تحقق شامل لجميع الجداول الـ 16', () => {
  const defaultCheck = validatePermissionsConsistency();
  assert.equal(defaultCheck.valid, true);

  const policies = buildTablePolicies();
  assert.equal(Object.keys(policies).length, 16);
  for (const [, p] of Object.entries(policies)) {
    assert.equal(p.rowSecurity, true);
    assert.equal(p.clientUpdateAllowed, false);
  }

  assert.deepEqual(generateRowPermissions(TABLES.MESSAGES, { sender_id: 'u1', receiver_id: 'u2' }), ['read("user:u1")', 'read("user:u2")']);
  assert.throws(() => generateRowPermissions(TABLES.MESSAGES, { sender_id: 'u1', receiver_id: 'u1' }), /متطابقان/);
  assert.deepEqual(generateRowPermissions(TABLES.NOTIFICATIONS, { user_id: 'u2' }), ['read("user:u2")', 'delete("user:u2")']);

  const customFlags = {
    MATCH_REPORTS_ACCESS: 'admins_team',
    ADMINS_TEAM_ID: 'team_admins',
    SOCIAL_READ_VISIBILITY: 'public_any'
  };
  assert.deepEqual(generateRowPermissions(TABLES.MATCH_REPORTS, {}, customFlags), ['read("team:team_admins")', 'update("team:team_admins")']);
  const publicSchema = buildSchemaDefinitions(customFlags);
  assert.deepEqual(publicSchema.find(t => t.tableId === TABLES.POSTS).permissions, ['read("any")']);
});

test('[Unit 06] CLI Flags & Schema Self-Validation (بما في ذلك event_key و unique_notif_event)', () => {
  const defaultRun = parseCliFlags([], {});
  assert.equal(defaultRun.isDryRunMode, true);
  assert.equal(defaultRun.isApplyMode, false);

  assert.throws(() => parseCliFlags(['--apply', '--dry-run'], { APPWRITE_API_KEY: 'secret' }), /لا يمكن تمرير --apply و --dry-run/);
  assert.throws(() => parseCliFlags(['--apply'], {}), /بدون APPWRITE_API_KEY/);

  assert.equal(SCHEMA_DEFINITIONS.length, 16);
  const check = validateSchemaDefinitions(SCHEMA_DEFINITIONS);
  assert.equal(check.valid, true, check.errors.join('; '));

  const notifTable = SCHEMA_DEFINITIONS.find(t => t.tableId === TABLES.NOTIFICATIONS);
  assert.ok(notifTable.columns.some(c => c.key === 'event_key' && c.required === false));
  assert.ok(notifTable.indexes.some(i => i.key === 'unique_notif_event' && i.type === TablesDBIndexType.Unique));

  const matchTable = SCHEMA_DEFINITIONS.find(t => t.tableId === TABLES.MATCH_PROFILES);
  const ageCol = matchTable.columns.find(c => c.key === 'age');
  assert.equal(ageCol.min, 18);
  assert.equal(ageCol.max, 100);

  const brokenSchema = buildSchemaDefinitions();
  brokenSchema[0].columns[2].required = true;
  brokenSchema[0].columns[2].xdefault = 'oops';
  assert.equal(validateSchemaDefinitions(brokenSchema).valid, false);
});

test('[Unit 07] Deep Diffing Edge Cases & Ledger: مقارنة شاملة بدون إيجابيات كاذبة', () => {
  const colDesired = { key: 'username', type: 'varchar', size: 30, required: true };
  assert.ok(compareColumns(colDesired, { key: 'username', type: 'varchar', required: true, status: 'available' }).some(d => d.includes('الحجم مفقود')));
  assert.ok(compareColumns(colDesired, { key: 'username', type: 'varchar', size: 50, required: true, status: 'available' }).some(d => d.includes('الحجم مختلف')));

  const ageDesired = { key: 'age', type: 'integer', required: true, min: 18, max: 100 };
  const ageDiffs = compareColumns(ageDesired, { key: 'age', type: 'integer', required: true, status: 'available' });
  assert.ok(ageDiffs.some(d => d.includes('min')));
  assert.ok(ageDiffs.some(d => d.includes('max')));

  const visibleDesired = { key: 'visible', type: 'boolean', required: false, xdefault: true };
  assert.ok(compareColumns(visibleDesired, { key: 'visible', type: 'boolean', required: false, status: 'available' }).some(d => d.includes('القيمة الافتراضية مفقودة')));

  const idxDesired = { key: 'idx_posts_created', type: TablesDBIndexType.Key, columns: ['created_at'], orders: [OrderBy.Desc] };
  assert.equal(compareIndexes(idxDesired, { key: 'idx_posts_created', type: 'key', columns: ['created_at'], orders: ['DESC'], status: 'available' }).length, 0);
  assert.ok(compareIndexes(idxDesired, { key: 'idx_posts_created', type: 'key', columns: ['created_at'], orders: [], status: 'available' }).some(d => d.includes('orders')));

  const tableDiffs = compareTables(SCHEMA_DEFINITIONS[0], { $id: 'profiles' });
  assert.ok(tableDiffs.some(d => d.includes('rowSecurity')));
  assert.ok(tableDiffs.some(d => d.includes('$permissions')));

  const diff = runDeepDiff({
    schema: SCHEMA_DEFINITIONS,
    remoteTables: new Map([['legacy_temp', { $id: 'legacy_temp', name: 'Legacy' }]]),
    remoteBucket: null
  });
  assert.equal(diff.summary.extraTables, 1);
  assert.equal(diff.summary.missingTables, 16);
  assert.equal(diff.storage.exists, false);

  const tmpLedger = path.resolve('/tmp/sx-v5-test-ledger.json');
  if (fs.existsSync(tmpLedger)) fs.unlinkSync(tmpLedger);
  const ledger = createLedger(tmpLedger, { databaseId: 'db1' });
  ledger.recordSuccess('createTable', 'profiles');
  ledger.recordFailure('createColumn', 'profiles.bio', 'Timeout');
  const saved = JSON.parse(fs.readFileSync(tmpLedger, 'utf8'));
  assert.equal(saved.completedSteps.length, 1);
  assert.equal(saved.failedStep.target, 'profiles.bio');
  fs.unlinkSync(tmpLedger);
});

test('[Unit 08] node-appwrite v32.6.0 SDK Compatibility: واجهات الرسمية موجودة ولا دوال مهجورة', () => {
  for (const sym of ['Client', 'TablesDB', 'Storage', 'Users', 'Account', 'Teams', 'Permission', 'Role', 'TablesDBIndexType', 'OrderBy', 'Query', 'ID']) {
    assert.ok(appwriteSdk[sym], `رمز SDK مفقود: ${sym}`);
  }
  const schemaSource = fs.readFileSync(path.resolve('setup-appwrite-schema.js'), 'utf8');
  assert.equal(schemaSource.includes('createStringColumn('), false);
});

// =====================================================================
// القسم الثاني: اختبارات التكامل المحاكاة في الذاكرة (Mocked Integration Tests)
// =====================================================================

test('[Unit] Appwrite Functions use the per-execution x-appwrite-key', () => {
  const deps = createServerServices({
    request: { headers: { 'x-appwrite-key': 'ephemeral_function_key' } }
  });
  assert.equal(deps.apiKey, 'ephemeral_function_key');
  assert.equal(deps.projectId, APPWRITE_PUBLIC_CONFIG.projectId);
  assert.equal(deps.databaseId, getServerAppwriteConfig().databaseId);

  // Scheduled executions require Appwrite's trigger, execution ID, and ephemeral key headers.
  assert.equal(verifyCronExecution({
    headers: {
      'x-appwrite-trigger': 'schedule',
      'x-appwrite-execution-id': 'exec_scheduled_1',
      'x-appwrite-key': 'ephemeral_function_key'
    }
  }, deps), true);
  assert.equal(verifyCronExecution({
    headers: {
      'x-appwrite-trigger': 'schedule',
      'x-appwrite-key': 'ephemeral_function_key'
    }
  }, deps), false);
  assert.equal(verifyCronExecution({
    headers: {
      'x-appwrite-trigger': 'http',
      'x-appwrite-execution-id': 'exec_http_1',
      'x-appwrite-key': 'ephemeral_function_key'
    }
  }, deps), false);
});

test('[Mocked 09] Auth & Header Spoofing: يرفض غياب JWT أو JWT تالف أو تعارض x-appwrite-user-id أو حساب معطّل', async () => {
  const deps = createInMemoryAppwriteDeps();

  // بدون JWT رغم وجود x-appwrite-user-id و x-forwarded-for -> 401 مرفوض
  await assert.rejects(
    authenticateCaller({
      headers: {
        'x-appwrite-user-id': 'user_alice',
        'x-forwarded-for': '1.2.3.4'
      }
    }, deps),
    (err) => err.statusCode === 401
  );

  // JWT تالف أو منتهي -> 401
  await assert.rejects(
    authenticateCaller({ headers: { 'x-appwrite-user-jwt': 'tampered_or_expired' } }, deps),
    (err) => err.statusCode === 401
  );

  // JWT صالح لـ Bob مع ترويسة x-appwrite-user-id لـ Alice -> 403 تلاعب بالهوية
  await assert.rejects(
    authenticateCaller({
      headers: {
        'x-appwrite-user-jwt': 'jwt_bob',
        'x-appwrite-user-id': 'user_alice'
      }
    }, deps),
    (err) => err.statusCode === 403
  );

  // حساب معطّل -> 403
  await assert.rejects(
    authenticateCaller({ headers: { 'x-appwrite-user-jwt': 'jwt_disabled' } }, deps),
    (err) => err.statusCode === 403
  );

  // CRON يتطلب بيانات تنفيذ Appwrite؛ المفتاح وحده أو السر وحده لا يكفيان.
  assert.equal(verifyCronExecution({ headers: { 'x-appwrite-trigger': 'schedule' } }, deps), false);
  assert.equal(verifyCronExecution({ headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-key': 'test_server_api_key' } }, deps), false);
  assert.equal(verifyCronExecution({ headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-execution-id': 'exec_secret_only', 'x-cron-secret': 'test_cron_secret' } }, deps), false);
  assert.equal(verifyCronExecution({ headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-execution-id': 'exec_test_1', 'x-appwrite-key': 'test_server_api_key', 'x-cron-secret': 'test_cron_secret' } }, deps), true);
  assert.equal(verifyCronExecution({ headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-execution-id': 'exec_test_2', 'x-appwrite-key': 'ephemeral_function_key', 'x-cron-secret': 'test_cron_secret' } }, deps), true);
});

test('[Mocked 10] Storage Read Isolation & Non-Owner Delete Prevention: عزل الملفات الخاصة والمحظورة ومنع حذف ملفات الغير', async () => {
  const deps = createInMemoryAppwriteDeps();
  deps.storage.seedFile('priv_alice', 'user_alice', 'private');
  deps.storage.seedFile('dm_alice_bob', 'user_alice', 'direct_message', 'user_bob');
  deps.storage.seedFile('social_alice', 'user_alice', 'social');

  // قراءة ملف خاص: للمالك فقط، ومرفوض لـ Eve
  assert.equal(await canUserReadStorageFile(deps.storage, deps.tablesDB, deps.databaseId, deps.storageBucketId, 'priv_alice', 'user_alice'), true);
  assert.equal(await canUserReadStorageFile(deps.storage, deps.tablesDB, deps.databaseId, deps.storageBucketId, 'priv_alice', 'user_eve'), false);

  // قراءة مرفق رسالة خاصة: للمرسل والمستقبل فقط، ومرفوض لـ Eve
  assert.equal(await canUserReadStorageFile(deps.storage, deps.tablesDB, deps.databaseId, deps.storageBucketId, 'dm_alice_bob', 'user_bob'), true);
  assert.equal(await canUserReadStorageFile(deps.storage, deps.tablesDB, deps.databaseId, deps.storageBucketId, 'dm_alice_bob', 'user_eve'), false);

  // عند حظر Alice لـ Bob، يفقد Bob حق قراءة ملفات Alice حتى لو كانت social
  await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'block', blocked: 'user_bob' }), res: makeRes() }, deps);
  assert.equal(await canUserReadStorageFile(deps.storage, deps.tablesDB, deps.databaseId, deps.storageBucketId, 'social_alice', 'user_bob'), false);

  // منع حذف ملف لا يملكه Caller
  const deletedByWrongOwner = await safeDeleteOwnedStorageFile(
    deps.storage,
    deps.storageBucketId,
    'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/priv_alice/view',
    'user_eve'
  );
  assert.equal(deletedByWrongOwner, false);
  assert.equal(deps.storage.hasFile('priv_alice'), true);
});

test('[Mocked 11] Notification Anti-Spoofing & Deduplication: رفض الإشعار المزور ومنع التكرار وملكية batch markRead', async () => {
  const deps = createInMemoryAppwriteDeps();

  // إنشاء منشور لـ Alice
  const p = await handlePost({ req: makeReq('jwt_alice', { action: 'create', content: 'مرحباً' }), res: makeRes() }, deps);
  const postId = p.body.post.$id;

  // محاولة Eve إنشاء إشعار like بدون وجود إعجاب فعلي -> 403
  const fakeLikeNotif = await handleNotification({
    req: makeReq('jwt_eve', { action: 'create', type: 'like', post_id: postId }),
    res: makeRes()
  }, deps);
  assert.equal(fakeLikeNotif.statusCode, 403);

  // محاولة Eve إنشاء إشعار follow بدون وجود متابعة فعلية -> 403
  const fakeFollowNotif = await handleNotification({
    req: makeReq('jwt_eve', { action: 'create', type: 'follow', following_id: 'user_alice' }),
    res: makeRes()
  }, deps);
  assert.equal(fakeFollowNotif.statusCode, 403);

  // Bob يعجب فعلياً بمنشور Alice -> يتم إصدار إشعار واحد فقط
  const likeRes = await handleInteraction({ req: makeReq('jwt_bob', { action: 'likePost', post_id: postId }), res: makeRes() }, deps);
  assert.equal(likeRes.statusCode, 201);

  // إعادة طلب create-notification لنفس الإعجاب يرجع duplicate: true ولا ينشئ صفاً ثانياً
  const dupCall = await handleNotification({
    req: makeReq('jwt_bob', { action: 'create', type: 'like', post_id: postId }),
    res: makeRes()
  }, deps);
  assert.equal(dupCall.statusCode, 200);
  assert.equal(dupCall.body.duplicate, true);

  const allNotifs = await deps.tablesDB.listRows({ tableId: TABLES.NOTIFICATIONS, queries: [] });
  assert.equal(allNotifs.rows.length, 1);

  // batch markRead يحتوي معرفاً لا يملكه المتصل -> يرفض الكل بـ 403 دون تعديل أي إشعار
  const aliceNotifId = allNotifs.rows[0].$id;
  const badBatch = await handleNotification({
    req: makeReq('jwt_bob', { action: 'markRead', notification_ids: [aliceNotifId] }),
    res: makeRes()
  }, deps);
  assert.equal(badBatch.statusCode, 403);
  const afterBad = await deps.tablesDB.getRow({ tableId: TABLES.NOTIFICATIONS, rowId: aliceNotifId });
  assert.equal(afterBad.read, false);
});

test('[Mocked 12] Social Flow & Cascading Cleanup: البروفايل والمنشورات والتعليقات والمتابعة والحظر والبيانات الشخصية', async () => {
  const deps = createInMemoryAppwriteDeps();
  deps.storage.seedFile('avatar_old', 'user_alice', 'social');
  deps.storage.seedFile('avatar_new', 'user_alice', 'social');
  deps.storage.seedFile('post_img_1', 'user_alice', 'social');

  // رفض رابط غير HTTPS
  const badAvatar = await handleProfile({
    req: makeReq('jwt_alice', { action: 'upsert', username: 'alice_dev', avatar_url: 'http://evil.com/a.jpg' }),
    res: makeRes()
  }, deps);
  assert.equal(badAvatar.statusCode, 400);

  const p1 = await handleProfile({
    req: makeReq('jwt_alice', {
      action: 'upsert',
      username: 'alice_dev',
      bio: 'مرحباً بكم',
      avatar_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/avatar_old/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(p1.statusCode, 201);

  await handleProfile({
    req: makeReq('jwt_alice', {
      action: 'update',
      avatar_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/avatar_new/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(deps.storage.hasFile('avatar_old'), false);

  const createdPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'منشور Alice',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/post_img_1/view'
    }),
    res: makeRes()
  }, deps);
  const postId = createdPost.body.post.$id;

  // حفظ وإخفاء المنشور + منع Prototype Pollution في settings
  const saveRes = await handleUserData({ req: makeReq('jwt_bob', { action: 'toggleSavePost', post_id: postId }), res: makeRes() }, deps);
  assert.equal(saveRes.body.saved, true);
  await handleUserData({ req: makeReq('jwt_bob', { action: 'hideItem', target_id: postId, target_type: 'post' }), res: makeRes() }, deps);
  const settingsRes = await handleUserData({
    req: makeReq('jwt_bob', { action: 'saveSettings', data: JSON.stringify({ theme: 'dark', dailyLimitMinutes: 60 }) }),
    res: makeRes()
  }, deps);
  assert.equal(settingsRes.statusCode, 201);

  // تعليق ورد ومتابعة من Bob لـ Alice
  const commentRes = await handleInteraction({ req: makeReq('jwt_bob', { action: 'addComment', post_id: postId, body: 'رائع!' }), res: makeRes() }, deps);
  assert.equal(commentRes.statusCode, 201);
  const followRes = await handleInteraction({ req: makeReq('jwt_bob', { action: 'follow', following_id: 'user_alice' }), res: makeRes() }, deps);
  assert.equal(followRes.statusCode, 201);

  // تصدير البيانات محصور بصاحب الجلسة فقط
  const exportRes = await handleUserData({ req: makeReq('jwt_alice', { action: 'exportMyData' }), res: makeRes() }, deps);
  assert.equal(exportRes.body.exportData.user_id, 'user_alice');
  assert.equal(exportRes.body.exportData.posts.length, 1);

  // حذف المنشور يزيل الصورة والإعجابات والتعليقات والمحفوظات والمخفيات المرتبطة به
  const delPost = await handlePost({ req: makeReq('jwt_alice', { action: 'delete', post_id: postId }), res: makeRes() }, deps);
  assert.equal(delPost.statusCode, 200);
  assert.equal(deps.storage.hasFile('post_img_1'), false);
  assert.equal((await deps.tablesDB.listRows({ tableId: TABLES.SAVED_POSTS, queries: [] })).rows.length, 0);
  assert.equal((await deps.tablesDB.listRows({ tableId: TABLES.HIDDEN_ITEMS, queries: [] })).rows.length, 0);
});

test('[Mocked 13] Stories & CRON Hardening: حجب القصص المنتهية والمحظورين + إجبار إثبات CRON', async () => {
  const deps = createInMemoryAppwriteDeps();
  deps.storage.seedFile('story_exp_1', 'user_alice', 'social');
  deps.storage.seedFile('story_active', 'user_alice', 'social');

  const created = await handleStory({
    req: makeReq('jwt_alice', {
      action: 'create',
      kind: 'image',
      media_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/story_active/view',
      expires_at: '2036-01-01T00:00:00.000Z'
    }),
    res: makeRes()
  }, deps);
  assert.equal(created.statusCode, 201);
  const diffHours = (new Date(created.body.story.expires_at) - new Date(created.body.story.created_at)) / (3600 * 1000);
  assert.ok(diffHours > 23.9 && diffHours < 24.1);

  await deps.tablesDB.createRow({
    tableId: TABLES.STORIES,
    rowId: 'expired_story_1',
    data: {
      user_id: 'user_alice',
      kind: 'image',
      media_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/story_exp_1/view',
      created_at: '2024-01-01T00:00:00.000Z',
      expires_at: '2024-01-02T00:00:00.000Z'
    },
    permissions: []
  });

  // listActive تستبعد المنتهية لـ Bob
  const bobActive = await handleStory({ req: makeReq('jwt_bob', { action: 'listActive' }), res: makeRes() }, deps);
  assert.equal(bobActive.body.stories.length, 1);

  // عند حظر Alice لـ Bob، تُستبعد قصصها من listActive لـ Bob
  await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'block', blocked: 'user_bob' }), res: makeRes() }, deps);
  const bobAfterBlock = await handleStory({ req: makeReq('jwt_bob', { action: 'listActive' }), res: makeRes() }, deps);
  assert.equal(bobAfterBlock.body.stories.length, 0);

  // محاولة CRON بترويسة جدولة مزورة بدون key/secret -> 403
  const fakeCron = await handleCleanStories({ req: { headers: { 'x-appwrite-trigger': 'schedule' }, body: {} }, res: makeRes() }, deps);
  assert.equal(fakeCron.statusCode, 403);

  // CRON موثق -> ينظف القصة المنتهية وملفها مع الإبقاء على النشطة
  const okCron = await handleCleanStories({
    req: { headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-execution-id': 'exec_story_cleanup', 'x-appwrite-key': 'ephemeral_function_key', 'x-cron-secret': 'test_cron_secret' }, body: {} },
    res: makeRes()
  }, deps);
  assert.equal(okCron.statusCode, 200);
  assert.equal(okCron.body.deletedRows, 1);
  assert.equal(okCron.body.deletedFiles, 1);
  assert.equal(deps.storage.hasFile('story_exp_1'), false);
  assert.equal(deps.storage.hasFile('story_active'), true);
});

test('[Mocked 14] Match 18+, Hidden Visibility, Media Auth, Mutual Match, Reports & Message Isolation', async () => {
  const deps = createInMemoryAppwriteDeps({
    MATCH_REPORTS_ACCESS: 'admins_team',
    ADMINS_TEAM_ID: 'team_admins',
    PREFS_SYNC_MODE: 'hybrid',
    VIDEO_UPLOAD_MODE: 'direct_storage',
    SOCIAL_READ_VISIBILITY: 'users_only'
  });

  deps.storage.seedFile('match_alice', 'user_alice', 'social');
  deps.storage.seedFile('match_bob', 'user_bob', 'social');
  deps.storage.seedFile('match_eve', 'user_eve', 'social');

  // 18+ إجباري
  const minorRes = await handleMatchProfile({ req: makeReq('jwt_eve', { action: 'upsert', display_name: 'Eve', age: 17 }), res: makeRes() }, deps);
  assert.equal(minorRes.statusCode, 403);

  await handleMatchProfile({
    req: makeReq('jwt_alice', {
      action: 'upsert',
      display_name: 'Alice',
      age: 25,
      city: 'Riyadh',
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/match_alice/view',
      visible: true
    }),
    res: makeRes()
  }, deps);
  await handleMatchProfile({
    req: makeReq('jwt_bob', {
      action: 'upsert',
      display_name: 'Bob',
      age: 27,
      city: 'Riyadh',
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/match_bob/view',
      visible: true
    }),
    res: makeRes()
  }, deps);
  await handleMatchProfile({
    req: makeReq('jwt_eve', {
      action: 'upsert',
      display_name: 'EveHidden',
      age: 23,
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/match_eve/view',
      visible: false
    }),
    res: makeRes()
  }, deps);

  // visible: false لا تظهر في الاكتشاف وتُمنع صورها عن غير المتطابقين
  const discoverAlice = await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'discover' }), res: makeRes() }, deps);
  assert.deepEqual(discoverAlice.body.candidates.map(c => c.user_id), ['user_bob']);
  const eveMediaDeny = await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'authorizeMatchMedia', target_user_id: 'user_eve' }), res: makeRes() }, deps);
  assert.equal(eveMediaDeny.statusCode, 403);
  const bobMediaAllow = await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'authorizeMatchMedia', target_user_id: 'user_bob' }), res: makeRes() }, deps);
  assert.equal(bobMediaAllow.statusCode, 200);

  // لا رسائل قبل التطابق
  await handleMatchSwipe({ req: makeReq('jwt_alice', { action: 'like', to_user: 'user_bob' }), res: makeRes() }, deps);
  const noMatchMsg = await handleMessage({ req: makeReq('jwt_alice', { action: 'send', receiver_id: 'user_bob', message: 'مرحباً' }), res: makeRes() }, deps);
  assert.equal(noMatchMsg.statusCode, 403);

  // التطابق المتبادل يتيح المراسلة ويُصدر إشعار تطابق واحد بدون تكرار
  const bobLike = await handleMatchSwipe({ req: makeReq('jwt_bob', { action: 'like', to_user: 'user_alice' }), res: makeRes() }, deps);
  assert.equal(bobLike.body.matched, true);

  const sentMsg = await handleMessage({ req: makeReq('jwt_alice', { action: 'send', receiver_id: 'user_bob', message: 'أهلاً بوب' }), res: makeRes() }, deps);
  assert.equal(sentMsg.statusCode, 201);
  assert.deepEqual(sentMsg.body.message.$permissions, ['read("user:user_alice")', 'read("user:user_bob")']);
  const msgId = sentMsg.body.message.$id;

  // حماية read_at: المرسل مرفوض، وتمرير message أثناء markRead مرفوض
  assert.equal((await handleMessage({ req: makeReq('jwt_alice', { action: 'markRead', message_id: msgId }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await handleMessage({ req: makeReq('jwt_bob', { action: 'markRead', message_id: msgId, message: 'edited' }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await handleMessage({ req: makeReq('jwt_bob', { action: 'markRead', message_id: msgId }), res: makeRes() }, deps)).statusCode, 200);
  const msgAfter = await deps.tablesDB.getRow({ tableId: TABLES.MESSAGES, rowId: msgId });
  assert.equal(msgAfter.message, 'أهلاً بوب');
  assert.ok(msgAfter.read_at);

  // عزل البلاغات عن المستخدمين وعن التعديل/الحذف
  const repRes = await handleReport({ req: makeReq('jwt_alice', { action: 'create', reported: 'user_eve', reason: 'إزعاج متكرر في التطبيق' }), res: makeRes() }, deps);
  assert.equal(repRes.statusCode, 201);
  assert.equal((await handleReport({ req: makeReq('jwt_alice', { action: 'update', report_id: repRes.body.reportId }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await handleReport({ req: makeReq('jwt_eve', { action: 'listForModeration' }), res: makeRes() }, deps)).statusCode, 403);
  const modList = await handleReport({ req: makeReq('jwt_mod', { action: 'listForModeration' }), res: makeRes() }, deps);
  assert.equal(modList.statusCode, 200);
  assert.equal(modList.body.reports.length, 1);

  // الحظر يقطع الرسائل ويمنع الصور ويزيل match_likes
  await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'block', blocked: 'user_bob' }), res: makeRes() }, deps);
  assert.equal((await handleMessage({ req: makeReq('jwt_bob', { action: 'send', receiver_id: 'user_alice', message: 'محظور' }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await handleMatchProfile({ req: makeReq('jwt_bob', { action: 'authorizeMatchMedia', target_user_id: 'user_alice' }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await deps.tablesDB.listRows({ tableId: TABLES.MATCH_LIKES, queries: [] })).rows.length, 0);
});

test('[Mocked 15] Saved Posts, Hidden Items & Settings Isolation: عزل القوائم الخاصة ومنع حقن JSON', async () => {
  const deps = createInMemoryAppwriteDeps();
  const postAlice = await handlePost({ req: makeReq('jwt_alice', { action: 'create', content: 'منشور عام' }), res: makeRes() }, deps);
  const postId = postAlice.body.post.$id;

  await handleUserData({ req: makeReq('jwt_bob', { action: 'toggleSavePost', post_id: postId }), res: makeRes() }, deps);
  await handleUserData({ req: makeReq('jwt_bob', { action: 'hideItem', target_id: postId, target_type: 'post' }), res: makeRes() }, deps);

  // Alice لا ترى محفوظات أو مخفيات Bob
  const aliceSaved = await handleUserData({ req: makeReq('jwt_alice', { action: 'listSavedPosts' }), res: makeRes() }, deps);
  const aliceHidden = await handleUserData({ req: makeReq('jwt_alice', { action: 'listHiddenItems' }), res: makeRes() }, deps);
  assert.equal(aliceSaved.body.savedPosts.length, 0);
  assert.equal(aliceHidden.body.hiddenItems.length, 0);

  // رفض JSON معطوب في الإعدادات بـ 400
  const badJson = await handleUserData({ req: makeReq('jwt_bob', { action: 'saveSettings', data: '{broken' }), res: makeRes() }, deps);
  assert.equal(badJson.statusCode, 400);

  // تنظيف مفاتيح تلوث النموذج الأولي (__proto__ / constructor)
  const cleanSave = await handleUserData({
    req: makeReq('jwt_bob', {
      action: 'saveSettings',
      data: '{"theme":"dark","__proto__":{"polluted":true},"constructor":"bad"}'
    }),
    res: makeRes()
  }, deps);
  assert.equal(cleanSave.statusCode, 201);
  const parsedSaved = JSON.parse(cleanSave.body.settings.data);
  assert.equal(parsedSaved.theme, 'dark');
  assert.equal(Object.prototype.hasOwnProperty.call(parsedSaved, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsedSaved, 'constructor'), false);
});

test('[Mocked 16] Universal Identity Spoofing Rejection: رفض تزوير user_id/sender_id/follower_id/from_user/blocker/reporter/actor_id', async () => {
  const deps = createInMemoryAppwriteDeps();
  const spoofCases = [
    [handleProfile, { action: 'upsert', user_id: 'user_alice', username: 'eve_x' }],
    [handlePost, { action: 'create', user_id: 'user_alice', content: 'spoof' }],
    [handleInteraction, { action: 'follow', follower_id: 'user_alice', following_id: 'user_bob' }],
    [handleNotification, { action: 'create', actor_id: 'user_alice', type: 'follow', following_id: 'user_bob' }],
    [handleStory, { action: 'create', user_id: 'user_alice', kind: 'image', media_url: 'https://example.com/a.jpg' }],
    [handleMatchProfile, { action: 'upsert', user_id: 'user_alice', display_name: 'Eve', age: 25 }],
    [handleMatchSwipe, { action: 'like', from_user: 'user_alice', to_user: 'user_bob' }],
    [handleMatchSafety, { action: 'block', blocker: 'user_alice', blocked: 'user_bob' }],
    [handleReport, { action: 'create', reporter: 'user_alice', reported: 'user_bob', reason: 'test spoof report' }],
    [handleMessage, { action: 'send', sender_id: 'user_alice', receiver_id: 'user_bob', message: 'spoofed' }],
    [handleUserData, { action: 'saveSettings', user_id: 'user_alice', settings: { theme: 'dark' } }]
  ];

  for (const [handlerFn, payload] of spoofCases) {
    const res = await handlerFn({ req: makeReq('jwt_eve', payload), res: makeRes() }, deps);
    assert.equal(res.statusCode, 403);
  }
});

test('[Mocked 17] Post & Comment Ownership: حماية التعديل والحذف وتوثيق edited_at والتحقق من التعليق الأب', async () => {
  const deps = createInMemoryAppwriteDeps();
  const postA = (await handlePost({ req: makeReq('jwt_alice', { action: 'create', content: 'أول' }), res: makeRes() }, deps)).body.post;
  const postB = (await handlePost({ req: makeReq('jwt_bob', { action: 'create', content: 'ثاني' }), res: makeRes() }, deps)).body.post;

  // Bob لا يستطيع تعديل أو حذف منشور Alice
  assert.equal((await handlePost({ req: makeReq('jwt_bob', { action: 'update', post_id: postA.$id, content: 'اختراق' }), res: makeRes() }, deps)).statusCode, 403);
  assert.equal((await handlePost({ req: makeReq('jwt_bob', { action: 'delete', post_id: postA.$id }), res: makeRes() }, deps)).statusCode, 403);

  // تعليق Alice ثم محاولة Bob الرد باستخدام parent_comment_id يتبع لمنشور آخر -> 400
  const commentA = (await handleInteraction({ req: makeReq('jwt_alice', { action: 'addComment', post_id: postA.$id, body: 'تعليق' }), res: makeRes() }, deps)).body.comment;
  const crossPostReply = await handleInteraction({
    req: makeReq('jwt_bob', { action: 'addComment', post_id: postB.$id, parent_comment_id: commentA.$id, body: 'رد خاطئ' }),
    res: makeRes()
  }, deps);
  assert.equal(crossPostReply.statusCode, 400);

  // Bob لا يستطيع تعديل تعليق Alice، بينما تعديل Alice يضبط edited_at
  assert.equal((await handleInteraction({ req: makeReq('jwt_bob', { action: 'editComment', comment_id: commentA.$id, body: 'hack' }), res: makeRes() }, deps)).statusCode, 403);
  const edited = await handleInteraction({ req: makeReq('jwt_alice', { action: 'editComment', comment_id: commentA.$id, body: 'تعليق معدّل' }), res: makeRes() }, deps);
  assert.equal(edited.statusCode, 200);
  assert.ok(edited.body.comment.edited_at);
});

test('[Mocked 18] Match Inbox, Reset Passes & Unblock Lifecycle: تدفق التعارف الكامل دون تسريب', async () => {
  const deps = createInMemoryAppwriteDeps();
  await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'upsert', display_name: 'Alice', age: 25, visible: true }), res: makeRes() }, deps);
  await handleMatchProfile({ req: makeReq('jwt_bob', { action: 'upsert', display_name: 'Bob', age: 26, visible: true }), res: makeRes() }, deps);

  // تخطي Bob ثم إعادة تعيين التخطيات تعيده إلى Discover
  await handleMatchSwipe({ req: makeReq('jwt_alice', { action: 'pass', to_user: 'user_bob' }), res: makeRes() }, deps);
  assert.equal((await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'discover' }), res: makeRes() }, deps)).body.candidates.length, 0);
  await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'resetPasses' }), res: makeRes() }, deps);
  assert.equal((await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'discover' }), res: makeRes() }, deps)).body.candidates.length, 1);

  // تطابق متبادل ورسالة ثم التحقق من عداد الرسائل غير المقروءة في getMatchInbox
  await handleMatchSwipe({ req: makeReq('jwt_alice', { action: 'like', to_user: 'user_bob' }), res: makeRes() }, deps);
  await handleMatchSwipe({ req: makeReq('jwt_bob', { action: 'like', to_user: 'user_alice' }), res: makeRes() }, deps);
  await handleMessage({ req: makeReq('jwt_bob', { action: 'send', receiver_id: 'user_alice', message: 'رسالة غير مقروءة' }), res: makeRes() }, deps);

  const inbox = await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'getMatchInbox' }), res: makeRes() }, deps);
  assert.equal(inbox.statusCode, 200);
  assert.equal(inbox.body.matches.length, 1);
  assert.equal(inbox.body.matches[0].unreadCount, 1);

  // فك الحظر يمسح سجل الحظر الخاص بالمستخدم فقط
  await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'block', blocked: 'user_bob' }), res: makeRes() }, deps);
  const unblock = await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'unblock', blocked: 'user_bob' }), res: makeRes() }, deps);
  assert.equal(unblock.body.removed, true);
});

test('[Mocked 19] Static Server Isolation: server.js يحجب جميع ملفات الخادم والتقارير والاختبارات والحزم', () => {
  const srvSrc = fs.readFileSync(path.resolve('server.js'), 'utf8');
  for (const requiredBlocked of [
    "'/appwrite/server-config.js'",
    "'/appwrite/sdk/server.js'",
    "'/appwrite/permissions.js'",
    "'/appwrite.json'",
    "'/setup-appwrite-schema.js'",
    "'/walkthrough.md'",
    "'/scripts/'",
    "'/dist/'",
    "'/tests/'",
    "'/docs/'",
    "'/appwrite/functions/'"
  ]) {
    assert.ok(srvSrc.includes(requiredBlocked), `server.js يجب أن يحجب ${requiredBlocked}`);
  }
});

test('[Mocked 20] CRON Multi-Batch Pagination: تنظيف أكثر من 100 قصة منتهية عبر الحلقات المتعددة', async () => {
  const deps = createInMemoryAppwriteDeps();
  for (let i = 1; i <= 115; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.STORIES,
      rowId: `exp_${i}`,
      data: {
        user_id: 'user_alice',
        kind: 'image',
        media_url: `https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/f_${i}/view`,
        created_at: '2024-01-01T00:00:00.000Z',
        expires_at: '2024-01-02T00:00:00.000Z'
      },
      permissions: []
    });
  }

  const cronRes = await handleCleanStories({
    req: { headers: { 'x-appwrite-trigger': 'schedule', 'x-appwrite-execution-id': 'exec_story_cleanup', 'x-appwrite-key': 'ephemeral_function_key', 'x-cron-secret': 'test_cron_secret' }, body: {} },
    res: makeRes()
  }, deps);
  assert.equal(cronRes.statusCode, 200);
  assert.equal(cronRes.body.deletedRows, 115);
  assert.equal((await deps.tablesDB.listRows({ tableId: TABLES.STORIES, queries: [] })).rows.length, 0);
});

test('[Mocked 21] Storage Upload & Ownership Security: التحقق من ملكية الملفات ومنع التلاعب بروابط التخزين', async () => {
  const deps = createInMemoryAppwriteDeps();
  deps.storage.seedFile('file_alice', 'user_alice', 'social');
  deps.storage.seedFile('file_bob', 'user_bob', 'social');

  const okPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'صورة Alice',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/file_alice/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(okPost.statusCode, 201);

  const badPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'محاولة تلاعب',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/file_bob/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(badPost.statusCode, 403);

  const extPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'رابط خارجي',
      image_url: 'https://evil.com/image.jpg'
    }),
    res: makeRes()
  }, deps);
  assert.equal(extPost.statusCode, 400);

  const missingPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'ملف غير موجود',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/nonexistent_file/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(missingPost.statusCode, 400);

  const otherBucketPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'باكت خاطئ',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/other_bucket/files/file_alice/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(otherBucketPost.statusCode, 400);

  const spoofedOriginPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'نطاق خارجي مزور',
      image_url: 'https://attacker.example/v1/storage/buckets/socialx_media/files/file_alice/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(spoofedOriginPost.statusCode, 400);

  const wrongRegionPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'نطاق منطقة غير معتمدة',
      image_url: 'https://cloud.appwrite.io/v1/storage/buckets/socialx_media/files/file_alice/view'
    }),
    res: makeRes()
  }, deps);
  assert.equal(wrongRegionPost.statusCode, 400);

  const wrongProjectPost = await handlePost({
    req: makeReq('jwt_alice', {
      action: 'create',
      content: 'معرف مشروع مزور',
      image_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/file_alice/view?project=evil_project_id'
    }),
    res: makeRes()
  }, deps);
  assert.equal(wrongProjectPost.statusCode, 400);

  const deletedByNonOwner = await safeDeleteOwnedStorageFile(
    deps.storage,
    deps.storageBucketId,
    'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/file_bob/view',
    'user_alice',
    deps.tablesDB,
    deps.databaseId
  );
  assert.equal(deletedByNonOwner, false);
  assert.equal(deps.storage.hasFile('file_bob'), true);
});

test('[Mocked 22] AppwriteException 404 Normalization: إعادة 404 نظيفة (وليس 500) عبر safeGetRow عند رمي err.code === 404', async () => {
  const deps = createInMemoryAppwriteDeps();
  const baseGetRow = deps.tablesDB.getRow.bind(deps.tablesDB);
  deps.tablesDB.getRow = async (args) => {
    try {
      return await baseGetRow(args);
    } catch {
      const sdkErr = new Error('Document with the requested ID could not be found.');
      sdkErr.code = 404; // يحاكي node-appwrite AppwriteException بدون statusCode
      sdkErr.type = 'document_not_found';
      throw sdkErr;
    }
  };

  const cases = [
    [handlePost, { action: 'update', post_id: 'missing_post', content: 'hi' }],
    [handlePost, { action: 'delete', post_id: 'missing_post' }],
    [handleInteraction, { action: 'likePost', post_id: 'missing_post' }],
    [handleInteraction, { action: 'addComment', post_id: 'missing_post', body: 'hi' }],
    [handleNotification, { action: 'markRead', notification_id: 'missing_notif' }],
    [handleStory, { action: 'delete', story_id: 'missing_story' }],
    [handleUserData, { action: 'toggleSavePost', post_id: 'missing_post' }],
    [handleMessage, { action: 'markRead', message_ids: ['missing_msg'] }]
  ];

  for (const [fn, payload] of cases) {
    const res = await fn({ req: makeReq('jwt_alice', payload), res: makeRes() }, deps);
    assert.equal(res.statusCode, 404, `Expected 404 for ${JSON.stringify(payload)}, got ${res.statusCode}`);
  }
});

test('[Mocked 23] Match Media Fail-Closed & ID Bounds: رفض تمرير file_id مزوّر عندما تكون photo_url فارغة', async () => {
  const deps = createInMemoryAppwriteDeps();
  deps.storage.seedFile('file_secret_bob', 'user_bob', 'social');

  await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'upsert', display_name: 'Alice', age: 25, photo_url: '', visible: true }),
    res: makeRes()
  }, deps);
  await handleMatchProfile({
    req: makeReq('jwt_bob', { action: 'upsert', display_name: 'Bob', age: 26, photo_url: '', visible: true }),
    res: makeRes()
  }, deps);
  await handleMatchSwipe({ req: makeReq('jwt_alice', { action: 'like', to_user: 'user_bob' }), res: makeRes() }, deps);
  await handleMatchSwipe({ req: makeReq('jwt_bob', { action: 'like', to_user: 'user_alice' }), res: makeRes() }, deps);

  // Bob يحاول استغلال authorizeMatchMedia بملفه الخاص أو ملف آخر عبر target_user_id: user_alice رغم أن photo_url فارغ
  const spoofMedia = await handleMatchProfile({
    req: makeReq('jwt_bob', { action: 'authorizeMatchMedia', target_user_id: 'user_alice', file_id: 'file_secret_bob' }),
    res: makeRes()
  }, deps);
  assert.equal(spoofMedia.statusCode, 403);

  const badTargetId = await handleMatchProfile({
    req: makeReq('jwt_bob', { action: 'authorizeMatchMedia', target_user_id: 'x'.repeat(40) }),
    res: makeRes()
  }, deps);
  assert.equal(badTargetId.statusCode, 400);
});

test('[Mocked 24] Multi-Batch Pagination (>100 rows) & Malformed JSON Settings Resilience', async () => {
  const deps = createInMemoryAppwriteDeps();

  // 1. تعليم 125 إشعاراً غير مقروء كمقروء في markAllRead
  for (let i = 1; i <= 125; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.NOTIFICATIONS,
      rowId: `n_${i}`,
      data: {
        user_id: 'user_bob',
        actor_id: 'user_alice',
        type: 'like',
        body: `notif ${i}`,
        read: false,
        created_at: new Date(Date.now() + i).toISOString()
      },
      permissions: []
    });
  }
  const markAll = await handleNotification({ req: makeReq('jwt_bob', { action: 'markAllRead' }), res: makeRes() }, deps);
  assert.equal(markAll.statusCode, 200);
  assert.equal(markAll.body.updatedCount, 125);
  const unreadLeft = await deps.tablesDB.listRows({
    tableId: TABLES.NOTIFICATIONS,
    queries: [appwriteSdk.Query.equal('user_id', 'user_bob'), appwriteSdk.Query.equal('read', false), appwriteSdk.Query.limit(200)]
  });
  assert.equal(unreadLeft.rows.length, 0);

  // 2. حذف 120 match_passes عبر resetPasses
  for (let i = 1; i <= 120; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.MATCH_PASSES,
      rowId: `mp_${i}`,
      data: { from_user: 'user_alice', to_user: `u_${i}`, created_at: new Date().toISOString() },
      permissions: []
    });
  }
  const resetRes = await handleMatchSafety({ req: makeReq('jwt_alice', { action: 'resetPasses' }), res: makeRes() }, deps);
  assert.equal(resetRes.statusCode, 200);
  assert.equal(resetRes.body.clearedCount, 120);

  // 3. تعامل آمن مع JSON تالف داخل user_settings
  await deps.tablesDB.createRow({
    tableId: TABLES.USER_SETTINGS,
    rowId: 'bad_json_row',
    data: { user_id: 'user_alice', data: '{broken-json', updated_at: new Date().toISOString() },
    permissions: []
  });
  const getSet = await handleUserData({ req: makeReq('jwt_alice', { action: 'getSettings' }), res: makeRes() }, deps);
  assert.equal(getSet.statusCode, 200);
  assert.equal(getSet.body.settings, null);
  const exp = await handleUserData({ req: makeReq('jwt_alice', { action: 'exportMyData' }), res: makeRes() }, deps);
  assert.equal(exp.statusCode, 200);
  assert.equal(exp.body.exportData.settings, null);
});

test('[Mocked 25] Nested Reply Block Enforcement: رفض الرد على تعليق مستخدم محظور في manage-interaction', async () => {
  const deps = createInMemoryAppwriteDeps();
  const postMod = (await handlePost({ req: makeReq('jwt_mod', { action: 'create', content: 'منشور عام' }), res: makeRes() }, deps)).body.post;
  const bobComment = (await handleInteraction({
    req: makeReq('jwt_bob', { action: 'addComment', post_id: postMod.$id, body: 'تعليق بوب' }),
    res: makeRes()
  }, deps)).body.comment;

  await handleMatchSafety({ req: makeReq('jwt_bob', { action: 'block', blocked: 'user_alice' }), res: makeRes() }, deps);

  const blockedReply = await handleInteraction({
    req: makeReq('jwt_alice', {
      action: 'addComment',
      post_id: postMod.$id,
      parent_comment_id: bobComment.$id,
      body: 'محاولة رد رغم الحظر'
    }),
    res: makeRes()
  }, deps);
  assert.equal(blockedReply.statusCode, 403);
});

test('[Mocked 26] Self-Contained Appwrite Functions & appwrite.json: تغليف مستقل للوظائف الـ12 بدون أسرار أو استيراد خارجي', async () => {
  const appCfg = JSON.parse(fs.readFileSync(path.resolve('appwrite.json'), 'utf8'));
  assert.equal(appCfg.projectId, APPWRITE_PUBLIC_CONFIG.projectId);
  assert.equal(appCfg.endpoint, APPWRITE_PUBLIC_CONFIG.endpoint);
  assert.equal(appCfg.functions.length, 12);

  for (const fn of appCfg.functions) {
    assert.ok(Array.isArray(fn.scopes) && fn.scopes.includes('rows.read') && fn.scopes.includes('rows.write'), `${fn.$id} must include rows.read and rows.write scopes`);
    const fnDir = path.resolve(fn.path);
    const pkg = JSON.parse(fs.readFileSync(path.join(fnDir, 'package.json'), 'utf8'));
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.main, 'main.js');
    assert.equal(pkg.dependencies['node-appwrite'], '^32.6.0');

    const mainPath = path.join(fnDir, 'main.js');
    const src = fs.readFileSync(mainPath, 'utf8');
    assert.equal(/\.\.\/\.\.\//.test(src), false, `${fn.$id} يجب ألا يستورد من خارج مجلده`);
    assert.equal(/APPWRITE_API_KEY\s*=\s*['"]/.test(src), false);
    assert.equal(fs.existsSync(path.join(fnDir, 'shared/sdk/server.js')), true);
    const functionSdk = fs.readFileSync(path.join(fnDir, 'shared/sdk/server.js'), 'utf8');
    const canonicalSdk = fs.readFileSync(path.resolve('appwrite/sdk/server.js'), 'utf8');
    assert.equal(functionSdk, canonicalSdk, `${fn.$id} must use the canonical server SDK helpers`);
    assert.match(src, /createServerServices\(\{ request: req \}\)/, `${fn.$id} must pass the Appwrite execution request for its ephemeral key`);

    const mod = await import(pathToFileURL(mainPath).href);
    assert.equal(typeof mod.handle, 'function');
    assert.equal(typeof mod.default, 'function');
  }
});

test('[Mocked 27] Secure Match Media Proxy (getMatchMedia): توصيل صور match_media الخاصة بأمان دون فتح قراءة الباكت', async () => {
  const deps = createInMemoryAppwriteDeps();
  const aliceBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0x33]);
  const bobBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]);
  deps.storage.seedFile('mm_alice', 'user_alice', 'match_media', '', { mimeType: 'image/jpeg', bytes: aliceBytes });
  deps.storage.seedFile('mm_bob_vis', 'user_bob', 'match_media', '', { mimeType: 'image/png', bytes: bobBytes });
  deps.storage.seedFile('mm_eve_hid', 'user_eve', 'match_media', '', { mimeType: 'image/jpeg' });
  deps.storage.seedFile('mm_bad_svg', 'user_alice', 'match_media', '', { mimeType: 'image/svg+xml' });
  deps.storage.seedFile('priv_mod', 'user_mod', 'private');

  // التأكد أن صلاحيات الملف نفسه مقصورة على المالك فقط (بدون users/any)
  const bobFileMeta = await deps.storage.getFile({ fileId: 'mm_bob_vis' });
  assert.deepEqual(bobFileMeta.$permissions, ['read("user:user_bob")', 'delete("user:user_bob")']);

  await handleMatchProfile({
    req: makeReq('jwt_alice', {
      action: 'upsert',
      display_name: 'Alice',
      age: 24,
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/mm_alice/view',
      visible: false
    }),
    res: makeRes()
  }, deps);

  await handleMatchProfile({
    req: makeReq('jwt_bob', {
      action: 'upsert',
      display_name: 'Bob',
      age: 27,
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/mm_bob_vis/view',
      visible: true
    }),
    res: makeRes()
  }, deps);

  await handleMatchProfile({
    req: makeReq('jwt_eve', {
      action: 'upsert',
      display_name: 'Eve',
      age: 25,
      photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/mm_eve_hid/view',
      visible: false
    }),
    res: makeRes()
  }, deps);

  // 1. المالك (Alice حتى مع visible: false) مسموح له بقراءة صورته عبر getMatchMedia
  const selfRes = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_alice' }),
    res: makeRes()
  }, deps);
  assert.equal(selfRes.statusCode, 200);
  assert.equal(selfRes.body.mimeType, 'image/jpeg');
  assert.equal(selfRes.body.dataBase64, aliceBytes.toString('base64'));

  // 2. مستخدم مؤهل غير محظور (Alice) يُسمح له بقراءة صورة Bob (visible: true)
  const peerAllowed = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_bob', file_id: 'mm_bob_vis' }),
    res: makeRes()
  }, deps);
  assert.equal(peerAllowed.statusCode, 200);
  assert.equal(peerAllowed.body.mimeType, 'image/png');
  assert.equal(peerAllowed.body.dataBase64, bobBytes.toString('base64'));

  // 3. مستخدم غير مصرح له (Alice -> Eve المخفية دون match) يُرفض بـ 403
  const hiddenDeny = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_eve' }),
    res: makeRes()
  }, deps);
  assert.equal(hiddenDeny.statusCode, 403);

  // 4. تزوير file_id لا يخص الهدف (priv_mod أو mm_bob_vis باسم Alice) يُرفض بـ 403
  const forgedFileId = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_bob', file_id: 'priv_mod' }),
    res: makeRes()
  }, deps);
  assert.equal(forgedFileId.statusCode, 403);

  // 5. لو حُقنت photo_url لملف لا يملكه الهدف أو بصيغة SVG خطرة -> يُرفض بـ 403
  const aliceRow = (await deps.tablesDB.listRows({
    tableId: TABLES.MATCH_PROFILES,
    queries: [appwriteSdk.Query.equal('user_id', 'user_alice')]
  })).rows[0];
  await deps.tablesDB.updateRow({
    tableId: TABLES.MATCH_PROFILES,
    rowId: aliceRow.$id,
    data: { photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/priv_mod/view' }
  });
  const unownedPhoto = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_alice' }),
    res: makeRes()
  }, deps);
  assert.equal(unownedPhoto.statusCode, 403);

  await deps.tablesDB.updateRow({
    tableId: TABLES.MATCH_PROFILES,
    rowId: aliceRow.$id,
    data: { photo_url: 'https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/mm_bad_svg/view' }
  });
  const badMime = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_alice' }),
    res: makeRes()
  }, deps);
  assert.equal(badMime.statusCode, 403);

  // 6. عند الحظر تنقطع إمكانية قراءة getMatchMedia فوراً
  await handleMatchSafety({ req: makeReq('jwt_bob', { action: 'block', blocked: 'user_alice' }), res: makeRes() }, deps);
  const blockedGet = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'getMatchMedia', target_user_id: 'user_bob' }),
    res: makeRes()
  }, deps);
  assert.equal(blockedGet.statusCode, 403);
});

test('[Mocked 28] Match Age Boundaries (18-100): توحيد الحد الأدنى والأقصى للعمر عبر المخطط والوظائف', async () => {
  const deps = createInMemoryAppwriteDeps();
  assert.equal(MATCH_RULES.minAge, 18);
  assert.equal(MATCH_RULES.maxAge, 100);

  // أقل من 18 أو أكبر من 100 أو عدد عشري -> مرفوض بـ 403
  for (const badAge of [17, 101, 25.5, 0, -5]) {
    const r = await handleMatchProfile({
      req: makeReq('jwt_alice', { action: 'upsert', display_name: 'Alice', age: badAge }),
      res: makeRes()
    }, deps);
    assert.equal(r.statusCode, 403, `Age ${badAge} must be rejected`);
  }

  // الحد الأدنى 18 والأقصى 100 مسموحان
  const age18 = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'upsert', display_name: 'Alice', age: 18, visible: true }),
    res: makeRes()
  }, deps);
  assert.equal(age18.statusCode, 201);

  const age100 = await handleMatchProfile({
    req: makeReq('jwt_alice', { action: 'upsert', display_name: 'Alice', age: 100, visible: true }),
    res: makeRes()
  }, deps);
  assert.equal(age100.statusCode, 200);

  // صف محقون بعمر 105 لا يجوز اعتباره مؤهلاً
  await deps.tablesDB.createRow({
    tableId: TABLES.MATCH_PROFILES,
    rowId: 'bad_age_bob',
    data: { user_id: 'user_bob', display_name: 'OldBob', age: 105, visible: true },
    permissions: []
  });
  await assert.rejects(
    requireMatchEligibility(deps.tablesDB, deps.databaseId, 'user_bob'),
    (err) => err.statusCode === 403
  );
  const disc = await handleMatchProfile({ req: makeReq('jwt_alice', { action: 'discover' }), res: makeRes() }, deps);
  assert.equal(disc.body.candidates.some(c => c.user_id === 'user_bob'), false);
});

test('[Mocked 29] listAllRows & deleteMatchingRows Security: منع التمرير غير المقيد وإزالة التكرار وتحمل الحذف المتزامن', async () => {
  const deps = createInMemoryAppwriteDeps();

  // رفض الاستعلام أو الحذف بدون شروط تصفية صريحة
  await assert.rejects(
    listAllRows(deps.tablesDB, deps.databaseId, TABLES.MATCH_PASSES, []),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    deleteMatchingRows(deps.tablesDB, deps.databaseId, TABLES.MATCH_PASSES, []),
    (err) => err.statusCode === 400
  );

  // إنشاء 140 صفاً لـ Alice و5 صفوف لـ Bob
  for (let i = 1; i <= 140; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.MATCH_PASSES,
      rowId: `ap_${i}`,
      data: { from_user: 'user_alice', to_user: `u_${i}`, created_at: new Date().toISOString() },
      permissions: []
    });
  }
  for (let i = 1; i <= 5; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.MATCH_PASSES,
      rowId: `bp_${i}`,
      data: { from_user: 'user_bob', to_user: `u_${i}`, created_at: new Date().toISOString() },
      permissions: []
    });
  }

  // اختبار إزالة التكرار عند تداخل offset في صفحات متتالية
  const listed = await listAllRows(
    deps.tablesDB,
    deps.databaseId,
    TABLES.MATCH_PASSES,
    [appwriteSdk.Query.equal('from_user', 'user_alice')],
    60
  );
  assert.equal(listed.length, 140);

  // بلوغ الحد مع وجود صفوف إضافية يجب أن يفشل بدلاً من إرجاع تصدير مبتور بصمت.
  await assert.rejects(
    listAllRows(
      deps.tablesDB,
      deps.databaseId,
      TABLES.MATCH_PASSES,
      [appwriteSdk.Query.equal('from_user', 'user_alice')],
      10,
      2
    ),
    (err) => err.code === 'pagination_limit_exceeded' && err.statusCode === 413
  );

  // إذا كان العدد يساوي الحد تماماً، يثبت فحص الصفحة الإضافية أن التصدير مكتمل.
  const exactLimit = await listAllRows(
    deps.tablesDB,
    deps.databaseId,
    TABLES.MATCH_PASSES,
    [appwriteSdk.Query.equal('from_user', 'user_bob')],
    5,
    1
  );
  assert.equal(exactLimit.length, 5);

  // محاكاة حذف متزامن للصف الأول (يرمي 404 مرة واحدة أثناء الحذف الجماعي)
  const baseDelete = deps.tablesDB.deleteRow.bind(deps.tablesDB);
  let simulatedRaceDone = false;
  deps.tablesDB.deleteRow = async (args) => {
    if (!simulatedRaceDone && args.rowId === 'ap_1') {
      simulatedRaceDone = true;
      await baseDelete(args);
      const err404 = new Error('Document with the requested ID could not be found.');
      err404.code = 404;
      err404.type = 'document_not_found';
      throw err404;
    }
    return baseDelete(args);
  };

  const deletedCount = await deleteMatchingRows(
    deps.tablesDB,
    deps.databaseId,
    TABLES.MATCH_PASSES,
    [appwriteSdk.Query.equal('from_user', 'user_alice')],
    50
  );
  assert.equal(deletedCount, 139); // ap_1 حُذف مسبقاً في السباق، والباقي 139 حُذف بنجاح
  const aliceLeft = await listAllRows(deps.tablesDB, deps.databaseId, TABLES.MATCH_PASSES, [appwriteSdk.Query.equal('from_user', 'user_alice')]);
  const bobLeft = await listAllRows(deps.tablesDB, deps.databaseId, TABLES.MATCH_PASSES, [appwriteSdk.Query.equal('from_user', 'user_bob')]);
  assert.equal(aliceLeft.length, 0);
  assert.equal(bobLeft.length, 5); // صفوف Bob لم تُمس إطلاقاً
});

test('[Mocked 30] deleteMatchingRows fails closed when the batch ceiling leaves related rows behind', async () => {
  const deps = createInMemoryAppwriteDeps();
  for (let i = 1; i <= 25; i++) {
    await deps.tablesDB.createRow({
      tableId: TABLES.MATCH_PASSES,
      rowId: `overflow_${i}`,
      data: { from_user: 'user_alice', to_user: `target_${i}`, created_at: new Date().toISOString() },
      permissions: []
    });
  }

  await assert.rejects(
    deleteMatchingRows(
      deps.tablesDB,
      deps.databaseId,
      TABLES.MATCH_PASSES,
      [appwriteSdk.Query.equal('from_user', 'user_alice')],
      10,
      1
    ),
    (err) => err.code === 'pagination_limit_exceeded' && err.statusCode === 413
  );

  const remaining = await listAllRows(
    deps.tablesDB,
    deps.databaseId,
    TABLES.MATCH_PASSES,
    [appwriteSdk.Query.equal('from_user', 'user_alice')]
  );
  assert.equal(remaining.length, 15, 'the helper must report an incomplete cascade instead of claiming success');
});
