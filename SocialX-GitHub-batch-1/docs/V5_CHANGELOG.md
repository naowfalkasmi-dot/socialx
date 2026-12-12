# سجل التغييرات الأمنية والهندسية — الإصدار الخامس (SocialX V5)

يوثّق هذا الملف الثغرات الخمس الحرجة التي اكتُشفت خلال مراجعة الإصدار الرابع وكيفية إصلاحها فعلياً في الكود خلال الإصدار الخامس V5:

## 1. إصلاح اعتماد المتصفح على `process.env` في `appwrite/config.js`
- **المشكلة في V4**: استُخدم `process?.env` مباشرة داخل `appwrite/config.js` مما يجعل الاعتماد على متغيرات البيئة غير متناسق في بيئات المتصفح النقية / GitHub Pages، ويخلط بين إعدادات العميل وإعدادات الخادم.
- **الإصلاح في V5**:
  - تجريد `appwrite/config.js` كلياً من أي إشارة إلى `process` وجعله مخصصاً للمتصفح فقط مع دعم اختياري آمن عبر `globalThis.__SX_DECISION_FLAGS__`.
  - نقل قراءة `process.env` والأسرار (`APPWRITE_API_KEY`, `APPWRITE_CRON_SECRET`, `APPWRITE_ENDPOINT`, `APPWRITE_DATABASE_ID`) إلى ملف خادم معزول `appwrite/server-config.js` محجوب في `server.js` و`scripts/check-all.js`.

## 2. سد ثغرة تجاوز `fileSecurity` عبر صلاحية القراءة على مستوى باكت التخزين `socialx_media`
- **المشكلة في V4**: احتوى `getStorageBucketPermissions` على `Permission.read(Role.users())` (أو `Role.any()`) على مستوى Bucket، وهو ما يسمح في Appwrite لأي مستخدم بقراءة أي ملف داخل الباكت بمجرد معرفة `fileId` حتى عند تفعيل `fileSecurity: true`!
- **الإصلاح في V5**:
  - حصر `bucketPermissions` في `appwrite/permissions.js` على `[Permission.create(Role.users())]` فقط مع إزالة أي `read` أو `update` أو `delete` على مستوى الباكت.
  - إضافة `generateFilePermissions(ownerId, visibility, options)` لعزل كل ملف حسب نوعه (`private`, `match_media`, `direct_message`, `social`) مع جعل `private` هي الحالة الافتراضية الآمنة (`Fail-Closed`) في `browser-client.js`.
  - إضافة `canUserReadStorageFile` في `appwrite/sdk/server.js` و`authorizeMatchMedia` في `sx_manage_match_profile` لمنع المحظورين أو غير المؤهلين من الوصول لصور التعارف.
  - ترقية `compareStorageBucket` في `setup-appwrite-schema.js` لتسجيل فشل أمني حرج (`criticalSecurityFailures`) عند وجود `read("any")` أو `read("users")` أو امتدادات خطرة (`html`, `svg`, `js`, `exe`) على مستوى الباكت.

## 3. منع تزوير وتكرار الإشعارات في `sx_create_notification` (`create-notification/main.js`)
- **المشكلة في V4**: كانت الدالة تسمح لأي مستخدم مصادق عليه بإرسال `user_id` و`type` لإنشاء إشعار لأي ضحية دون التحقق من وجود الإعجاب أو التعليق أو المتابعة أو التطابق فعلياً في قاعدة البيانات.
- **الإصلاح في V5**:
  - التحقق الحتمي على الخادم من وقوع الحدث الفعلي (`post_likes`، `post_comments`، `follows`، تطابق `match_likes` في الاتجاهين)، واشتقاق `recipientId` حصرياً من السجل الموثق وليس من مدخلات المتصفح.
  - إضافة عمود `event_key` وفهرس فريد `unique_notif_event` في جدول `notifications`، واستخدام `emitVerifiedNotification` لمنع تكرار الإشعار لنفس الحدث.
  - فحص الحظر في الاتجاهين قبل إصدار أي إشعار، والتحقق من ملكية كل معرف داخل `notification_ids[]` في `markRead` قبل تنفيذ أي تحديث.

## 4. إغلاق Fallback غير الموثوق في `authenticateCaller` وتشديد حماية CRON
- **المشكلة في V4**: كان `authenticateCaller` يقبل الترويسة `x-appwrite-user-id` كبديل عند غياب `JWT` في بعض الحالات أو يتجاوز التحقق الكامل، كما اعتمدت دالة التنظيف `clean-expired-stories` على ترويسة `x-appwrite-trigger: schedule` فقط.
- **الإصلاح في V5**:
  - اشتراط `JWT` موثوق (`x-appwrite-user-jwt` أو `Authorization: Bearer`) وفحصه عبر `Account.get()` (أو `verifyJwt` في الاختبارات)، ورفض الترويسة المتعارضة `x-appwrite-user-id !== verifiedUser.$id` بالرمز `403`.
  - إضافة `verifyCronExecution` التي تشترط ترويسة الجدولة `x-appwrite-trigger: schedule` مقترنة بإثبات خادمي (`x-appwrite-key` أو `x-cron-secret`).
  - ترقية `clean-expired-stories` لاستخدام حلقة قراءة متعددة الصفحات حتى انتهاء جميع القصص المنتهية.

## 5. ترقية مدقق المخطط والباكت في `setup-appwrite-schema.js` وتشديد الاختبارات
- إضافة `notifications.event_key` و`unique_notif_event` إلى مخطط `TablesDB`.
- تصنيف نتائج الفحص بوضوح بين: متطابق عن بُعد (`Verified Matched`) / ناقص (`Missing`) / تعارض أو خرق أمني (`Conflicts & Security Failures`) / إضافي (`Extra`) / غير مفحوص عن بُعد (`UNVERIFIED`).
- إضافة أكثر من 20 اختباراً حقيقياً في `tests/verify-schema-and-security.test.js` تغطي عزل المتصفح عن `process`، ثغرات Storage وBlock وJWT وتزوير الإشعارات و`read_at` وتطابق المخطط.
