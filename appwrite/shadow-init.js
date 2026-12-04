/**
 * SocialX Appwrite shadow-mode bootstrap.
 * Initializes the Appwrite Web SDK alongside the existing Supabase app.
 * It does not create users, write data, or alter the active authentication flow.
 */
import { APPWRITE_PUBLIC_CONFIG } from './config.js';
import { createBrowserAppwriteClient } from './sdk/browser-client.js';

const resultEl = document.getElementById('appwriteConnectionResult');
const testButton = document.getElementById('testAppwriteConnection');

function setResult(message, state = 'info') {
  if (!resultEl) return;
  resultEl.textContent = message;
  resultEl.dataset.state = state;
}

try {
  if (!window.Appwrite?.Client) {
    throw new Error('تعذر تحميل Appwrite Web SDK من شبكة CDN.');
  }

  const appwrite = createBrowserAppwriteClient(window.Appwrite, APPWRITE_PUBLIC_CONFIG);
  // Expose only the initialized client for later, explicit migration work.
  // The existing window.sb / Supabase auth object remains untouched.
  window.socialxAppwriteShadow = appwrite;
  setResult('تم تجهيز عميل Appwrite في وضع الاختبار. لم يتم إجراء اتصال بعد.', 'ready');
} catch (error) {
  console.error('[SocialX/Appwrite shadow] Initialization failed:', error);
  setResult(`تعذر تهيئة Appwrite: ${error.message || 'خطأ غير معروف'}`, 'error');
}

if (testButton) {
  testButton.addEventListener('click', async () => {
    const appwrite = window.socialxAppwriteShadow;
    if (!appwrite) {
      setResult('لم تتم تهيئة عميل Appwrite. تحقق من تحميل SDK ثم أعد تحميل الصفحة.', 'error');
      return;
    }

    testButton.disabled = true;
    setResult('جارٍ اختبار الوصول إلى مشروع Appwrite…', 'pending');
    try {
      // A read-only account request is intentional. Without an Appwrite session,
      // a 401 response proves the browser reached the Appwrite project endpoint.
      await appwrite.account.get();
      setResult('نجح الاتصال، وهناك جلسة Appwrite نشطة في هذا المتصفح.', 'success');
    } catch (error) {
      const code = Number(error?.code || error?.status || 0);
      const message = String(error?.message || '');
      const isUnauthorized = code === 401 || /unauthorized|missing.*session|not logged in/i.test(message);
      if (isUnauthorized) {
        setResult('نجح الوصول إلى Appwrite Project. لا توجد جلسة Appwrite حالياً، وهذا متوقع لأن تسجيل الدخول ما زال عبر Supabase.', 'success');
      } else if (error instanceof TypeError || /failed to fetch|network|cors/i.test(message)) {
        setResult('فشل الاتصال الشبكي. تحقق من Endpoint ومن إضافة نطاق GitHub Pages ضمن Appwrite Web Platforms.', 'error');
      } else {
        setResult(`وصل الطلب إلى Appwrite لكن أعاد خطأ (${code || 'غير معروف'}): ${message || 'راجع Console للمزيد'}`, 'error');
      }
      console.error('[SocialX/Appwrite shadow] Connection test:', error);
    } finally {
      testButton.disabled = false;
    }
  });
}
