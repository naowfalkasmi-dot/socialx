# تقرير مراجعة وظائف Appwrite السحابية والمخطط والبنية قبل النشر
**الفرع:** `appwrite-shadow-review-2026-12-07`  
**النطاق:** مراجعة وإغلاق جميع الفجوات المحددة في التقرير السابق لـ `posts.js` و`stories.js` و`match.js` و`inbox.js` و`appwrite/sb-adapter.js` و`appwrite/sdk/server.js` و`setup-appwrite-schema.js` وتغليف الوظائف الـ12 داخل `appwrite/functions/*` و`appwrite.json` **دون تنفيذ أي نشر أو تعديل على Appwrite Cloud**.

---

## 1. ملخص ربط `posts.js` (`saved_posts` و`hidden_items`)
- تم ربط المحفوظات (`saved_posts`) والمخفيات (`hidden_items`) في `posts.js` مع `window.sb` عبر `appwrite/sb-adapter.js` -> وظيفة الخادم `sx_manage_user_data` (`manage-user-data/main.js`):
  - **القراءة:** تحميل `saved_posts` و`hidden_items` بالتوازي مع `posts` و`profiles` لكل مستخدم (`reqUser = me`) عبر `sb.from('saved_posts').select('post_id,user_id').eq('user_id', reqUser)` و`sb.from('hidden_items').select('target_id,target_type,user_id').eq('user_id', reqUser)`.
  - **الإضافة والحذف والتحديث:**
    - `toggleSavePost(p)` وحيد ومشترك بين زر `☆ حفظ/محفوظ` وقائمة الإجراءات `⋯` لمنع تكرار الكود أو السباقات عبر `savingInFlight`.
    - `hideTarget(targetId, targetType, keepPostKey)` للمنشورات (`'post'`) والتعليقات (`'comment'`) مع قفل `hidingInFlight`.
    - دعم كامل في `appwrite/sb-adapter.js` لعمليات `select`, `insert`, `upsert`, `update`, `delete` على الجدولين مع التحقق الصارم من ملكية `user_id` ومنع التكرار.
  - **عزل المستخدمين ومنع التسرب:** استدعاء `resetUserSessionState(nextUserId)` عند تبديل الحساب أو تسجيل الخروج لتصفير `state.posts` و`savedIds` و`hiddenSet` و`openComments` و`names` فوراً قبل استجابة الطلب التالي، واستخدام بادئات تخزين مؤقت معزولة بالمعرف (`socialx-saved-cache-${me}` و`socialx-hidden-cache-${me}`).
  - **معالجة انقطاع الاتصال:** التحديث التفاؤلي مع التراجع الفوري (`rollback`) وتنبيه المستخدم عند فشل `insert`/`delete`، والاحتفاظ بالحالة المتزامنة عند فشل القراءة مع إظهار شريط `#sxPostsSyncAlert` وزر "إعادة المحاولة" دون أي تحويل صامت إلى Supabase.
  - **حماية البيانات المحلية القديمة:** الإبقاء على `socialx-saved-posts` و`socialx-hidden` في `localStorage` دون حذف أو ترحيل تلقائي.

---

## 2. مراجعة وظائف Appwrite السحابية الـ12 (`appwrite/functions/*`)

### أ. الإصلاحات المطبقة خلال هذه المراجعة
1. **توافق أكواد خطأ `AppwriteException` (`appwrite/sdk/server.js` + جميع الـ12 وظيفة):**
   - كان كل من `tablesDB.getRow` وكتل `catch` يعتمدان على `err.statusCode || 500`، بينما يرمي `node-appwrite` الرسمي `AppwriteException` بخاصية `err.code` (مثل `404` أو `409`) دون `err.statusCode`؛ مما كان سيحوّل أخطاء `Not Found` إلى `500`.
   - تم إنشاء `resolveErrorStatusCode(err)` و`safeGetRow(tablesDB, databaseId, tableId, rowId)` في `appwrite/sdk/server.js` واعتمادهما في جميع الوظائف.
2. **ثغرة `authorizeMatchMedia` عند خلو صورة الملف (`manage-match-profile/main.js`):**
   - كان الشرط `if (fileId && profileFileId && fileId !== profileFileId)` يسمح بتمرير أي `file_id` عندما يكون `targetProfile.photo_url` فارغاً (`profileFileId === null`).
   - تم تعديل الفحص ليرفض أي `body.file_id` عند غياب `profileFileId` أو عدم تطابقه (`403`).
3. **إكمال التصفح (Pagination) بدلاً من حدود `Query.limit(100/250)` الثابتة:**
   - إضافة `listAllRows()` و`deleteMatchingRows()` في `appwrite/sdk/server.js`.
   - تحديث `getBlockedPeerIds()`، وحذف المنشورات والتعليقات والمحفوظات والمخفيات في `manage-post/main.js` (بما في ذلك تنظيف مخفيات التعليقات المحذوفة وحلقة `deleteAllMyPosts`)، وتنظيف مخفيات التعليقات في `manage-interaction/main.js`، و`listSavedPosts`/`listHiddenItems`/`exportMyData` في `manage-user-data/main.js`، و`resetPasses`/`listMyBlocks` في `manage-match-safety/main.js`، و`markAllRead` في `create-notification/main.js`.
4. **تقوية التحقق من المدخلات والأمان:**
   - فحص طول المعرفات `<= 36` حرفاً (المتوافق مع أعمدة `varchar(36)`) في `manage-post`, `manage-interaction`, `manage-story`, `manage-match-profile`, `handle-match-swipe`, `manage-match-safety`, `create-notification`, `send-message-secure`.
   - التحقق من عدم وجود حظر بين المعلق وصاحب التعليق الأب (`parentComment.user_id`) في `manage-interaction` (`addComment`).
   - حماية `JSON.parse(row.data)` عبر `safeParseSettingsJson()` في `manage-user-data/main.js` حتى لا ينهار `getSettings` أو `exportMyData` بـ `500` إذا كان السجل تالفاً.
   - إزالة الاستيراد غير المستخدم `isValidHttpsUrl` من `manage-post`, `manage-profile`, `manage-story`, `manage-match-profile`.

### ب. جدول تدقيق وجاهزية الوظائف الـ12 (`appwrite/functions/*`)

| # | المعرف (`FUNCTIONS`) | المسار والمدخل (`entrypoint`) | التحقق من الهوية / الملكية / الإجراءات المدعومة (`action`) | متغيرات البيئة المطلوبة | حالة التغليف قبل النشر |
|---|---|---|---|---|---|
| 1 | `sx_manage_profile` | `appwrite/functions/manage-profile` (`main.js`) | JWT + منع انتحال `user_id` + تفرد `username` + ملكية/حذف `avatar_url` (`upsert`, `update`, `removeAvatar`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID`, `SX_SOCIAL_READ_VISIBILITY` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 2 | `sx_manage_post` | `appwrite/functions/manage-post` (`main.js`) | JWT + ملكية المنشور ووسائطه + تنظيف متتالي (`create`, `update`, `delete`, `deleteAllMyPosts`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID`, `SX_SOCIAL_READ_VISIBILITY` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 3 | `sx_manage_interaction` | `appwrite/functions/manage-interaction` (`main.js`) | JWT + فحص الحظر للمنشور والتعليق الأب والمتابعة + ملكية التعليق (`likePost`, `unlikePost`, `addComment`, `editComment`, `deleteComment`, `follow`, `unfollow`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `SX_SOCIAL_READ_VISIBILITY` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 4 | `sx_create_notification` | `appwrite/functions/create-notification` (`main.js`) | JWT + إثبات وجود الحدث الفعلي (`event_key`) + ملكية `markRead`/`markAllRead`/`delete` (`create`, `markRead`, `markAllRead`, `delete`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 5 | `sx_manage_story` | `appwrite/functions/manage-story` (`main.js`) | JWT + ملكية الوسائط + حساب `expires_at` خادمياً (+24h) + استبعاد المحظورين في الاتجاهين (`create`, `delete`, `listActive`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID`, `SX_SOCIAL_READ_VISIBILITY` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 6 | `sx_clean_expired_stories` | `appwrite/functions/clean-expired-stories` (`main.js`) | CRON فقط عبر `verifyCronExecution` + `execute: []` + `schedule: "0 * * * *"` (دون `action`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) + (`APPWRITE_CRON_SECRET` عند الاستدعاء بـ `x-cron-secret`) \| افتراضي: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 7 | `sx_manage_match_profile` | `appwrite/functions/manage-match-profile` (`main.js`) | JWT + سن `18..100` (`MATCH_RULES`) + ملكية `photo_url` + استبعاد المحظورين + بوابة `getMatchMedia` للصور المحمية (`upsert`, `getMyProfile`, `discover`, `getMatchInbox`, `authorizeMatchMedia`, `getMatchMedia`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 8 | `sx_handle_match_swipe` | `appwrite/functions/handle-match-swipe` (`main.js`) | JWT + سن `18..100` للمستدعي والمستهدف + فحص الحظر + تطابق متبادل خادمي (`like`, `unlike`, `pass`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 9 | `sx_manage_match_safety` | `appwrite/functions/manage-match-safety` (`main.js`) | JWT + عزل `blocker`/`from_user` + تنظيف `MATCH_LIKES` في الاتجاهين بـ `deleteMatchingRows` (`block`, `unblock`, `resetPasses`, `listMyBlocks`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 10 | `sx_submit_report` | `appwrite/functions/submit-report` (`main.js`) | JWT + منع `update`/`delete`/`list`/`get` عن المستخدمين + حصر `listForModeration` بالمشرفين (`create`, `listForModeration`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| اختياري: `SX_MATCH_REPORTS_ACCESS` (`function_only`\|`admins_team`), `SX_ADMINS_TEAM_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 11 | `sx_send_message_secure` | `appwrite/functions/send-message-secure` (`main.js`) | JWT + سن 18+ + منع الحظر + التطابق المتبادل + حصر `markRead` بالمستلم (`send`, `markRead`, `listConversation`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |
| 12 | `sx_manage_user_data` | `appwrite/functions/manage-user-data` (`main.js`) | JWT + تنظيف تلوث النموذج الأولي + عزل المالك (`saveSettings`, `getSettings`, `listSavedPosts`, `listHiddenItems`, `toggleSavePost`, `hideItem`, `unhideItem`, `exportMyData`) | مفتاح Appwrite المؤقت `x-appwrite-key` (يُحقن تلقائياً لكل تنفيذ) \| افتراضي/اختياري: `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_DATABASE_ID` | جاهزة مستقلة (`package.json` + `shared/*` + `node-22`) |

### ج. متغيرات البيئة الفعلية المستخدمة في الكود (`appwrite/server-config.js` و`appwrite/sdk/server.js`)
- إلزامية على الخادم/الوظائف (تُضبط في لوحة Appwrite Cloud لكل Function دون تضمينها في الكود):
  - وظائف Appwrite Cloud تستخدم المفتاح المؤقت الذي يحقنه Appwrite في `req.headers['x-appwrite-key']`؛ تمرّره الوظيفة إلى `createServerServices({ request: req })`. لا تضبط `APPWRITE_API_KEY` ثابتاً داخل الوظائف. يظل `APPWRITE_API_KEY` خياراً محلياً منفصلاً لأدوات الإدارة خارج الوظائف.
- اختيارية/افتراضية في `getServerAppwriteConfig()` و`verifyCronExecution()` (كما يوفرها Appwrite تلقائياً عبر `APPWRITE_FUNCTION_API_ENDPOINT` و`APPWRITE_FUNCTION_PROJECT_ID`):
  - `APPWRITE_FUNCTION_API_ENDPOINT` أو `APPWRITE_ENDPOINT` (الافتراضي: `https://fra.cloud.appwrite.io/v1`)
  - `APPWRITE_FUNCTION_PROJECT_ID` أو `APPWRITE_PROJECT_ID` (الافتراضي: `6b12205b003a632dc9f6`)
  - `APPWRITE_DATABASE_ID` (الافتراضي: `6b1223940018bf1d501d`)
  - `APPWRITE_BUCKET_ID` (الافتراضي: `socialx_media`)
  - `APPWRITE_CRON_SECRET` (مطلوب إذا استُدعيت `sx_clean_expired_stories` بترويسة `x-cron-secret` بدلاً من `x-appwrite-key`)
- أعلام القرار (`getServerDecisionFlags()`):
  - `SX_MATCH_REPORTS_ACCESS` (الافتراضي: `function_only`، الخيار الآخر: `admins_team`)
  - `SX_ADMINS_TEAM_ID` (مطلوب عند تفعيل `SX_MATCH_REPORTS_ACCESS=admins_team`)
  - `SX_PREFS_SYNC_MODE` (الافتراضي: `hybrid`)
  - `SX_VIDEO_UPLOAD_MODE` (الافتراضي: `direct_storage`)
  - `SX_SOCIAL_READ_VISIBILITY` (الافتراضي: `users_only`، الخيار الآخر: `public_any`)

### د. إغلاق فجوات التغليف والتحضير للنشر (Closed Packaging Gaps)
1. **تغليف مستقل لكل دالة:** أُزيلت جميع الاستيرادات النسبية الخارجية (`../../server-config.js` و`../../permissions.js` و`../../sdk/server.js`) من كل `appwrite/functions/*/main.js` واستُبدلت باستيرادات محلية داخل مجلد الوظيفة (`./shared/server-config.js`, `./shared/permissions.js`, `./shared/sdk/server.js`) عبر أداة المزامنة الحتمية `npm run sync-functions` (`scripts/sync-appwrite-functions.js`).
2. **حزم `package.json` مستقلة + حزمة الجذر:** يملك كل مجلد من مجلدات الوظائف الـ12 ملف `package.json` مستقلاً (`"type": "module"`, `"node-appwrite": "^32.6.0"` في `dependencies`)، كما نُقلت `node-appwrite` في الجذر `/package.json` من `devDependencies` إلى `dependencies`.
3. **ملف التوصيف المركزي `appwrite.json`:** أُنشئ في الجذر مع بيئة التشغيل `node-22`، ومدخل `main.js`، وأمر التثبيت `npm install` لكل دالة، وجدولة CRON (`0 * * * *` و`execute: []`) لوظيفة `sx_clean_expired_stories`، و`execute: ["users"]` لبقية الوظائف الـ11 دون أي مفاتيح أو أسرار. كما حُجب `/appwrite.json` في `server.js` لمنع تقديمه كمورد متصفح ثابت، وأُضيفت فحوصات آلية في `scripts/check-all.js` للتحقق من تطابق ملفات `shared/*` وخلو جميع الوظائف من أي استيراد خارجي أو أسرار.

---

## 3. مراجعة المخطط (16 جدولاً) والتخزين وRealtime وإغلاق الفجوات الأمنية

### أ. مقارنة الجداول الـ16 (`setup-appwrite-schema.js` مقابل `sb-adapter.js` والوظائف والعميل)
جميع معرفات الجداول الـ16 في `TABLES` متطابقة بين `appwrite/config.js`, `appwrite/sb-adapter.js`, `appwrite/permissions.js`, `setup-appwrite-schema.js`, والوظائف الـ12:
1. **`profiles`**: المخطط يعتمد `$id` + عمود فريد `user_id` (`varchar(36)`) و`username` (`varchar(30)`) و`bio` (`varchar(150)`) و`avatar_url` (`varchar(500)`) و`created_at`. `sb-adapter.js` يحوّل استعلامات الواجهة عن `id` إلى `user_id` ويعيد `out.id = row.user_id || row.$id`. متوافق.
2. **`posts`**: `user_id`, `content` (`1500`), `image_url` (`500`), `video_url` (`500`), `created_at`, `edited_at`. متوافق مع `posts.js`, `composer.js`, و`sx_manage_post`.
3. **`post_likes`**: `post_id`, `user_id`, `created_at` + فهرس فريد `(post_id, user_id)`. متوافق.
4. **`post_comments`**: `post_id`, `user_id`, `body` (`300`), `parent_comment_id`, `created_at`, `edited_at`. متوافق.
5. **`follows`**: `follower_id`, `following_id`, `created_at` + فهرس فريد `(follower_id, following_id)`. متوافق مع `follows.js` و`profile.js`.
6. **`match_profiles` (تم إغلاق التفاوت في نطاق العمر):**
   - **توحيد الحد الأدنى والأقصى (`18..100`):** عُرّف الثابت المشترك `MATCH_RULES = { minAge: 18, maxAge: 100 }` في `appwrite/config.js` وأُعيد تصديره عبر `appwrite/server-config.js` واعتُمد في `setup-appwrite-schema.js` (`min: 18, max: 100`) وفي `requireMatchEligibility`, `manage-match-profile/main.js`, و`handle-match-swipe/main.js` وفي `match.js` (`min="18" max="100"`). سبب اختيار `18..100` أن تطبيق التعارف للبالغين يتحقق من هذا النطاق فعلياً في الواجهة منذ البداية ويمنع الإدخالات الوهمية (> 100) بشكل متطابق بين قاعدة البيانات والوظائف والمتصفح.
   - `interests` معرّف كـ `varchar(60)` مصفوفة (`array: true`) وهو مطابق لمصفوفة `sanitizeInterests`.
7. **`match_likes`**, **`match_passes`**, **`match_blocks`**, **`match_reports`**: متطابقة بالكامل من حيث الأعمدة والفهارس والصلاحيات (`rowSecurity: true` وقراءة جدول فارغة `[]` لحمايتها، والتعامل معها عبر Functions + الجلسة الحالية في `sb-adapter.js`).
8. **`messages`**: `sender_id`, `receiver_id`, `message` (`500`), `read_at`, `created_at` + قراءة محصورة في المرسل والمستلم عبر row permissions. متوافق مع `chat.js` و`inbox.js` و`sx_send_message_secure`.
9. **`stories` (تم إغلاق فارق تصفية الحظر في الاتجاهين):**
   - تم تمرير استعلام القصص النشطة (`!findEq('id')`) في `appwrite/sb-adapter.js` عبر دالة الخادم `api.story('listActive', {})` بدلاً من القراءة المباشرة للجدول، وبذلك تُستبعد قصص المحظورين والمحظور منهم في الاتجاهين (`blocker === me` و`blocked === me`) على الخادم حتى مع تقييد صلاحية قراءة جدول `match_blocks` على `blocker` فقط.
   - أُضيفت أيضاً في `stories.js` تصفية دفاعية محلية للحظر في الاتجاهين + حارس سباق تحميل (`loadSeq`) عند تبديل الحسابات أو إعادة التحديث السريع.
10. **`user_settings`**: `user_id`, `data` (`varchar(5000)`), `updated_at`. متوافق مع `settings.js` و`sx_manage_user_data`.
11. **`notifications`**: `user_id`, `actor_id`, `type`, `body` (`300`), `event_key` (`120`, فهرس فريد `unique_notif_event`), `read` (`boolean`, افتراضي `false`), `created_at`. متوافق.
12. **`saved_posts`**: `user_id`, `post_id`, `created_at` + فهرس فريد `(user_id, post_id)`. متوافق كلياً مع `posts.js` و`sb-adapter.js` و`sx_manage_user_data`.
13. **`hidden_items`**: `user_id`, `target_id`, `target_type` (`post` | `comment`), `created_at` + فهرس فريد `(user_id, target_id, target_type)`. متوافق كلياً مع `posts.js` و`sb-adapter.js` و`sx_manage_user_data`.

### ب. مراجعة Storage (`socialx_media`) وحل تسليم صور التعارف المحمية (`match_media`)
- `STORAGE_SPEC` يضبط `fileSecurity: true` بدون أي `read("any")` أو `read("users")` على مستوى الباكت (`bucketPermissions: ['create("users")']`)، وبحد أقصى `30 MiB` وصيغ `jpg, jpeg, png, webp, mp4, webm, mov`.
- **تم إغلاق الفجوة المعمارية لصور التعارف (`match_media`):**
  - أُبقيت صلاحية ملفات `match_media` صارمة للمالك فقط `[read("user:<ownerId>"), delete("user:<ownerId>")]` دون فتح أي قراءة عامة أو قراءة `read("users")` على الملف أو الباكت.
  - أُضيف مسار خادمي موثق `action === 'getMatchMedia'` في `sx_manage_match_profile` (`manage-match-profile/main.js`) يستند إلى الدالة المشتركة `resolveAuthorizedMatchMedia`: يتحقق من JWT المستدعي وأهليته (18+)، ومن أن الملف داخل الباكت المحدد ومملوك فعلاً لـ `target_user_id` (`delete("user:<target_user_id>")`)، ومن عدم وجود حظر في الاتجاهين، ومن أن الملف ظاهر (`visible: true`) أو بين الطرفين تطابق متبادل، ومن نوع الصورة المسموح (`image/jpeg`, `image/png`, `image/webp` — مع رفض SVG وأي صيغ خطرة وبحد حجم 15 MiB) ثم يُرجع محتوى الصورة عبر عميل الإدارة (`readStorageFileBinary`).
  - على المتصفح، يوفر `sb-adapter.js` الدالة `resolveMatchPhotoUrl(targetUserId, photoUrl)` التي تتحقق من أصل المشروع والباكت وتستدعي `getMatchMedia` مع تخزين مؤقت في الذاكرة عبر `URL.createObjectURL(Blob)` (أو `data:` في بيئة لا تدعم `createObjectURL`) وتُحرّر روابط `Blob` فوراً عند `signOut()` عبر `revokeMatchMediaCache()`، وتستخدمها واجهات `match.js` (بطاقات الاكتشاف وتعديل الملف وقائمة التطابقات) و`inbox.js` (صور المطابقات والدردشات). وفي حالة رفض الصلاحية أو التزوير تُغلق فشلًا آمناً (`''`).
- **ملاحظة التنظيف القديم:** ما زال `posts.js` (حذف منشور) و`stories.js` يحتويان على `sb.storage.from('post-images'/'post-videos').remove(...)` بجانب التنظيف الخادمي في `sx_manage_post`/`sx_manage_story`؛ لا يضر وجودها لأنها تتجاهل روابط Appwrite، لكن حذف الملف في Appwrite يتم موثوقاً على الخادم عبر `safeDeleteOwnedStorageFile`.

### ج. تحصين `listAllRows` و`deleteMatchingRows` وحلقات التمرير (`appwrite/sdk/server.js` + الوظائف)
- **رفض الاستعلام غير المقيّد افتراضياً:** يرفض كل من `listAllRows` و`deleteMatchingRows` تنفيذ أي مسح أو حذف بدون `baseQueries` صريحة (`400`) ما لم يُمرر `{ allowUnscoped: true }` صراحةً.
- **منع التكرار والدوران اللانهائي وتحمل الحذف المتزامن:** يستخدم `listAllRows` مجموعة `seenIds` لإزالة أي تكرار ناتج عن انزياح الـ `offset`، ويستخدم `deleteMatchingRows` مجموعة `attemptedIds` ويتجاهل أخطاء `404` الناتجة عن الحذف المتزامن النظيف.
- **إلغاء الحدود الثابتة وحلقات `while (true)`:** تم استبدال الحدود السابقة في `discover` و`getMatchInbox` (`manage-match-profile`)، وحذف الإعجابات عند الحظر (`manage-match-safety`)، و`listActive` (`manage-story`)، و`isStorageFileUsedElsewhere` (`sdk/server.js`) بـ `listAllRows`/`deleteMatchingRows`؛ واستُبدلت حلقات `while (true)` في `clean-expired-stories` و`deleteAllMyPosts` (`manage-post`) بحلقات محدودة مع تتبع `attemptedIds` وتجاهل `404` المتزامن.

### د. مراجعة Realtime (`messages` و`notifications`)
- `appwrite/sdk/browser-client.js` و`appwrite/sb-adapter.js` يشتركان في قناة `Channel.tablesdb(databaseId).table(tableId).row()` مع فلترة الحدث (`INSERT` -> `.create`) وفلترة الحقل (`user_id=eq.<id>` / `receiver_id=eq.<id>`).
- `chat.js`, `inbox.js`, و`notifications.js` تنظف قنواتها عند `signOut` وعند `beforeunload`/`pagehide` وعند إعادة الاشتراك (`sb.removeChannel` و`sb.removeAllChannels`).

---

## 4. ما تبقى للتحقق منه على سحابة Appwrite قبل التبديل النهائي (Cloud-Only Verification Checklist)
جميع الفحوصات المحلية مغلقة بنجاح، وتبقى البنود التالية التي لا يمكن اختبارها إلا على مشروع Appwrite Cloud الفعلي عند التنفيذ اللاحق:
1. **التحقق الحي وتطبيق المخطط:** تشغيل `node setup-appwrite-schema.js --dry-run` مع `APPWRITE_API_KEY` الحقيقي ثم `--apply` ومراجعة عمود `age` (`min: 18, max: 100`) على جدول `match_profiles` الفعلي.
2. **نشر الوظائف الـ12 من `appwrite.json`:** نشر كل وظيفة والتحقق من تمرير المفتاح المؤقت `x-appwrite-key` تلقائياً إلى كل تنفيذ؛ لا تضبط مفتاحاً ثابتاً للوظائف. اضبط فقط `SX_SOCIAL_READ_VISIBILITY` و`SX_MATCH_REPORTS_ACCESS` و`SX_ADMINS_TEAM_ID` عند الحاجة والتحقق من تشغيل جدولة `0 * * * *`.
3. **اختبار مسار `getMatchMedia` الحي:** التأكد من سرعة وحجم استجابة JSON Base64 لصور `match_media` على السحابة ضمن حدود مهلة التنفيذ الافتراضية لوظيفة `sx_manage_match_profile` (15 ثانية).
4. **إعداد المنصات (`allowedOrigins`) والجلسات + Realtime:** إضافة نطاق الإنتاج (`https://naowfalkasmi-dot.github.io`) وأي نطاق معاينة في مشروع Appwrite والتأكد من ثبات الكوكيز/الـJWT وإيصال أحداث Realtime على `messages` و`notifications`.
5. **بريد استعادة كلمة السر (`recovery`):** التحقق من وصول رابط إعادة التعيين متضمناً `userId` و`secret` عبر SMTP/خدمة البريد المضبوطة في مشروع Appwrite.
