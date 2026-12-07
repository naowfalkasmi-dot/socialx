(function () {
  const SUPABASE_URL = 'https://ouchxygnnujvrncvsagf.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_4nbWqzDmVImUxVGVwraEdg_10LVtlh-';

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.error('Supabase SDK not loaded');
    return;
  }

  let sb;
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
    '<input id="authPass" type="password" placeholder="كلمة السر (6 حروف على الأقل)" autocomplete="current-password">' +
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
  let mode = 'login'; // 'login', 'signup', 'forgot'

  function setMode(m) {
    mode = m;
    const title = $('authTitle');
    const mainBtn = $('authMain');
    const switchBtn = $('authSwitch');
    const passInput = $('authPass');
    const forgotBtn = $('authForgot');
    const msg = $('authMsg');

    if (!title || !mainBtn || !switchBtn || !passInput) return;

    msg.textContent = '';
    if (m === 'login') {
      title.textContent = 'تسجيل الدخول';
      mainBtn.textContent = 'دخول';
      switchBtn.textContent = 'ما عندكش حساب؟ سجل';
      passInput.style.display = 'block';
      if (forgotBtn) forgotBtn.style.display = 'inline-block';
    } else if (m === 'signup') {
      title.textContent = 'إنشاء حساب';
      mainBtn.textContent = 'سجل';
      switchBtn.textContent = 'عندك حساب؟ دخل';
      passInput.style.display = 'block';
      if (forgotBtn) forgotBtn.style.display = 'none';
    } else if (m === 'forgot') {
      title.textContent = 'استعادة كلمة السر';
      mainBtn.textContent = 'إرسال رابط الاستعادة';
      switchBtn.textContent = 'رجوع لتسجيل الدخول';
      passInput.style.display = 'none';
      if (forgotBtn) forgotBtn.style.display = 'none';
    }
  }

  function tr(msg, errObj) {
    if (!msg) return 'حدث خطأ غير معروف، تأكد من اتصالك بالإنترنت';
    const lower = msg.toLowerCase();
    if (lower.includes('invalid login') || lower.includes('invalid credentials')) return 'الإيميل ولا كلمة السر غالطين';
    if (lower.includes('not confirmed')) return 'خاصك تأكد الإيميل أولا (شوف الإيميل ديالك)';
    if (lower.includes('already registered')) return 'هاد الإيميل ديجا مسجل، جرب تدخل';
    if (lower.includes('at least 6')) return 'كلمة السر خاصها تكون 6 حروف على الأقل';
    if (lower.includes('rate limit') || lower.includes('over_email_send_rate_limit')) return 'تم تجاوز الحد المسموح به مؤقتاً لإرسال البريد، حاول لاحقاً';
    if (lower.includes('email not found') || lower.includes('user not found')) return 'هذا البريد الإلكتروني غير مسجل لدينا';
    if (lower.includes('fetch') || lower.includes('network') || lower.includes('failed to fetch')) return 'تعذر الاتصال بخادم Supabase، تحقق من اتصال الإنترنت أو إعدادات الشبكة';
    if (errObj && errObj.status) return 'خطأ من الخادم (' + errObj.status + '): ' + msg;
    return msg;
  }

  async function submit() {
    const email = $('authEmail').value.trim();
    const password = $('authPass').value;
    const msg = $('authMsg');
    if (!msg) return;

    if (!email) {
      msg.textContent = 'المرجو إدخال البريد الإلكتروني';
      return;
    }

    if (mode !== 'forgot' && !password) {
      msg.textContent = 'المرجو إدخال كلمة السر';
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
          msg.textContent = 'تم إنشاء الحساب ✅ تحقق من بريدك الإلكتروني لتأكيد الحساب ثم قم بتسجيل الدخول.';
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
    if (mode === 'forgot') setMode('login');
    else setMode(mode === 'login' ? 'signup' : 'login');
  };
  if (forgotBtn) forgotBtn.onclick = () => setMode('forgot');
  if (out) out.onclick = () => sb.auth.signOut();

  function update(session) {
    if (box) box.classList.toggle('hidden', !!session);
    if (out) out.classList.toggle('hidden', !session);
  }

  sb.auth.onAuthStateChange((_e, session) => {
    update(session);
  });

  sb.auth.getSession().then(({ data }) => {
    update(data.session);
  }).catch((err) => {
    console.warn('Get session warning:', err);
  });
})();
