# مصفوفة العمليات: Browser SDK المباشر مقابل Appwrite Functions (V5)

| الميزة / العملية | مسار التنفيذ | اسم الدالة / الخدمة | ما يُتحقق منه مسبقاً (Upfront Zero-Trust V5) |
|---|---|---|---|
| تسجيل الدخول / الجلسة / تغيير كلمة المرور أو البريد / تسجيل الخروج | Browser SDK | `Account` | جلسات Appwrite الرسمية و`createJWT()` بدون أي اعتماد على `process` في المتصفح |
| قراءة الخلاصة والمنشورات والتعليقات والملفات العامة | Browser SDK | `TablesDB.listRows` | يتحكم بها `Table/Row Read` (`users` أو `any` حسب `SX_SOCIAL_READ_VISIBILITY`) |
| قراءة القصص النشطة فقط | Browser SDK / Function | `sx_manage_story` (`listActive`) أو `listActiveStories` | تصفية `expires_at > now` + استبعاد المحظورين بالاتجاهين داخل الدالة |
| الاشتراك بالزمن الحقيقي (`Realtime`) للرسائل والإشعارات والمنشورات | Browser SDK | `Realtime` + `Channel.tablesdb(...).table(...).row()` | ترشيح تلقائي حسب `Row Permissions` (الرسائل للمرسل/المستلم فقط) |
| إنشاء/تعديل الملف الشخصي وحذف الصورة القديمة | Appwrite Function | `sx_manage_profile` | JWT موثوق، نمط `username`، منع انتحال `user_id`/`created_at`، التحقق من `https://` للروابط |
| إنشاء/تعديل/حذف منشور أو ريل أو حذف كل منشوراتي | Appwrite Function | `sx_manage_post` | JWT، طول النص <=1500، رابط `https://`، ملكية الصف، حذف الوسائط والتفاعلات و`hidden_items` |
| الإعجاب بمنشور، التعليق، الرد على تعليق، تعديل/حذف تعليق، المتابعة | Appwrite Function | `sx_manage_interaction` | JWT، فحص الحظر قبل الإعجاب/التعليق/المتابعة، إشعار موثق مانع للتكرار عبر `event_key` |
| إنشاء إشعار موثق / تعليم مقروء / حذف إشعار | Appwrite Function | `sx_create_notification` | التحقق من وقوع الحدث الفعلي في DB، اشتقاق المستلم خادمياً، `event_key` فريد، حصر التحديث على `read: true` |
| نشر قصة أو حذفها مبكراً | Appwrite Function | `sx_manage_story` | JWT، نوع `image`/`video`، رابط `https://`، حساب `expires_at = now + 24h` في الخادم، حذف الملف |
| تنظيف القصص المنتهية بعد 24 ساعة | Scheduled CRON Function | `sx_clean_expired_stories` | `x-appwrite-trigger: schedule` مع إثبات مفتاح/سر الخادم (`x-appwrite-key` / `x-cron-secret`)، حذف متكرر بالصفحات |
| إنشاء/تعديل بروفايل التعارف واكتشاف البطاقات وتفويض صور التعارف | Appwrite Function | `sx_manage_match_profile` | JWT، عمر 18-100 (مع تنبيه الإقرار الذاتي)، `visible: true`، استبعاد المحظورين، `authorizeMatchMedia` |
| الإعجاب أو التخطي أو سحب الإعجاب في التعارف | Appwrite Function | `sx_handle_match_swipe` | JWT، أهلية 18+، `visible: true`، عدم الحظر، كشف التطابق وإشعار `event_key` في الخادم |
| الحظر / إلغاء الحظر / إعادة تعيين التخطيات | Appwrite Function | `sx_manage_match_safety` | JWT، منع حظر النفس، مسح `match_likes` في الاتجاهين فور الحظر |
| إرسال بلاغ أمان / مراجعة البلاغات للمشرفين | Appwrite Function | `sx_submit_report` | JWT، سبب 5..500 حرف، منع تعديل/حذف/قراءة البلاغات للعميل (`403`)، حصر `listForModeration` بالمشرفين/الفريق |
| إرسال رسالة خاصة / تعليم الرسائل كمقروءة (`read_at`) / قراءة المحادثة | Appwrite Function | `sx_send_message_secure` | JWT، أهلية 18+، تطابق متبادل، عدم الحظر، تحقق مسبق لكل الرسائل في `markRead` ومنع تغيير النص |
| الإعدادات، حفظ المنشورات، إخفاء العناصر، تصدير بياناتي | Appwrite Function | `sx_manage_user_data` | JWT، تنظيف JSON ومنع حقن المفاتيح، حد 5000 حرف، حصر `exportMyData` ببيانات المتصل |
| رفع الملفات لباكت `socialx_media` والتحقق من القراءة | Browser SDK + Server Guard | `Storage.createFile` + `canUserReadStorageFile` | Fail-Closed (`visibility='private'` افتراضياً)، `fileSecurity: true` بدون قراءة على مستوى الباكت، فحص الحظر والملكية |
