/**
 * SocialX Auth V1 - Appwrite Browser Authentication Adapter
 *
 * ملاحظة:
 * - هذا الملف يعمل في المتصفح (بما في ذلك GitHub Pages) ويعتمد على Appwrite Browser SDK الرسمي فقط.
 * - المرحلة الأولى: مصادقة Appwrite (إنشاء حساب / دخول / خروج / تحقق من الجلسة / حماية الصفحات) دون أي API Key
 *   ودون تعديل أو نقل بيانات Supabase.
 */
(function (root) {
  'use strict';

  var AUTH_V1_PUBLIC_CONFIG = Object.freeze({
    version: 'SocialX Auth V1',
    endpoint: 'https://fra.cloud.appwrite.io/v1',
    projectId: '6b12205b003a632dc9f6',
    browserApp: 'SocialX',
    hostname: 'naowfalkasmi-dot.github.io',
    mode: 'auth_only'
  });

  var PROTECTED_PAGES = Object.freeze([
    'home',
    'profile',
    'settings',
    'settingsEdit',
    'people',
    'datingPage',
    'inbox'
  ]);

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
  }

  function normalizeAppwriteUser(user) {
    if (!user || !user.$id) return null;
    return {
      id: user.$id,
      $id: user.$id,
      email: user.email || '',
      name: user.name || (user.email ? user.email.split('@')[0] : 'مستخدم SocialX'),
      email_verified: Boolean(user.emailVerification),
      created_at: user.$createdAt || '',
      last_sign_in_at: user.accessedAt || user.$updatedAt || '',
      labels: Array.isArray(user.labels) ? user.labels : [],
      provider: 'appwrite',
      raw: user
    };
  }

  function buildSessionObject(user) {
    var normalized = normalizeAppwriteUser(user);
    if (!normalized) return null;
    return {
      provider: 'appwrite',
      user: normalized,
      access_token: null
    };
  }

  function translateAppwriteAuthError(err) {
    if (!err) return 'حدث خطأ غير معروف، تأكد من اتصالك بالإنترنت';
    var code = Number(err.code || err.status || 0);
    var type = String(err.type || '').toLowerCase();
    var msg = String(err.message || err || '');
    var lower = msg.toLowerCase();

    if (
      code === 409 ||
      type.includes('user_already_exists') ||
      lower.includes('already exists') ||
      lower.includes('already registered')
    ) {
      return 'هاد الإيميل ديجا مسجل، جرب تدخل';
    }

    if (
      type.includes('user_invalid_credentials') ||
      lower.includes('invalid credentials') ||
      lower.includes('invalid email or password') ||
      lower.includes('invalid login')
    ) {
      return 'الإيميل ولا كلمة السر غالطين';
    }

    if (
      type.includes('user_blocked') ||
      lower.includes('user is blocked') ||
      lower.includes('disabled')
    ) {
      return 'تم إيقاف هذا الحساب مؤقتاً، تواصل مع الدعم';
    }

    if (
      type.includes('user_session_not_found') ||
      type.includes('general_unauthorized_scope') ||
      lower.includes('missing scopes') ||
      lower.includes('session expired') ||
      lower.includes('session not found') ||
      (code === 401 && !type.includes('user_invalid_credentials'))
    ) {
      return 'انتهت صلاحية الجلسة، المرجو تسجيل الدخول من جديد';
    }

    if (
      type.includes('user_not_found') ||
      code === 404 ||
      lower.includes('user not found') ||
      lower.includes('could not be found')
    ) {
      return 'هذا البريد الإلكتروني غير مسجل لدينا';
    }

    if (
      type.includes('password_personal_data') ||
      type.includes('password_recently_used') ||
      lower.includes('personal data') ||
      lower.includes('recently used')
    ) {
      return 'كلمة السر ضعيفة أو تحتوي على معلومات شخصية، اختر كلمة سر أقوى';
    }

    if (
      lower.includes('password') &&
      (lower.includes('8') || lower.includes('256') || lower.includes('265') || lower.includes('length') || lower.includes('at least'))
    ) {
      return 'كلمة السر خاصها تكون 8 حروف على الأقل';
    }

    if (lower.includes('invalid `email`') || (lower.includes('email') && lower.includes('valid email'))) {
      return 'المرجو إدخال بريد إلكتروني صحيح';
    }

    if (
      code === 429 ||
      type.includes('rate_limit') ||
      lower.includes('rate limit') ||
      lower.includes('too many requests')
    ) {
      return 'تم تجاوز الحد المسموح به مؤقتاً لإرسال الطلبات، حاول بعد قليل';
    }

    if (
      lower.includes('failed to fetch') ||
      lower.includes('network') ||
      lower.includes('cors') ||
      lower.includes('load failed')
    ) {
      return 'تعذر الاتصال بخادم Appwrite، تحقق من اتصال الإنترنت أو إعدادات النطاق';
    }

    if (code) {
      return 'خطأ من الخادم (' + code + '): ' + msg;
    }
    return msg || 'حدث خطأ غير معروف، تأكد من اتصالك بالإنترنت';
  }

  function createAppwriteAuthService(sdkOrDeps, customConfig) {
    var cfg = Object.assign({}, AUTH_V1_PUBLIC_CONFIG, customConfig || {});
    var client = sdkOrDeps && sdkOrDeps.client ? sdkOrDeps.client : null;
    var account = sdkOrDeps && sdkOrDeps.account ? sdkOrDeps.account : null;
    var ID = sdkOrDeps && sdkOrDeps.ID ? sdkOrDeps.ID : null;

    if (!account && sdkOrDeps && sdkOrDeps.Client && sdkOrDeps.Account) {
      client = new sdkOrDeps.Client()
        .setEndpoint(cfg.endpoint)
        .setProject(cfg.projectId);
      account = new sdkOrDeps.Account(client);
      ID = sdkOrDeps.ID || null;
    }

    if (!account) {
      throw new Error('Appwrite Browser SDK (Client, Account) is required');
    }

    var uniqueId = function () {
      return ID && typeof ID.unique === 'function' ? ID.unique() : 'unique()';
    };

    var currentSession = null;
    var hasResolvedOnce = false;
    var lastSessionExpired = false;
    var listeners = new Set();
    var inflightSessionPromise = null;

    function notify(event, session) {
      listeners.forEach(function (cb) {
        try {
          cb(event, session);
        } catch (err) {
          if (typeof console !== 'undefined' && console.warn) {
            console.warn('Auth listener warning:', err);
          }
        }
      });
    }

    function setSession(nextSession, event) {
      var prevId = currentSession && currentSession.user ? currentSession.user.id : null;
      var nextId = nextSession && nextSession.user ? nextSession.user.id : null;
      currentSession = nextSession;
      hasResolvedOnce = true;

      if (event) {
        notify(event, currentSession);
      } else if (prevId !== nextId) {
        notify(nextId ? 'SIGNED_IN' : 'SIGNED_OUT', currentSession);
      }
      return currentSession;
    }

    async function getSession(options) {
      var forceRefresh = !options || options.forceRefresh !== false;
      if (!forceRefresh && hasResolvedOnce) {
        return { data: { session: currentSession }, error: null, expired: lastSessionExpired };
      }

      if (inflightSessionPromise) {
        return inflightSessionPromise;
      }

      inflightSessionPromise = (async function () {
        var hadPreviousSession = Boolean(currentSession);
        try {
          var appwriteUser = await account.get();
          lastSessionExpired = false;
          var next = buildSessionObject(appwriteUser);
          var prevId = currentSession && currentSession.user ? currentSession.user.id : null;
          var nextId = next && next.user ? next.user.id : null;
          setSession(next, prevId !== nextId ? (next ? 'INITIAL_SESSION' : null) : null);
          return { data: { session: currentSession }, error: null, expired: false };
        } catch (err) {
          var code = Number(err && (err.code || err.status) || 0);
          var isUnauthorized = code === 401 || String(err && err.type || '').includes('unauthorized') || String(err && err.type || '').includes('session');
          if (isUnauthorized) {
            lastSessionExpired = hadPreviousSession;
            setSession(null, hadPreviousSession ? 'SIGNED_OUT' : null);
            return {
              data: { session: null },
              error: hadPreviousSession ? { code: 401, type: 'session_expired', message: translateAppwriteAuthError(err), raw: err } : null,
              expired: hadPreviousSession
            };
          }
          return {
            data: { session: currentSession },
            error: { code: code, message: translateAppwriteAuthError(err), raw: err },
            expired: false
          };
        } finally {
          inflightSessionPromise = null;
        }
      })();

      return inflightSessionPromise;
    }

    async function getUser() {
      var res = await getSession({ forceRefresh: true });
      return {
        data: { user: res.data && res.data.session ? res.data.session.user : null },
        error: res.error,
        expired: res.expired
      };
    }

    async function signInWithPassword(params) {
      var email = String(params && params.email || '').trim();
      var password = String(params && params.password || '');
      if (!isValidEmail(email)) {
        return { data: { user: null, session: null }, error: { code: 400, message: 'المرجو إدخال بريد إلكتروني صحيح' } };
      }
      if (!password) {
        return { data: { user: null, session: null }, error: { code: 400, message: 'المرجو إدخال كلمة السر' } };
      }

      try {
        try {
          await account.createEmailPasswordSession({ email: email, password: password });
        } catch (sessionErr) {
          var errType = String(sessionErr && sessionErr.type || '').toLowerCase();
          var errMsg = String(sessionErr && sessionErr.message || '').toLowerCase();
          if (errType.includes('user_session_already_exists') || errMsg.includes('session is active')) {
            try {
              await account.deleteSession({ sessionId: 'current' });
            } catch (e) { /* ignore stale clear */ }
            await account.createEmailPasswordSession({ email: email, password: password });
          } else {
            throw sessionErr;
          }
        }

        var appwriteUser = await account.get();
        lastSessionExpired = false;
        var session = setSession(buildSessionObject(appwriteUser), 'SIGNED_IN');
        return { data: { user: session.user, session: session }, error: null };
      } catch (err) {
        return {
          data: { user: null, session: null },
          error: {
            code: Number(err && err.code || 0),
            type: err && err.type || '',
            message: translateAppwriteAuthError(err),
            raw: err
          }
        };
      }
    }

    async function signUp(params) {
      var email = String(params && params.email || '').trim();
      var password = String(params && params.password || '');
      var displayName = String((params && params.options && params.options.name) || (params && params.name) || email.split('@')[0] || '').trim();

      if (!isValidEmail(email)) {
        return { data: { user: null, session: null }, error: { code: 400, message: 'المرجو إدخال بريد إلكتروني صحيح' } };
      }
      if (password.length < 8) {
        return { data: { user: null, session: null }, error: { code: 400, message: 'كلمة السر خاصها تكون 8 حروف على الأقل' } };
      }

      try {
        var created = await account.create({
          userId: uniqueId(),
          email: email,
          password: password,
          name: displayName || undefined
        });

        // فتح جلسة مباشرة بعد التسجيل عبر البريد وكلمة المرور
        try {
          try {
            await account.deleteSession({ sessionId: 'current' });
          } catch (e) { /* ignore if none */ }
          await account.createEmailPasswordSession({ email: email, password: password });
          var appwriteUser = await account.get();
          lastSessionExpired = false;
          var session = setSession(buildSessionObject(appwriteUser), 'SIGNED_IN');
          return { data: { user: session.user, session: session }, error: null };
        } catch (loginErr) {
          var fallbackUser = normalizeAppwriteUser(created);
          return { data: { user: fallbackUser, session: null }, error: null };
        }
      } catch (err) {
        return {
          data: { user: null, session: null },
          error: {
            code: Number(err && err.code || 0),
            type: err && err.type || '',
            message: translateAppwriteAuthError(err),
            raw: err
          }
        };
      }
    }

    async function signOut(options) {
      var isGlobal = options && options.scope === 'global';
      var capturedErr = null;
      try {
        if (isGlobal && typeof account.deleteSessions === 'function') {
          await account.deleteSessions();
        } else {
          await account.deleteSession({ sessionId: 'current' });
        }
      } catch (err) {
        var code = Number(err && (err.code || err.status) || 0);
        if (code !== 401) {
          capturedErr = { code: code, message: translateAppwriteAuthError(err), raw: err };
        }
      }

      lastSessionExpired = false;
      setSession(null, 'SIGNED_OUT');
      return { error: capturedErr };
    }

    async function resetPasswordForEmail(email, options) {
      var trimmed = String(email || '').trim();
      if (!isValidEmail(trimmed)) {
        return { data: null, error: { code: 400, message: 'المرجو إدخال بريد إلكتروني صحيح' } };
      }
      var recoveryUrl = (options && options.redirectTo) ||
        (typeof location !== 'undefined' ? (location.origin + location.pathname) : ('https://' + cfg.hostname + '/'));
      try {
        var res = await account.createRecovery({ email: trimmed, url: recoveryUrl });
        return { data: res, error: null };
      } catch (err) {
        var recoveryCode = Number(err && (err.code || err.status) || 0);
        var recoveryType = String(err && err.type || '').toLowerCase();
        // Avoid disclosing whether an email address has a registered account.
        if (recoveryCode === 404 || recoveryType.includes('user_not_found')) {
          return { data: null, error: null };
        }
        return {
          data: null,
          error: { code: recoveryCode, message: translateAppwriteAuthError(err), raw: err }
        };
      }
    }

    async function completePasswordRecovery(params) {
      var userId = String(params && params.userId || '').trim();
      var secret = String(params && params.secret || '').trim();
      var password = String(params && params.password || '');
      if (!userId || !secret) {
        return { data: null, error: { code: 400, message: 'رابط الاستعادة غير مكتمل أو منتهي الصلاحية' } };
      }
      if (password.length < 8) {
        return { data: null, error: { code: 400, message: 'كلمة السر خاصها تكون 8 حروف على الأقل' } };
      }
      try {
        var res = await account.updateRecovery({ userId: userId, secret: secret, password: password });
        return { data: res, error: null };
      } catch (err) {
        return {
          data: null,
          error: { code: Number(err && err.code || 0), message: translateAppwriteAuthError(err), raw: err }
        };
      }
    }

    function parseRecoveryParams(search) {
      var raw = typeof search === 'string'
        ? search
        : (typeof location !== 'undefined' ? (location.search || '') : '');
      if (!raw) return null;
      var query = raw.charAt(0) === '?' ? raw.slice(1) : raw;
      var params = new URLSearchParams(query);
      var userId = String(params.get('userId') || '').trim();
      var secret = String(params.get('secret') || '').trim();
      if (!userId || !secret) return null;
      return { userId: userId, secret: secret };
    }

    async function updateUser(attrs) {
      attrs = attrs || {};
      if (attrs.email !== undefined && attrs.password !== undefined) {
        return {
          data: { user: null },
          error: { code: 400, message: 'نفّذ تغيير البريد وكلمة السر كلّاً على حدة' }
        };
      }
      try {
        var updated = null;
        if (attrs && attrs.email !== undefined) {
          var nextEmail = String(attrs.email || '').trim();
          if (!isValidEmail(nextEmail)) {
            return {
              data: { user: null },
              error: { code: 400, message: 'المرجو إدخال بريد إلكتروني صحيح' }
            };
          }
          if (!attrs.currentPassword) {
            return {
              data: { user: null },
              error: { code: 400, message: 'لتغيير البريد الإلكتروني في Appwrite يلزم تأكيد كلمة السر الحالية' }
            };
          }
          updated = await account.updateEmail({ email: nextEmail, password: attrs.currentPassword });
        }
        if (attrs && attrs.password !== undefined) {
          var nextPass = String(attrs.password || '');
          if (nextPass.length < 8) {
            return {
              data: { user: null },
              error: { code: 400, message: 'كلمة السر خاصها تكون 8 حروف على الأقل' }
            };
          }
          var oldPass = attrs.currentPassword || attrs.oldPassword;
          if (!oldPass) {
            return {
              data: { user: null },
              error: { code: 400, message: 'لتغيير كلمة السر في Appwrite يلزم إدخال كلمة السر الحالية' }
            };
          }
          updated = await account.updatePassword({
            password: nextPass,
            oldPassword: oldPass
          });
        }
        if (attrs && attrs.name !== undefined && typeof account.updateName === 'function') {
          var nextName = String(attrs.name || '').trim();
          if (nextName) {
            updated = await account.updateName({ name: nextName });
          }
        }
        if (updated) {
          var session = setSession(buildSessionObject(updated), 'USER_UPDATED');
          return { data: { user: session.user }, error: null };
        }
        return { data: { user: currentSession ? currentSession.user : null }, error: null };
      } catch (err) {
        return {
          data: { user: null },
          error: { code: Number(err && err.code || 0), message: translateAppwriteAuthError(err), raw: err }
        };
      }
    }

    function refreshSession() {
      return getSession({ forceRefresh: true });
    }

    function onAuthStateChange(callback) {
      if (typeof callback === 'function') {
        listeners.add(callback);
      }
      return {
        data: {
          subscription: {
            unsubscribe: function () {
              listeners.delete(callback);
            }
          }
        }
      };
    }

    function isAuthenticated() {
      return Boolean(currentSession && currentSession.user && currentSession.user.id);
    }

    function canAccessPage(pageId) {
      if (!PROTECTED_PAGES.includes(pageId)) return true;
      return isAuthenticated();
    }

    return {
      config: cfg,
      client: client,
      account: account,
      auth: {
        getSession: getSession,
        refreshSession: refreshSession,
        getUser: getUser,
        signInWithPassword: signInWithPassword,
        signUp: signUp,
        signOut: signOut,
        resetPasswordForEmail: resetPasswordForEmail,
        completePasswordRecovery: completePasswordRecovery,
        getRecoveryParams: parseRecoveryParams,
        updateUser: updateUser,
        onAuthStateChange: onAuthStateChange
      },
      isAuthenticated: isAuthenticated,
      canAccessPage: canAccessPage,
      getCurrentSession: function () { return currentSession; },
      getCurrentUser: function () { return currentSession ? currentSession.user : null; },
      wasSessionExpired: function () { return lastSessionExpired; }
    };
  }

  root.SocialXAuthV1 = {
    AUTH_V1_PUBLIC_CONFIG: AUTH_V1_PUBLIC_CONFIG,
    PROTECTED_PAGES: PROTECTED_PAGES,
    isValidEmail: isValidEmail,
    normalizeAppwriteUser: normalizeAppwriteUser,
    translateAppwriteAuthError: translateAppwriteAuthError,
    createAppwriteAuthService: createAppwriteAuthService
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
