/**
 * SocialX V5 - Browser-Safe Appwrite SDK Client Adapter (GitHub Pages Ready)
 *
 * ملاحظة أمان:
 * - خالٍ تماماً من متغيرات البيئة الخادمية أو أي مفاتيح سرية.
 * - يستعلم مباشرة من TablesDB و Realtime فقط للجداول المصرح بها.
 * - عند رفع الملفات إلى `socialx_media`، يفرض صلاحيات مستقلة لكل ملف (`fileSecurity: true`):
 *   - `private` / `match_media`: مقصور على المالك فقط `read("user:<ownerId>")`.
 *   - `direct_message`: مقصور على المالك والمستلم فقط `peerId`.
 *   - `social`: للمستخدمين المسجلين (أو العموم حسب DECISION_FLAGS).
 */

import { APPWRITE_PUBLIC_CONFIG, DECISION_FLAGS, FUNCTIONS, STORAGE_SPEC, TABLES } from '../config.js';

export function createBrowserAppwriteClient(appwriteSdk, customConfig = {}) {
  if (!appwriteSdk || !appwriteSdk.Client) {
    throw new Error('يجب تمرير حزمة Appwrite Browser SDK (مثل window.Appwrite أو import * from "appwrite")');
  }

  const {
    Client,
    Account,
    TablesDB,
    Storage,
    Functions,
    Realtime,
    Channel,
    Query,
    ID,
    Permission,
    Role
  } = appwriteSdk;

  const cfg = { ...APPWRITE_PUBLIC_CONFIG, ...customConfig };
  const flags = { ...DECISION_FLAGS, ...(customConfig.flags || {}) };

  const client = new Client()
    .setEndpoint(cfg.endpoint)
    .setProject(cfg.projectId);

  const account = new Account(client);
  const tablesDB = new TablesDB(client);
  const storage = new Storage(client);
  const functions = new Functions(client);
  const realtime = Realtime ? new Realtime(client) : null;

  async function callSecureFunction(functionId, action, payload = {}) {
    let jwtString = '';
    try {
      const jwtObj = await account.createJWT();
      jwtString = jwtObj?.jwt || '';
    } catch {
      throw new Error('يتطلب هذا الإجراء تسجيل الدخول أولاً');
    }

    if (!jwtString) {
      throw new Error('تعذر الحصول على جلسة JWT صالحة');
    }

    const execution = await functions.createExecution({
      functionId,
      body: JSON.stringify({ action, ...payload }),
      async: false,
      headers: {
        'Content-Type': 'application/json',
        'x-appwrite-user-jwt': jwtString
      }
    });

    let parsed = null;
    try {
      parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null;
    } catch {
      parsed = { error: execution.responseBody || 'استجابة غير صالحة من الخادم' };
    }

    if (execution.responseStatusCode >= 400 || (parsed && parsed.ok === false)) {
      throw new Error(parsed?.error || `فشل تنفيذ العملية (${execution.responseStatusCode})`);
    }
    return parsed;
  }

  function validateClientFileBeforeUpload(file, mediaKind = 'image') {
    if (!file) throw new Error('لم يتم اختيار أي ملف');
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    if (!STORAGE_SPEC.allowedFileExtensions.includes(ext)) {
      throw new Error(`صيغة الملف غير مدعومة (${ext}). الصيغ المسموحة: ${STORAGE_SPEC.allowedFileExtensions.join(', ')}`);
    }
    const maxBytes = mediaKind === 'video'
      ? STORAGE_SPEC.maxVideoSizeBytes
      : mediaKind === 'avatar'
        ? STORAGE_SPEC.maxAvatarSizeBytes
        : STORAGE_SPEC.maxImageSizeBytes;

    if (file.size <= 0 || file.size > maxBytes) {
      throw new Error(`حجم الملف غير صالح أو يتجاوز الحد الأقصى (${Math.round(maxBytes / (1024 * 1024))} MB)`);
    }
  }

  function buildBrowserFilePermissions(ownerId, visibility = 'private', peerId = '') {
    if (!ownerId || typeof ownerId !== 'string') {
      throw new Error('معرف المالك مطلوب لتحديد صلاحيات الملف');
    }
    if (!Permission || !Role) {
      throw new Error('كائنات Permission وRole مطلوبة لتعيين صلاحيات الملف');
    }

    if (visibility === 'private' || visibility === 'match_media') {
      return [
        Permission.read(Role.user(ownerId)),
        Permission.delete(Role.user(ownerId))
      ];
    }

    if (visibility === 'direct_message') {
      if (!peerId || peerId === ownerId) {
        throw new Error('يجب تحديد معرف مستلم مختلف لمرفق الرسالة الخاصة');
      }
      return [
        Permission.read(Role.user(ownerId)),
        Permission.read(Role.user(peerId)),
        Permission.delete(Role.user(ownerId))
      ];
    }

    if (visibility === 'social') {
      const readRole = flags.SOCIAL_READ_VISIBILITY === 'public_any' ? Role.any() : Role.users();
      return [
        Permission.read(readRole),
        Permission.delete(Role.user(ownerId))
      ];
    }

    throw new Error(`سياسة خصوصية غير مدعومة للملف: ${visibility}`);
  }

  async function uploadMediaFile(
    file,
    ownerId,
    { mediaKind = 'image', visibility = 'private', peerId = '' } = {}
  ) {
    validateClientFileBeforeUpload(file, mediaKind);
    if (!ID) throw new Error('كائن ID مطلوب لإنشاء معرف فريد للملف');

    const permissions = buildBrowserFilePermissions(ownerId, visibility, peerId);

    return storage.createFile({
      bucketId: cfg.storageBucketId,
      fileId: ID.unique(),
      file,
      permissions
    });
  }

  async function deleteOwnedFile(fileId) {
    if (!fileId) throw new Error('معرف الملف مطلوب للحذف');
    return storage.deleteFile({
      bucketId: cfg.storageBucketId,
      fileId
    });
  }

  async function listActiveStories(limit = 60) {
    const nowIso = new Date().toISOString();
    return tablesDB.listRows({
      databaseId: cfg.databaseId,
      tableId: TABLES.STORIES,
      queries: [
        Query.greaterThan('expires_at', nowIso),
        Query.orderAsc('expires_at'),
        Query.limit(limit)
      ]
    });
  }

  function subscribeTableRows(tableId, callback) {
    if (!realtime || !Channel) {
      throw new Error('ميزة Realtime غير متوفرة في نسخة Appwrite Browser SDK المحملة');
    }
    const channel = Channel.tablesdb(cfg.databaseId).table(tableId).row();
    return realtime.subscribe(channel, callback);
  }

  async function ping() {
    const startedAt = Date.now();
    if (typeof client.ping === 'function') {
      const response = await client.ping();
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        endpoint: cfg.endpoint,
        projectId: cfg.projectId,
        databaseId: cfg.databaseId,
        storageBucketId: cfg.storageBucketId,
        response
      };
    }
    throw new Error('دالة client.ping() غير متوفرة في نسخة Appwrite Browser SDK المحملة');
  }

  return {
    config: cfg,
    flags,
    client,
    account,
    tablesDB,
    storage,
    functions,
    realtime,
    ping,
    callSecureFunction,
    buildBrowserFilePermissions,
    uploadMediaFile,
    deleteOwnedFile,
    listActiveStories,
    subscribeTableRows,
    api: {
      profile: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_PROFILE, action, payload),
      post: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_POST, action, payload),
      interaction: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_INTERACTION, action, payload),
      notification: (action, payload) => callSecureFunction(FUNCTIONS.CREATE_NOTIFICATION, action, payload),
      story: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_STORY, action, payload),
      matchProfile: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_MATCH_PROFILE, action, payload),
      matchSwipe: (action, payload) => callSecureFunction(FUNCTIONS.HANDLE_MATCH_SWIPE, action, payload),
      matchSafety: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_MATCH_SAFETY, action, payload),
      report: (action, payload) => callSecureFunction(FUNCTIONS.SUBMIT_REPORT, action, payload),
      message: (action, payload) => callSecureFunction(FUNCTIONS.SEND_MESSAGE_SECURE, action, payload),
      userData: (action, payload) => callSecureFunction(FUNCTIONS.MANAGE_USER_DATA, action, payload)
    }
  };
}
