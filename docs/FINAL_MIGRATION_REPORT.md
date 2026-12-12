# التقرير النهائي لترحيل SocialX إلى Appwrite (حالة الجاهزية ما قبل النشر السحابي)

- **الفرع المرجعي**: `appwrite-shadow-review-2026-12-07`
- **معرف المشروع على Appwrite**: `6b12205b003a632dc9f6` (`SocialX`)
- **نقطة الاتصال**: `https://fra.cloud.appwrite.io/v1`
- **قاعدة البيانات (`TablesDB`)**: `6b1223940018bf1d501d` (`Production TablesDB`)
- **حاوية التخزين (`Storage Bucket`)**: `socialx_media`
- **المضيف المصرّح به**: `naowfalkasmi-dot.github.io`

---

## 1. الخلاصة التنفيذية

توجد في الفرع طبقة توافق Appwrite، وتعريفات 16 جدولاً، و12 وظيفة خادمية، وأدوات فحص/تصدير محلية. أُصلح في هذه الجولة تمرير مفتاح Appwrite المؤقت `x-appwrite-key` إلى الوظائف الاثنتي عشرة، وأضيفت اختبارات ارتداد لهذا المسار، بما فيها اختبار المفتاح المؤقت للجدولة ورفض المفتاح المزيف. هذا يصف جاهزية الشيفرة للاختبار، لا تشغيل التطبيق على Appwrite.

> **بيان صريح حول التشغيل السحابي**:
> تطبيق SocialX **لم ينتقل إلى Appwrite Cloud ولم يُثبت أنه يعمل سحابياً**. يختار `auth.js` جسر التوافق المبني على Appwrite أولاً (`appwrite/auth-v1.js` و`appwrite/sb-adapter.js`)، ولا يسمح بالرجوع إلى Supabase إلا بعلم صريح مؤقت. تم تحديث بيانات `SHADOW_INTEGRATION_CONFIG` لتطابق هذا المسار. نجح GitHub Actions على commit `57dbdc1d7676ab6f3ce92a95696f7bf3ef6dbf7f` بعدد `84/84` اختباراً؛ هذه اختبارات شيفرة ومحاكاة وليست Cloud E2E. لا يوجد backup قابل للاستعادة تم التحقق منه، ولا تصدير بيانات مستخدمين فعلي، ولا استيراد Auth/Storage/Rows إلى Appwrite. لذلك الحالة **غير جاهزة للإنتاج أو Cutover**.

---

## 2. حالة وحدات الواجهة الأمامية (13 وحدة)

| الوحدة | الدور الوظيفي | تكامل Appwrite المعتمد |
|---|---|---|
| `index.html` | ترتيب تحميل صارم للسكربتات | `appwrite/sdk/browser-client.js` ← `appwrite/config.js` ← `appwrite/auth-v1.js` ← `appwrite/sb-adapter.js` ← `auth.js` قبل جميع وحدات التطبيق |
| `auth.js` | تهيئة `window.sb` + استعادة كلمة السر | يختار جسر Appwrite أولاً؛ الرجوع إلى Supabase يحتاج تفعيلاً صريحاً. هذا يثبت اختيار المسار في الكود فقط، لا جاهزية Appwrite Cloud أو اكتمال الترحيل |
| `settings.js` | الإعدادات وتحديث البريد وكلمة السر وتصدير البيانات | يتحقق من `currentPassword` عند تغيير البريد أو كلمة السر، ويدعم `user_settings` وتصديراً جزئياً عبر `sx_manage_user_data`؛ حذف الحساب الكامل غير منفذ، وواجهة الإعدادات تصرّح بأنه مؤجل |
| `posts.js` | المنشورات، المحفوظات، المخفيات، الإعجابات، التعليقات | يربط `posts`, `post_likes`, `post_comments`, `saved_posts`, `hidden_items` مع عزل المستخدمين، **وتنظيف الملفات المرفوعة تلقائياً عند فشل الإدراج** |
| `composer.js` | محرر المنشورات والصور والريلز والقصص | يرفع إلى `socialx_media` عبر الجسر **وينظف الملفات المرفوعة تلقائياً عند فشل إدراج المنشور أو القصة** |
| `stories.js` | القصص المؤقتة (24 ساعة) | يقرأ `stories` السارية مع تصفية المحظورين ثنائي الاتجاه، **ويمسح `window.__sxMyAvatar` والقائمة عند تسجيل الخروج أو تبديل الحساب** |
| `match.js` | نظام التعارف 18+ | يرفع الصور إلى `socialx_media` بنطاق `match_media`، يتحقق من الملكية، ويعرض الصور عبر بوابة `getMatchMedia` الآمنة فقط |
| `chat.js` | الدردشة الفورية بين المتطابقين | يستدعي `sx_send_message_secure`، يشترك في Appwrite Realtime، وينظف القنوات عند الخروج و`beforeunload`/`pagehide` |
| `inbox.js` | صندوق التطابقات والمحادثات | يعرض صور المتطابقين عبر `getMatchMedia` مع كاش TTL وإبطال فوري عند الحظر، وينظف اشتراكات Realtime |
| `notifications.js` | الإشعارات الفورية والتاريخية | يعرض `like`/`comment`/`follow` **و`match` (`💞 تطابق معك في SocialX Match!`)**، **ويمنع تكرار أحداث Realtime حسب `id`** مع تنظيف القنوات |
| `follows.js` | المتابعة وعداد المتابعين | يربط `follows` عبر `sx_manage_interaction` ويتحقق من الحظر المتبادل |
| `profile.js` | عرض/تعديل البروفايل وصورته | يربط `profiles` ورفع الصور الشخصية عبر `sx_manage_profile` مع التحقق من ملكية الملف |
| `avatars.js` | شبكة صور الأعضاء | يجلب البروفايلات ذات `avatar_url` غير الفارغة عبر الاستعلام المقيّد |

---

## 3. الإصلاحات المنفذة في التدقيق النهائي

1. **إصلاح إشعارات التطابق والتكرار الحي (`notifications.js`)**:
   - معالجة `n.type === 'match'` لعرض أيقونة `💞` وعبارة التطابق بدلاً من السقوط إلى نص المتابعة الافتراضي.
   - منع إدراج الإشعار نفسه مرتين عبر فحص `items.some((x) => String(x.id) === String(n.id))` داخل مستمع Realtime.
   - تسجيل أخطاء `markRead` في حال فشل التحديث بدلاً من ابتلاعها بصمت.
2. **منع الملفات اليتيمة في التخزين (`posts.js` و`composer.js`)**:
   - تتبّع كل مسار ملف مرفوع (`uploadedAssets`) أثناء النشر وحذفه تلقائياً عبر `sb.storage.from(bucket).remove([path])` إذا فشل إدراج السجل في `posts` أو `stories` أو وقع استثناء.
3. **منع وميض الصورة القديمة عند تبديل الحساب (`stories.js`)**:
   - تصفير `window.__sxMyAvatar = ''` وتفريغ `groups` ورفع `loadSeq++` فور تغير المستخدم داخل `setUser(id)`.
4. **تقوية مسار المصادقة والاستعادة (`auth.js` و`appwrite/auth-v1.js`)**:
   - منع الرجوع إلى تحديث كلمة المرور العادي عند غياب رمز الاستعادة أحادي الاستخدام.
   - عدم كشف ما إذا كان البريد مسجلاً عند طلب رابط الاستعادة.
   - رفض تغيير البريد وكلمة السر في الطلب نفسه، وفرض إعادة إدخال كلمة السر الحالية.
   - إضافة اختبارات لاختيار جسر Appwrite، ومنع الرجوع الصامت، وخصوصية الاستعادة.


---

## 4. طبقة البيانات والتخزين والوظائف الخادمية

- **قاعدة البيانات (`16` جدولاً في `TablesDB`)**:
  `profiles`, `posts`, `post_likes`, `post_comments`, `follows`, `match_profiles`, `match_likes`, `match_passes`, `match_blocks`, `match_reports`, `messages`, `stories`, `user_settings`, `notifications`, `saved_posts`, `hidden_items`.
- **التخزين (`socialx_media`)**:
  - باكت واحد بميزة `fileSecurity: true`، `antivirus: true`، `encryption: true`، `stripMetadata: true`، وحظر `svg/html/js`.
  - صور التعارف الخاصة (`match_media`) محمية بصلاحية المالك فقط (`read("user:<id>")`، `delete("user:<id>")`) وتُعرض حصراً عبر بوابة `getMatchMedia` في `sx_manage_match_profile` بعد التحقق من الصلاحية وعدم وجود حظر.
- **الوظائف الاثنتا عشرة (`appwrite.json`)**:
  مغلفة بشكل مستقل مع مجلد `shared/` متزامن لكل وظيفة (عبر `npm run sync-functions`) وبتطبيق **مبدأ أقل صلاحيات ممكنة (Least Privilege)** (تفاصيلها في `docs/APPWRITE_CLOUD_DEPLOYMENT_CHECKLIST.md`).

---

## 5. نتائج الفحوصات الموثقة (المحلية مقابل السحابية)

| نوع الفحص | الأمر | النتيجة | نوع البيئة |
|---|---|---|---|
| فحص الشيفرة والأمان والوظائف المستقلة | `npm run check` | ناجح (`89` ملف JS + `12` وظيفة مستقلة، `0` أسرار مكشوفة) | محلي / فحص ساكن |
| اختبار المخطط والجداول والأمان | `tests/verify-schema-and-security.test.js` | ضمن نجاح `84/84` في CI | GitHub Actions / محاكاة |
| اختبار المصادقة والواجهة ومسارات التطبيق | `tests/appwrite-auth-and-paths.test.js` | ضمن نجاح `84/84` في CI | GitHub Actions / محاكاة |
| اختبار تكامل وضع الظل الأساسي | `tests/shadow-integration.test.js` | ضمن نجاح `84/84` في CI | GitHub Actions / فحص ساكن |
| المعاينة الجافة للمخطط بدون اتصال | `npm run dry-run` | ناجح (`16` جدولاً + `socialx_media`) | محلي فقط |
| فحص وصول نقطة اتصال Appwrite Cloud | `GET https://fra.cloud.appwrite.io/v1/health/version` | استجابة HTTP `200` | سحابي (قراءة صحة فقط) |
| فحص نقطة اتصال Supabase الموروثة | `ouchxygnnujvrncvsagf.supabase.co` | تعذر حل الاسم (`DNS Could not resolve host`) من داخل الحاوية | شبكة الحاوية |
| النشر الفعلي للمخطط والوظائف وترحيل البيانات | `setup-appwrite-schema.js --apply` / `appwrite push` | **لم يُنفّذ**؛ لا يوجد اعتماد تشغيلي أو موافقة محددة على كتابة Cloud حتى الآن | سحابي (محظور حتى اكتمال بوابات الأمان) |
