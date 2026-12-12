(function () {
  const sb = window.sb;
  let me = null;
  const names = {};
  // Legacy localStorage keys are intentionally preserved temporarily without deletion or automatic migration.
  const SAVED_KEY = 'socialx-saved-posts';
  const HIDE_KEY = 'socialx-hidden';
  const SAVED_CACHE_PREFIX = 'socialx-saved-cache-';
  const HIDE_CACHE_PREFIX = 'socialx-hidden-cache-';
  const openComments = new Set();
  const savingInFlight = new Set();
  const hidingInFlight = new Set();
  let savedIds = new Set();
  let hiddenSet = new Set();
  let loadSeq = 0;
  let syncWarning = '';

  const readUserCache = (prefix, uid) => {
    if (!uid) return new Set();
    try {
      const raw = JSON.parse(localStorage.getItem(prefix + uid) || '[]');
      return new Set(Array.isArray(raw) ? raw.map((x) => String(x)) : []);
    } catch (e) {
      return new Set();
    }
  };

  const writeUserCache = (prefix, uid, set) => {
    if (!uid) return;
    try {
      localStorage.setItem(prefix + uid, JSON.stringify(Array.from(set)));
    } catch (e) { /* ignore */ }
  };

  const getSaved = () => savedIds;
  const getHidden = () => hiddenSet;

  function renderSyncWarning() {
    if (typeof document === 'undefined') return;
    let banner = document.getElementById('sxPostsSyncAlert');
    const feedEl = document.getElementById('feed');
    if (!syncWarning) {
      if (banner) banner.classList.add('hidden');
      return;
    }
    if (!banner && feedEl && typeof feedEl.before === 'function') {
      banner = el('div', 'panel pad');
      banner.id = 'sxPostsSyncAlert';
      banner.setAttribute('role', 'status');
      banner.style.cssText = 'border-color:#ff6b81;color:#ffd4dc;display:flex;justify-content:space-between;align-items:center;gap:10px';
      const msgNode = el('span', '', '');
      msgNode.id = 'sxPostsSyncAlertText';
      const retryBtn = el('button', 'ghost', 'إعادة المحاولة');
      retryBtn.onclick = () => load();
      banner.append(msgNode, retryBtn);
      feedEl.before(banner);
    }
    if (banner) {
      banner.classList.remove('hidden');
      const msgNode = document.getElementById('sxPostsSyncAlertText');
      if (msgNode) msgNode.textContent = syncWarning;
      else banner.textContent = syncWarning;
    }
  }

  function resetUserSessionState(nextUserId) {
    me = nextUserId || null;
    Object.keys(names).forEach((k) => delete names[k]);
    openComments.clear();
    savingInFlight.clear();
    hidingInFlight.clear();
    syncWarning = '';
    state.posts = [];
    if (me) {
      savedIds = readUserCache(SAVED_CACHE_PREFIX, me);
      hiddenSet = readUserCache(HIDE_CACHE_PREFIX, me);
    } else {
      savedIds = new Set();
      hiddenSet = new Set();
    }
    renderSyncWarning();
  }

  async function load() {
    if (!me) return;
    const reqUser = me;
    const reqSeq = ++loadSeq;
    const [p, u, svRes, hdRes] = await Promise.all([
      sb.from('posts').select('id,user_id,content,image_url,video_url,created_at,edited_at').order('created_at', { ascending: false }).limit(50),
      sb.from('profiles').select('id,username'),
      sb.from('saved_posts').select('post_id,user_id').eq('user_id', reqUser),
      sb.from('hidden_items').select('target_id,target_type,user_id').eq('user_id', reqUser)
    ]);
    if (reqUser !== me || reqSeq !== loadSeq) return;

    if (p.error) {
      console.error(p.error);
      syncWarning = 'تعذر الاتصال بـ Appwrite لتحميل المنشورات: تم الإبقاء على بياناتك المعروضة دون فقدان.';
      renderSyncWarning();
      return;
    }

    ((u && u.data) || []).forEach((x) => { names[x.id] = x.username; });
    if (names[reqUser]) state.name = names[reqUser];

    const warnings = [];
    if (svRes && svRes.error) {
      console.error(svRes.error);
      warnings.push('المحفوظات');
    } else {
      const nextSaved = new Set();
      ((svRes && svRes.data) || []).forEach((row) => {
        if ((!row.user_id || row.user_id === reqUser) && row.post_id) {
          nextSaved.add(String(row.post_id));
        }
      });
      savedIds = nextSaved;
      writeUserCache(SAVED_CACHE_PREFIX, reqUser, savedIds);
    }

    if (hdRes && hdRes.error) {
      console.error(hdRes.error);
      warnings.push('العناصر المخفية');
    } else {
      const nextHidden = new Set();
      ((hdRes && hdRes.data) || []).forEach((row) => {
        if ((!row.user_id || row.user_id === reqUser) && row.target_id) {
          const prefix = row.target_type === 'comment' ? 'c:' : 'p:';
          nextHidden.add(prefix + String(row.target_id));
        }
      });
      hiddenSet = nextHidden;
      writeUserCache(HIDE_CACHE_PREFIX, reqUser, hiddenSet);
    }

    syncWarning = warnings.length
      ? 'تعذر مزامنة ' + warnings.join(' و') + ' مع Appwrite: تم الإبقاء على بيانات الجلسة دون فقدان.'
      : '';
    renderSyncWarning();

    const ids = p.data.map((r) => r.id);
    let likes = [];
    let comments = [];
    if (ids.length) {
      const [l, c] = await Promise.all([
        sb.from('post_likes').select('post_id,user_id').in('post_id', ids),
        sb.from('post_comments').select('id,post_id,user_id,body,created_at,edited_at').in('post_id', ids).order('created_at', { ascending: true })
      ]);
      if (reqUser !== me || reqSeq !== loadSeq) return;
      likes = l.data || [];
      comments = c.data || [];
    }
    const likeCount = {};
    const likedByMe = new Set();
    likes.forEach((x) => {
      const k = String(x.post_id);
      likeCount[k] = (likeCount[k] || 0) + 1;
      if (x.user_id === reqUser) likedByMe.add(k);
    });
    const byPost = {};
    comments.forEach((c) => {
      const k = String(c.post_id);
      (byPost[k] = byPost[k] || []).push({
        id: c.id,
        author: names[c.user_id] || 'مستخدم',
        text: c.body,
        edited: !!c.edited_at,
        mine: c.user_id === reqUser
      });
    });

    const saved = getSaved();
    state.posts = p.data.reverse().map((r) => {
      const k = String(r.id);
      return {
        id: r.id,
        author: names[r.user_id] || 'مستخدم',
        text: r.content || '',
        image: r.image_url || null,
        video: r.video_url || null,
        date: r.created_at,
        edited: !!r.edited_at,
        likes: likeCount[k] || 0,
        liked: likedByMe.has(k),
        saved: saved.has(k),
        commentRows: byPost[k] || [],
        comments: [],
        mine: r.user_id === reqUser
      };
    });
    render();
  }

  window.sxReloadPosts = load;

  /* ---------- قائمة الإجراءات (بحال فيسبوك) ---------- */
  async function toggleSavePost(p) {
    if (!me) { alert('خاصك تسجل الدخول أولا'); return; }
    const actorId = me;
    const key = String(p.id);
    if (savingInFlight.has(key)) return;

    const wasSaved = savedIds.has(key) || !!p.saved;
    savingInFlight.add(key);
    p.saved = !wasSaved;
    if (p.saved) savedIds.add(key); else savedIds.delete(key);
    render();

    try {
      const r = wasSaved
        ? await sb.from('saved_posts').delete().eq('post_id', p.id).eq('user_id', actorId)
        : await sb.from('saved_posts').insert({ post_id: p.id });
      if (r && r.error) throw r.error;
      if (me === actorId) {
        writeUserCache(SAVED_CACHE_PREFIX, actorId, savedIds);
      }
    } catch (err) {
      if (me === actorId) {
        p.saved = wasSaved;
        if (wasSaved) savedIds.add(key); else savedIds.delete(key);
        render();
      }
      alert('تعذر تحديث الحفظ عبر Appwrite: ' + (err && err.message ? err.message : String(err)));
    } finally {
      savingInFlight.delete(key);
    }
  }

  async function hideTarget(targetId, targetType, keepPostKey) {
    if (!me) { alert('خاصك تسجل الدخول أولا'); return; }
    const actorId = me;
    const rawId = String(targetId);
    const kind = targetType === 'comment' ? 'comment' : 'post';
    const itemKey = (kind === 'comment' ? 'c:' : 'p:') + rawId;
    if (hiddenSet.has(itemKey) || hidingInFlight.has(itemKey)) return;

    hidingInFlight.add(itemKey);
    hiddenSet.add(itemKey);
    if (keepPostKey) openComments.add(keepPostKey);
    render();

    try {
      const r = await sb.from('hidden_items').insert({ target_id: rawId, target_type: kind });
      if (r && r.error) throw r.error;
      if (me === actorId) {
        writeUserCache(HIDE_CACHE_PREFIX, actorId, hiddenSet);
      }
    } catch (err) {
      if (me === actorId) {
        hiddenSet.delete(itemKey);
        if (keepPostKey) openComments.add(keepPostKey);
        render();
      }
      alert('تعذر إخفاء العنصر عبر Appwrite: ' + (err && err.message ? err.message : String(err)));
    } finally {
      hidingInFlight.delete(itemKey);
    }
  }

  const hide = (k) => {
    if (typeof k !== 'string') return;
    if (k.startsWith('c:')) return hideTarget(k.slice(2), 'comment');
    if (k.startsWith('p:')) return hideTarget(k.slice(2), 'post');
    return hideTarget(k, 'post');
  };

  async function copyText(t) {
    try {
      await navigator.clipboard.writeText(t);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = t;
      document.body.append(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e2) { /* ignore */ }
      ta.remove();
    }
  }

  function sheet(items) {
    const back = el('div');
    back.style.cssText =
      'position:fixed;inset:0;background:#000a;z-index:30;display:grid;place-items:center;padding:16px';
    const box = el('div');
    box.style.cssText =
      'width:min(100%,340px);display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:28px;' +
      'background:rgba(33,23,47,.94);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);' +
      'border:1px solid #5d3b7a;box-shadow:0 20px 60px #000a';
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
    }
    items.forEach(([text, fn, danger]) => {
      const b = el('button', '', text);
      b.style.cssText =
        'padding:15px;border-radius:22px;border:0;background:#3a2b52;font-size:16px;color:' +
        (danger ? '#ff6b81' : '#fff');
      b.onclick = () => { close(); fn(); };
      box.append(b);
    });
    back.onclick = (e) => { if (e.target === back) close(); };
    document.addEventListener('keydown', onKey);
    back.append(box);
    document.body.append(back);
  }

  // ضغطة طويلة / كليك يمين / زر ⋯
  function attachMenu(node, open) {
    let timer = null;
    const stop = () => { clearTimeout(timer); timer = null; };
    node.style.webkitTouchCallout = 'none';
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); open(); });
    node.addEventListener('touchstart', () => { stop(); timer = setTimeout(open, 450); }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach((ev) => node.addEventListener(ev, stop, { passive: true }));
  }

  function moreButton(open) {
    const b = el('button', 'ghost', '⋯');
    b.title = 'خيارات';
    b.style.cssText = 'padding:2px 10px;font-weight:900';
    b.onclick = open;
    return b;
  }

  /* ---------- رسم المنشورات (لايكات وتعليقات حقيقية) ---------- */
  window.renderPosts = function (target, posts) {
    target.replaceChildren();
    const hidden = getHidden();
    posts = posts.filter((p) => !hidden.has('p:' + p.id));
    if (!posts.length) {
      target.append(el('div', 'panel empty', 'ما كاين حتى منشور هنا دابا ✨'));
      return;
    }
    posts.forEach((p) => {
      const key = String(p.id);
      const card = el('article', 'panel');
      const head = el('div', 'post-head');
      const av = el('div', 'avatar', (p.author || 'S')[0].toUpperCase());
      const info = el('div');
      info.append(
        el('strong', '', p.author || 'مستخدم'),
        el('small', '', new Date(p.date).toLocaleString('ar-MA') + (p.edited ? ' · تم التعديل' : ''))
      );
      head.append(av, info);
      const postText = el('div', 'post-text', p.text);
      const openPostMenu = () => {
        const items = [];
        items.push(['📋 نسخ النص', () => copyText(p.text)]);
        items.push([p.saved ? '★ إلغاء الحفظ' : '☆ حفظ المنشور', () => { toggleSavePost(p); }]);
        if (p.mine) {
          items.push(['✎ تعديل المنشور', async () => {
            const v = prompt('عدل المنشور', p.text);
            if (v === null) return;
            const t = v.trim();
            if (!t) { alert('المنشور ما يمكنش يكون خاوي'); return; }
            if (t.length > 1500) { alert('المنشور طويل (الأقصى 1500 حرف)'); return; }
            if (t === p.text) return;
            const r = await sb.from('posts').update({ content: t, edited_at: new Date().toISOString() }).eq('id', p.id);
            if (r.error) { alert('وقع مشكل: ' + r.error.message); return; }
            p.text = t;
            p.edited = true;
            render();
          }]);
          items.push(['🗑 حذف المنشور', async () => {
            if (!confirm('واش متأكد بغيتي تحذف هاد المنشور؟')) return;
            const r = await sb.from('posts').delete().eq('id', p.id);
            if (r.error) { alert('وقع مشكل: ' + r.error.message); return; }
            const m = (p.image || '').match(/\/post-images\/(.+)$/);
            if (m) sb.storage.from('post-images').remove([decodeURIComponent(m[1])]);
            const mv = (p.video || '').match(/\/post-videos\/(.+)$/);
            if (mv) sb.storage.from('post-videos').remove([decodeURIComponent(mv[1])]);
            savedIds.delete(key);
            hiddenSet.delete('p:' + key);
            if (Array.isArray(p.commentRows)) {
              p.commentRows.forEach((c) => hiddenSet.delete('c:' + c.id));
            }
            if (me) {
              writeUserCache(SAVED_CACHE_PREFIX, me, savedIds);
              writeUserCache(HIDE_CACHE_PREFIX, me, hiddenSet);
            }
            state.posts = state.posts.filter((x) => String(x.id) !== key);
            render();
          }, true]);
        } else {
          items.push(['🫥 إخفاء من عندي', () => { hideTarget(p.id, 'post'); }]);
        }
        sheet(items);
      };
      const pm = moreButton(openPostMenu);
      pm.style.marginInlineStart = 'auto';
      head.append(pm);
      attachMenu(postText, openPostMenu);
      card.append(head, postText);
      if (!p.video && p.image && /^https:\/\//i.test(p.image)) {
        const im = el('img', 'post-img');
        im.src = p.image;
        im.alt = 'صورة المنشور';
        im.loading = 'lazy';
        im.referrerPolicy = 'no-referrer';
        card.append(im);
      }
      if (p.video && /^https:\/\//i.test(p.video)) {
        const vd = document.createElement('video');
        vd.src = p.video;
        vd.controls = true;
        vd.playsInline = true;
        vd.preload = 'metadata';
        if (p.image && /^https:\/\//i.test(p.image)) vd.poster = p.image;
        vd.style.cssText = 'width:100%;max-height:560px;display:block;background:#000;object-fit:contain';
        card.append(vd);
      }

      const rows = p.commentRows || [];
      const hiddenSet = getHidden();
      const visibleRows = rows.filter((c) => !hiddenSet.has('c:' + c.id));
      const actions = el('div', 'actions');
      const like = el('button', p.liked ? 'liked' : '', '♥ ' + (p.likes || 0));
      const comment = el('button', '', '◉ تعليق ' + visibleRows.length);
      const bookmark = el('button', '', '☆ ' + (p.saved ? 'محفوظ' : 'حفظ'));

      like.onclick = async () => {
        if (!me) return;
        like.disabled = true;
        const was = p.liked;
        p.liked = !was;
        p.likes = Math.max(0, (p.likes || 0) + (p.liked ? 1 : -1));
        render();
        const r = was
          ? await sb.from('post_likes').delete().eq('post_id', p.id).eq('user_id', me)
          : await sb.from('post_likes').insert({ post_id: p.id });
        if (r.error) {
          p.liked = was;
          p.likes = Math.max(0, (p.likes || 0) + (was ? 1 : -1));
          render();
          alert('وقع مشكل: ' + r.error.message);
        }
      };

      bookmark.onclick = () => {
        toggleSavePost(p);
      };

      actions.append(like, comment, bookmark);
      card.append(actions);

      const box = el('div', openComments.has(key) ? 'comments' : 'comments hidden');

      const form = el('form', 'comment-form');
      const input = el('input');
      input.placeholder = 'اكتب تعليقاً...';
      input.maxLength = 300;
      const send = el('button', 'btn', 'إرسال');
      send.type = 'submit';
      form.append(input, send);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!v || !me) return;
        send.disabled = true;
        const r = await sb.from('post_comments').insert({ post_id: p.id, body: v }).select('id').single();
        if (r.error) { send.disabled = false; alert('وقع مشكل: ' + r.error.message); return; }
        (p.commentRows = p.commentRows || []).push({ id: r.data.id, author: state.name, text: v, mine: true });
        openComments.add(key);
        render();
      };

      visibleRows.forEach((c) => {
        const line = el('div', 'comment');
        line.style.userSelect = 'none';
        line.append(el('strong', '', c.author + ': '), document.createTextNode(c.text));
        if (c.edited) line.append(el('small', 'hint', ' (معدّل)'));

        const openCommentMenu = () => {
          const items = [];
          items.push(['↩ رد', () => {
            input.value = '@' + c.author + ' ';
            input.focus();
          }]);
          if (c.mine) {
            items.push(['✎ تعديل', async () => {
              const v = prompt('عدل التعليق', c.text);
              if (v === null) return;
              const t = v.trim();
              if (!t || t.length > 300) { alert('التعليق خاصو يكون من 1 حتى 300 حرف'); return; }
              if (t === c.text) return;
              const r = await sb.from('post_comments').update({ body: t, edited_at: new Date().toISOString() }).eq('id', c.id);
              if (r.error) { alert('وقع مشكل: ' + r.error.message); return; }
              c.text = t;
              c.edited = true;
              openComments.add(key);
              render();
            }]);
            items.push(['🗑 حذف', async () => {
              const r = await sb.from('post_comments').delete().eq('id', c.id);
              if (r.error) { alert('وقع مشكل: ' + r.error.message); return; }
              p.commentRows = rows.filter((x) => x.id !== c.id);
              openComments.add(key);
              render();
            }, true]);
          }
          items.push(['📋 نسخ النص', () => copyText(c.text)]);
          if (!c.mine) items.push(['🫥 إخفاء من عندي', () => { hideTarget(c.id, 'comment', key); }]);
          sheet(items);
        };
        const cm = moreButton(openCommentMenu);
        cm.style.marginInlineStart = '8px';
        line.append(cm);
        attachMenu(line, openCommentMenu);
        box.append(line);
      });

      box.append(form);

      comment.onclick = () => {
        box.classList.toggle('hidden');
        if (box.classList.contains('hidden')) openComments.delete(key); else openComments.add(key);
      };
      card.append(box);
      target.append(card);
    });
  };

  function resizeToJpeg(file, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * k));
        const h = Math.max(1, Math.round(img.height * k));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('تعذر معالجة الصورة'))), 'image/jpeg', 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('الصورة غير صالحة')); };
      img.src = url;
    });
  }

  /* ---------- اختيار نوع النشر: منشور / صورة / ريل ---------- */
  const $m = (id) => document.getElementById(id);
  const photoInput = $m('photo');
  const previewImg = $m('preview');
  const photoLabel = document.querySelector('label[for="photo"]');
  const modalTitle = document.querySelector('#modal h2');
  const modalHint = Array.from(document.querySelectorAll('#modal .hint')).find((h) => h.textContent.includes('ميغابايت'));
  let mode = 'text';

  const videoWrap = el('div');
  const videoLabel = el('label', '', 'اختار فيديو (حتى 90 ثانية و30 ميغابايت)');
  const videoInput = document.createElement('input');
  videoInput.type = 'file';
  videoInput.accept = 'video/mp4,video/webm,video/quicktime';
  videoInput.id = 'reelFile';
  videoLabel.htmlFor = 'reelFile';
  const videoPreview = document.createElement('video');
  videoPreview.controls = true;
  videoPreview.playsInline = true;
  videoPreview.className = 'hidden';
  videoPreview.style.cssText = 'width:100%;max-height:260px;border-radius:12px;margin:8px 0;background:#000';
  videoWrap.append(videoLabel, videoInput, videoPreview);
  previewImg.after(videoWrap);

  function resetMedia() {
    photoInput.value = '';
    previewImg.classList.add('hidden');
    videoInput.value = '';
    videoPreview.removeAttribute('src');
    videoPreview.classList.add('hidden');
  }

  function openFor(m) {
    mode = m;
    resetMedia();
    if (modalTitle) modalTitle.textContent = m === 'photo' ? 'صورة جديدة' : m === 'reel' ? 'ريل جديد' : 'منشور جديد';
    if (photoLabel) photoLabel.classList.toggle('hidden', m !== 'photo');
    photoInput.classList.toggle('hidden', m !== 'photo');
    videoWrap.classList.toggle('hidden', m !== 'reel');
    if (modalHint) modalHint.textContent = m === 'photo' ? 'كنصغرو الصورة أوتوماتيكيا قبل الرفع.' : m === 'reel' ? 'ريل: فيديو قصير للجميع.' : '';
    $m('content').placeholder = m === 'text' ? 'شارك أفكارك...' : 'أضف وصفا (اختياري)...';
    $m('modal').classList.remove('hidden');
    $m('content').focus();
    if (m === 'photo') photoInput.click();
    if (m === 'reel') videoInput.click();
  }

  function chooser() {
    if (!me) { alert('خاصك تسجل الدخول أولا'); return; }
    sheet([
      ['✍️ منشور', () => openFor('text')],
      ['🖼️ صورة', () => openFor('photo')],
      ['🎬 ريل (فيديو)', () => openFor('reel')]
    ]);
  }
  $m('newPost').onclick = chooser;
  $m('composer').onclick = chooser;

  photoInput.onchange = () => {
    const f = photoInput.files[0];
    if (!f) { previewImg.classList.add('hidden'); return; }
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
      alert('خاص تكون صورة JPG أو PNG أو WEBP');
      photoInput.value = '';
      previewImg.classList.add('hidden');
      return;
    }
    if (f.size > 15 * 1024 * 1024) {
      alert('الصورة كبيرة بزاف (الأقصى 15 ميغابايت)');
      photoInput.value = '';
      previewImg.classList.add('hidden');
      return;
    }
    previewImg.src = URL.createObjectURL(f);
    previewImg.classList.remove('hidden');
  };

  function videoDuration(url) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.preload = 'metadata';
      const done = (d) => { v.removeAttribute('src'); resolve(d); };
      v.onloadedmetadata = () => done(v.duration);
      v.onerror = () => done(NaN);
      setTimeout(() => done(NaN), 8000);
      v.src = url;
    });
  }

  videoInput.onchange = async () => {
    const f = videoInput.files[0];
    if (!f) { videoPreview.classList.add('hidden'); return; }
    if (!/^video\/(mp4|webm|quicktime)$/.test(f.type)) {
      alert('الفيديو خاصو يكون MP4 أو WEBM أو MOV');
      videoInput.value = '';
      return;
    }
    if (f.size > 30 * 1024 * 1024) {
      alert('الفيديو كبير بزاف (الأقصى 30 ميغابايت)');
      videoInput.value = '';
      return;
    }
    const url = URL.createObjectURL(f);
    const d = await videoDuration(url);
    if (Number.isFinite(d) && d > 90) {
      alert('الفيديو طويل بزاف (الأقصى 90 ثانية)');
      videoInput.value = '';
      URL.revokeObjectURL(url);
      return;
    }
    videoPreview.src = url;
    videoPreview.classList.remove('hidden');
  };

  let publishing = false;
  $m('publish').onclick = async () => {
    if (publishing || !me) return;
    const text = $m('content').value.trim();
    const file = mode === 'photo' ? photoInput.files[0] : null;
    const vfile = mode === 'reel' ? videoInput.files[0] : null;
    if (mode === 'text' && !text) { alert('كتب شي حاجة'); return; }
    if (mode === 'photo' && !file) { alert('اختار صورة'); return; }
    if (mode === 'reel' && !vfile) { alert('اختار فيديو'); return; }

    publishing = true;
    const btn = $m('publish');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'كننشر...';
    const uploadedAssets = [];
    const cleanupUploadedAssets = async () => {
      for (const a of uploadedAssets) {
        try { await sb.storage.from(a.bucket).remove([a.path]); } catch (_e) { /* ignore */ }
      }
    };
    try {
      let imageUrl = null;
      let videoUrl = null;
      if (file) {
        const blob = await resizeToJpeg(file, 1280);
        const path = me + '/' + Date.now() + '.jpg';
        const up = await sb.storage.from('post-images').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
        if (up.error) { alert('وقع مشكل فـ رفع الصورة: ' + up.error.message); return; }
        uploadedAssets.push({ bucket: 'post-images', path });
        imageUrl = sb.storage.from('post-images').getPublicUrl(path).data.publicUrl;
      }
      if (vfile) {
        const ext = vfile.type === 'video/webm' ? 'webm' : vfile.type === 'video/quicktime' ? 'mov' : 'mp4';
        const path = me + '/' + Date.now() + '.' + ext;
        const up = await sb.storage.from('post-videos').upload(path, vfile, { contentType: vfile.type, upsert: false });
        if (up.error) { await cleanupUploadedAssets(); alert('وقع مشكل فـ رفع الفيديو: ' + up.error.message); return; }
        uploadedAssets.push({ bucket: 'post-videos', path });
        videoUrl = sb.storage.from('post-videos').getPublicUrl(path).data.publicUrl;
      }
      const { error } = await sb.from('posts').insert({ content: text || (videoUrl ? '🎬' : '📷'), image_url: imageUrl, video_url: videoUrl });
      if (error) { await cleanupUploadedAssets(); alert('وقع مشكل: ' + error.message); return; }
      $m('content').value = '';
      resetMedia();
      $m('count').textContent = '0 / 1500';
      $m('modal').classList.add('hidden');
      load();
    } catch (e) {
      await cleanupUploadedAssets();
      alert('وقع مشكل: ' + e.message);
    } finally {
      publishing = false;
      btn.disabled = false;
      btn.textContent = label;
    }
  };

  document.getElementById('editName').onclick = async () => {
    if (!me) return;
    const name = prompt('شنو الاسم اللي بغيتي؟ (من 3 حتى 20: حروف، أرقام أو _)', state.name);
    if (!name) return;
    const v = name.trim();
    if (!/^[\p{L}\p{N}_]{3,20}$/u.test(v)) {
      alert('الاسم خاصو يكون من 3 حتى 20 حرف، غير حروف وأرقام و _');
      return;
    }
    const { error } = await sb.from('profiles').update({ username: v }).eq('id', me);
    if (error) { alert('وقع مشكل: ' + error.message); return; }
    state.name = v;
    load();
  };

  sb.auth.onAuthStateChange((_e, s) => {
    const nextMe = s && s.user ? s.user.id : null;
    if (nextMe !== me) {
      resetUserSessionState(nextMe);
    }
    if (nextMe) setTimeout(load, 0);
    else { state.posts = []; render(); }
  });
  sb.auth.getSession().then(({ data }) => {
    const nextMe = data && data.session && data.session.user ? data.session.user.id : null;
    if (nextMe !== me) {
      resetUserSessionState(nextMe);
    }
    if (nextMe) load();
  });
})();
