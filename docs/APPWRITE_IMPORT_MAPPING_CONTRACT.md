# عقد مطابقة بيانات Supabase مع Appwrite قبل الاستيراد

- الفرع: `appwrite-shadow-review-2026-12-07`
- الحالة: **مواصفة مراجعة فقط — لا تنفذ استيراداً**
- المصدر: تعريفات الجداول الحالية في `setup-appwrite-schema.js` و`appwrite/config.js`.
- لا تمثل هذه الوثيقة إثباتاً بأن مخطط Supabase الفعلي يطابق الهدف؛ يلزم تقرير `source-audit` وملف manifest حقيقي قبل اعتماد أي mapping.

## 1. قاعدة الهوية الأساسية

- لا يوجد عمود أعمال باسم `id` ضمن أعمدة الجداول الـ16 المعرفة في مخطط Appwrite الحالي؛ معرف الصف في Appwrite هو `rowId` النظامي.
- عند تصميم المستورد، يكون `source.id` مرشحاً لـ `rowId` للحفاظ على مراجع الصفوف الحالية، ولا يضاف إلى `data` كعمود.
- يجب التحقق قبل أي كتابة من أن كل `id` غير فارغ وفريد وصالح كمعرف Appwrite، وأن جميع العلاقات المرجعية تشير إلى صفوف موجودة.
- لا يجوز توليد معرفات بديلة بصمت أو تغيير معرفات المستخدمين. أي استثناء يحتاج mapping table صريحاً ومراجعة منفصلة.
- معرفات المستخدمين في أعمدة مثل `user_id` و`sender_id` و`receiver_id` يجب أن تطابق معرفات Appwrite Auth بعد خطة ترحيل Auth مستقلة. لا يفترض المستورد أن نقل صفوف الجداول ينشئ حسابات المستخدمين.

## 2. أعمدة الهدف المعتمدة حالياً

| جدول Appwrite | أعمدة البيانات المستهدفة |
|---|---|
| profiles | user_id, username, bio, avatar_url, created_at |
| posts | user_id, content, image_url, video_url, created_at, edited_at |
| post_likes | post_id, user_id, created_at |
| post_comments | post_id, user_id, body, parent_comment_id, created_at, edited_at |
| follows | follower_id, following_id, created_at |
| match_profiles | user_id, display_name, age, city, bio, interests, photo_url, visible |
| match_likes | from_user, to_user, created_at |
| match_passes | from_user, to_user, created_at |
| match_blocks | blocker, blocked, created_at |
| match_reports | reporter, reported, reason, created_at |
| messages | sender_id, receiver_id, message, read_at, created_at |
| stories | user_id, media_url, kind, caption, created_at, expires_at |
| user_settings | user_id, data, updated_at |
| notifications | user_id, actor_id, type, body, event_key, read, created_at |
| saved_posts | user_id, post_id, created_at |
| hidden_items | user_id, target_id, target_type, created_at |

هذه القائمة تصف الهدف الحالي فقط. يجب مقارنة كل جدول بأعمدته الفعلية في Supabase قبل بناء تحويل آلي.

## 3. قواعد التحويل والتحقق

1. **الأعمدة الزائدة في المصدر:** لا تُهمل تلقائياً. توقف مرحلة المطابقة وتطلب قراراً موثقاً: تحويل إلى حقل هدف، أرشفة آمنة، أو استبعاد بموافقة صريحة.
2. **الأعمدة المطلوبة في الهدف:** يجب أن تكون موجودة في المصدر أو لها قيمة افتراضية موثقة ومقبولة. لا تخترع قيماً مثل تواريخ الإنشاء أو أسماء المستخدمين.
3. **الأطوال:** افحص أطوال النصوص مقابل حدود varchar في مخطط الهدف قبل الاستيراد. لا تقص النصوص تلقائياً.
4. **الأنواع:** افحص integer/boolean/datetime/array بدقة. لا تحول النصوص إلى قيم منطقية أو تواريخ بتخمين.
5. **المصفوفات:** `match_profiles.interests` مصفوفة varchar؛ لا تحول JSON أو نصاً مفصولاً بفواصل دون معرفة شكل المصدر.
6. **JSON:** `user_settings.data` حقل varchar في الهدف الحالي؛ يجب توثيق طريقة serialization والتحقق من حد الحجم وعدم إسقاط المفاتيح.
7. **الروابط:** `avatar_url`, `image_url`, `video_url`, `photo_url`, `media_url` قد تشير إلى Supabase Storage. لا تستبدلها قبل نقل الملفات والتحقق من كل ملف وإنشاء خريطة URL.
8. **القيود الفريدة:** افحص التكرارات قبل الاستيراد وفق الفهارس المعرفة، ومنها أزواج الإعجاب والمتابعة والحفظ، وusername، وevent_key.
9. **الخصوصية والصلاحيات:** لا تجعل الجداول أو الملفات عامة لتسهيل النقل. يجب أن تتوافق صلاحيات كل صف/ملف مع سياسات `appwrite/permissions.js`.
10. **الترتيب:** استورد الجداول المرجعية أولاً ثم التابعة بعد التحقق من العلاقات؛ لا تعتبر ترتيب التصدير الحالي ترتيب استيراد معتمداً.

## 4. فحوصات إلزامية قبل السماح بأي كتابة

- اكتمال export manifest وتطابق SHA-256 وعدد الصفوف لكل جدول.
- مقارنة أعمدة المصدر والهدف وإصدار تقرير لكل عمود: mapped / defaulted / archived / rejected.
- التحقق من صلاحية كل rowId وفريدّيته وعدم وجود تصادم في Appwrite.
- فحص جميع العلاقات المرجعية، بما فيها parent_comment_id وpost_id ومعرفات المستخدمين.
- فحص قيود الطول والنوع والقيم المطلوبة والقيود الفريدة.
- التحقق من Auth users وملكية الملفات قبل استيراد الصفوف التي تشير إليهم.
- تنفيذ تجربة على مشروع/قاعدة اختبار معزولة، ثم مقارنة الأعداد والبصمات والعلاقات.
- دعم الاستئناف دون تكرار، مع سجل تدقيق لا يحتوي محتوى الرسائل أو بيانات شخصية غير لازمة.
- لا تُفعّل مزود Appwrite في التطبيق ولا تحذف Supabase قبل نجاح Cloud E2E وخطة رجوع قابلة للاختبار وموافقة المستخدم.

## 5. حدود النطاق الحالي

- هذه المواصفة لا تتصل بـ Supabase أو Appwrite.
- لا تنشئ جداول أو صفوفاً أو مستخدمين أو ملفات.
- لا تستورد Auth أو Storage ولا تفترض توافق كلمات المرور أو جلسات الدخول.
- لا تغير `authProvider` أو `dataProvider`.
- لا تشغل `setup-appwrite-schema.js --apply` أو `appwrite push`.
- لا تغير فرع `main`.

## 6. المدخلات المطلوبة للمرحلة التالية

1. تقرير metadata منقح من `npm run source-audit` يبين أعمدة المصدر وأنواعها والأعداد دون صفوف.
2. manifest محلي مكتمل من أداة التصدير، ويُشارك منه metadata فقط بعد إزالة أي قيم حساسة.
3. نتيجة مراجعة backup قابل للاستعادة.
4. لاحقاً، بيئة Appwrite اختبارية منفصلة لا تحتوي بيانات إنتاج.

حتى تتوفر هذه المدخلات، لا يمكن الجزم بتوافق مخطط المصدر مع الهدف ولا كتابة importer آمن.
