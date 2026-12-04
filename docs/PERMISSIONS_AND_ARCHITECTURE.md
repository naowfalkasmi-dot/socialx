# وثيقة الصلاحيات الشاملة وهندسة الأمان (SocialX Appwrite TablesDB v4)

## 1. المبادئ الأمنية الصارمة المعتمدة
1. **تفعيل `rowSecurity: true` على جميع الجداول الـ 16** في قاعدة `Production TablesDB` (`6b1223940018bf1d501d`).
2. **منع انتحال الهوية مسبقاً (Upfront Zero-Trust)**: لا يُمنح المتصفح صلاحية `create(...)` على أي جدول يحتوي على معرف مالك (`user_id`, `sender_id`, `follower_id`, `from_user`, `blocker`, `reporter`, `actor_id`). جميع عمليات الإنشاء تمر عبر Appwrite Functions التي تستخرج هوية المستخدم من JWT (`x-appwrite-user-jwt` / `Account.get()`) أو ترويسة المنصة الداخلية الموثقة `x-appwrite-user-id`، وترفض أي طلب يمرر معرفاً مغايراً (`rejectSpoofedIdentity` -> `403`).
3. **حماية الأعمدة غير القابلة للتغيير (Column-Level Safety)**: لأن Appwrite لا يدعم تقييد `Permission.update` على أعمدة محددة دون غيرها، تم تعطيل `Permission.update` على مستوى الصف للعميل في الجداول التي تحتوي حقولاً حساسة (`messages`, `notifications`, `posts`, `post_comments`, `profiles`, `match_profiles`, `user_settings`)، وتُنفَّذ جميع التعديلات عبر Functions تسمح بتغيير الحقول الآمنة فقط (مثل `read_at` للمستلم في `messages` أو `read` للمستلم في `notifications` أو `content`+`edited_at` للمالك في `posts`).
4. **إغلاق الجداول الخاصة والحساسة على مستوى الجدول (`Table Permissions: []`)**: لا يمكن الاستعلام المباشر أو فتح Realtime لأي طرف ثالث في `messages`, `notifications`, `match_profiles`, `match_likes`, `match_passes`, `match_blocks`, `match_reports`, `user_settings`, `saved_posts`, `hidden_items`.

---

## 2. مصفوفة الصلاحيات الكاملة للجداول الـ 16

| الجدول | Row Security | Table Permissions | Row Permissions الفعلية (تولّدها `generateRowPermissions`) | قيد المتصفح المباشر |
|---|---|---|---|---|
| `profiles` | `true` | `read(users)` * | `read(users)` | الإنشاء والتعديل عبر `sx_manage_profile` فقط (يمنع تغيير `user_id`/`created_at`) |
| `posts` | `true` | `read(users)` * | `read(users)` | الإنشاء والتعديل (`content`, `edited_at`) والحذف مع الوسائط عبر `sx_manage_post` |
| `post_likes` | `true` | `read(users)` * | `read(users)`, `delete(user:<user_id>)` | الإنشاء عبر `sx_manage_interaction` (لضمان الإشعار ومنع الانتحال)، الحذف الآمن للمالك |
| `post_comments` | `true` | `read(users)` * | `read(users)`, `delete(user:<user_id>)` | الإنشاء والتعديل (`body`, `edited_at`) عبر `sx_manage_interaction`، الحذف للمالك |
| `follows` | `true` | `read(users)` * | `read(users)`, `delete(user:<follower_id>)` | الإنشاء عبر `sx_manage_interaction`، إلغاء المتابعة للمتابع فقط |
| `match_profiles` | `true` | `[]` (مغلق) | `read(user:<user_id>)` | التصفح والبحث عبر `sx_manage_match_profile` فقط (يفرض الأهلية 18+ و`visible:true` والحظر) |
| `match_likes` | `true` | `[]` (مغلق) | `read(user:<from_user>)`, `delete(user:<from_user>)` | الإعجاب السري عبر `sx_handle_match_swipe`؛ التطابق المتبادل يُفحص في الخادم فقط |
| `match_passes` | `true` | `[]` (مغلق) | `read(user:<from_user>)`, `delete(user:<from_user>)` | التخطي وإعادة التعيين عبر Functions فقط |
| `match_blocks` | `true` | `[]` (مغلق) | `read(user:<blocker>)`, `delete(user:<blocker>)` | الحظر عبر `sx_manage_match_safety` (يزيل `match_likes` بالاتجاهين أيضاً) |
| `match_reports` | `true` | `[]` (مغلق) | `[]` أو `read/update(team:<ADMINS_TEAM_ID>)` ** | الإنشاء عبر `sx_submit_report`؛ المراجعة للمشرفين أو فريق المشرفين فقط |
| `messages` | `true` | `[]` (مغلق) | `read(user:<sender_id>)`, `read(user:<receiver_id>)` | الإرسال عبر `sx_send_message_secure` (تطابق+بدون حظر)؛ تحديث `read_at` للمستلم فقط عبر Function |
| `stories` | `true` | `read(users)` * | `read(users)` | الإنشاء عبر `sx_manage_story` (`expires_at = +24h`)؛ القراءة بفلتر `expires_at > now` + تنظيف CRON |
| `user_settings` | `true` | `[]` (مغلق) | `read(user:<user_id>)` | القراءة/الحفظ عبر `sx_manage_user_data` لمنع تغيير `user_id` |
| `notifications` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإنشاء والتحديث `read: true` عبر `sx_create_notification` فقط؛ الحذف للمستلم |
| `saved_posts` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإضافة عبر `sx_manage_user_data`؛ الحذف للمالك |
| `hidden_items` | `true` | `[]` (مغلق) | `read(user:<user_id>)`, `delete(user:<user_id>)` | الإخفاء عبر `sx_manage_user_data`؛ الإلغاء للمالك |

*\* يتغير `Role.users()` إلى `Role.any()` إذا تم ضبط القرار المفتوح `SX_SOCIAL_READ_VISIBILITY=public_any` في `/appwrite/config.js`.*  
*\*\* يتغير سلوك `match_reports` وفق القرار المفتوح `SX_MATCH_REPORTS_ACCESS` (`function_only` أو `admins_team`).*

---

## 3. أمان باكت التخزين (`socialx_media`)
- **`fileSecurity: true`**: كل ملف يمتلك صلاحياته المستقلة عبر `generateFilePermissions(ownerId, visibility)`:
  - `read`: `Role.users()` (أو حسب السياسة المختارة / `Role.user(ownerId)` للملفات الخاصة).
  - `delete`: `Role.user(ownerId)` حصراً.
- **الحدود والأنواع المعتمدة (مطابقة لميزات SocialX الأصلية)**:
  - الامتدادات المسموحة: `jpg`, `jpeg`, `png`, `webp`, `mp4`, `webm`, `mov`.
  - الحد الأقصى للباكت: `30 MiB` (`31,457,280 bytes`) لمطابقة حد الفيديوهات/الريلز (30MB).
  - تفعيل `antivirus: true`, `encryption: true`, `transformations: true`, `stripMetadata: true`.
- **تنظيف الملفات اليتيمة**: دوال `sx_manage_profile` و`sx_manage_post` و`sx_manage_story` و`sx_clean_expired_stories` تستخرج `fileId` وتتحقق من ملكية الملف (`delete("user:<ownerId>")`) قبل حذفه من Storage عند استبدال الصورة أو حذف المنشور/القصة أو انتهاء الـ 24 ساعة.
