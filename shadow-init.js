/**
 * SocialX - Appwrite Cloud Shadow Integration Initializer (Browser Safe)
 *
 * - يهيّئ عميل Appwrite Browser SDK منفصلاً لفحص الاتصال غير التدميري فقط.
 * - جسر التوافق window.sb في التطبيق يستخدم Appwrite؛ هذا الفحص لا ينشئ بيانات ولا يثبت جاهزية Cloud E2E.
 * - لا ينشئ أي مستخدمين أو جداول أو بيانات تجريبية، ولا يحتوي على أي API Key.
 */

import { APPWRITE_PUBLIC_CONFIG, SHADOW_INTEGRATION_CONFIG, STORAGE_SPEC, TABLES } from './config.js';
import { createBrowserAppwriteClient } from './sdk/browser-client.js';

export function initAppwriteShadow(options = {}) {
  const win = options.win !== undefined ? options.win : (typeof window !== 'undefined' ? window : null);
  const doc = options.doc !== undefined ? options.doc : (typeof document !== 'undefined' ? document : null);
  const appwriteSdk = options.appwriteSdk || (win && win.Appwrite) || null;
  const customConfig = options.customConfig || {};
  const cfg = { ...APPWRITE_PUBLIC_CONFIG, ...customConfig };

  let sdkInstance = null;
  let initError = null;

  if (!appwriteSdk || !appwriteSdk.Client) {
    initError = 'لم يتم تحميل حزمة Appwrite Browser SDK (window.Appwrite) بعد';
  } else {
    try {
      sdkInstance = createBrowserAppwriteClient(appwriteSdk, cfg);
    } catch (err) {
      initError = err && err.message ? err.message : String(err);
    }
  }

  function getDiagnostics() {
    return {
      sdkLoaded: Boolean(appwriteSdk && appwriteSdk.Client),
      initialized: Boolean(sdkInstance),
      error: initError,
      mode: SHADOW_INTEGRATION_CONFIG.appwriteMode,
      authProvider: SHADOW_INTEGRATION_CONFIG.authProvider,
      dataProvider: SHADOW_INTEGRATION_CONFIG.dataProvider,
      endpoint: cfg.endpoint,
      projectId: cfg.projectId,
      databaseId: cfg.databaseId,
      storageBucketId: cfg.storageBucketId,
      tablesConfigured: Object.keys(TABLES).length,
      maxBucketBytes: STORAGE_SPEC.maximumFileSize,
      services: {
        client: Boolean(sdkInstance && sdkInstance.client),
        account: Boolean(sdkInstance && sdkInstance.account),
        tablesDB: Boolean(sdkInstance && sdkInstance.tablesDB),
        storage: Boolean(sdkInstance && sdkInstance.storage),
        functions: Boolean(sdkInstance && sdkInstance.functions),
        realtime: Boolean(sdkInstance && sdkInstance.realtime)
      }
    };
  }

  async function testConnection() {
    const diag = getDiagnostics();
    if (!sdkInstance) {
      return {
        ok: false,
        sdkLoaded: diag.sdkLoaded,
        initialized: false,
        message: '❌ فشل تهيئة Appwrite Browser SDK: ' + (initError || 'SDK غير متوفر'),
        diagnostics: diag
      };
    }

    try {
      const pingRes = await sdkInstance.ping();
      return {
        ok: true,
        sdkLoaded: true,
        initialized: true,
        latencyMs: pingRes.latencyMs,
        endpoint: pingRes.endpoint,
        projectId: pingRes.projectId,
        databaseId: pingRes.databaseId,
        storageBucketId: pingRes.storageBucketId,
        response: pingRes.response,
        message:
          '✅ تم التحقق من Appwrite Browser SDK والاتصال بـ Cloud بنجاح (' +
          pingRes.latencyMs +
          'ms) — Project: ' +
          pingRes.projectId,
        diagnostics: diag
      };
    } catch (err) {
      const rawMsg = err && err.message ? err.message : String(err);
      const code = Number(err && (err.code || err.status) || 0);
      const isNetworkOrCors =
        /failed to fetch|network|cors|load failed/i.test(rawMsg) || code === 0;
      return {
        ok: false,
        sdkLoaded: true,
        initialized: true,
        code,
        endpoint: cfg.endpoint,
        projectId: cfg.projectId,
        databaseId: cfg.databaseId,
        storageBucketId: cfg.storageBucketId,
        error: rawMsg,
        message: isNetworkOrCors
          ? '⚠️ Appwrite Browser SDK مهيّأ بنجاح، لكن تعذر إتمام طلب Ping الشبكي (' +
            rawMsg +
            '). تأكد من تسجيل نطاق الموقع ضمن Platforms في Appwrite Console ومن الاتصال بالإنترنت.'
          : '⚠️ استجاب خادم Appwrite برمز (' + (code || 'error') + '): ' + rawMsg,
        diagnostics: diag
      };
    }
  }

  function renderAboutStatus(targetResultEl) {
    if (!doc) return;
    const diag = getDiagnostics();
    const statusEl = doc.getElementById('appwriteSdkStatus');
    if (statusEl) {
      statusEl.textContent = diag.initialized
        ? '✅ Appwrite Browser SDK مهيّأ (فحص Shadow) | جسر المصادقة والبيانات: Appwrite (لم يُثبت Cloud E2E)'
        : '❌ تعذر تهيئة Appwrite Browser SDK: ' + (diag.error || 'غير معروف');
    }
    const endpointEl = doc.getElementById('appwriteEndpointText');
    if (endpointEl) endpointEl.textContent = cfg.endpoint;
    const projectEl = doc.getElementById('appwriteProjectText');
    if (projectEl) projectEl.textContent = cfg.projectId;
    const dbEl = doc.getElementById('appwriteDatabaseText');
    if (dbEl) dbEl.textContent = cfg.databaseId;
    const bucketEl = doc.getElementById('appwriteBucketText');
    if (bucketEl) bucketEl.textContent = cfg.storageBucketId;

    const btn = doc.getElementById('testAppwriteBtn');
    const outEl = targetResultEl || doc.getElementById('appwriteTestResult');
    if (btn && !btn.dataset.sxAppwriteBound) {
      btn.dataset.sxAppwriteBound = '1';
      btn.onclick = async () => {
        const resultNode = targetResultEl || doc.getElementById('appwriteTestResult');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'جاري اختبار Appwrite...';
        if (resultNode) resultNode.textContent = 'جاري التحقق من تهيئة SDK والاتصال الآمن بـ ping...';
        try {
          const res = await testConnection();
          if (resultNode) resultNode.textContent = res.message;
        } finally {
          btn.disabled = false;
          btn.textContent = originalText;
        }
      };
    }
    if (outEl && !outEl.textContent) {
      outEl.textContent = 'اضغط على الزر لفحص جاهزية Appwrite Browser SDK دون إنشاء أي بيانات.';
    }
  }

  const api = {
    version: SHADOW_INTEGRATION_CONFIG.version,
    mode: SHADOW_INTEGRATION_CONFIG.appwriteMode,
    authProvider: SHADOW_INTEGRATION_CONFIG.authProvider,
    dataProvider: SHADOW_INTEGRATION_CONFIG.dataProvider,
    initialized: Boolean(sdkInstance),
    error: initError,
    config: cfg,
    sdk: sdkInstance,
    client: sdkInstance ? sdkInstance.client : null,
    account: sdkInstance ? sdkInstance.account : null,
    tablesDB: sdkInstance ? sdkInstance.tablesDB : null,
    storage: sdkInstance ? sdkInstance.storage : null,
    functions: sdkInstance ? sdkInstance.functions : null,
    realtime: sdkInstance ? sdkInstance.realtime : null,
    getDiagnostics,
    testConnection,
    renderAboutStatus
  };

  if (win) {
    win.SocialXAppwrite = api;
    win.sxAppwrite = api;
    win.appwriteShadow = api;
  }

  if (doc) {
    const bind = () => renderAboutStatus();
    if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
      doc.addEventListener('DOMContentLoaded', bind);
    } else {
      bind();
    }
  }

  return api;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initAppwriteShadow({ win: window, doc: document });
}
