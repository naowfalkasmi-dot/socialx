/**
 * SocialX - Appwrite Browser SDK Client Adapter (Safe for GitHub Pages)
 *
 * ملاحظة أمان:
 * - هذا الملف مخصص للمتصفح فقط ولا يحتوي على أي API Key أو أسرار.
 * - يستعلم مباشرة من TablesDB و Realtime للجداول ذات القراءة المصرح بها فقط،
 *   بينما تمر جميع عمليات الإنشاء والتعديل والعمليات الحساسة عبر Appwrite Functions
 *   مع تمرير JWT الموثق الخاص بالمستخدم في ترويسة x-appwrite-user-jwt.
 * - لا يتم تفعيله تلقائياً بدلاً من Supabase في index.html حتى يقرر المالك بدء الترحيل.
 */

import { APPWRITE_PUBLIC_CONFIG, FUNCTIONS, STORAGE_SPEC, TABLES } from '../config.js';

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

    if (file.size > maxBytes) {
      throw new Error(`حجم الملف يتجاوز الحد الأقصى المسموح به (${Math.round(maxBytes / (1024 * 1024))} MB)`);
    }
  }

  async function uploadMediaFile(file, ownerId, { mediaKind = 'image', visibility = 'social' } = {}) {
    validateClientFileBeforeUpload(file, mediaKind);
    if (!ownerId) throw new Error('معرف المالك مطلوب لرفع الملف');
    if (!Permission || !Role || !ID) {
      throw new Error('كائنات Permission/Role/ID مطلوبة لتعيين صلاحيات الملف');
    }

    const readRole = visibility === 'private'
      ? Role.user(ownerId)
      : visibility === 'match'
        ? Role.users()
        : Role.users();

    return storage.createFile({
      bucketId: cfg.storageBucketId,
      fileId: ID.unique(),
      file,
      permissions: [
        Permission.read(readRole),
        Permission.delete(Role.user(ownerId))
      ]
    });
  }

  /**
   * الاستعلام المباشر عن القصص النشطة فقط (غير المنتهية)
   */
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

  /**
   * الاشتراك بالزمن الحقيقي (Realtime) لصفوف الإشعارات أو الرسائل (مفلتر تلقائياً بصلاحيات الصف)
   */
  function subscribeTableRows(tableId, callback) {
    if (!realtime || !Channel) {
      throw new Error('ميزة Realtime غير متوفرة في نسخة Appwrite Browser SDK المحملة');
    }
    const channel = Channel.tablesdb(cfg.databaseId).table(tableId).row();
    return realtime.subscribe(channel, callback);
  }

  return {
    config: cfg,
    client,
    account,
    tablesDB,
    storage,
    functions,
    realtime,
    callSecureFunction,
    uploadMediaFile,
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
