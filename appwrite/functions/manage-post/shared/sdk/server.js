/**
 * SocialX V5 - Appwrite Server SDK Adapter & Zero-Trust Verification Helpers
 *
 * ملاحظة أمان حرجة:
 * - هذا الملف يعمل حصرياً على الخادم (داخل Appwrite Functions أو سكريبتات الإدارة).
 * - ممنوع استيراده أو تقديمه للمتصفح على الإطلاق (محظور في server.js وغير مضمّن في GitHub Pages).
 * - المصادقة تعتمد حصراً على Appwrite JWT موثوق ومفحوص عبر Account.get() (أو verifyJwt في الاختبار)،
 *   وتُرفض أي ترويسة x-appwrite-user-id أو x-forwarded-for عند غياب JWT الصالح.
 */

import { Client, TablesDB, Storage, Users, Account, Teams, Query, ID } from 'node-appwrite';
import {
  APPWRITE_PUBLIC_CONFIG,
  TABLES,
  STORAGE_SPEC,
  MATCH_RULES,
  getServerAppwriteConfig,
  getServerDecisionFlags
} from '../server-config.js';
import { generateRowPermissions } from '../permissions.js';

export function createServerServices(options = {}) {
  const srvCfg = getServerAppwriteConfig();
  const endpoint = options.endpoint || srvCfg.endpoint;
  const projectId = options.projectId || srvCfg.projectId;
  // Appwrite injects a short-lived, scope-limited key per Function execution.
  // Prefer the request's x-appwrite-key; keep explicit/static keys for local tooling only.
  const requestApiKey = getHeader(options.request?.headers, 'x-appwrite-key');
  const apiKey = options.apiKey || requestApiKey || srvCfg.apiKey || process.env.APPWRITE_FUNCTION_API_KEY || '';
  const databaseId = options.databaseId || srvCfg.databaseId;
  const storageBucketId = options.storageBucketId || srvCfg.storageBucketId;
  const cronSecret = options.cronSecret || srvCfg.cronSecret;

  if (!apiKey) {
    throw new Error('مفقود مفتاح Appwrite للخادم: لم يصل x-appwrite-key ولم يُضبط مفتاح محلي آمن');
  }

  const adminClient = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return {
    endpoint,
    projectId,
    apiKey,
    cronSecret,
    databaseId,
    storageBucketId,
    decisionFlags: options.decisionFlags || getServerDecisionFlags(),
    adminClient,
    tablesDB: new TablesDB(adminClient),
    storage: new Storage(adminClient),
    users: new Users(adminClient),
    teams: new Teams(adminClient)
  };
}

export function getHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v || '');
  }
  return '';
}

function isPlausibleJwt(token) {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  // يجب أن يطابق بنية JWT أو توكن فحصي معقول دون محارف تحكم
  if (/[\r\n\0]/.test(trimmed)) return false;
  return true;
}

/**
 * استخراج هوية المتصل حصراً عبر التحقق الفعلي من JWT الرسمي
 * - يرفض تماماً الاعتماد على x-appwrite-user-id وحدها أو x-forwarded-for.
 * - إذا أُرسلت x-appwrite-user-id وكانت مختلفة عن هوية JWT، يرفض الطلب بـ 403 باعتباره محاولة تلاعب.
 */
export async function authenticateCaller(req, deps = {}) {
  const headers = req?.headers || {};
  const authHeader = getHeader(headers, 'authorization');
  const rawJwt = getHeader(headers, 'x-appwrite-user-jwt')
    || (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '');

  if (!isPlausibleJwt(rawJwt)) {
    const err = new Error('غير مصرح: يتطلب هذا الإجراء Appwrite JWT موثوقاً وصالحاً');
    err.statusCode = 401;
    throw err;
  }

  const jwt = rawJwt.trim();
  const srvCfg = getServerAppwriteConfig();
  const endpoint = deps.endpoint || srvCfg.endpoint;
  const projectId = deps.projectId || srvCfg.projectId;

  let verifiedUser = null;

  if (typeof deps.verifyJwt === 'function') {
    verifiedUser = await deps.verifyJwt(jwt);
    if (!verifiedUser || !verifiedUser.$id) {
      const err = new Error('جلسة JWT غير صالحة أو منتهية');
      err.statusCode = 401;
      throw err;
    }
  } else {
    const userClient = new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setJWT(jwt);
    const account = new Account(userClient);
    try {
      verifiedUser = await account.get();
      if (!verifiedUser || !verifiedUser.$id) {
        const err = new Error('تعذر تأكيد هوية المستخدم من JWT');
        err.statusCode = 401;
        throw err;
      }
    } catch {
      const err = new Error('فشل التحقق من JWT: الجلسة غير صالحة أو منتهية');
      err.statusCode = 401;
      throw err;
    }
  }

  if (verifiedUser.status === false) {
    const err = new Error('حساب المستخدم معطّل');
    err.statusCode = 403;
    throw err;
  }

  // التحقق الإضافي من الحساب عبر Users API إذا كان متاحاً
  if (deps.users && typeof deps.users.get === 'function') {
    const accountRecord = await deps.users.get({ userId: verifiedUser.$id });
    if (!accountRecord || accountRecord.status === false) {
      const err = new Error('حساب المستخدم غير نشط أو محذوف');
      err.statusCode = 403;
      throw err;
    }
    verifiedUser = accountRecord;
  }

  // منع التلاعب بالترويسات: إن وُجدت x-appwrite-user-id فيجب أن تطابق هوية JWT تماماً
  const headerUserId = getHeader(headers, 'x-appwrite-user-id').trim();
  if (headerUserId && headerUserId !== verifiedUser.$id) {
    const err = new Error('تم رفض الطلب: ترويسة المستخدم لا تطابق هوية JWT الموثقة');
    err.statusCode = 403;
    throw err;
  }

  return {
    userId: verifiedUser.$id,
    verifiedVia: 'jwt',
    user: verifiedUser
  };
}

/**
 * التحقق من تنفيذ CRON عبر بيانات التنفيذ التي يضيفها Appwrite.
 * لا نقارن x-appwrite-key بـ deps.apiKey لأن deps.apiKey مشتق من الترويسة نفسها.
 * يتطلب التنفيذ المجدول trigger + execution ID + المفتاح المؤقت الذي يحقنه Appwrite.
 * يمكن فرض APPWRITE_CRON_SECRET إضافي عند الحاجة.
 */
export function verifyCronExecution(req, deps = {}) {
  const headers = req?.headers || {};
  if (getHeader(headers, 'x-appwrite-trigger') !== 'schedule') return false;

  const executionId = getHeader(headers, 'x-appwrite-execution-id').trim();
  const suppliedKey = getHeader(headers, 'x-appwrite-key').trim();
  if (!executionId || !suppliedKey) return false;

  if (deps.isTrustedCron === true) return true;

  const suppliedSecret = getHeader(headers, 'x-cron-secret');
  const expectedSecret = deps.cronSecret || process.env.APPWRITE_CRON_SECRET || '';
  if (expectedSecret) return suppliedSecret === expectedSecret;

  return true;
}

export function rejectSpoofedIdentity(
  payload,
  authUserId,
  fieldNames = ['user_id', 'sender_id', 'follower_id', 'from_user', 'blocker', 'reporter', 'actor_id']
) {
  if (!payload || typeof payload !== 'object') return;
  for (const field of fieldNames) {
    if (
      payload[field] !== undefined &&
      payload[field] !== null &&
      payload[field] !== '' &&
      payload[field] !== authUserId
    ) {
      const err = new Error(`ممنوع تزوير الهوية: الحقل (${field}) لا يطابق المستخدم المصادق عليه`);
      err.statusCode = 403;
      throw err;
    }
  }
}

export function parseJsonBody(req) {
  if (req?.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  if (req?.body && typeof req.body === 'object') return req.body;
  if (typeof req?.bodyRaw === 'string' && req.bodyRaw.trim()) {
    return JSON.parse(req.bodyRaw);
  }
  if (typeof req?.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }
  return {};
}

export function jsonResponse(res, statusCode, data) {
  if (res && typeof res.json === 'function') {
    return res.json(data, statusCode);
  }
  return { statusCode, body: data };
}

export function resolveErrorStatusCode(err) {
  if (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600) {
    return err.statusCode;
  }
  if (Number.isInteger(err?.code) && err.code >= 400 && err.code < 600) {
    return err.code;
  }
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) {
    return err.status;
  }
  return 500;
}

export async function safeGetRow(tablesDB, databaseId, tableId, rowId) {
  try {
    return await tablesDB.getRow({ databaseId, tableId, rowId });
  } catch (err) {
    const status = resolveErrorStatusCode(err);
    const msg = String(err?.message || '').toLowerCase();
    if (status === 404 || msg.includes('not found') || err?.type === 'document_not_found' || err?.type === 'row_not_found') {
      return null;
    }
    throw err;
  }
}

export async function listAllRows(
  tablesDB,
  databaseId,
  tableId,
  baseQueries = [],
  batchSize = 100,
  maxPages = 50,
  options = {}
) {
  if (!options?.allowUnscoped && (!Array.isArray(baseQueries) || baseQueries.length === 0)) {
    const err = new Error(`ممنوع تنفيذ listAllRows على الجدول (${tableId}) بدون شروط تصفية صريحة`);
    err.statusCode = 400;
    throw err;
  }
  const allRows = [];
  const seenIds = new Set();
  let offset = 0;
  let reachedEnd = false;
  for (let page = 0; page < maxPages; page++) {
    const res = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [...baseQueries, Query.limit(batchSize), Query.offset(offset)]
    });
    const batch = res?.rows || [];
    let added = 0;
    for (const row of batch) {
      const rowKey = row?.$id;
      if (rowKey && seenIds.has(rowKey)) continue;
      if (rowKey) seenIds.add(rowKey);
      allRows.push(row);
      added++;
    }
    if (batch.length < batchSize) {
      reachedEnd = true;
      break;
    }
    if (added === 0) {
      const err = new Error('Pagination stalled for table: ' + tableId);
      err.statusCode = 503;
      err.code = 'pagination_stalled';
      throw err;
    }
    offset += batch.length;
  }

  // Probe one additional row so reaching maxPages never silently truncates an export.
  if (!reachedEnd) {
    const probe = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [...baseQueries, Query.limit(1), Query.offset(offset)]
    });
    if ((probe?.rows || []).length > 0) {
      const err = new Error('Pagination limit exceeded for table: ' + tableId);
      err.statusCode = 413;
      err.code = 'pagination_limit_exceeded';
      throw err;
    }
  }
  return allRows;
}

export async function deleteMatchingRows(
  tablesDB,
  databaseId,
  tableId,
  baseQueries = [],
  batchSize = 100,
  maxBatches = 100,
  options = {}
) {
  if (!options?.allowUnscoped && (!Array.isArray(baseQueries) || baseQueries.length === 0)) {
    const err = new Error(`ممنوع تنفيذ deleteMatchingRows على الجدول (${tableId}) بدون شروط تصفية صريحة`);
    err.statusCode = 400;
    throw err;
  }
  let deletedCount = 0;
  const attemptedIds = new Set();
  let reachedEnd = false;
  for (let i = 0; i < maxBatches; i++) {
    const res = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [...baseQueries, Query.limit(batchSize)]
    });
    const batch = res?.rows || [];
    if (batch.length === 0) {
      reachedEnd = true;
      break;
    }
    let progressed = 0;
    for (const row of batch) {
      if (!row?.$id || attemptedIds.has(row.$id)) continue;
      attemptedIds.add(row.$id);
      try {
        await tablesDB.deleteRow({ databaseId, tableId, rowId: row.$id });
        deletedCount++;
        progressed++;
      } catch (err) {
        const status = resolveErrorStatusCode(err);
        const msg = String(err?.message || '').toLowerCase();
        if (status === 404 || msg.includes('not found') || err?.type === 'document_not_found' || err?.type === 'row_not_found') {
          progressed++;
          continue;
        }
        throw err;
      }
    }
    if (batch.length < batchSize) {
      reachedEnd = true;
      break;
    }
    if (progressed === 0) {
      const err = new Error('Deletion pagination stalled for table: ' + tableId);
      err.statusCode = 503;
      err.code = 'pagination_stalled';
      throw err;
    }
  }

  // Never report a successful cascade when the batch ceiling left matching rows behind.
  if (!reachedEnd) {
    const probe = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [...baseQueries, Query.limit(1)]
    });
    if ((probe?.rows || []).length > 0) {
      const err = new Error('Deletion batch limit exceeded for table: ' + tableId);
      err.statusCode = 413;
      err.code = 'pagination_limit_exceeded';
      throw err;
    }
  }
  return deletedCount;
}

export function isValidHttpsUrl(url) {
  if (!url) return true;
  if (typeof url !== 'string') return false;
  return /^https:\/\/\S+$/i.test(url.trim());
}

/**
 * التحقق من أهلية المستخدم لقسم التعارف (SocialX Match 18-100)
 * تنبيه: التحقق من حقل العمر يُعد إقراراً من المستخدم فقط وليس إثباتاً قانونياً للعمر الحقيقي.
 */
export async function requireMatchEligibility(tablesDB, databaseId, userId) {
  const res = await tablesDB.listRows({
    databaseId,
    tableId: TABLES.MATCH_PROFILES,
    queries: [Query.equal('user_id', userId), Query.limit(1)]
  });
  const profile = (res.rows || [])[0];
  if (!profile) {
    const err = new Error('يجب إنشاء ملف التعارف الخاص بك أولاً للوصول إلى هذا القسم');
    err.statusCode = 403;
    throw err;
  }
  if (
    typeof profile.age !== 'number' ||
    !Number.isInteger(profile.age) ||
    profile.age < MATCH_RULES.minAge ||
    profile.age > MATCH_RULES.maxAge
  ) {
    const err = new Error(`هذا القسم متاح للبالغين (${MATCH_RULES.minAge}-${MATCH_RULES.maxAge} سنة) فقط`);
    err.statusCode = 403;
    throw err;
  }
  return profile;
}

export async function areUsersBlocked(tablesDB, databaseId, userA, userB) {
  const [ab, ba] = await Promise.all([
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_BLOCKS,
      queries: [Query.equal('blocker', userA), Query.equal('blocked', userB), Query.limit(1)]
    }),
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_BLOCKS,
      queries: [Query.equal('blocker', userB), Query.equal('blocked', userA), Query.limit(1)]
    })
  ]);
  return ((ab.rows || []).length > 0) || ((ba.rows || []).length > 0);
}

export async function getBlockedPeerIds(tablesDB, databaseId, userId) {
  const [byMeRows, againstMeRows] = await Promise.all([
    listAllRows(tablesDB, databaseId, TABLES.MATCH_BLOCKS, [Query.equal('blocker', userId)], 100),
    listAllRows(tablesDB, databaseId, TABLES.MATCH_BLOCKS, [Query.equal('blocked', userId)], 100)
  ]);
  const blockedIds = new Set();
  for (const row of byMeRows) blockedIds.add(row.blocked);
  for (const row of againstMeRows) blockedIds.add(row.blocker);
  return blockedIds;
}

export async function areUsersMatched(tablesDB, databaseId, userA, userB) {
  const [ab, ba] = await Promise.all([
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_LIKES,
      queries: [Query.equal('from_user', userA), Query.equal('to_user', userB), Query.limit(1)]
    }),
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_LIKES,
      queries: [Query.equal('from_user', userB), Query.equal('to_user', userA), Query.limit(1)]
    })
  ]);
  return ((ab.rows || []).length > 0) && ((ba.rows || []).length > 0);
}

/**
 * إصدار إشعار موثق وممنوع من التكرار عبر event_key بعد التحقق من عدم وجود حظر
 */
export async function emitVerifiedNotification(
  tablesDB,
  databaseId,
  { recipientId, actorId, type, bodyText = '', eventKey },
  decisionFlags
) {
  if (!recipientId || !actorId || recipientId === actorId) return null;
  if (await areUsersBlocked(tablesDB, databaseId, actorId, recipientId)) return null;

  if (eventKey) {
    const existing = await tablesDB.listRows({
      databaseId,
      tableId: TABLES.NOTIFICATIONS,
      queries: [Query.equal('event_key', eventKey), Query.limit(1)]
    });
    if ((existing.rows || []).length > 0) {
      return { notification: existing.rows[0], duplicate: true };
    }
  }

  const rowData = {
    user_id: recipientId,
    actor_id: actorId,
    type,
    body: bodyText ? String(bodyText).slice(0, 300) : '',
    event_key: eventKey ? String(eventKey).slice(0, 120) : null,
    read: false,
    created_at: new Date().toISOString()
  };

  try {
    const created = await tablesDB.createRow({
      databaseId,
      tableId: TABLES.NOTIFICATIONS,
      rowId: ID.unique(),
      data: rowData,
      permissions: generateRowPermissions(TABLES.NOTIFICATIONS, rowData, decisionFlags)
    });
    return { notification: created, duplicate: false };
  } catch (err) {
    // في حال تزامن طلبين في اللحظة نفسها
    if (eventKey && (err?.code === 409 || String(err?.message || '').includes('duplicate'))) {
      const existing = await tablesDB.listRows({
        databaseId,
        tableId: TABLES.NOTIFICATIONS,
        queries: [Query.equal('event_key', eventKey), Query.limit(1)]
      });
      if ((existing.rows || []).length > 0) {
        return { notification: existing.rows[0], duplicate: true };
      }
    }
    throw err;
  }
}

export function extractStorageFileId(mediaUrl, bucketId = APPWRITE_PUBLIC_CONFIG.storageBucketId) {
  if (!mediaUrl || typeof mediaUrl !== 'string') return null;
  const escapedBucket = bucketId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = mediaUrl.match(new RegExp(`/storage/buckets/${escapedBucket}/files/([^/?#]+)`));
  return match ? match[1] : null;
}

export async function isStorageFileUsedElsewhere(tablesDB, databaseId, bucketId, mediaUrl, userId, excludeTable = null, excludeRowId = null) {
  if (!mediaUrl) return false;
  const tables = [
    { tableId: TABLES.POSTS, fields: ['image_url', 'video_url'] },
    { tableId: TABLES.STORIES, fields: ['media_url'] },
    { tableId: TABLES.PROFILES, fields: ['avatar_url'] },
    { tableId: TABLES.MATCH_PROFILES, fields: ['photo_url'] }
  ];

  for (const t of tables) {
    try {
      const rows = await listAllRows(
        tablesDB,
        databaseId,
        t.tableId,
        [Query.equal('user_id', userId)],
        100,
        50
      );
      for (const row of rows) {
        if (excludeTable === t.tableId && excludeRowId && row.$id === excludeRowId) continue;
        for (const field of t.fields) {
          if (row[field] === mediaUrl) {
            return true;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export async function validateAndAssertOwnedStorageMedia(storage, storageBucketId, mediaUrl, expectedOwnerId, options = {}) {
  if (!mediaUrl) return '';
  if (typeof mediaUrl !== 'string') {
    const err = new Error('رابط الوسائط غير صالح');
    err.statusCode = 400;
    throw err;
  }
  const trimmed = mediaUrl.trim();
  if (!trimmed || trimmed.length > 500 || !isValidHttpsUrl(trimmed)) {
    const err = new Error('روابط الوسائط يجب أن تبدأ بـ https:// وألا تتجاوز 500 حرف');
    err.statusCode = 400;
    throw err;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    const err = new Error('رابط الوسائط غير صالح');
    err.statusCode = 400;
    throw err;
  }

  const serverCfg = getServerAppwriteConfig();
  const allowedOrigins = new Set([new URL(APPWRITE_PUBLIC_CONFIG.endpoint).origin]);
  try {
    if (serverCfg.endpoint && /^https:\/\//i.test(serverCfg.endpoint)) {
      allowedOrigins.add(new URL(serverCfg.endpoint).origin);
    }
  } catch {
    // ignore malformed env endpoint
  }
  if (options && options.allowedOrigin) {
    allowedOrigins.add(options.allowedOrigin);
  }

  if (!allowedOrigins.has(parsedUrl.origin)) {
    const err = new Error('نطاق رابط الوسائط غير معتمد ولا يطابق خادم Appwrite المشروع');
    err.statusCode = 400;
    throw err;
  }

  const expectedProjectId = (options && options.projectId) || serverCfg.projectId || APPWRITE_PUBLIC_CONFIG.projectId;
  const projectParam = parsedUrl.searchParams.get('project');
  if (projectParam && projectParam !== expectedProjectId) {
    const err = new Error('معرف المشروع في رابط الوسائط لا يطابق المشروع المعتمد');
    err.statusCode = 400;
    throw err;
  }

  const escapedBucket = storageBucketId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strictPathMatch = parsedUrl.pathname.match(
    new RegExp(`^/v1/storage/buckets/${escapedBucket}/files/([^/?#]+)/(?:view|preview|download)$`)
  );
  const fileId = strictPathMatch ? decodeURIComponent(strictPathMatch[1]) : null;
  if (!fileId) {
    const err = new Error('رابط الوسائط لا ينتمي إلى باكت التخزين الصحيح أو المشروع المعتمد');
    err.statusCode = 400;
    throw err;
  }

  let file;
  try {
    file = await storage.getFile({ bucketId: storageBucketId, fileId });
  } catch {
    const err = new Error('الملف المرفق غير موجود في التخزين أو تم حذفه');
    err.statusCode = 400;
    throw err;
  }

  const perms = file.$permissions || [];
  const ownerDeletePerm = `delete("user:${expectedOwnerId}")`;
  if (!perms.includes(ownerDeletePerm)) {
    const err = new Error('غير مسموح لك بإرفاق أو استخدام ملف مملوك لمستخدم آخر');
    err.statusCode = 403;
    throw err;
  }

  return trimmed;
}

export async function safeDeleteOwnedStorageFile(storage, bucketId, mediaUrl, expectedOwnerId, tablesDB = null, databaseId = null, excludeTable = null, excludeRowId = null) {
  const fileId = extractStorageFileId(mediaUrl, bucketId);
  if (!fileId) return false;

  if (tablesDB && databaseId) {
    const used = await isStorageFileUsedElsewhere(tablesDB, databaseId, bucketId, mediaUrl, expectedOwnerId, excludeTable, excludeRowId);
    if (used) {
      return false;
    }
  }

  try {
    const file = await storage.getFile({ bucketId, fileId });
    const perms = file.$permissions || [];
    const ownerDeletePerm = `delete("user:${expectedOwnerId}")`;
    if (perms.includes(ownerDeletePerm)) {
      await storage.deleteFile({ bucketId, fileId });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * التحقق من صلاحية قراءة ملف Storage مع مراعاة الخصوصية والحظر بين المستخدمين
 */
export async function canUserReadStorageFile(storage, tablesDB, databaseId, bucketId, fileId, callerId) {
  if (!fileId) return false;
  let file;
  try {
    file = await storage.getFile({ bucketId, fileId });
  } catch {
    return false;
  }

  const perms = file.$permissions || [];
  const deletePerm = perms.find(p => p.startsWith('delete("user:') && p.endsWith('")'));
  const ownerId = deletePerm ? deletePerm.slice('delete("user:'.length, -2) : null;

  // غير المصادق عليه: يُسمح فقط إن كان الملف يملك read("any")
  if (!callerId) {
    return perms.includes('read("any")');
  }

  // المالك دائماً مسموح له
  if (ownerId && ownerId === callerId) {
    return true;
  }

  // إذا كان هناك حظر في أي من الاتجاهين مع المالك، يُمنع الوصول إلى ملفاته
  if (ownerId && (await areUsersBlocked(tablesDB, databaseId, callerId, ownerId))) {
    return false;
  }

  if (perms.includes(`read("user:${callerId}")`)) {
    return true;
  }
  if (perms.includes('read("any")') || perms.includes('read("users")')) {
    return true;
  }
  return false;
}

export async function readStorageFileBinary(storage, bucketId, fileId, options = {}) {
  const maxBytes = options.maxBytes || STORAGE_SPEC.maxImageSizeBytes;
  if (!storage || !fileId) {
    const err = new Error('بيانات التخزين أو معرف الملف غير صالحة');
    err.statusCode = 400;
    throw err;
  }

  let raw = null;
  if (typeof storage.getFileView === 'function') {
    raw = await storage.getFileView({ bucketId, fileId });
  } else if (typeof storage.getFileDownload === 'function') {
    raw = await storage.getFileDownload({ bucketId, fileId });
  } else {
    const err = new Error('واجهة قراءة الملفات غير متوفرة في عميل التخزين');
    err.statusCode = 500;
    throw err;
  }

  let buffer;
  if (Buffer.isBuffer(raw)) {
    buffer = raw;
  } else if (raw instanceof ArrayBuffer) {
    buffer = Buffer.from(raw);
  } else if (ArrayBuffer.isView(raw)) {
    buffer = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  } else if (typeof raw === 'string') {
    buffer = Buffer.from(raw, 'utf8');
  } else if (raw && raw.buffer instanceof ArrayBuffer) {
    buffer = Buffer.from(raw.buffer);
  } else {
    const err = new Error('تعذر قراءة محتوى الملف من التخزين');
    err.statusCode = 500;
    throw err;
  }

  if (buffer.length === 0 || buffer.length > maxBytes) {
    const err = new Error('حجم الملف غير صالح أو يتجاوز الحد المسموح به');
    err.statusCode = 400;
    throw err;
  }

  return buffer;
}

export { Query, ID };
