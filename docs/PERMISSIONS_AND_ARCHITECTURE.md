# وثيقة الصلاحيات الشاملة وهندسة الأمان (SocialX Appwrite TablesDB V5)

## 1. المبادئ الأمنية الصارمة المعتمدة (V5)
1. **فصل تهيئة المتصفح عن الخادم بالكامل**:
   - ملف المتصفح `appwrite/config.js` وعميل المتصفح `appwrite/sdk/browser-client.js` خاليان تماماً من `process` ومن أي أسرار، ويعملان مباشرة على GitHub Pages.
   - تحميل `process.env` والمفاتيح (`APPWRITE_API_KEY`, `APPWRITE_CRON_SECRET`) محصور كلياً في `appwrite/server-config.js` المحجوب في `server.js`.
2. **المصادقة حصراً عبر JWT موثوق (`Account.get()` / `verifyJwt`)**:
   - أُلغي أي اعتماد على ترويسة `x-appwrite-user-id` وحدها أو `x-forwarded-for` داخل `appwrite/sdk/server.js`.
   - في حال أُرسلت `x-appwrite-user-id` وكانت مختلفة عن معرف المستخدم المستخرج من JWT الموثوق، يُرفض الطلب فوراً بالرمز `403`.
   - تنفيذ مهام الجدولة (`sx_clean_expired_stories`) يتطلب `x-appwrite-trigger: schedule` مع إثبات تنفيذ خادمي صالح (`x-appwrite-key` أو `x-cron-secret`).
3. **إصدار الإشعارات الموثوق ومنع التكرار (`event_key`)**:
   - تتحقق الدالة `sx_create_notification` من وقوع الحدث الاجتماعي الحقيقي في قاعدة البيانات (`post_likes`, `post_comments`, `follows`, تطابق `match_likes` المتبادل) وتشتق المستلم `user_id` من السجل الفعلي وتمنع الإشعار عند وجود حظر أو تكرار (`event_key` الفريد).
4. **تفعيل `rowSecurity: true` على جميع الجداول الـ 16** في `Production TablesDB` (`6b1223940018bf1d501d`).
5. **حماية الأعمدة غير القابلة للتغيير**: إغلاق `Permission.update` على العميل في الجداول ذات الحقول الحساسة وتقييد التعديلات عبر Functions للحقول الآمنة فقط (مثل `read_at` للمستلم في `messages` و`read: true` للمستلم في `notifications`).
6. **عزل ملفات التخزين الفردي في `socialx_media`**:
   - إلغاء `read("users")` و`read("any")` كلياً من مستوى الباكت؛ يقتصر الباكت على `create("users")` مع تفعيل `fileSecurity: true`.

---

## 2. مصفوفة الصلاحيات الكاملة للجداول الـ 16

| الجدول | Row Security | Table Permissions | Row Permissions الفعلية (`generateRowPermissions`) | قيد المتصفح المباشر |
|---|---|---|---|---|
| `profiles` | `true` | `read(users)` * | `read(users)` | الإنشاء والتعديل عبر `sx_manage_profile` فقط (يمنع تغيير `user_id`/`created_at`) |
| `posts` | `true` | `read(users)` * | `read(users)` | الإنشاء والتعديل (`content`, `edited_at`) والحذف مع الوسائط و`hidden_items` عبر `sx_manage_post` |
| `post_likes` | `true` | `read(users)` * | `read(users)`, `delete(user:<user_id>)` | الإنشاء عبر `sx_manage_interaction` مع فحص الحظر؛ الحذف الآمن للمالك |
| `post_comments` | `true` | `read(users)` * | `read(users)`, `delete(user:<user_id>)` | الإنشاء والتعديل (`body`, `edited_at`) والحذف عبر `sx_manage_interaction` |
| `follows` | `true` | `read(users)` * | `read(users)`, `delete(user:<follower_id>)` | الإنشاء عبر `sx_manage_interaction` مع فحص الحظر؛ إلغاء المتابعة للمتابع فقط |
| `match_profiles` | `true` | `[]` (مغلق) | `read(user:<user_id>)` | التصفح والاكتشاف عبر `sx_manage_match_profile` فقط (18+، `visible:true`، استبعاد المحظورين) |
| `match_likes` | `true` | `[]` (مغلق) | `read(user:<from_user>)`, `delete(user:<from_user>)` | الإعجاب السري عبر `sx_handle_match_swipe`؛ التطابق المتبادل يُفحص في الخادم فقط |
| `match_passes` | `true` | `[]` (مغلق) | `read(user:<from_user>)`, `delete(user:<from_user>)` | التخطي وإعادة التعيين عبر Functions فقط |
| `match_blocks` | `true` | `[]` (مغلق) | `read(user:<blocker>)`, `delete(user:<blocker>)` | الحظر عبر `sx_manage_match_safety` (يمسح `match_likes` بالاتجاهين أيضاً) |
| `match_reports` | `true` | `[]` (مغلق) | `[]` أو `read/update(team:<ADMINS_TEAM_ID>)` ** | الإنشاء عبر `sx_submit_report`؛ المراجعة للمشرفين أو فريق المشرفين فقط؛ يُمنع التعديل والحذف من العميل |
| `messages` | `true` | `[]` (مغلق) | `read(user:<sender_id>)`, `read(user:<receiver_id>)` | الإرسال عبر `sx_send_message_secure` (تطابق+بدون حظر)؛ تحديث `read_at` للمستلم فقط |
| `stories` | `true` | `read(users)` * | `read(users)` | الإنشاء عبر `sx_manage_story` (`expires_at = +24h`)؛ القراءة الفعالة تستبعد المنتهية والمحظورين + CRON |
| `user_settings` | `true` | `[]` (مغلق) | `read(user:<user_id>)` | القراءة/الحفظ عبر `sx_manage_user_data` لمنع تغيير `user_id` أو حقن المفاتيح الخطرة |
| `notifications` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإنشاء الموثق بالحدث (`event_key` فريد) وتحديث `read: true` عبر `sx_create_notification` فقط |
| `saved_posts` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإضافة والقراءة عبر `sx_manage_user_data`؛ الحذف للمالك |
| `hidden_items` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإخفاء والقراءة عبر `sx_manage_user_data`؛ الإلغاء للمالك |

*\* يتغير `Role.users()` إلى `Role.any()` إذا تم ضبط القرار المفتوح `SX_SOCIAL_READ_VISIBILITY=public_any` في `/appwrite/config.js` أو البيئة الخادمية.*  
*\*\* يتغير سلوك `match_reports` وفق القرار المفتوح `SX_MATCH_REPORTS_ACCESS` (`function_only` أو `admins_team`).*

---

## 3. أمان باكت التخزين (`socialx_media`) في V5
- **مستوى الباكت**: `fileSecurity: true` وصلاحيات الباكت مقتصرة على `[Permission.create(Role.users())]` فقط بدون أي `read("any")` أو `read("users")`.
- **مستوى الملف الفردي (`generateFilePermissions`)**:
  - `private` (الافتراضي آمن بالرفض Fail-Closed): `[Permission.read(Role.user(ownerId)), Permission.delete(Role.user(ownerId))]`.
  - `match_media`: `[Permission.read(Role.user(ownerId)), Permission.delete(Role.user(ownerId))]` مع بوابة تفويض خادمية `authorizeMatchMedia` تتحقق من الأهلية 18+ والظهور أو التطابق وعدم وجود حظر.
  - `direct_message`: `[Permission.read(Role.user(ownerId)), Permission.read(Role.user(peerId)), Permission.delete(Role.user(ownerId))]`.
  - `social`: `[Permission.read(socialReadRole), Permission.delete(Role.user(ownerId))]`.
- **الحدود والأنواع المعتمدة**: `jpg, jpeg, png, webp, mp4, webm, mov` (وترفض `compareStorageBucket` أي امتدادات خطرة مثل `html, svg, js, exe`) بحد أقصى `30 MiB` وتفعيل `antivirus`, `encryption`, `transformations`, `stripMetadata`.
