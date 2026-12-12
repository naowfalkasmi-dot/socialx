# SocialX Auth V1 — دليل النسخة والرجوع للخلف (Rollback)

## ملخص المرحلة الأولى (`SocialX Auth V1`)
هذه النسخة تربط **المصادقة فقط** في SocialX بـ **Appwrite Cloud** مع الحفاظ التام على بقية ميزات التطبيق كما هي وبدون أي تغيير أو تعديل على قاعدة بيانات Supabase أو ملفاتها أو بياناتها.

### إعدادات Appwrite المعتمدة (عامة وآمنة للمتصفح)
- **Endpoint**: `https://fra.cloud.appwrite.io/v1`
- **Project ID**: `6b12205b003a632dc9f6`
- **Browser App**: `SocialX`
- **Hostname**: `naowfalkasmi-dot.github.io`
- **SDK الرسمي**: `https://cdn.jsdelivr.net/npm/appwrite@29.5.0`
- **المصادقة المفعّلة**: Email/Password فقط

## الملفات المعدّلة والمضافة في `SocialX Auth V1`
1. `index.html`: تحميل `appwrite@29.5.0` و`appwrite/auth-v1.js` قبل `auth.js`.
2. `appwrite/auth-v1.js`: محوّل مصادقة المتصفح المعتمد على Appwrite Account API (`create`, `createEmailPasswordSession`, `get`, `deleteSession`, `deleteSessions`, `createRecovery`, `updateRecovery`, `updateEmail`, `updatePassword`) مع ترجمة الأخطاء والتحقق من الجلسة.
3. `appwrite/config.js`: تحديث `endpoint` إلى `https://fra.cloud.appwrite.io/v1` وإضافة `AUTH_V1_CONFIG`.
4. `auth.js`: استبدال نظام التسجيل والدخول والخروج وفحص الجلسة وحماية الصفحات وعرض حالة المستخدم الحالي ليعمل عبر Appwrite، مع إبقاء جسر قراءة `window.sb` للميزات غير المنقولة بعد (بدون أي مصادقة على Supabase: `persistSession: false`).
5. `auth.supabase-backup.js`: نسخة احتياطية كاملة من `auth.js` الأصلي قبل التعديل.
6. `tests/auth-v1.test.js`: اختبارات آلية تغطي جميع تدفقات المصادقة والأخطاء وحماية الصفحات والرجوع للخلف.

---

## خطوات الرجوع الفوري للخلف (Rollback) إلى نسخة Supabase السابقة
إذا احتجت الرجوع للنسخة السابقة في أي وقت:

### الطريقة السريعة (خطوة واحدة):
1. استبدل محتوى `auth.js` بمحتوى `auth.supabase-backup.js`:
   ```bash
   cp auth.supabase-backup.js auth.js
   ```
2. (اختياري) أزل وسمي `<script src="https://cdn.jsdelivr.net/npm/appwrite@29.5.0"></script><script src="appwrite/auth-v1.js"></script>` من `index.html` إذا أردت إزالة تحميل Appwrite SDK بالكامل.

### لماذا الرجوع آمن 100%؟
- لم تُعدّل أو تُحذف أي جداول أو سياسات أو مستخدمين في Supabase.
- لم تُجرَ أي عمليات ترحيل لـ `profiles` أو `posts` أو `messages` أو `storage` إلى Appwrite في هذه المرحلة.
- لم يُستخدم أي API Key في ملفات المتصفح.
