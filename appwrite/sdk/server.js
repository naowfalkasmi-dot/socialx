/**
 * SocialX - Appwrite Server SDK Adapter & Zero-Trust Verification Helpers
 *
 * ملاحظة أمان حرجة:
 * - هذا الملف يعمل حصرياً على الخادم (داخل Appwrite Functions أو سكريبتات الإدارة الخلفية).
 * - ممنوع استيراده أو تقديمه للمتصفح على الإطلاق (محظور في server.js وغير مضمّن في GitHub Pages).
 * - لا يفترض وجود API Key كافياً لتجاوز الأمان: كل Function تستخرج هوية المتصل من JWT/Header موثوق
 *   وترفض أي عملية لا تملك جلسة مصادق عليها أو تحاول انتحال هوية مستخدم آخر.
 */

import { Client, TablesDB, Storage, Users, Teams, Account, Query, ID } from 'node-appwrite';
import { APPWRITE_PUBLIC_CONFIG, TABLES } from '../config.js';

export function createServerServices(options = {}) {
  const endpoint = options.endpoint || process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || APPWRITE_PUBLIC_CONFIG.endpoint;
  const projectId = options.projectId || process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || APPWRITE_PUBLIC_CONFIG.projectId;
  const apiKey = options.apiKey || process.env.APPWRITE_API_KEY || '';
  const databaseId = options.databaseId || process.env.APPWRITE_DATABASE_ID || APPWRITE_PUBLIC_CONFIG.databaseId;
  const storageBucketId = options.storageBucketId || process.env.APPWRITE_BUCKET_ID || APPWRITE_PUBLIC_CONFIG.storageBucketId;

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
    databaseId,
    storageBucketId,
    adminClient,
    tablesDB: new TablesDB(adminClient),
    storage: new Storage(adminClient),
    users: new Users(adminClient),
    teams: new Teams(adminClient)
  };
}

/**
 * قراءة ترويسة HTTP بغض النظر عن حالة الأحرف (Case-Insensitive)
 */
export function getHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v || '');
  }
  return '';
}

/**
 * استخراج هوية المتصل والتحقق من جلسة Appwrite الحقيقية عبر JWT أو ترويسة المنصة الموثوقة
 * @param {object} req - كائن الطلب داخل Appwrite Function
 * @param {object} deps - خدمات الخادم أو محقن الاختبار
 * @returns {Promise<{ userId: string, verifiedVia: 'jwt' | 'appwrite-header', user?: object }>}
 */
export async function authenticateCaller(req, deps = {}) {
  const headers = req?.headers || {};
  const jwt = getHeader(headers, 'x-appwrite-user-jwt')
    || (getHeader(headers, 'authorization').startsWith('Bearer ') ? getHeader(headers, 'authorization').slice(7).trim() : '');

  const endpoint = deps.endpoint || process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || APPWRITE_PUBLIC_CONFIG.endpoint;
  const projectId = deps.projectId || process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || APPWRITE_PUBLIC_CONFIG.projectId;

  // الأولوية 1: التحقق الصريح من JWT عبر Account.get() عند توفره
  if (jwt) {
    if (typeof deps.verifyJwt === 'function') {
      const user = await deps.verifyJwt(jwt);
      if (!user || !user.$id) {
        const err = new Error('جلسة JWT غير صالحة أو منتهية');
        err.statusCode = 401;
        throw err;
      }
      return { userId: user.$id, verifiedVia: 'jwt', user };
    }

    const userClient = new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setJWT(jwt);
    const account = new Account(userClient);
    try {
      const user = await account.get();
      if (!user || !user.$id) {
        const err = new Error('تعذر تأكيد هوية المستخدم من JWT');
        err.statusCode = 401;
        throw err;
      }
      return { userId: user.$id, verifiedVia: 'jwt', user };
    } catch {
      const err = new Error('فشل التحقق من JWT: الجلسة غير صالحة أو منتهية');
      err.statusCode = 401;
      throw err;
    }
  }

  // الأولوية 2: ترويسة المنصة الداخلية الموثوقة x-appwrite-user-id (التي تحقنها Appwrite Functions Runtime بعد التحقق)
  const platformUserId = getHeader(headers, 'x-appwrite-user-id').trim();
  const isUntrustedCallerProxy = Boolean(getHeader(headers, 'x-forwarded-for') && !getHeader(headers, 'x-appwrite-trigger'));
  if (platformUserId && !isUntrustedCallerProxy) {
    // في حالة استخدام Users API للتأكد من وجود الحساب وعدم تعطيله
    if (deps.users && typeof deps.users.get === 'function') {
      try {
        const user = await deps.users.get({ userId: platformUserId });
        if (!user || user.status === false) {
          const err = new Error('حساب المستخدم معطّل أو غير موجود');
          err.statusCode = 403;
          throw err;
        }
        return { userId: user.$id, verifiedVia: 'appwrite-header', user };
      } catch (e) {
        if (e.statusCode) throw e;
        const err = new Error('فشل التحقق من حساب المستخدم المصادق عليه');
        err.statusCode = 401;
        throw err;
      }
    }
    return { userId: platformUserId, verifiedVia: 'appwrite-header' };
  }

  const err = new Error('غير مصرح: يتطلب تسجيل الدخول عبر جلسة Appwrite JWT صالحة');
  err.statusCode = 401;
  throw err;
}

/**
 * رفض أي محاولة من المتصفح لإرسال معرف مستخدم مختلف عن هوية الجلسة الموثقة
 */
export function rejectSpoofedIdentity(payload, authUserId, fieldNames = ['user_id', 'sender_id', 'follower_id', 'from_user', 'blocker', 'reporter', 'actor_id']) {
  if (!payload || typeof payload !== 'object') return;
  for (const field of fieldNames) {
    if (payload[field] !== undefined && payload[field] !== null && payload[field] !== '' && payload[field] !== authUserId) {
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

/**
 * التحقق من أهلية المستخدم لقسم التعارف (SocialX Match 18+)
 * ملاحظة: هذه الدالة تتحقق من وجود بروفايل تعارف بعمر >= 18، أما التوثيق القانوني للعمر فيتطلب ربط مزود KYC خارجي عند الحاجة.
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

/**
 * التحقق من وجود حظر بين مستخدمين في أي من الاتجاهين
 */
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

/**
 * جلب قائمة معرفات المستخدمين المحظورين في الاتجاهين لمستخدم محدد
 */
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

/**
 * التحقق من وجود تطابق متبادل فعلي بين مستخدمين (match_likes في الاتجاهين)
 */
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
 * استخراج File ID بأمان من رابط Appwrite Storage وتنفيذ الحذف إن كان مملوكاً للمستخدم
 */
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

export { Query, ID };
