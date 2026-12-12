(function () {
  const SUPABASE_URL = 'https://ouchxygnnujvrncvsagf.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_4nbWqzDmVImUxVGVwraEdg_10LVtlh-';

  let sb = null;
  let appwriteInitError = null;
  const hasAppwriteBridge =
    typeof window !== 'undefined' &&
    window.SocialXAppwriteBridge &&
    typeof window.SocialXAppwriteBridge.createAppwriteSupabaseBridge === 'function';

  // 1. الأولوية لمحمول Appwrite Adapter المدمج محلياً
  if (hasAppwriteBridge) {
    try {
      sb = window.SocialXAppwriteBridge.createAppwriteSupabaseBridge({
        appwriteSdk: window.Appwrite
      });
      window.sb = sb;
    } catch (bridgeErr) {
      appwriteInitError = bridgeErr;
      console.error('CRITICAL: Appwrite bridge initialization failed. Refusing silent fallback to Supabase without explicit configuration:', bridgeErr);
    }
  }

  // 2. Supabase is never selected implicitly. A deliberate, temporary opt-in is required.
  if (!sb && typeof window !== 'undefined' && window.supabase && typeof window.supabase.createClient === 'function') {
    if (window.SOCIALX_ALLOW_SUPABASE_FALLBACK !== true) {
      console.warn('Supabase fallback is disabled. Set SOCIALX_ALLOW_SUPABASE_FALLBACK=true only for an intentional temporary rollback.');
    } else {
      try {
        sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
          }
        });
        window.sb = sb;
      } catch (e) {
        console.error('Failed to initialize Supabase client:', e);
      }
    }
  }

  if (!sb) {
    const errText = appwriteInitError
      ? (appwriteInitError.message || String(appwriteInitError))
      : 'تعذر تحميل وحدة Appwrite للمصادقة والبيانات';
    if (typeof window !== 'undefined') {
      window.__sxAuthInitError = errText;
    }
    if (typeof document !== 'undefined' && document.body) {
      const existingBanner = document.getElementById('appwriteErrorBanner');
      if (existingBanner) existingBanner.remove();
      const banner = document.createElement('div');
      banner.id = 'appwriteErrorBanner';
      banner.setAttribute('role', 'alert');
      banner.style.cssText =
        'position:fixed;inset:0;z-index:9999;background:rgba(14,11,23,.96);color:#fff;' +
        'display:flex;align-items:center;justify-content:center;padding:20px;text-align:center;';
      banner.innerHTML =
        '<div style="max-width:460px;background:#241632;border:1px solid #ff6b81;border-radius:18px;padding:22px;">' +
        '<h2 style="margin:0 0 10px;color:#ff6b81;">⚠️ تعذر الاتصال بخدمة Appwrite</h2>' +
        '<p id="appwriteErrorReason" style="margin:0 0 10px;line-height:1.7;"></p>' +
        '<p class="hint" style="margin:0;color:#bca9d5;font-size:13px;">تم إيقاف التبديل الصامت إلى Supabase حفاظاً على سلامة الجلسة والبيانات. تحقق من إعدادات Appwrite أو أعد تحميل الصفحة.</p>' +
        '</div>';
      const reasonEl = banner.querySelector('#appwriteErrorReason');
      if (reasonEl) reasonEl.textContent = 'السبب: ' + errText;
      document.body.append(banner);
    }
    console.error('Neither Appwrite bridge nor Supabase SDK available:', errText);
    return;
  }

  const box = document.createElement('div');
  box.id = 'authModal';
  box.className = 'modal hidden';
  box.style.zIndex = '9';
  box.innerHTML =
    '<div class="modal-inner">' +
    '<h2 id="authTitle">تسجيل الدخول</h2>' +
    '<input id="authEmail" type="email" placeholder="الإيميل" autocomplete="email">' +
    '<input id="authPass" type="password" placeholder="كلمة السر (8 حروف على الأقل)" autocomplete="current-password">' +
    '<p class="hint" id="authMsg"></p>' +
    '<div class="row" style="margin-bottom:8px;"><button class="btn" id="authMain" style="flex:1;">دخول</button>' +
    '<button class="ghost" id="authSwitch" style="flex:1;">ما عندكش حساب؟ سجل</button></div>' +
    '<div style="text-align:center;"><button class="ghost" id="authForgot" style="background:none;border:none;color:#bca9d5;font-size:13px;text-decoration:underline;cursor:pointer;">نسيت كلمة السر؟</button></div>' +
    '</div>';
  document.body.append(box);

  const out = document.createElement('button');
  out.id = 'authLogoutBtn';
  out.className = 'ghost hidden';
  out.textContent = '⏻ خروج';
  const footerEl = document.querySelector('footer');
  if (footerEl) footerEl.append(' ', out);

  const $ = (id) => document.getElementById(id);
  let mode = 'login'; // 'login', 'signup', 'forgot', 'reset'

  let recoveryParams = null;
  const currentSearch = typeof location !== 'undefined' ? location.search : '';
  if (sb.auth && typeof sb.auth.getRecoveryParams === 'function') {
    recoveryParams = sb.auth.getRecoveryParams(currentSearch);
  }
  if (!recoveryParams && typeof URLSearchParams !== 'undefined' && currentSearch) {
    const p = new URLSearchParams(currentSearch);
    if (p.get('userId') && p.get('secret')) {
      recoveryParams = { userId: p.get('userId'), secret: p.get('secret') };
    }
  }

  function setMode(m) {
    mode = m;
    const title = $('authTitle');
    const mainBtn = $('authMain');
    const switchBtn = $('authSwitch');
    const emailInput = $('authEmail');
    const passInput = $('authPass');
    const forgotBtn = $('authForgot');
    const msg = $('authMsg');

    if (!title || !mainBtn || !switchBtn || !passInput) return;

    msg.textContent = '';
    if (m === 'login') {
      title.textContent = 'تسجيل الدخول';
      mainBtn.textContent = 'دخول';
      switchBtn.textContent = 'ما عندكش حساب؟ سجل';
      if (emailInput) emailInput.style.display = 'block';
      passInput.placeholder = 'كلمة السر (8 حروف على الأقل)';
      passInput.style.display = 'block';
      if (forgotBtn) forgotBtn.style.display = 'inline-block';
    } else if (m === 'signup') {
      title.textContent = 'إنشاء حساب';
      mainBtn.textContent = 'سجل';
      switchBtn.textContent = 'عندك حساب؟ دخل';
      if (emailInput) emailInput.style.display = 'block';
      passInput.placeholder = 'كلمة السر (8 حروف على الأقل)';
      passInput.style.display = 'block';
      if (forgotBtn) forgotBtn.style.display = 'none';
    } else if (m === 'forgot') {
      title.textContent = 'استعادة كلمة السر';
      mainBtn.textContent = 'إرسال رابط الاستعادة';
      switchBtn.textContent = 'رجوع لتسجيل الدخول';
      if (emailInput) emailInput.style.display = 'block';
      passInput.style.display = 'none';
      if (forgotBtn) forgotBtn.style.display = 'none';
    } else if (m === 'reset') {
      title.textContent = 'تعيين كلمة سر جديدة';
      mainBtn.textContent = 'حفظ كلمة السر';
      switchBtn.textContent = 'إلغاء والعودة لتسجيل الدخول';
      if (emailInput) emailInput.style.display = 'none';
      passInput.placeholder = 'كلمة السر الجديدة (8 حروف على الأقل)';
      passInput.style.display = 'block';
      if (forgotBtn) forgotBtn.style.display = 'none';
    }
  }

  function tr(msg, errObj) {
    if (!msg) return 'حدث خطأ غير معروف، تأكد من اتصالك بالإنترنت';
    const lower = msg.toLowerCase();
    if (lower.includes('invalid login') || lower.includes('invalid credentials')) return 'الإيميل ولا كلمة السر غالطين';
    if (lower.includes('not confirmed')) return 'خاصك تأكد الإيميل أولا (شوف الإيميل ديالك)';
    if (lower.includes('already registered') || lower.includes('user_already_exists') || lower.includes('already exists')) return 'هاد الإيميل ديجا مسجل، جرب تدخل';
    if (lower.includes('at least 8') || lower.includes('at least 6') || lower.includes('password must be at least')) return 'كلمة السر خاصها تكون 8 حروف على الأقل';
    if (lower.includes('password must be between 8 and 256')) return 'كلمة السر خاصها تكون بين 8 و256 حرف';
    if (lower.includes('rate limit') || lower.includes('over_email_send_rate_limit')) return 'تم تجاوز الحد المسموح به مؤقتاً لإرسال البريد، حاول لاحقاً';
    if (lower.includes('email not found') || lower.includes('user not found') || lower.includes('user_not_found')) return 'هذا البريد الإلكتروني غير مسجل لدينا';
    if (lower.includes('fetch') || lower.includes('network') || lower.includes('failed to fetch')) return 'تعذر الاتصال بالخادم، تحقق من اتصال الإنترنت أو إعدادات الشبكة';
    if (errObj && errObj.status) return 'خطأ من الخادم (' + errObj.status + '): ' + msg;
    return msg;
  }

  async function submit() {
    const email = $('authEmail') ? $('authEmail').value.trim() : '';
    const password = $('authPass') ? $('authPass').value : '';
    const msg = $('authMsg');
    if (!msg) return;

    if (mode !== 'reset' && !email) {
      msg.textContent = 'المرجو إدخال البريد الإلكتروني';
      return;
    }

    if (mode !== 'forgot' && !password) {
      msg.textContent = 'المرجو إدخال كلمة السر';
      return;
    }

    if ((mode === 'signup' || mode === 'login' || mode === 'reset') && password.length < 8) {
      msg.textContent = 'كلمة السر خاصها تكون 8 حروف على الأقل';
      return;
    }

    msg.textContent = 'جاري المعالجة...';

    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          msg.textContent = tr(error.message, error);
        } else {
          msg.textContent = '';
        }
      } else if (mode === 'signup') {
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: location.origin + location.pathname }
        });
        if (error) {
          msg.textContent = tr(error.message, error);
        } else if (data && data.user && !data.session) {
          msg.textContent = 'تم إنشاء الحساب، لكن تعذر فتح جلسة تلقائياً. ارجع لتسجيل الدخول باستعمال البريد وكلمة السر.';
        } else {
          msg.textContent = '';
        }
      } else if (mode === 'forgot') {
        const { error } = await sb.auth.resetPasswordForEmail(email, {
          redirectTo: location.origin + location.pathname
        });
        if (error) {
          msg.textContent = tr(error.message, error);
        } else {
          msg.textContent = 'تم إرسال رابط استعادة كلمة السر إلى بريدك الإلكتروني ✉️';
        }
      } else if (mode === 'reset') {
        if (!recoveryParams || !recoveryParams.userId || !recoveryParams.secret) {
          msg.textContent = 'رابط الاستعادة غير صالح أو منتهي الصلاحية';
          return;
        }
        let res;
        if (sb.auth && typeof sb.auth.completePasswordRecovery === 'function') {
          res = await sb.auth.completePasswordRecovery({
            userId: recoveryParams.userId,
            secret: recoveryParams.secret,
            password: password
          });
        } else {
          // Password recovery must always consume the one-time Appwrite recovery secret.
          // Never fall back to an ordinary authenticated password update here.
          throw new Error('خدمة استعادة كلمة السر الآمنة غير متوفرة؛ اطلب رابط استعادة جديداً');
        }

        if (res && res.error) {
          msg.textContent = tr(res.error.message, res.error);
        } else {
          msg.textContent = 'تم تغيير كلمة السر بنجاح ✅ يمكنك الآن تسجيل الدخول.';
          recoveryParams = null;
          try {
            if (typeof history !== 'undefined' && typeof location !== 'undefined') {
              const url = new URL(location.href);
              url.searchParams.delete('userId');
              url.searchParams.delete('secret');
              history.replaceState(null, '', url.pathname + url.search);
            }
          } catch (_) {}
          setTimeout(() => {
            setMode('login');
          }, 1500);
        }
      }
    } catch (e) {
      msg.textContent = tr(e.message || String(e), e);
    }
  }

  const mainBtn = $('authMain');
  const passInput = $('authPass');
  const switchBtn = $('authSwitch');
  const forgotBtn = $('authForgot');

  if (mainBtn) mainBtn.onclick = submit;
  if (passInput) passInput.onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  if (switchBtn) switchBtn.onclick = () => {
    if (mode === 'forgot' || mode === 'reset') setMode('login');
    else setMode(mode === 'login' ? 'signup' : 'login');
  };
  if (forgotBtn) forgotBtn.onclick = () => setMode('forgot');
  if (out) out.onclick = () => sb.auth.signOut();

  function update(session) {
    if (mode === 'reset' && recoveryParams) {
      if (box) box.classList.remove('hidden');
      return;
    }
    if (box) box.classList.toggle('hidden', !!session);
    if (out) out.classList.toggle('hidden', !session);
  }

  if (recoveryParams && recoveryParams.userId && recoveryParams.secret) {
    setMode('reset');
    if (box) box.classList.remove('hidden');
  }

  sb.auth.onAuthStateChange((_e, session) => {
    update(session);
  });

  sb.auth.getSession().then(({ data }) => {
    if (data) update(data.session);
  }).catch((err) => {
    console.warn('Get session warning:', err);
  });
})();
