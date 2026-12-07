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
  getServerAppwriteConfig,
  getServerDecisionFlags
} from '../server-config.js';
import { generateRowPermissions } from '../permissions.js';

export function createServerServices(options = {}) {
  const srvCfg = getServerAppwriteConfig();
  const endpoint = options.endpoint || srvCfg.endpoint;
  const projectId = options.projectId || srvCfg.projectId;
  const apiKey = options.apiKey || srvCfg.apiKey;
  const databaseId = options.databaseId || srvCfg.databaseId;
  const storageBucketId = options.storageBucketId || srvCfg.storageBucketId;
  const cronSecret = options.cronSecret || srvCfg.cronSecret;

  if (!apiKey) {
    throw new Error('مفقود APPWRITE_API_KEY على الخادم: لا يمكن إنشاء خدمات الخادم الموثوقة');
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
 * التحقق الصارم من تنفيذ مهام CRON المجدولة (يتطلب مشغل الجدولة + إثبات تنفيذ خادمي)
 */
export function verifyCronExecution(req, deps = {}) {
  const headers = req?.headers || {};
  const trigger = getHeader(headers, 'x-appwrite-trigger');
  if (trigger !== 'schedule') {
    return false;
  }
  if (deps.isTrustedCron === true) {
    return true;
  }
  const suppliedKey = getHeader(headers, 'x-appwrite-key');
  const suppliedSecret = getHeader(headers, 'x-cron-secret');
  const expectedKey = deps.apiKey || process.env.APPWRITE_API_KEY || '';
  const expectedSecret = deps.cronSecret || process.env.APPWRITE_CRON_SECRET || '';

  if (expectedKey && suppliedKey && suppliedKey === expectedKey) return true;
  if (expectedSecret && suppliedSecret && suppliedSecret === expectedSecret) return true;
  return false;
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

export function isValidHttpsUrl(url) {
  if (!url) return true;
  if (typeof url !== 'string') return false;
  return /^https:\/\/\S+$/i.test(url.trim());
}

/**
 * التحقق من أهلية المستخدم لقسم التعارف (SocialX Match 18+)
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
  if (typeof profile.age !== 'number' || profile.age < 18) {
    const err = new Error('هذا القسم متاح للبالغين 18+ فقط');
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
  const [byMe, againstMe] = await Promise.all([
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_BLOCKS,
      queries: [Query.equal('blocker', userId), Query.limit(250)]
    }),
    tablesDB.listRows({
      databaseId,
      tableId: TABLES.MATCH_BLOCKS,
      queries: [Query.equal('blocked', userId), Query.limit(250)]
    })
  ]);
  const blockedIds = new Set();
  for (const row of (byMe.rows || [])) blockedIds.add(row.blocked);
  for (const row of (againstMe.rows || [])) blockedIds.add(row.blocker);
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

export async function safeDeleteOwnedStorageFile(storage, bucketId, mediaUrl, expectedOwnerId) {
  const fileId = extractStorageFileId(mediaUrl, bucketId);
  if (!fileId) return false;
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

export { Query, ID };
