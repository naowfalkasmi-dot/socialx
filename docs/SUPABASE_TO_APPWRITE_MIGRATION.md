# خطة ترحيل البيانات من Supabase إلى Appwrite لمشروع SocialX

- **المصدر الموروث**: مشروع Supabase على `https://ouchxygnnujvrncvsagf.supabase.co`
- **الوجهة الجديدة**: مشروع Appwrite `6b12205b003a632dc9f6` (`https://fra.cloud.appwrite.io/v1`)، قاعدة البيانات `6b1223940018bf1d501d`، الباكت `socialx_media`
- **الحالة الحالية في هذه البيئة**: **هذه وثيقة تصميم وخطة ترحيل، وأضيفت أداة تصدير محلية للقراءة فقط للجداول الـ16 (`scripts/supabase-data-export.js`)**. لا يوجد مستورد إلى Appwrite أو ناقل Auth/Storage بعد؛ ولم يُنفّذ أي ترحيل أو كتابة على Supabase أو Appwrite Cloud. يلزم أولاً بناء مشغّل تصدير/استيراد واختباره، وتوفير وصول آمن إلى المصدر والوجهة. لم تتوفر في بيئة المراجعة مفاتيح الخدمة (`SUPABASE_SERVICE_ROLE_KEY` / `APPWRITE_API_KEY`)، كما تعذر التحقق من اتصال Supabase من بيئة المراجعة السابقة.

> **تحذير جوهري قبل التنفيذ**:
> يُمنع إيقاف أو حذف مشروع Supabase أو مسح جداوله أو وحدات التخزين فيه قبل اكتمال الترحيل والتحقق من مطابقة عدد السجلات والملفات وتشغيل جميع اختبارات Cloud E2E بنجاح بنسبة **100%**.

---

## 1. ترتيب الترحيل الآمن على 6 مراحل

### المرحلة أ: التجهيز والنسخ الاحتياطي المسبق (Non-Destructive)
1. أخذ نسخة احتياطية كاملة (Schema + Data Dump) من قاعدة بيانات Supabase ومحتوى Storage Buckets (`avatars`, `post-images`, `post-videos`, `match-photos`).
2. التأكد من وجود نسخة مشروع نظيفة (`socialx-clean-backup.tar.gz`) وتثبيت ملف `auth.supabase-backup.js`.
3. تشغيل فحص المخطط غير التدميري فقط:
   ```bash
   node setup-appwrite-schema.js --dry-run
   ```
   **لا تشغّل `--apply` الآن**؛ لا يُسمح بإنشاء أو تعديل موارد Appwrite Cloud قبل اكتمال النسخة الاحتياطية ومراجعة الفروقات وخطة الرجوع.
4. نشر الوظائف الاثنتي عشرة وضبط متغيرات البيئة (بما في ذلك `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_BUCKET_ID`, `APPWRITE_CRON_SECRET`).

### المرحلة ب: ترحيل حسابات المستخدمين (Supabase `auth.users` ← Appwrite Auth)
| الحقل في Supabase | المقابل في Appwrite | الملاحظات الإلزامية |
|---|---|---|
| `id` (UUID) | `$id` (`userId` صريح) | **يجب** الحفاظ على نفس المعرّف لضمان تطابق جميع العلاقات (`user_id`, `sender_id`, `actor_id`...). |
| `email` | `email` | تحويل البريد إلى صيغة معيارية مع التحقق من عدم وجود تكرار. |
| `raw_user_meta_data.username` أو `profiles.username` | `name` | اسم المستخدم الظاهر في حساب Appwrite. |
| `email_confirmed_at` | `emailVerification` | يُضبط إلى `true` إذا كان البريد مؤكداً مسبقاً في Supabase. |
| `encrypted_password` | لدى Appwrite endpoint رسمي لإنشاء مستخدم بكلمة مرور bcrypt (`POST /users/bcrypt`)، وتذكر Supabase أن hashes كلمات المرور مخزنة عادةً بخوارزمية bcrypt. هذا يجعل المسار واعداً، لكنه لا يثبت توافق كل صيغة hash أو إعداداتها؛ يجب فحص صيغة hashes الفعلية واختبار حسابات تجريبية مع الحفاظ على `userId` قبل اعتماد الاستيراد. عند عدم التوافق نستخدم إعادة تعيين كلمة المرور بدلاً من تحويل hash بالتخمين. |

### المرحلة ج: ترحيل الجداول الـ 16 إلى `TablesDB` مع الصلاحيات والعلاقات

تُرحّل الجداول وفق الترتيب التالي للحفاظ على الاعتماديات، مع توليد صلاحيات كل صف من خلال `appwrite/permissions.js` (`generateRowPermissions`):

1. **`profiles`**:
   - `$id` = `id` (`user_id` = `id`)، مع تحديث `avatar_url` بعد مرحلة ترحيل الملفات (أو وفق جدول الخرائط `urlMap`).
2. **`user_settings`**:
   - `user_id` + تحويل حقل `data` من JSON Object إلى نص JSON مُنظّف (`JSON.stringify`) لأن نوع العمود في Appwrite هو `string`.
3. **`follows`**:
   - الحقول: `follower_id`, `following_id`, `created_at` (منع التكرار عبر فحص الزوج).
4. **`posts`**:
   - الحفاظ على `$id` = `id`, `user_id`, `content`, `created_at`, `edited_at`, واستبدال `image_url` و`video_url` بروابط Appwrite الجديدة بعد رفع الملفات.
5. **`post_likes`**:
   - الحفاظ على `post_id`, `user_id`, `created_at`.
6. **`post_comments`**:
   - الحفاظ على `$id` = `id`, `post_id`, `user_id`, `parent_id`, `body`, `created_at`, `edited_at` (ترحيل التعليقات الجذرية أولاً ثم الردود ذات `parent_id`).
7. **`saved_posts`**:
   - الحقول: `user_id`, `post_id`, `note`, `created_at` — صلاحية القراءة/الحذف/التحديث للمالك فقط (`user:<user_id>`).
8. **`hidden_items`**:
   - الحقول: `user_id`, `target_id`, `target_type` (`post` | `comment`), `created_at` — صلاحية للمالك فقط.
9. **`stories`**:
   - الحقول: `$id`, `user_id`, `kind`, `caption`, `created_at`, `expires_at`, وتحديث `media_url` بالرابط الجديد. يُنصح بتصفية القصص المنتهية قبل الترحيل أو ترك تنظيفها لـ CRON `sx_clean_expired_stories`.
10. **`match_profiles`**:
    - الحقول: `user_id`, `display_name`, `age` (التحقق `18..100`), `city`, `bio`, `interests` (مصفوفة نصوص), `visible`, `created_at`, `updated_at`، وتحديث `photo_url` بروابط `match_media` المعزولة.
11. **`match_likes`** و**`match_passes`**:
    - الحقول: `from_user`, `to_user`, `created_at`.
12. **`match_blocks`**:
    - الحقول: `blocker`, `blocked`, `created_at` — صلاحية القراءة والتعامل معزولة للمالك.
13. **`match_reports`**:
    - الحقول: `reporter`, `reported`, `reason`, `created_at` — **بدون أي صلاحية قراءة للعامة أو للمُبلَّغ ضده** (`admins_team` عند التفعيل أو الإدارة فقط).
14. **`messages`**:
    - الحقول: `$id`, `sender_id`, `receiver_id`, `message`, `read_at`, `created_at` — صلاحيات القراءة لكل من المرسل والمستقبل فقط (`read("user:<sender>")`, `read("user:<receiver>")`).
15. **`notifications`**:
    - الحقول: `$id`, `user_id`, `actor_id`, `type`, `post_id`, `body`, `read`, `created_at`, وملء `event_key` بقيمة فريدة تاريخية مثل `legacy:notif:<old_id>` لتفادي تعارض الفهرس الفريد `unique_notif_event`.

### المرحلة د: ترحيل الملفات إلى باكت `socialx_media`

| المصدر في Supabase Storage | تصنيف Appwrite المقترح (بعد التحقق فقط) | سياسة الملف المستهدفة |
|---|---|---|
| أي bucket/path اجتماعي مثبت الملكية والاستخدام | `social` | `read(users)` افتراضياً وفق `SOCIAL_READ_VISIBILITY=users_only` (أو `read(any)` فقط بقرار صريح) + حذف للمالك |
| أي ملف شخصي/مسودة/خاص | `private` | قراءة وحذف للمالك فقط |
| صور التعارف | `match_media` | قراءة وحذف للمالك فقط؛ لا تُفتح مباشرة للعامة |
| مرفق محادثة خاصة | `direct_message` | قراءة للمالك والطرف الآخر المحدد فقط؛ حذف للمالك |

**لا تفترض أسماء buckets أو مسارات المصدر أو المالك من أسماء المجلدات.** جرد المصدر أولاً. على مستوى باكت Appwrite `socialx_media` تبقى `fileSecurity: true` والصلاحيات محصورة في `create(users)` دون أي `read(any)` أو `read(users)` على مستوى الباكت. الصلاحيات أعلاه هي سياسة كل ملف وتُولّد عبر `appwrite/permissions.js`. راجع `docs/APPWRITE_STORAGE_MIGRATION_AUDIT.md` قبل تصميم أي ناقل.

- صيغة الرابط المحفوظة في الجداول بعد الرفع:
  `https://fra.cloud.appwrite.io/v1/storage/buckets/socialx_media/files/<newFileId>/view?project=6b12205b003a632dc9f6`
- الاحتفاظ بملف ربط (`id_url_migration_map.json` خارج Git) يربط كل رابط Supabase قديم بـ `$id` الجديد والرابط الجديد لتسهيل المراجعة والتدقيق.

### المرحلة هـ: التحقق والمطابقة بعد الترحيل (Reconciliation Report)
قبل فتح التحويل للمستخدمين، يجب توليد تقرير مطابقة آلي يتحقق من:
1. تطابق **عدد المستخدمين** في Supabase مع Appwrite Auth (`auth_users_count`).
2. تطابق **عدد الصفوف في كل جدول من الجداول الـ 16** (مع تسجيل أسباب أي فرق مقصود مثل القصص المنتهية).
3. تطابق **عدد الملفات ومجموع الأحجام/تجزئة SHA-256** في `socialx_media` مقابل الباكتات الأربعة في Supabase.
4. عدم بقاء أي رابط يحتوي `supabase.co/storage` داخل أعمدة `avatar_url`, `image_url`, `video_url`, `media_url`, `photo_url`.
5. اجتياز قائمة التحقق Cloud E2E في البند 6 من `docs/APPWRITE_CLOUD_DEPLOYMENT_CHECKLIST.md`.

### المرحلة و: قطع التحويل (Cutover) والمراقبة
1. استمرار مراقبة Appwrite Cloud لمدة لا تقل عن 72 ساعة مع إبقاء Supabase في وضع القراءة الاحتياطي (عدم إيقافه أو حذفه).
2. عدم حذف `auth.supabase-backup.js` ولا إزالة خطة الرجوع إلا بعد استقرار الإنتاج الكامل.


## ملاحظة توثيقية حول مسار Auth
- Supabase documents that password hashes are stored in `auth.users.encrypted_password` and normally use bcrypt: https://supabase.com/docs/guides/auth/password-security
- Appwrite exposes a dedicated `Create user with bcrypt password` endpoint in its Users API: https://appwrite.io/docs/references/cloud/server-nodejs/users
- Appwrite's Supabase migration wizard has documented limitations: OAuth users are not migrated and Functions require manual migration. PostgreSQL-specific features may also need redesign: https://appwrite.io/docs/advanced/migrations/supabase
- لا تعتمد على هذه المراجع وحدها لإجراء import للإنتاج؛ يلزم اختبار توافق فعلي لحسابات تجريبية والتحقق من email verification وMFA والهوية والجلسات.


## مراجع رسمية وحدود التوافق
- Supabase: تخزين password hashes في `auth.users.encrypted_password` باستخدام bcrypt: https://supabase.com/docs/guides/auth/password-security
- Appwrite: واجهة Users API تتضمن إنشاء مستخدم بكلمة مرور bcrypt: https://appwrite.io/docs/references/cloud/server-nodejs/users
- Appwrite: معالج الترحيل من Supabase يذكر أن OAuth users لا يتم ترحيلهم وأن Functions تحتاج نقلاً يدوياً، كما أن بعض ميزات PostgreSQL لا تنتقل مباشرة: https://appwrite.io/docs/advanced/migrations/supabase
- لا يُعتمد استيراد Auth قبل اختبار توافق hashes فعلياً، وتأكيد البريد وMFA والجلسات ومعرفات المستخدمين على بيئة تجريبية.


## أداة التصدير المحلية الحالية

الأمر `npm run export-supabase -- --export` يصدّر صفوف الجداول الـ16 محلياً بعد فحص OpenAPI والعدد الدقيق ووجود عمود `id` في كل جدول. إذا لم يظهر `id` في أي جدول فسيتوقف قبل تصدير أي صف. بعد التصدير شغّل `npm run verify-export -- <export-directory>`. لا تزال Auth وStorage والاستيراد إلى Appwrite خارج نطاق هذه الأداة.
