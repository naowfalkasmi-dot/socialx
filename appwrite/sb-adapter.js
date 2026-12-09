/**
 * SocialX V5 - Appwrite Compatibility Bridge (Supabase-API Compatible Adapter)
 *
 * ملاحظة معمارية وأمنية:
 * - ملف متصفحي قياسي آمن 100% يعمل في المتصفح و GitHub Pages وبيئة Node.js دون أي SyntaxError.
 * - خالٍ تماماً من متغيرات البيئة الخادمية أو أي مفاتيح سرية.
 * - يوفر واجهة متوافقة مع `window.sb` (auth + from + storage + channel + removeChannel)
 *   تعمل فوق Appwrite Browser SDK (`Account`, `TablesDB`, `Storage`, `Functions`, `Realtime`).
 * - جميع عمليات الكتابة والحذف الحساسة وتوليد الإشعارات الموثقة تمر حصراً عبر Cloud Functions
 *   (`sx_manage_profile`, `sx_manage_post`, `sx_manage_interaction`, `sx_manage_story`,
 *    `sx_manage_match_profile`, `sx_handle_match_swipe`, `sx_manage_match_safety`,
 *    `sx_submit_report`, `sx_send_message_secure`, `sx_manage_user_data`, `sx_create_notification`).
 */
(function (root) {
  'use strict';

  if (root.SocialXAppwriteBridge && root.SocialXAppwriteBridge.__loaded) {
    return;
  }

  var APPWRITE_PUBLIC_CONFIG = Object.freeze({
    endpoint: 'https://fra.cloud.appwrite.io/v1',
    projectId: '6b12205b003a632dc9f6',
    databaseId: '6b1223940018bf1d501d',
    databaseName: 'Production TablesDB',
    storageBucketId: 'socialx_media',
    browserApp: 'SocialX',
    allowedOrigins: ['https://naowfalkasmi-dot.github.io']
  });

  var DEFAULT_DECISION_FLAGS = Object.freeze({
    MATCH_REPORTS_ACCESS: 'function_only',
    ADMINS_TEAM_ID: '',
    PREFS_SYNC_MODE: 'hybrid',
    VIDEO_UPLOAD_MODE: 'direct_storage',
    SOCIAL_READ_VISIBILITY: 'users_only'
  });

  var TABLES = Object.freeze({
    PROFILES: 'profiles',
    POSTS: 'posts',
    POST_LIKES: 'post_likes',
    POST_COMMENTS: 'post_comments',
    FOLLOWS: 'follows',
    MATCH_PROFILES: 'match_profiles',
    MATCH_LIKES: 'match_likes',
    MATCH_PASSES: 'match_passes',
    MATCH_BLOCKS: 'match_blocks',
    MATCH_REPORTS: 'match_reports',
    MESSAGES: 'messages',
    STORIES: 'stories',
    USER_SETTINGS: 'user_settings',
    NOTIFICATIONS: 'notifications',
    SAVED_POSTS: 'saved_posts',
    HIDDEN_ITEMS: 'hidden_items'
  });

  var FUNCTIONS = Object.freeze({
    MANAGE_PROFILE: 'sx_manage_profile',
    MANAGE_POST: 'sx_manage_post',
    MANAGE_INTERACTION: 'sx_manage_interaction',
    CREATE_NOTIFICATION: 'sx_create_notification',
    MANAGE_STORY: 'sx_manage_story',
    CLEAN_EXPIRED_STORIES: 'sx_clean_expired_stories',
    MANAGE_MATCH_PROFILE: 'sx_manage_match_profile',
    HANDLE_MATCH_SWIPE: 'sx_handle_match_swipe',
    MANAGE_MATCH_SAFETY: 'sx_manage_match_safety',
    SUBMIT_REPORT: 'sx_submit_report',
    SEND_MESSAGE_SECURE: 'sx_send_message_secure',
    MANAGE_USER_DATA: 'sx_manage_user_data'
  });

  var STORAGE_SPEC = Object.freeze({
    bucketId: 'socialx_media',
    name: 'SocialX Media',
    enabled: true,
    fileSecurity: true,
    maximumFileSize: 30 * 1024 * 1024,
    allowedFileExtensions: ['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'mov'],
    compression: 'none',
    antivirus: true,
    encryption: true,
    transformations: true,
    stripMetadata: true,
    maxImageSizeBytes: 15 * 1024 * 1024,
    maxAvatarSizeBytes: 20 * 1024 * 1024,
    maxVideoSizeBytes: 30 * 1024 * 1024
  });

  var MATCH_RULES = Object.freeze({
    minAge: 18,
    maxAge: 100
  });

  function createBrowserAppwriteClient(appwriteSdk, customConfig) {
    if (!appwriteSdk || !appwriteSdk.Client) {
      throw new Error('Appwrite Browser SDK is required');
    }

    var Client = appwriteSdk.Client;
    var Account = appwriteSdk.Account;
    var TablesDB = appwriteSdk.TablesDB;
    var Storage = appwriteSdk.Storage;
    var Functions = appwriteSdk.Functions;
    var Realtime = appwriteSdk.Realtime;
    var Channel = appwriteSdk.Channel;
    var ID = appwriteSdk.ID;
    var Permission = appwriteSdk.Permission;
    var Role = appwriteSdk.Role;

    var cfg = Object.assign({}, APPWRITE_PUBLIC_CONFIG, customConfig || {});
    var flags = Object.assign({}, DEFAULT_DECISION_FLAGS, (customConfig && customConfig.flags) || {});

    var client = new Client()
      .setEndpoint(cfg.endpoint)
      .setProject(cfg.projectId);

    var account = new Account(client);
    var tablesDB = new TablesDB(client);
    var storage = new Storage(client);
    var functions = new Functions(client);
    var realtime = Realtime ? new Realtime(client) : null;

    async function callSecureFunction(functionId, action, payload) {
      payload = payload || {};
      var jwtString = '';
      try {
        var jwtObj = await account.createJWT();
        jwtString = jwtObj && jwtObj.jwt ? jwtObj.jwt : '';
      } catch (e) {
        throw new Error('يتطلب هذا الإجراء تسجيل الدخول أولاً');
      }

      if (!jwtString) {
        throw new Error('تعذر الحصول على جلسة JWT صالحة');
      }

      var execution = await functions.createExecution({
        functionId: functionId,
        body: JSON.stringify(Object.assign({ action: action }, payload)),
        async: false,
        headers: {
          'Content-Type': 'application/json',
          'x-appwrite-user-jwt': jwtString
        }
      });

      var parsed = null;
      try {
        parsed = execution.responseBody ? JSON.parse(execution.responseBody) : null;
      } catch (parseErr) {
        parsed = { error: execution.responseBody || 'استجابة غير صالحة من الخادم' };
      }

      if (execution.responseStatusCode >= 400 || (parsed && parsed.ok === false)) {
        throw new Error((parsed && parsed.error) || ('فشل تنفيذ العملية (' + execution.responseStatusCode + ')'));
      }
      return parsed;
    }

    function validateClientFileBeforeUpload(file, mediaKind) {
      if (!file) throw new Error('لم يتم اختيار أي ملف');
      var name = file.name || 'upload.jpg';
      var ext = String(name).split('.').pop().toLowerCase();
      if (!STORAGE_SPEC.allowedFileExtensions.includes(ext)) {
        throw new Error('صيغة الملف غير مدعومة (' + ext + '). الصيغ المسموحة: ' + STORAGE_SPEC.allowedFileExtensions.join(', '));
      }
      var maxBytes = mediaKind === 'video'
        ? STORAGE_SPEC.maxVideoSizeBytes
        : mediaKind === 'avatar'
          ? STORAGE_SPEC.maxAvatarSizeBytes
          : STORAGE_SPEC.maxImageSizeBytes;

      if (file.size <= 0 || file.size > maxBytes) {
        throw new Error('حجم الملف غير صالح أو يتجاوز الحد الأقصى (' + Math.round(maxBytes / (1024 * 1024)) + ' MB)');
      }
    }

    function buildBrowserFilePermissions(ownerId, visibility, peerId) {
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
        var readRole = flags.SOCIAL_READ_VISIBILITY === 'public_any' ? Role.any() : Role.users();
        return [
          Permission.read(readRole),
          Permission.delete(Role.user(ownerId))
        ];
      }

      throw new Error('سياسة خصوصية غير مدعومة للملف: ' + visibility);
    }

    async function uploadMediaFile(file, ownerId, options) {
      options = options || {};
      var mediaKind = options.mediaKind || 'image';
      var visibility = options.visibility || 'private';
      var peerId = options.peerId || '';

      validateClientFileBeforeUpload(file, mediaKind);
      if (!ID) throw new Error('كائن ID مطلوب لإنشاء معرف فريد للملف');

      var permissions = buildBrowserFilePermissions(ownerId, visibility, peerId);

      return storage.createFile({
        bucketId: cfg.storageBucketId,
        fileId: ID.unique(),
        file: file,
        permissions: permissions
      });
    }

    async function deleteOwnedFile(fileId) {
      if (!fileId) throw new Error('معرف الملف مطلوب للحذف');
      return storage.deleteFile({
        bucketId: cfg.storageBucketId,
        fileId: fileId
      });
    }

    function subscribeTableRows(tableId, callback) {
      if (!realtime || !Channel) {
        throw new Error('ميزة Realtime غير متوفرة في نسخة Appwrite Browser SDK المحملة');
      }
      var channel = Channel.tablesdb(cfg.databaseId).table(tableId).row();
      return realtime.subscribe(channel, callback);
    }

    async function ping() {
      var startedAt = Date.now();
      if (typeof client.ping === 'function') {
        var response = await client.ping();
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          endpoint: cfg.endpoint,
          projectId: cfg.projectId,
          databaseId: cfg.databaseId,
          storageBucketId: cfg.storageBucketId,
          response: response
        };
      }
      throw new Error('دالة client.ping() غير متوفرة');
    }

    return {
      config: cfg,
      flags: flags,
      client: client,
      account: account,
      tablesDB: tablesDB,
      storage: storage,
      functions: functions,
      realtime: realtime,
      ping: ping,
      callSecureFunction: callSecureFunction,
      buildBrowserFilePermissions: buildBrowserFilePermissions,
      uploadMediaFile: uploadMediaFile,
      deleteOwnedFile: deleteOwnedFile,
      subscribeTableRows: subscribeTableRows,
      api: {
        profile: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_PROFILE, act, p); },
        post: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_POST, act, p); },
        interaction: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_INTERACTION, act, p); },
        notification: function (act, p) { return callSecureFunction(FUNCTIONS.CREATE_NOTIFICATION, act, p); },
        story: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_STORY, act, p); },
        matchProfile: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_MATCH_PROFILE, act, p); },
        matchSwipe: function (act, p) { return callSecureFunction(FUNCTIONS.HANDLE_MATCH_SWIPE, act, p); },
        matchSafety: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_MATCH_SAFETY, act, p); },
        report: function (act, p) { return callSecureFunction(FUNCTIONS.SUBMIT_REPORT, act, p); },
        message: function (act, p) { return callSecureFunction(FUNCTIONS.SEND_MESSAGE_SECURE, act, p); },
        userData: function (act, p) { return callSecureFunction(FUNCTIONS.MANAGE_USER_DATA, act, p); }
      }
    };
  }

  function normalizeRow(tableId, row) {
    if (!row || typeof row !== 'object') return row;
    var out = Object.assign({}, row);
    if (tableId === TABLES.PROFILES) {
      out.id = row.user_id || row.$id || row.id;
    } else if (row.id === undefined && row.$id !== undefined) {
      out.id = row.$id;
    }
    if (row.created_at === undefined && row.$createdAt !== undefined) {
      out.created_at = row.$createdAt;
    }
    if (tableId === TABLES.USER_SETTINGS && typeof out.data === 'string') {
      try {
        out.data = JSON.parse(out.data);
      } catch (e) {
        // keep raw
      }
    }
    return out;
  }

  function projectColumns(row, selectSpec) {
    if (!row || !selectSpec || selectSpec.trim() === '*') return row;
    var cols = selectSpec.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (cols.length === 0 || cols.includes('*')) return row;
    var out = {};
    for (var i = 0; i < cols.length; i++) {
      var col = cols[i];
      if (col in row) out[col] = row[col];
    }
    return out;
  }

  function buildFileViewUrl(endpoint, bucketId, fileId, projectId) {
    var base = String(endpoint || '').replace(/\/+$/, '');
    return base + '/storage/buckets/' + bucketId + '/files/' + encodeURIComponent(fileId) + '/view?project=' + encodeURIComponent(projectId);
  }

  function extractFileIdFromUrlOrPath(target, bucketId) {
    if (!target || typeof target !== 'string') return '';
    var escapedBucket = bucketId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var m = target.match(new RegExp('/storage/buckets/' + escapedBucket + '/files/([^/?#]+)'));
    if (m) return decodeURIComponent(m[1]);
    if (!target.includes('/') && !target.includes('://')) return target;
    return '';
  }

  function splitTopLevelCommas(str) {
    var parts = [];
    var depth = 0;
    var start = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    var tail = str.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function parseSinglePredicate(token) {
    var m = String(token || '').trim().match(/^([a-zA-Z0-9_]+)\.(eq|neq|gt|gte|lt|lte)\.(.+)$/);
    if (!m) return null;
    var val = m[3];
    if (val === 'true') val = true;
    else if (val === 'false') val = false;
    else if (val === 'null') val = null;
    return { col: m[1], op: m[2], val: val };
  }

  function parseOrClauseBranches(expr) {
    var branches = splitTopLevelCommas(String(expr || '').trim());
    return branches.map(function (branch) {
      if (branch.startsWith('and(') && branch.endsWith(')')) {
        var inner = branch.slice(4, -1);
        return splitTopLevelCommas(inner).map(parseSinglePredicate).filter(Boolean);
      }
      var single = parseSinglePredicate(branch);
      return single ? [single] : [];
    }).filter(function (b) { return b.length > 0; });
  }

  function matchesPredicates(row, preds) {
    return preds.every(function (p) {
      var rv = row[p.col];
      if (p.op === 'eq') return rv === p.val;
      if (p.op === 'neq') return rv !== p.val;
      if (p.op === 'gt') return rv > p.val;
      if (p.op === 'gte') return rv >= p.val;
      if (p.op === 'lt') return rv < p.val;
      if (p.op === 'lte') return rv <= p.val;
      return true;
    });
  }

  function wrapUploadBlobAsFile(fileOrBlob, path, contentType) {
    var fileName = String(path || 'upload.jpg').split('/').pop() || 'upload.jpg';
    var type = contentType || (fileOrBlob && fileOrBlob.type) || 'application/octet-stream';
    if (fileOrBlob && typeof fileOrBlob.name === 'string' && fileOrBlob.name.includes('.')) {
      return fileOrBlob;
    }
    if (typeof File !== 'undefined' && typeof Blob !== 'undefined' && fileOrBlob instanceof Blob) {
      return new File([fileOrBlob], fileName, { type: type });
    }
    if (fileOrBlob && typeof fileOrBlob === 'object') {
      return Object.assign(Object.create(Object.getPrototypeOf(fileOrBlob)), fileOrBlob, {
        name: fileName,
        type: type
      });
    }
    return fileOrBlob;
  }

  function createAppwriteSupabaseBridge(options) {
    options = options || {};
    var appwriteSdk = options.appwriteSdk || (typeof root !== 'undefined' ? root.Appwrite : null);
    var cfg = Object.assign({}, APPWRITE_PUBLIC_CONFIG, options.customConfig || {});
    var browserClient = options.browserClient || createBrowserAppwriteClient(appwriteSdk, cfg);
    var client = browserClient.client;
    var account = browserClient.account;
    var tablesDB = browserClient.tablesDB;
    var storage = browserClient.storage;
    var realtime = browserClient.realtime;
    var api = browserClient.api;
    var uploadMediaFile = browserClient.uploadMediaFile;
    var deleteOwnedFile = browserClient.deleteOwnedFile;
    var subscribeTableRows = browserClient.subscribeTableRows;
    var Query = appwriteSdk ? appwriteSdk.Query : null;

    var authService = options.authService || null;
    if (!authService) {
      var AuthFactory = options.AuthV1 || (typeof root !== 'undefined' ? root.SocialXAuthV1 : null);
      if (!AuthFactory || typeof AuthFactory.createAppwriteAuthService !== 'function') {
        throw new Error('SocialXAuthV1 is required to create the Appwrite auth adapter');
      }
      authService = AuthFactory.createAppwriteAuthService(
        { client: client, account: account, ID: appwriteSdk ? appwriteSdk.ID : null },
        cfg
      );
    }

    var uploadedUrlByPath = new Map();
    var mutualMatchCache = new Map();
    var matchedProfileCache = new Map();
    var matchMediaCache = new Map();
    var activeChannels = new Set();
    var MATCH_MEDIA_TTL_MS = (options && typeof options.matchMediaTtlMs === 'number' && options.matchMediaTtlMs > 0)
      ? options.matchMediaTtlMs
      : (5 * 60 * 1000);
    var MAX_MATCH_MEDIA_CACHE = (options && typeof options.maxMatchMediaCache === 'number' && options.maxMatchMediaCache > 0)
      ? options.maxMatchMediaCache
      : 60;

    function revokeSingleMediaEntry(entry) {
      if (entry && entry.isObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(entry.url); } catch (e) { /* ignore */ }
      }
    }

    function revokeMatchMediaCache() {
      matchMediaCache.forEach(function (entry) {
        revokeSingleMediaEntry(entry);
      });
      matchMediaCache.clear();
    }

    function invalidateMatchMediaForUser(targetUserId) {
      var uid = String(targetUserId || '').trim();
      if (!uid) return;
      var prefix = uid + ':';
      var keys = Array.from(matchMediaCache.keys());
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.indexOf(prefix) === 0) {
          revokeSingleMediaEntry(matchMediaCache.get(k));
          matchMediaCache.delete(k);
        }
      }
    }

    if (typeof root !== 'undefined' && root && typeof root.addEventListener === 'function') {
      try {
        root.addEventListener('pagehide', revokeMatchMediaCache);
      } catch (e) {
        // ignore non-DOM event environments
      }
    }

    async function requireCurrentUserId() {
      var cur = typeof authService.getCurrentUser === 'function' ? authService.getCurrentUser() : null;
      if (cur && cur.id) return cur.id;
      var res = await authService.auth.getUser();
      var uid = (res && res.data && res.data.user && res.data.user.id) || null;
      if (!uid) throw new Error('يتطلب هذا الإجراء تسجيل الدخول أولاً');
      return uid;
    }

    function mapColumnName(tableId, col) {
      if (col === 'id') {
        return tableId === TABLES.PROFILES ? 'user_id' : '$id';
      }
      return col;
    }

    function buildAppwriteQueries(tableId, state) {
      if (!Query) return [];
      var queries = [];
      for (var i = 0; i < state.filters.length; i++) {
        var f = state.filters[i];
        var col = mapColumnName(tableId, f.col);
        if (f.op === 'eq') {
          queries.push(Query.equal(col, f.val));
        } else if (f.op === 'neq') {
          if (typeof Query.notEqual === 'function') queries.push(Query.notEqual(col, f.val));
        } else if (f.op === 'gt') {
          queries.push(Query.greaterThan(col, f.val));
        } else if (f.op === 'gte') {
          if (typeof Query.greaterThanEqual === 'function') queries.push(Query.greaterThanEqual(col, f.val));
        } else if (f.op === 'lt') {
          if (typeof Query.lessThan === 'function') queries.push(Query.lessThan(col, f.val));
        } else if (f.op === 'lte') {
          if (typeof Query.lessThanEqual === 'function') queries.push(Query.lessThanEqual(col, f.val));
        } else if (f.op === 'in') {
          if (Array.isArray(f.val) && f.val.length > 0) {
            queries.push(Query.equal(col, f.val));
          }
        } else if (f.op === 'not_is_null') {
          if (typeof Query.isNotNull === 'function') queries.push(Query.isNotNull(col));
          if (typeof Query.notEqual === 'function') queries.push(Query.notEqual(col, ''));
        }
      }
      for (var j = 0; j < state.orders.length; j++) {
        var ord = state.orders[j];
        var oCol = mapColumnName(tableId, ord.col);
        if (ord.ascending) {
          if (typeof Query.orderAsc === 'function') queries.push(Query.orderAsc(oCol));
        } else if (typeof Query.orderDesc === 'function') {
          queries.push(Query.orderDesc(oCol));
        }
      }
      if (state.limitValue !== null && typeof Query.limit === 'function') {
        queries.push(Query.limit(state.limitValue));
      }
      return queries;
    }

    function applyClientFiltersAndSort(tableId, rows, state) {
      var out = rows.map(function (r) { return normalizeRow(tableId, r); });
      for (var i = 0; i < state.filters.length; i++) {
        var f = state.filters[i];
        if (f.op === 'eq') out = out.filter(function (r) { return r[f.col] === f.val; });
        else if (f.op === 'neq') out = out.filter(function (r) { return r[f.col] !== f.val; });
        else if (f.op === 'gt') out = out.filter(function (r) { return r[f.col] > f.val; });
        else if (f.op === 'gte') out = out.filter(function (r) { return r[f.col] >= f.val; });
        else if (f.op === 'lt') out = out.filter(function (r) { return r[f.col] < f.val; });
        else if (f.op === 'lte') out = out.filter(function (r) { return r[f.col] <= f.val; });
        else if (f.op === 'in') {
          var set = new Set(Array.isArray(f.val) ? f.val : []);
          out = out.filter(function (r) { return set.has(r[f.col]); });
        } else if (f.op === 'not_is_null') {
          out = out.filter(function (r) { return r[f.col] !== null && r[f.col] !== undefined && r[f.col] !== ''; });
        }
      }
      if (state.orExpr) {
        var branches = parseOrClauseBranches(state.orExpr);
        if (branches.length > 0) {
          out = out.filter(function (r) {
            return branches.some(function (b) { return matchesPredicates(r, b); });
          });
        }
      }
      for (var k = state.orders.length - 1; k >= 0; k--) {
        var ord = state.orders[k];
        out.sort(function (a, b) {
          if (a[ord.col] === b[ord.col]) return 0;
          if (ord.ascending) return a[ord.col] > b[ord.col] ? 1 : -1;
          return a[ord.col] < b[ord.col] ? 1 : -1;
        });
      }
      if (state.limitValue !== null) {
        out = out.slice(0, state.limitValue);
      }
      return out;
    }

    function finalizeSelectResponse(tableId, rawRows, state, totalHint) {
      var filtered = applyClientFiltersAndSort(tableId, rawRows || [], state);
      var totalCount = totalHint !== undefined && totalHint !== null ? totalHint : filtered.length;
      if (state.headOnly) {
        return { data: null, count: totalCount, error: null };
      }
      var projected = filtered.map(function (r) { return projectColumns(r, state.selectColumns); });
      if (state.expectSingle) {
        if (projected.length === 0) {
          return { data: null, count: totalCount, error: { code: 404, message: 'السجل غير موجود' } };
        }
        return { data: projected[0], count: totalCount, error: null };
      }
      if (state.expectMaybeSingle) {
        return { data: projected[0] || null, count: totalCount, error: null };
      }
      return { data: projected, count: totalCount, error: null };
    }

    async function executeSelect(tableId, state) {
      var findEq = function (col) {
        var found = state.filters.find(function (f) { return f.col === col && f.op === 'eq'; });
        return found ? found.val : undefined;
      };

      if (tableId === TABLES.USER_SETTINGS) {
        var sRes = await api.userData('getSettings', {});
        var meUid = await requireCurrentUserId();
        var sRow = sRes && sRes.settings ? [{ user_id: meUid, data: sRes.settings }] : [];
        return finalizeSelectResponse(tableId, sRow, state, sRow.length);
      }

      if (tableId === TABLES.MATCH_PROFILES) {
        var eqUser = findEq('user_id');
        var me = await requireCurrentUserId();
        if (eqUser && eqUser === me) {
          var myRes = await api.matchProfile('getMyProfile', {});
          var myRows = myRes && myRes.matchProfile ? [myRes.matchProfile] : [];
          return finalizeSelectResponse(tableId, myRows, state, myRows.length);
        }
        if (state.filters.some(function (f) { return f.col === 'visible' && f.op === 'eq' && f.val === true; })
          || state.filters.some(function (f) { return f.col === 'user_id' && f.op === 'neq'; })) {
          var dRes = await api.matchProfile('discover', {});
          return finalizeSelectResponse(tableId, (dRes && dRes.candidates) || [], state);
        }
        var inbRes = await api.matchProfile('getMatchInbox', {});
        var profs = ((inbRes && inbRes.matches) || []).map(function (m) { return m.profile; }).filter(Boolean);
        profs.forEach(function (p) { matchedProfileCache.set(p.user_id, p); });
        return finalizeSelectResponse(tableId, profs, state);
      }

      if (tableId === TABLES.MATCH_LIKES) {
        var toUserEq = findEq('to_user');
        var fromUserEq = findEq('from_user');
        var curMe = await requireCurrentUserId();
        if (fromUserEq && toUserEq && toUserEq === curMe && fromUserEq !== curMe) {
          if (mutualMatchCache.has(fromUserEq)) {
            var isMatched = mutualMatchCache.get(fromUserEq);
            return finalizeSelectResponse(
              tableId,
              isMatched ? [{ from_user: fromUserEq, to_user: curMe }] : [],
              state
            );
          }
          var inbCheck = await api.matchProfile('getMatchInbox', {});
          var foundPeer = ((inbCheck && inbCheck.matches) || []).some(function (m) { return m && m.profile && m.profile.user_id === fromUserEq; });
          return finalizeSelectResponse(
            tableId,
            foundPeer ? [{ from_user: fromUserEq, to_user: curMe }] : [],
            state
          );
        }
        if (toUserEq && toUserEq === curMe && !fromUserEq) {
          var inboxList = await api.matchProfile('getMatchInbox', {});
          var incRows = ((inboxList && inboxList.matches) || []).map(function (m) {
            if (m && m.profile) matchedProfileCache.set(m.profile.user_id, m.profile);
            return { from_user: m.profile.user_id, to_user: curMe };
          });
          return finalizeSelectResponse(tableId, incRows, state);
        }
      }

      if (tableId === TABLES.MATCH_BLOCKS) {
        var blkRes = await api.matchSafety('listMyBlocks', {});
        return finalizeSelectResponse(tableId, (blkRes && blkRes.blocks) || [], state);
      }

      if (tableId === TABLES.STORIES && !findEq('id')) {
        var activeStoriesRes = await api.story('listActive', {});
        return finalizeSelectResponse(tableId, (activeStoriesRes && activeStoriesRes.stories) || [], state);
      }

      if (tableId === TABLES.SAVED_POSTS) {
        var spRes = await api.userData('listSavedPosts', {});
        return finalizeSelectResponse(tableId, (spRes && spRes.savedPosts) || [], state);
      }

      if (tableId === TABLES.HIDDEN_ITEMS) {
        var hiRes = await api.userData('listHiddenItems', {});
        return finalizeSelectResponse(tableId, (hiRes && hiRes.hiddenItems) || [], state);
      }

      if (tableId === TABLES.MESSAGES && state.orExpr) {
        var curUser = await requireCurrentUserId();
        var branches = parseOrClauseBranches(state.orExpr);
        var branchQueries = [];
        for (var b = 0; b < branches.length; b++) {
          var preds = branches[b];
          var qs = preds
            .filter(function (p) { return p.op === 'eq' && Query; })
            .map(function (p) { return Query.equal(mapColumnName(tableId, p.col), p.val); });
          if (Query) qs.push(Query.limit(state.limitValue || 200));
          branchQueries.push(
            tablesDB.listRows({
              databaseId: cfg.databaseId,
              tableId: tableId,
              queries: qs
            })
          );
        }
        var results = await Promise.all(branchQueries);
        var byId = new Map();
        for (var rIdx = 0; rIdx < results.length; rIdx++) {
          var resBatch = results[rIdx];
          var batchRows = (resBatch && resBatch.rows) || [];
          for (var rowIdx = 0; rowIdx < batchRows.length; rowIdx++) {
            var rItem = batchRows[rowIdx];
            if (rItem.sender_id === curUser || rItem.receiver_id === curUser) {
              byId.set(rItem.$id || rItem.id, rItem);
            }
          }
        }
        return finalizeSelectResponse(tableId, Array.from(byId.values()), state);
      }

      var emptyIn = state.filters.find(function (f) { return f.op === 'in' && (!Array.isArray(f.val) || f.val.length === 0); });
      if (emptyIn) {
        return finalizeSelectResponse(tableId, [], state, 0);
      }

      var queries = buildAppwriteQueries(tableId, state);
      var res = await tablesDB.listRows({
        databaseId: cfg.databaseId,
        tableId: tableId,
        queries: queries
      });
      var rows = (res && res.rows) || [];
      var totalHint = state.headOnly && typeof (res && res.total) === 'number' ? res.total : null;
      return finalizeSelectResponse(tableId, rows, state, totalHint);
    }

    async function executeMutation(tableId, state) {
      var findEq = function (col) {
        var found = state.filters.find(function (f) { return f.col === col && f.op === 'eq'; });
        return found ? found.val : undefined;
      };
      var findIn = function (col) {
        var found = state.filters.find(function (f) { return f.col === col && f.op === 'in'; });
        return found ? found.val : undefined;
      };
      var payload = state.payload || {};

      if (tableId === TABLES.PROFILES) {
        if (state.op === 'insert' || state.op === 'update' || state.op === 'upsert') {
          if ('avatar_url' in payload && (payload.avatar_url === null || payload.avatar_url === '')) {
            var remRes = await api.profile('removeAvatar', {});
            var remRow = normalizeRow(tableId, remRes && remRes.profile);
            return { data: state.selectColumns ? (state.expectSingle ? projectColumns(remRow, state.selectColumns) : [projectColumns(remRow, state.selectColumns)]) : null, error: null };
          }
          var actPayload = {};
          if (payload.username !== undefined) actPayload.username = payload.username;
          if (payload.bio !== undefined) actPayload.bio = payload.bio !== null ? payload.bio : '';
          if (payload.avatar_url !== undefined) actPayload.avatar_url = payload.avatar_url;
          var upRes = await api.profile('upsert', actPayload);
          var upRow = normalizeRow(tableId, upRes && upRes.profile);
          return { data: state.selectColumns ? (state.expectSingle ? projectColumns(upRow, state.selectColumns) : [projectColumns(upRow, state.selectColumns)]) : null, error: null };
        }
      }

      if (tableId === TABLES.POSTS) {
        if (state.op === 'insert') {
          var postRes = await api.post('create', {
            content: payload.content || '',
            image_url: payload.image_url || '',
            video_url: payload.video_url || ''
          });
          var postRow = normalizeRow(tableId, postRes && postRes.post);
          return { data: state.expectSingle ? postRow : [postRow], error: null };
        }
        if (state.op === 'update') {
          var postId = findEq('id');
          var editRes = await api.post('update', {
            post_id: postId,
            content: payload.content || ''
          });
          var editRow = normalizeRow(tableId, editRes && editRes.post);
          return { data: state.expectSingle ? editRow : [editRow], error: null };
        }
        if (state.op === 'delete') {
          var delId = findEq('id');
          if (delId) {
            await api.post('delete', { post_id: delId });
            return { data: null, error: null };
          }
          if (findEq('user_id')) {
            await api.post('deleteAllMyPosts', {});
            return { data: null, error: null };
          }
        }
      }

      if (tableId === TABLES.POST_LIKES) {
        if (state.op === 'insert') {
          var likeRes = await api.interaction('likePost', { post_id: payload.post_id });
          return { data: likeRes && likeRes.like ? [normalizeRow(tableId, likeRes.like)] : null, error: null };
        }
        if (state.op === 'delete') {
          await api.interaction('unlikePost', { post_id: findEq('post_id') });
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.POST_COMMENTS) {
        if (state.op === 'insert') {
          var cmtRes = await api.interaction('addComment', {
            post_id: payload.post_id,
            body: payload.body,
            parent_comment_id: payload.parent_comment_id || undefined
          });
          var cmtRow = projectColumns(normalizeRow(tableId, cmtRes && cmtRes.comment), state.selectColumns);
          return { data: state.expectSingle ? cmtRow : [cmtRow], error: null };
        }
        if (state.op === 'update') {
          var cEditRes = await api.interaction('editComment', {
            comment_id: findEq('id'),
            body: payload.body
          });
          return { data: cEditRes && cEditRes.comment ? [normalizeRow(tableId, cEditRes.comment)] : null, error: null };
        }
        if (state.op === 'delete') {
          await api.interaction('deleteComment', { comment_id: findEq('id') });
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.FOLLOWS) {
        if (state.op === 'insert') {
          var fRes = await api.interaction('follow', { following_id: payload.following_id });
          return { data: fRes && fRes.follow ? [normalizeRow(tableId, fRes.follow)] : null, error: null };
        }
        if (state.op === 'delete') {
          await api.interaction('unfollow', { following_id: findEq('following_id') });
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.STORIES) {
        if (state.op === 'insert') {
          var stRes = await api.story('create', {
            media_url: payload.media_url,
            kind: payload.kind,
            caption: payload.caption || ''
          });
          return { data: stRes && stRes.story ? [normalizeRow(tableId, stRes.story)] : null, error: null };
        }
        if (state.op === 'delete') {
          await api.story('delete', { story_id: findEq('id') });
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.MATCH_PROFILES) {
        if (state.op === 'upsert' || state.op === 'insert') {
          var mpRes = await api.matchProfile('upsert', {
            display_name: payload.display_name,
            age: payload.age,
            city: payload.city || '',
            bio: payload.bio || '',
            interests: payload.interests || [],
            photo_url: payload.photo_url || '',
            visible: payload.visible !== undefined ? Boolean(payload.visible) : true
          });
          if (mpRes && mpRes.matchProfile && mpRes.matchProfile.user_id) {
            invalidateMatchMediaForUser(mpRes.matchProfile.user_id);
          }
          return { data: mpRes && mpRes.matchProfile ? [normalizeRow(tableId, mpRes.matchProfile)] : null, error: null };
        }
        if (state.op === 'update') {
          var curProfileRes = await api.matchProfile('getMyProfile', {});
          var curP = curProfileRes && curProfileRes.matchProfile;
          if (!curP) throw new Error('يجب إنشاء ملف التعارف الخاص بك أولاً');
          var merged = {
            display_name: payload.display_name !== undefined ? payload.display_name : curP.display_name,
            age: payload.age !== undefined ? payload.age : curP.age,
            city: payload.city !== undefined ? payload.city : (curP.city || ''),
            bio: payload.bio !== undefined ? payload.bio : (curP.bio || ''),
            interests: payload.interests !== undefined ? payload.interests : (curP.interests || []),
            photo_url: payload.photo_url !== undefined ? payload.photo_url : (curP.photo_url || ''),
            visible: payload.visible !== undefined ? Boolean(payload.visible) : Boolean(curP.visible)
          };
          var upMpRes = await api.matchProfile('upsert', merged);
          if (upMpRes && upMpRes.matchProfile && upMpRes.matchProfile.user_id) {
            invalidateMatchMediaForUser(upMpRes.matchProfile.user_id);
          }
          return { data: upMpRes && upMpRes.matchProfile ? [normalizeRow(tableId, upMpRes.matchProfile)] : null, error: null };
        }
      }

      if (tableId === TABLES.MATCH_LIKES) {
        if (state.op === 'insert') {
          var swipeRes = await api.matchSwipe('like', { to_user: payload.to_user });
          mutualMatchCache.set(payload.to_user, Boolean(swipeRes && swipeRes.matched));
          return { data: swipeRes && swipeRes.like ? [normalizeRow(tableId, swipeRes.like)] : null, error: null };
        }
        if (state.op === 'delete') {
          var toUser = findEq('to_user');
          await api.matchSwipe('unlike', { to_user: toUser });
          if (toUser) mutualMatchCache.delete(toUser);
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.MATCH_PASSES) {
        if (state.op === 'insert') {
          var passRes = await api.matchSwipe('pass', { to_user: payload.to_user });
          return { data: passRes && passRes.pass ? [normalizeRow(tableId, passRes.pass)] : null, error: null };
        }
        if (state.op === 'delete') {
          await api.matchSafety('resetPasses', {});
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.MATCH_BLOCKS) {
        if (state.op === 'insert') {
          var bRes = await api.matchSafety('block', { blocked: payload.blocked });
          mutualMatchCache.delete(payload.blocked);
          matchedProfileCache.delete(payload.blocked);
          invalidateMatchMediaForUser(payload.blocked);
          return { data: bRes && bRes.block ? [normalizeRow(tableId, bRes.block)] : null, error: null };
        }
        if (state.op === 'delete') {
          var unblockedId = findEq('blocked');
          await api.matchSafety('unblock', { blocked: unblockedId });
          if (unblockedId) invalidateMatchMediaForUser(unblockedId);
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.MATCH_REPORTS && state.op === 'insert') {
        var repRes = await api.report('create', {
          reported: payload.reported,
          reason: payload.reason
        });
        return { data: repRes ? [repRes] : null, error: null };
      }

      if (tableId === TABLES.MESSAGES && state.op === 'insert') {
        var msgRes = await api.message('send', {
          receiver_id: payload.receiver_id,
          message: payload.message
        });
        return { data: msgRes && msgRes.message ? [normalizeRow(tableId, msgRes.message)] : null, error: null };
      }

      if (tableId === TABLES.USER_SETTINGS && (state.op === 'upsert' || state.op === 'insert' || state.op === 'update')) {
        var settingsData = payload.data && typeof payload.data === 'object' ? payload.data : payload;
        var sSaveRes = await api.userData('saveSettings', { settings: settingsData });
        return { data: sSaveRes && sSaveRes.settings ? [normalizeRow(tableId, sSaveRes.settings)] : null, error: null };
      }

      if (tableId === TABLES.NOTIFICATIONS && state.op === 'update') {
        var notifIds = findIn('id') || (findEq('id') ? [findEq('id')] : []);
        if (notifIds.length > 0) {
          await api.notification('markRead', { notification_ids: notifIds });
        }
        return { data: null, error: null };
      }

      if (tableId === TABLES.SAVED_POSTS) {
        var spUid = await requireCurrentUserId();
        var spFilterUid = findEq('user_id');
        if ((spFilterUid && spFilterUid !== spUid) || (payload.user_id && payload.user_id !== spUid)) {
          throw new Error('غير مسموح بالوصول إلى محفوظات مستخدم آخر');
        }
        if (state.op === 'insert' || state.op === 'upsert') {
          var insPostId = String(payload.post_id || '').trim();
          if (!insPostId) throw new Error('معرف المنشور post_id مطلوب للحفظ');
          var existingSavedRes = await api.userData('listSavedPosts', {});
          var alreadySaved = ((existingSavedRes && existingSavedRes.savedPosts) || []).find(function (r) {
            return r.post_id === insPostId;
          });
          if (alreadySaved) {
            return { data: [normalizeRow(tableId, alreadySaved)], error: null };
          }
          var saveRes = await api.userData('toggleSavePost', { post_id: insPostId });
          return { data: saveRes && saveRes.row ? [normalizeRow(tableId, saveRes.row)] : null, error: null };
        }
        if (state.op === 'update') {
          var updSavedRes = await api.userData('listSavedPosts', {});
          var updSavedRows = (updSavedRes && updSavedRes.savedPosts) || [];
          var matchPostId = findEq('post_id');
          var matchRowId = findEq('id');
          var existingSaved = updSavedRows.find(function (r) {
            if (matchRowId && (r.$id || r.id) === matchRowId) return true;
            if (matchPostId && r.post_id === matchPostId) return true;
            return false;
          });
          if (!existingSaved) {
            return { data: null, error: { code: 404, message: 'العنصر المحفوظ غير موجود' } };
          }
          var nextPostId = payload.post_id ? String(payload.post_id).trim() : existingSaved.post_id;
          if (!nextPostId) throw new Error('معرف المنشور post_id غير صالح');
          if (nextPostId !== existingSaved.post_id) {
            var alreadyTarget = updSavedRows.find(function (r) { return r.post_id === nextPostId; });
            var finalSavedRow = alreadyTarget;
            if (!alreadyTarget) {
              var addNextRes = await api.userData('toggleSavePost', { post_id: nextPostId });
              finalSavedRow = addNextRes && addNextRes.row ? addNextRes.row : null;
            }
            await api.userData('toggleSavePost', { post_id: existingSaved.post_id });
            return { data: finalSavedRow ? [normalizeRow(tableId, finalSavedRow)] : null, error: null };
          }
          return { data: [normalizeRow(tableId, existingSaved)], error: null };
        }
        if (state.op === 'delete') {
          var delPostId = findEq('post_id');
          var curSavedRes = await api.userData('listSavedPosts', {});
          var curSavedRows = (curSavedRes && curSavedRes.savedPosts) || [];
          if (!delPostId && findEq('id')) {
            var matchedById = curSavedRows.find(function (r) { return (r.$id || r.id) === findEq('id'); });
            if (matchedById) delPostId = matchedById.post_id;
          }
          if (delPostId && curSavedRows.some(function (r) { return r.post_id === delPostId; })) {
            await api.userData('toggleSavePost', { post_id: delPostId });
          }
          return { data: null, error: null };
        }
      }

      if (tableId === TABLES.HIDDEN_ITEMS) {
        var hiUid = await requireCurrentUserId();
        var hiFilterUid = findEq('user_id');
        if ((hiFilterUid && hiFilterUid !== hiUid) || (payload.user_id && payload.user_id !== hiUid)) {
          throw new Error('غير مسموح بالوصول إلى مخفيات مستخدم آخر');
        }
        if (state.op === 'insert' || state.op === 'upsert') {
          var hideRes = await api.userData('hideItem', {
            target_id: payload.target_id,
            target_type: payload.target_type || 'post'
          });
          return { data: hideRes && hideRes.row ? [normalizeRow(tableId, hideRes.row)] : null, error: null };
        }
        if (state.op === 'update') {
          var updHiddenRes = await api.userData('listHiddenItems', {});
          var updHiddenRows = (updHiddenRes && updHiddenRes.hiddenItems) || [];
          var hMatchId = findEq('id');
          var hMatchTargetId = findEq('target_id');
          var hMatchTargetType = findEq('target_type');
          var existingHidden = updHiddenRows.find(function (r) {
            if (hMatchId && (r.$id || r.id) === hMatchId) return true;
            if (hMatchTargetId && r.target_id === hMatchTargetId && (!hMatchTargetType || r.target_type === hMatchTargetType)) return true;
            return false;
          });
          if (!existingHidden) {
            return { data: null, error: { code: 404, message: 'العنصر المخفي غير موجود' } };
          }
          var nextTargetId = payload.target_id ? String(payload.target_id).trim() : existingHidden.target_id;
          var nextTargetType = payload.target_type ? String(payload.target_type).trim() : existingHidden.target_type;
          if (!nextTargetId) throw new Error('معرف العنصر target_id غير صالح');
          if (nextTargetType !== 'post' && nextTargetType !== 'comment') {
            throw new Error('نوع العنصر target_type يجب أن يكون post أو comment');
          }
          if (nextTargetId !== existingHidden.target_id || nextTargetType !== existingHidden.target_type) {
            var nextHideRes = await api.userData('hideItem', {
              target_id: nextTargetId,
              target_type: nextTargetType
            });
            await api.userData('unhideItem', {
              target_id: existingHidden.target_id,
              target_type: existingHidden.target_type
            });
            return { data: nextHideRes && nextHideRes.row ? [normalizeRow(tableId, nextHideRes.row)] : null, error: null };
          }
          return { data: [normalizeRow(tableId, existingHidden)], error: null };
        }
        if (state.op === 'delete') {
          var targetId = findEq('target_id');
          var targetType = findEq('target_type');
          if ((!targetId || !targetType) && findEq('id')) {
            var curHiddenRes = await api.userData('listHiddenItems', {});
            var foundHidden = ((curHiddenRes && curHiddenRes.hiddenItems) || []).find(function (r) {
              return (r.$id || r.id) === findEq('id');
            });
            if (foundHidden) {
              targetId = foundHidden.target_id;
              targetType = foundHidden.target_type;
            }
          }
          if (targetId && targetType) {
            await api.userData('unhideItem', { target_id: targetId, target_type: targetType });
          }
          return { data: null, error: null };
        }
      }

      throw new Error('عملية غير مدعومة على الجدول ' + tableId + ': ' + state.op);
    }

    function createQueryBuilder(tableId) {
      var state = {
        op: null,
        payload: null,
        selectColumns: null,
        headOnly: false,
        countMode: null,
        filters: [],
        orExpr: null,
        orders: [],
        limitValue: null,
        expectSingle: false,
        expectMaybeSingle: false
      };

      var execPromise = null;
      function run() {
        if (!execPromise) {
          execPromise = (async function () {
            try {
              if (!state.op || state.op === 'select') {
                return await executeSelect(tableId, state);
              }
              return await executeMutation(tableId, state);
            } catch (err) {
              return {
                data: null,
                count: 0,
                error: {
                  code: Number(err && (err.code || err.statusCode || err.status) || 0),
                  message: err && err.message ? err.message : String(err)
                }
              };
            }
          })();
        }
        return execPromise;
      }

      var builder = {
        select: function (cols, opts) {
          if (!state.op) state.op = 'select';
          state.selectColumns = cols !== undefined ? cols : '*';
          if (opts && opts.head) state.headOnly = true;
          if (opts && opts.count) state.countMode = opts.count;
          return builder;
        },
        insert: function (p) {
          state.op = 'insert';
          state.payload = p;
          return builder;
        },
        update: function (p) {
          state.op = 'update';
          state.payload = p;
          return builder;
        },
        upsert: function (p) {
          state.op = 'upsert';
          state.payload = p;
          return builder;
        },
        delete: function () {
          state.op = 'delete';
          return builder;
        },
        eq: function (col, val) {
          state.filters.push({ op: 'eq', col: col, val: val });
          return builder;
        },
        neq: function (col, val) {
          state.filters.push({ op: 'neq', col: col, val: val });
          return builder;
        },
        gt: function (col, val) {
          state.filters.push({ op: 'gt', col: col, val: val });
          return builder;
        },
        gte: function (col, val) {
          state.filters.push({ op: 'gte', col: col, val: val });
          return builder;
        },
        lt: function (col, val) {
          state.filters.push({ op: 'lt', col: col, val: val });
          return builder;
        },
        lte: function (col, val) {
          state.filters.push({ op: 'lte', col: col, val: val });
          return builder;
        },
        in: function (col, vals) {
          state.filters.push({ op: 'in', col: col, val: vals });
          return builder;
        },
        not: function (col, op, val) {
          if (op === 'is' && val === null) {
            state.filters.push({ op: 'not_is_null', col: col });
          }
          return builder;
        },
        or: function (expr) {
          state.orExpr = expr;
          return builder;
        },
        order: function (col, opts) {
          opts = opts || {};
          state.orders.push({ col: col, ascending: opts.ascending !== false });
          return builder;
        },
        limit: function (n) {
          state.limitValue = Number(n);
          return builder;
        },
        single: function () {
          state.expectSingle = true;
          return run();
        },
        maybeSingle: function () {
          state.expectMaybeSingle = true;
          return run();
        },
        then: function (onFulfilled, onRejected) {
          return run().then(onFulfilled, onRejected);
        },
        catch: function (onRejected) {
          return run().catch(onRejected);
        }
      };

      return builder;
    }

    function storageBucket(bucketAlias) {
      var mediaKind = bucketAlias === 'post-videos'
        ? 'video'
        : bucketAlias === 'avatars'
          ? 'avatar'
          : 'image';

      async function verifyOwnership(targetUrlOrPath) {
        try {
          var ownerId = await requireCurrentUserId();
          var raw = String(targetUrlOrPath || '').trim();
          if (!raw) {
            return { data: { owned: false }, error: { message: 'رابط الملف فارغ أو غير صالح' } };
          }
          var key = bucketAlias + '/' + raw;
          var mapped = uploadedUrlByPath.get(key) || raw;
          if (mapped.includes('://')) {
            if (!/^https:\/\/\S+$/i.test(mapped)) {
              return { data: { owned: false }, error: { message: 'رابط الملف يجب أن يبدأ بـ https://' } };
            }
            var expectedOrigin = new URL(cfg.endpoint).origin;
            var targetUrl = new URL(mapped);
            if (targetUrl.origin !== expectedOrigin) {
              return { data: { owned: false }, error: { message: 'رابط الملف ينتمي إلى خادم خارجي غير معتمد' } };
            }
            var projectParam = targetUrl.searchParams.get('project');
            if (projectParam && projectParam !== cfg.projectId) {
              return { data: { owned: false }, error: { message: 'رابط الملف ينتمي إلى مشروع Appwrite آخر' } };
            }
          }
          var fileId = extractFileIdFromUrlOrPath(mapped, cfg.storageBucketId);
          if (!fileId) {
            return { data: { owned: false }, error: { message: 'رابط الملف لا ينتمي إلى bucket ' + cfg.storageBucketId + ' الصحيح' } };
          }
          if (storage && typeof storage.getFile === 'function') {
            var file = await storage.getFile({ bucketId: cfg.storageBucketId, fileId: fileId });
            var perms = (file && file.$permissions) || [];
            if (!perms.includes('delete("user:' + ownerId + '")')) {
              return { data: { owned: false, fileId: fileId }, error: { message: 'غير مسموح لك باستخدام أو حذف ملف مملوك لمستخدم آخر' } };
            }
            return { data: { owned: true, fileId: fileId, file: file }, error: null };
          }
          return { data: { owned: true, fileId: fileId }, error: null };
        } catch (err) {
          return {
            data: { owned: false },
            error: { message: err && err.message ? err.message : String(err) }
          };
        }
      }

      return {
        upload: async function (path, fileOrBlob, opts) {
          opts = opts || {};
          try {
            var ownerId = await requireCurrentUserId();
            var wrappedFile = wrapUploadBlobAsFile(fileOrBlob, path, opts.contentType);
            var defaultVisibility = bucketAlias === 'socialx_media' ? 'match_media' : 'social';
            var created = await uploadMediaFile(wrappedFile, ownerId, {
              mediaKind: mediaKind,
              visibility: opts.visibility || defaultVisibility
            });
            var fileId = created && (created.$id || created.id);
            if (!fileId) {
              throw new Error('لم يُرجع Appwrite Storage معرفاً للملف المرفوع');
            }
            var viewUrl = buildFileViewUrl(cfg.endpoint, cfg.storageBucketId, fileId, cfg.projectId);
            uploadedUrlByPath.set(bucketAlias + '/' + path, viewUrl);
            return { data: { path: path, id: fileId, fullPath: viewUrl }, error: null };
          } catch (err) {
            return {
              data: null,
              error: { message: err && err.message ? err.message : String(err) }
            };
          }
        },

        getPublicUrl: function (path) {
          var key = bucketAlias + '/' + path;
          var existingUrl = uploadedUrlByPath.get(key);
          if (existingUrl) {
            return { data: { publicUrl: existingUrl } };
          }
          var directFileId = extractFileIdFromUrlOrPath(path, cfg.storageBucketId);
          var fallbackUrl = directFileId
            ? buildFileViewUrl(cfg.endpoint, cfg.storageBucketId, directFileId, cfg.projectId)
            : '';
          return { data: { publicUrl: fallbackUrl } };
        },

        verifyOwnership: verifyOwnership,

        resolveMatchPhotoUrl: async function (targetUserId, photoUrl) {
          var uid = String(targetUserId || '').trim();
          var raw = String(photoUrl || '').trim();
          if (!uid || !raw) return '';
          try {
            if (raw.includes('://')) {
              if (!/^https:\/\/\S+$/i.test(raw)) return '';
              var expectedOrigin = new URL(cfg.endpoint).origin;
              var parsedUrl = new URL(raw);
              if (parsedUrl.origin !== expectedOrigin) return '';
              var projectParam = parsedUrl.searchParams.get('project');
              if (projectParam && projectParam !== cfg.projectId) return '';
            }
            var fileId = extractFileIdFromUrlOrPath(raw, cfg.storageBucketId);
            if (!fileId) return '';
            var cacheKey = uid + ':' + fileId;
            var nowMs = Date.now();
            if (matchMediaCache.has(cacheKey)) {
              var cachedEntry = matchMediaCache.get(cacheKey);
              if (cachedEntry && cachedEntry.expiresAt > nowMs) {
                matchMediaCache.delete(cacheKey);
                matchMediaCache.set(cacheKey, cachedEntry);
                return cachedEntry.url;
              }
              revokeSingleMediaEntry(cachedEntry);
              matchMediaCache.delete(cacheKey);
            }
            var mediaRes = await api.matchProfile('getMatchMedia', {
              target_user_id: uid,
              file_id: fileId
            });
            if (!mediaRes || !mediaRes.dataBase64) return '';
            var mime = String(mediaRes.mimeType || 'image/jpeg').toLowerCase();
            if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') return '';
            var resolvedUrl = '';
            var isObjUrl = false;
            if (typeof atob === 'function' && typeof Uint8Array !== 'undefined' && typeof Blob !== 'undefined'
              && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
              var bin = atob(mediaRes.dataBase64);
              var bytes = new Uint8Array(bin.length);
              for (var bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
              resolvedUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
              isObjUrl = true;
            } else {
              resolvedUrl = 'data:' + mime + ';base64,' + mediaRes.dataBase64;
            }
            while (matchMediaCache.size >= MAX_MATCH_MEDIA_CACHE) {
              var oldestKey = matchMediaCache.keys().next().value;
              if (oldestKey === undefined) break;
              revokeSingleMediaEntry(matchMediaCache.get(oldestKey));
              matchMediaCache.delete(oldestKey);
            }
            matchMediaCache.set(cacheKey, {
              url: resolvedUrl,
              isObjectUrl: isObjUrl,
              expiresAt: Date.now() + MATCH_MEDIA_TTL_MS
            });
            return resolvedUrl;
          } catch (err) {
            return '';
          }
        },

        revokeMatchMediaCache: revokeMatchMediaCache,
        invalidateMatchMediaForUser: invalidateMatchMediaForUser,
        getMatchMediaCacheSize: function () { return matchMediaCache.size; },

        remove: async function (paths) {
          var list = Array.isArray(paths) ? paths : [paths];
          var removed = [];
          var errors = [];
          for (var i = 0; i < list.length; i++) {
            var p = list[i];
            var key = bucketAlias + '/' + p;
            var mappedUrl = uploadedUrlByPath.get(key) || p;
            var fileId = extractFileIdFromUrlOrPath(mappedUrl, cfg.storageBucketId);
            if (!fileId) continue;
            try {
              var ownRes = await verifyOwnership(mappedUrl);
              if (ownRes.error || !ownRes.data || !ownRes.data.owned) {
                throw new Error((ownRes.error && ownRes.error.message) || 'غير مسموح بحذف ملف لا تملكه');
              }
              await deleteOwnedFile(fileId);
              uploadedUrlByPath.delete(key);
              removed.push(fileId);
            } catch (err) {
              errors.push(err && err.message ? err.message : String(err));
            }
          }
          return {
            data: removed,
            error: errors.length ? { message: errors.join('; ') } : null
          };
        }
      };
    }

    function matchRealtimeEvent(events, targetEvent) {
      if (!Array.isArray(events) || !targetEvent) return true;
      var upper = String(targetEvent).toUpperCase();
      if (upper === '*') return true;
      var suffix = upper === 'INSERT'
        ? '.create'
        : upper === 'UPDATE'
          ? '.update'
          : upper === 'DELETE'
            ? '.delete'
            : '';
      if (!suffix) return true;
      return events.some(function (ev) { return String(ev).endsWith(suffix); });
    }

    function matchRealtimeFilter(row, filterExpr) {
      if (!filterExpr) return true;
      var m = String(filterExpr).trim().match(/^([a-zA-Z0-9_]+)=eq\.(.+)$/);
      if (!m) return true;
      return String(row[m[1]]) === m[2];
    }

    function channel(channelName) {
      var registrations = [];
      var unsubscribers = [];

      var ch = {
        name: channelName,
        on: function (_source, filterCfg, callback) {
          if (filterCfg && typeof callback === 'function') {
            registrations.push({ filterCfg: filterCfg, callback: callback });
          }
          return ch;
        },
        subscribe: function () {
          if (unsubscribers.length > 0) {
            ch.unsubscribe();
          }
          if (!realtime) {
            return ch;
          }
          for (var i = 0; i < registrations.length; i++) {
            var reg = registrations[i];
            var tableId = reg.filterCfg.table;
            if (!tableId) continue;
            (function (filterCfg, callback) {
              var unsub = subscribeTableRows(tableId, function (eventData) {
                var events = (eventData && eventData.events) || [];
                if (!matchRealtimeEvent(events, filterCfg.event)) return;
                var rawPayload = eventData && eventData.payload;
                if (!rawPayload) return;
                var normalized = normalizeRow(tableId, rawPayload);
                if (!matchRealtimeFilter(normalized, filterCfg.filter)) return;
                callback({
                  eventType: filterCfg.event || 'INSERT',
                  new: normalized,
                  old: normalized
                });
              });
              unsubscribers.push(unsub);
            })(reg.filterCfg, reg.callback);
          }
          activeChannels.add(ch);
          return ch;
        },
        unsubscribe: function () {
          for (var i = 0; i < unsubscribers.length; i++) {
            var unsub = unsubscribers[i];
            try {
              if (typeof unsub === 'function') unsub();
              else if (unsub && typeof unsub.close === 'function') unsub.close();
            } catch (e) {
              // ignore
            }
          }
          unsubscribers = [];
          activeChannels.delete(ch);
        }
      };

      return ch;
    }

    function removeChannel(ch) {
      if (ch && typeof ch.unsubscribe === 'function') {
        ch.unsubscribe();
      }
      activeChannels.delete(ch);
      return Promise.resolve('ok');
    }

    function removeAllChannels() {
      var list = Array.from(activeChannels);
      for (var i = 0; i < list.length; i++) {
        removeChannel(list[i]);
      }
      activeChannels.clear();
      return Promise.resolve('ok');
    }

    var enhancedAuth = Object.assign({}, authService.auth, {
      signUp: async function (params) {
        var res = await authService.auth.signUp(params);
        if (res && !res.error && res.data && res.data.session && res.data.user) {
          try {
            var email = res.data.user.email || '';
            var rawName = (res.data.user.name || email.split('@')[0] || 'user')
              .replace(/[^\p{L}\p{N}_]/gu, '_')
              .slice(0, 20);
            var safeName = rawName.length >= 3 ? rawName : ('user_' + String(res.data.user.id || '').slice(0, 8));
            await api.profile('upsert', { username: safeName });
          } catch (profileErr) {
            // non-fatal if profile already exists
          }
        }
        return res;
      },
      signOut: async function (options) {
        revokeMatchMediaCache();
        await removeAllChannels();
        return authService.auth.signOut(options);
      }
    });

    return {
      provider: 'appwrite',
      config: cfg,
      appwrite: browserClient,
      authService: authService,
      auth: enhancedAuth,
      from: createQueryBuilder,
      storage: {
        from: storageBucket
      },
      channel: channel,
      removeChannel: removeChannel,
      removeAllChannels: removeAllChannels,
      getActiveChannelCount: function () { return activeChannels.size; },
      revokeMatchMediaCache: revokeMatchMediaCache,
      invalidateMatchMediaForUser: invalidateMatchMediaForUser,
      getMatchMediaCacheSize: function () { return matchMediaCache.size; },
      api: api
    };
  }

  root.SocialXAppwriteBridge = {
    __loaded: true,
    APPWRITE_PUBLIC_CONFIG: APPWRITE_PUBLIC_CONFIG,
    TABLES: TABLES,
    FUNCTIONS: FUNCTIONS,
    STORAGE_SPEC: STORAGE_SPEC,
    MATCH_RULES: MATCH_RULES,
    DEFAULT_DECISION_FLAGS: DEFAULT_DECISION_FLAGS,
    createBrowserAppwriteClient: createBrowserAppwriteClient,
    createAppwriteSupabaseBridge: createAppwriteSupabaseBridge
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
