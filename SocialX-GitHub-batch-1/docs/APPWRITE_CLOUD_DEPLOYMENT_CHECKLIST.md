# قائمة التحقق وخطة النشر السحابي لمشروع SocialX على Appwrite

- **الفرع المرجعي**: `appwrite-shadow-review-2026-12-07`
- **حالة المرحلة الحالية**: تدقيق ما قبل النشر وإصلاح الأخطاء مكتملان محلياً (`53/53` اختباراً محلياً ناجحاً)؛ **لم يُنفَّذ أي نشر أو كتابة على Appwrite Cloud بعد**.
- **رموز الحالة المستخدمة لكل خطوة**:
  - `جاهزة`: تم إعداد الشيفرة/التكوين محلياً والتحقق منه عبر الاختبارات والفحوص المؤتمتة.
  - `تحتاج إعداداً`: تتطلب إجراءً يدوياً في لوحة تحكم Appwrite Console أو تمرير قيم بيئة/مفاتيح تشغيلية قبل النشر أو أثنائه.
  - `لم تُختبر`: لم تُختبر بعد مقابل خادم Appwrite Cloud الفعلي (اختُبرت محلياً فقط عبر المحاكاة أو لم تُشغّل حياً).

---

## 1. إعداد المشروع في Appwrite Console

| # | الخطوة | التفاصيل والإجراء المطلوب | الحالة |
|---|---|---|---|
| 1.1 | تثبيت معرف المشروع ونقطة الاتصال | المشروع `6b12205b003a632dc9f6` (`SocialX`) على `https://fra.cloud.appwrite.io/v1` في `appwrite.json` و`appwrite/config.js` (تم التحقق من استجابة `/v1/health/version` بـ `200`). | `جاهزة` |
| 1.2 | التحقق من وجود قاعدة البيانات | التأكد من وجود قاعدة البيانات `6b1223940018bf1d501d` (`Production TablesDB`) أو تمرير `APPWRITE_DATABASE_ID` إذا تغيّر المعرف. | `تحتاج إعداداً` |
| 1.3 | إنشاء Server API Key للتجهيز فقط | إنشاء مفتاح مؤقت بصلاحيات (`databases.read`, `databases.write`, `tables.read`, `tables.write`, `columns.write`, `indexes.write`, `buckets.read`, `buckets.write`) لتشغيل `setup-appwrite-schema.js --apply` فقط دون حفظه في Git أو أي ملف متصفح. | `تحتاج إعداداً` |
| 1.4 | إعداد مزود المصادقة (Email/Password) | التأكد من تفعيل Email/Password في Auth > Settings، وضبط الحد الأدنى لكلمة المرور (8 أحرف) وحدود الجلسات، والتحقق من تفعيل قالب البريد لاستعادة كلمة السر. | `تحتاج إعداداً` |
| 1.5 | تفعيل فحص الكود والأمان المحلي | التحقق من عدم تسرب أي مفتاح إداري أو إشارة إلى `process` في ملفات المتصفح عبر `npm run check` (`89` ملفاً مفحوصاً). | `جاهزة` |

---

## 2. المنصات والنطاقات المسموحة (Platforms & Redirect URLs)

| # | الخطوة | التفاصيل والإجراء المطلوب | الحالة |
|---|---|---|---|
| 2.1 | إضافة منصة Web لإنتاج GitHub Pages | في Console > Overview > Platforms > Add Platform > Web، إضافة المضيف `naowfalkasmi-dot.github.io` (مطابق لـ `allowedOrigins` في `appwrite/config.js`). | `تحتاج إعداداً` |
| 2.2 | إضافة نطاقات المعاينة المحلية عند الاختبار | إضافة `localhost` و`127.0.0.1` إذا تقرر اختبار النسخة الحية من خادم محلي (مع عدم تعريض السماح لـ `*`). | `تحتاج إعداداً` |
| 2.3 | ضبط Redirect URLs لاستعادة كلمة السر | التأكد من قبول روابط العودة الرسمية مثل `https://naowfalkasmi-dot.github.io/` عند استدعاء `createRecovery` وتمرير `userId` و`secret` بشكل صحيح لـ `getRecoveryParams`. | `تحتاج إعداداً` |
| 2.4 | فحص استخراج معاملات الاستعادة محلياً | تم التحقق من `resetPasswordForEmail` و`getRecoveryParams` و`completePasswordRecovery` في بيئة المحاكاة (`tests/appwrite-auth-and-paths.test.js`). | `جاهزة` |

---

## 3. تهيئة قاعدة البيانات (16 جدولاً) والتخزين (`socialx_media`)

| # | الخطوة | التفاصيل والإجراء المطلوب | الحالة |
|---|---|---|---|
| 3.1 | مطابقة تعريفات الجداول والأعمدة والفهارس الـ 16 | تشمل: `profiles`, `posts`, `post_likes`, `post_comments`, `follows`, `match_profiles`, `match_likes`, `match_passes`, `match_blocks`, `match_reports`, `messages`, `stories`, `user_settings`, `notifications`, `saved_posts`, `hidden_items` في `setup-appwrite-schema.js`. | `جاهزة` |
| 3.2 | تشغيل الفحص الجاف قبل أي تطبيق | تنفيذ `npm run dry-run` محلياً للتأكد من عدم وجود أي عمليات حذف (`deleteTable`/`deleteColumn`/`deleteIndex`/`deleteBucket`). | `جاهزة` |
| 3.3 | تنفيذ الفحص الجاف مقابل السحابة | تمرير `APPWRITE_API_KEY` في بيئة طرفية آمنة وتشغيل `node setup-appwrite-schema.js --dry-run` لمراجعة `diff` السحابي قبل أي كتابة. | `لم تُختبر` |
| 3.4 | تطبيق المخطط غير التدميري على السحابة | تشغيل `node setup-appwrite-schema.js --apply` (يُنشئ الناقص فقط مع `rowSecurity: true` و`fileSecurity: true` وملف checkpoint دون حذف بيانات قائمة). | `تحتاج إعداداً` |
| 3.5 | التحقق من عزل باكت `socialx_media` | التأكد أن صلاحيات الباكت هي `create("users")` فقط، مع `fileSecurity: true` و`antivirus: true` و`encryption: true` و`stripMetadata: true` وحظر صيغ `svg/html/js`. | `جاهزة` |
| 3.6 | منع تسرب قراءة الباكت سحابياً | التأكد بعد `--apply` في Console > Storage > `socialx_media` من عدم وجود `read("any")` أو `read("users")` على مستوى الباكت. | `لم تُختبر` |

---

## 4. مصفوفة صلاحيات الوظائف الاثنتي عشرة (Least-Privilege Permissions Matrix)

لتطبيق مبدأ الأمان بأقل صلاحيات ممكنة (Least Privilege)، تم التحقق من جميع استدعاءات SDK داخل كل وظيفة وتخصيص الصلاحيات بدقة:

| الوظيفة (`$id`) | الصلاحيات (Scopes) الممنوحة | سبب الحاجة لكل صلاحية وتبريرها المعماري |
|---|---|---|
| `sx_manage_profile` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write`, `files.read`, `files.write` | التحقق من هوية المستدعي (`users.get`)، قراءة/كتابة جدول `profiles`، وإدارة صور الأفاتار في `socialx_media`. |
| `sx_manage_post` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write`, `files.read`, `files.write` | التحقق من هوية المستدعي، قراءة/كتابة `posts`، وإرفاق/حذف وسائط المنشورات والريلز في `socialx_media` (بما فيها تنظيف الملف عند فشل النشر). |
| `sx_manage_interaction` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي وإدارة `post_likes`, `post_comments`, `follows` دون أي وصول للتخزين. |
| `sx_create_notification` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي وإنشاء/تعليم `notifications` مع منع التكرار عبر `event_key` دون التخزين. |
| `sx_manage_story` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write`, `files.read`, `files.write` | التحقق من هوية المستدعي، إنشاء/حذف `stories` (24 ساعة)، وإدارة وسائط القصص في `socialx_media`. |
| `sx_clean_expired_stories` | `tables.read`, `tables.write`, `rows.read`, `rows.write`, `files.read`, `files.write` | وظيفة CRON مجدولة (`execute: []`, `0 * * * *`) تحذف القصص المنتهية وملفاتها فقط دون استدعاء `users.get`. |
| `sx_manage_match_profile` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write`, `files.read`, `files.write` | التحقق من هوية المستدعي، إدارة `match_profiles` (18–100)، وتشغيل بوابة `getMatchMedia` الآمنة لقراءة صور `match_media`. |
| `sx_handle_match_swipe` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي ومعالجة `match_likes`, `match_passes` وإشعار التطابق دون تخزين. |
| `sx_manage_match_safety` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي وإدارة `match_blocks` وإعادة التمرير دون تخزين. |
| `sx_submit_report` | `users.read`, `teams.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي، إرسال `match_reports`، والتحقق من عضوية فريق المشرفين عبر `teams.listMemberships` فقط. |
| `sx_send_message_secure` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي وإرسال/قراءة `messages` بين المتطابقين غير المحظورين دون تخزين. |
| `sx_manage_user_data` | `users.read`, `tables.read`, `tables.write`, `rows.read`, `rows.write` | التحقق من هوية المستدعي وإدارة `user_settings`, `saved_posts`, `hidden_items` وتصدير البيانات دون تخزين. |

---

## 5. نشر الوظائف الاثنتي عشرة ومتغيرات البيئة

| # | الخطوة | التفاصيل والإجراء المطلوب | الحالة |
|---|---|---|---|
| 5.1 | تغليف الوظائف المستقل في `appwrite.json` | تحتوي `appwrite.json` على 12 وظيفة (`runtime: node-22`, `entrypoint: main.js`, `commands: npm install`, مع `shared/*` متزامن عبر `npm run sync-functions` و`node-appwrite ^32.6.0`). | `جاهزة` |
| 5.2 | نشر الوظائف عبر Appwrite CLI | تسجيل الدخول عبر `appwrite login` ثم نشر الوظائف الاثنتي عشرة عبر `appwrite push functions` من جذر المشروع. | `تحتاج إعداداً` |
| 5.3 | التحقق من CRON تنظيف القصص المنتهية | الوظيفة `sx_clean_expired_stories` مضبوطة بجدول `0 * * * *` و`execute: []`. يلزم تفعيل التحقق عبر `x-appwrite-key` أو `APPWRITE_CRON_SECRET` في إعدادات الوظيفة. | `تحتاج إعداداً` |
| 5.4 | اختبار بناء وتحميل الوظائف الاثنتي عشرة محلياً | تم التحقق من استقلالية كل مجلد وظيفة وصحة exports (`handle` و`default`) بدون استيراد من خارج مجلد الوظيفة. | `جاهزة` |
| 5.5 | التحقق من تنفيذ الوظائف على السحابة | تشغيل اختبار دخاني لـ `createExecution` على السحابة بعد النشر. | `لم تُختبر` |

### مصفوفة متغيرات البيئة لكل وظيفة (تُضبط في Appwrite Console > Functions > Settings > Variables)

| الوظيفة (`$id`) | المتغيرات الإلزامية | المتغيرات الاختيارية | ملاحظات الأمان |
|---|---|---|---|
| `sx_manage_profile` | `APPWRITE_API_KEY` (أو Dynamic API Key)، `APPWRITE_DATABASE_ID` | `APPWRITE_BUCKET_ID`, `SX_SOCIAL_READ_VISIBILITY` | يُحفظ السر في Console فقط (Secret = Yes) |
| `sx_manage_post` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID` | `SX_SOCIAL_READ_VISIBILITY` | يتحقق من ملكية الملف ونطاقه المعتمد |
| `sx_manage_interaction` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | `SX_SOCIAL_READ_VISIBILITY` | يفرض عزل المحظورين قبل الإشعار والتفاعل |
| `sx_create_notification` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | — | يثبت وقوع الحدث الفعلي ويمنع التكرار بـ `event_key` |
| `sx_manage_story` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID` | `SX_SOCIAL_READ_VISIBILITY` | يحسب `expires_at` (24 ساعة) على الخادم فقط |
| `sx_clean_expired_stories` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID`, `APPWRITE_CRON_SECRET` | — | مشغل CRON فقط (`0 * * * *`) ويتطلب إثبات سر الخادم |
| `sx_manage_match_profile` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID` | `SX_SOCIAL_READ_VISIBILITY` | يشغّل بوابة `getMatchMedia` لصور `match_media` الخاصة |
| `sx_handle_match_swipe` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | — | يفرض العمر 18–100 ويولد إشعار التطابق المتبادل |
| `sx_manage_match_safety` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | — | يدير الحظر ثنائي الاتجاه وإعادة التمرير |
| `sx_submit_report` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | `SX_MATCH_REPORTS_ACCESS`, `SX_ADMINS_TEAM_ID` | إذا استُخدم فريق مشرفين يجب ضبط `SX_MATCH_REPORTS_ACCESS=admins_team` و`SX_ADMINS_TEAM_ID` |
| `sx_send_message_secure` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | — | يشترط التطابق المتبادل وعدم الحظر ويحمي `read_at` |
| `sx_manage_user_data` | `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID` | — | يعزل `user_settings`, `saved_posts`, `hidden_items` وتصدير البيانات |

> ملاحظة: توفر بيئة Appwrite Functions تلقائياً `APPWRITE_FUNCTION_API_ENDPOINT` و`APPWRITE_FUNCTION_PROJECT_ID`، ويقرأها `shared/server-config.js` تلقائياً مع وجود قيم احتياطية عامة من `shared/config.js`.

---

## 6. اختبارات التحقق بعد النشر السحابي (Cloud E2E Verification)

### أ. المصادقة والحساب (`auth-v1.js` و`settings.js`)
| # | سيناريو الاختبار السحابي | الحالة |
|---|---|---|
| 6.1 | تسجيل حساب جديد (8+ أحرف لكلمة السر) وإنشاء سجل `profiles` تلقائياً عبر `sx_manage_profile`. | `لم تُختبر` |
| 6.2 | تسجيل الدخول بالبريد وكلمة السر واستبدال الجلسة القائمة بسلاسة. | `لم تُختبر` |
| 6.3 | طلب استعادة كلمة السر، فتح رابط العودة بـ `userId` و`secret`، وإتمام التغيير بنجاح. | `لم تُختبر` |
| 6.4 | التحقق من سلوك انتهاء الجلسة (401) وإظهار التنبيه وحماية الصفحات المقيدة. | `لم تُختبر` |
| 6.5 | تغيير البريد الإلكتروني وكلمة السر من الإعدادات مع التحقق من `currentPassword`. | `لم تُختبر` |
| 6.6 | تسجيل الخروج العادي والعالمي (`scope: 'global'`) وتنظيف الكاش والقنوات الحية. | `لم تُختبر` |

### ب. الميزات الاجتماعية والتفاعل (`posts.js`, `follows.js`, `notifications.js`)
| # | سيناريو الاختبار السحابي | الحالة |
|---|---|---|
| 6.7 | نشر منشور نصي وصورة وفيديو ريلز مع رفع الوسائط إلى `socialx_media` والتحقق من ملكيتها وتنظيفها عند فشل النشر. | `لم تُختبر` |
| 6.8 | تعديل منشور وحذفه مع التأكد من حذف المرفق والبيانات التابعة (`saved_posts`, `hidden_items`). | `لم تُختبر` |
| 6.9 | الإعجاب والتعليق والردود والمتابعة ووصول الإشعار (بما في ذلك إشعارات `match`) بدون تكرار. | `لم تُختبر` |
| 6.10 | حفظ المنشورات وإخفاء العناصر ومزامنتها عبر الحساب الواحد وعزلها عن الحسابات الأخرى. | `لم تُختبر` |

### ج. القصص والتعارف الدردشة والوقت الحقيقي (`stories.js`, `match.js`, `chat.js`, `inbox.js`)
| # | سيناريو الاختبار السحابي | الحالة |
|---|---|---|
| 6.11 | إنشاء قصة (صورة/فيديو) والتحقق من انتهائها بعد 24 ساعة وحجبها عن المحظورين وتنفيذ CRON `sx_clean_expired_stories`. | `لم تُختبر` |
| 6.12 | إنشاء ملف تعارف (فرض العمر 18–100) واكتشاف المرشحين وعرض صورهم عبر `getMatchMedia`. | `لم تُختبر` |
| 6.13 | التأكد أن الصور الخاصة في `match_media` لا تفتح مباشرة عبر رابط التخزين وتُحجب فوراً عند إخفاء الملف أو الحظر. | `لم تُختبر` |
| 6.14 | التطابق المتبادل، إرسال البلاغات (`match_reports` معزولة عن المستخدمين)، والمراسلة المحصورة بالمتطابقين. | `لم تُختبر` |
| 6.15 | استلام الرسائل والإشعارات لحظياً عبر Appwrite Realtime وتنظيف القنوات عند الخروج (`removeAllChannels`). | `لم تُختبر` |

---

## 7. خطة الرجوع السريع دون فقدان البيانات (Zero-Data-Loss Rollback Plan)

التفاصيل التنفيذية الكاملة موثّقة في `docs/ROLLBACK_PLAN.md`:
- الملف `auth.supabase-backup.js` والنسخة الاحتياطية `/tmp/socialx-clean-backup.tar.gz` محفوظان سليمان دون مساس.
- لا تُجرى أي عمليات حذف أو إيقاف لقاعدة Supabase قبل نجاح جميع اختبارات Cloud E2E بنسبة 100%.
