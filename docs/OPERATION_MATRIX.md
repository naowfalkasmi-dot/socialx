# مصفوفة العمليات: Browser SDK المباشر مقابل Appwrite Functions

| الميزة / العملية | مسار التنفيذ | اسم الدالة / الخدمة | ما يُتحقق منه مسبقاً (Upfront Zero-Trust) |
|---|---|---|---|
| تسجيل الدخول / الجلسة / تغيير كلمة المرور أو البريد / تسجيل الخروج | Browser SDK | `Account` | جلسات Appwrite الرسمية و`createJWT()` |
| قراءة الخلاصة والمنشورات والتعليقات والملفات العامة | Browser SDK | `TablesDB.listRows` | يتحكم بها `Table/Row Read` (`users` أو `any` حسب `SX_SOCIAL_READ_VISIBILITY`) |
| قراءة القصص النشطة فقط | Browser SDK / Function | `TablesDB.listRows` + `Query.greaterThan('expires_at', nowIso)` | استبعاد القصص المنتهية في كل استعلام + تنظيف CRON |
| الاشتراك بالزمن الحقيقي (`Realtime`) للرسائل والإشعارات والمنشورات | Browser SDK | `Realtime` + `Channel.tablesdb(...).table(...).row()` | Appwrite يرشح الأحداث تلقائياً بناءً على `Row Permissions` (الرسائل للمرسل/المستلم فقط) |
| إنشاء/تعديل الملف الشخصي وحذف الصورة القديمة | Appwrite Function | `sx_manage_profile` | JWT، نمط `username` (`^[\p{L}\p{N}_]{3,20}$`)، عدم تكرار الاسم، منع تغيير `user_id`/`created_at` |
| إنشاء/تعديل/حذف منشور أو ريل أو حذف كل منشوراتي | Appwrite Function | `sx_manage_post` | JWT، طول النص <=1500، ملكية الصف عند التعديل/الحذف، حذف الوسائط والتفاعلات المرتبطة |
| الإعجاب بمنشور، التعليق، الرد على تعليق، تعديل/حذف تعليق، المتابعة | Appwrite Function | `sx_manage_interaction` | JWT، وجود المنشور/التعليق الأب، منع متابعة النفس، إصدار إشعار آمن للمستلم |
| إنشاء إشعار / تعليم مقروء / حذف إشعار | Appwrite Function | `sx_create_notification` | منع تزوير `actor_id`، منع الإشعار الذاتي، تحديث حقل `read: true` فقط للمستلم |
| نشر قصة أو حذفها مبكراً | Appwrite Function | `sx_manage_story` | JWT، نوع `image`/`video`، حساب `expires_at = now + 24h` على الخادم، حذف الملف عند الإزالة |
| تنظيف القصص المنتهية بعد 24 ساعة | Scheduled CRON Function | `sx_clean_expired_stories` | التحقق من `x-appwrite-trigger: schedule`، حذف صفوف `expires_at <= now` وملفاتها |
| إنشاء/تعديل بروفايل التعارف واكتشاف البطاقات وصندوق التطابقات | Appwrite Function | `sx_manage_match_profile` | JWT، عمر 18-100، `visible: true`، استبعاد المتخطين والمحظورين بالاتجاهين، كشف التطابق المتبادل فقط |
| الإعجاب أو التخطي أو سحب الإعجاب في التعارف | Appwrite Function | `sx_handle_match_swipe` | JWT، أهلية 18+ للطرفين، `visible: true`، منع التعامل مع النفس أو المحظورين، كشف التطابق في الخادم |
| الحظر / إلغاء الحظر / إعادة تعيين التخطيات | Appwrite Function | `sx_manage_match_safety` | JWT، منع حظر النفس، مسح `match_likes` في الاتجاهين فور الحظر |
| إرسال بلاغ أمان / مراجعة البلاغات للمشرفين | Appwrite Function | `sx_submit_report` | JWT، سبب 5..500 حرف، منع التبليغ الذاتي، حصر المراجعة بالمشرفين |
| إرسال رسالة خاصة / تعليم الرسائل كمقروءة (`read_at`) / قراءة المحادثة | Appwrite Function | `sx_send_message_secure` | JWT، أهلية 18+، تطابق متبادل فعلي، عدم الحظر، تقييد `read_at` للمستلم فقط بدون تعديل النص |
| الإعدادات، حفظ المنشورات، إخفاء العناصر، تصدير بياناتي | Appwrite Function | `sx_manage_user_data` | JWT، حد حجم JSON 5000 حرف، حصر `exportMyData` ببيانات المتصل فقط |
| رفع الصور والفيديوهات لباكت `socialx_media` | Browser SDK (أو Function) | `Storage.createFile` | فحص الصيغة والحجم قبل الرفع + تعيين `Permission.delete(Role.user(ownerId))` |
