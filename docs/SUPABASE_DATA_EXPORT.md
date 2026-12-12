# تصدير بيانات Supabase محلياً (قراءة فقط)

هذه الأداة تصدّر صفوف الجداول الـ16 إلى ملفات NDJSON محلية قابلة للاستئناف. لا تكتب إلى Supabase أو Appwrite، ولا تنقل Auth أو Storage.

## تحذير خصوصية
المخرجات تحتوي بيانات حسابات ومحادثات وبلاغات ومعلومات شخصية. احفظها على جهاز موثوق ومشفّر، ولا ترسلها في المحادثة ولا ترفعها إلى GitHub أو خدمات مشاركة الملفات.

## قبل التشغيل
1. خذ نسخة احتياطية مستقلة قابلة للاستعادة.
2. أوقف مؤقتاً عمليات الكتابة على التطبيق أثناء التصدير حتى لا تتغير الصفوف أثناء ترقيم الصفحات.
3. استخدم مفتاح Supabase Service Role محلياً فقط، ولا تحفظه في ملف أو GitHub.
4. تأكد من وجود مساحة قرص كافية.

## PowerShell (Windows)
من مجلد المشروع:

```powershell
$env:SUPABASE_URL = "https://ouchxygnnujvrncvsagf.supabase.co"
$secure = Read-Host "Supabase service role key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  npm run export-supabase -- --export
}
finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
  $secure.Dispose()
}
```

سيكون مجلد التصدير افتراضياً بجانب مجلد المشروع باسم `socialx-migration-export`. لا تنقله إلى Git.

## الاستئناف والتحقق
- يحتفظ السكربت بملف `checkpoint.json` وملفات `.part` عند الانقطاع.
- إعادة تشغيل الأمر تكمل من آخر صفحة محفوظة.
- عند اكتمال كل جدول، ينشئ ملف NDJSON وبصمة SHA-256.
- `manifest.json` يسجل الأعداد والبصمات وحالة الجداول.\n- بعد اكتمال التصدير، تحقق منه محلياً بالأمر: `npm run verify-export -- "..\\socialx-migration-export"` (عدّل المسار إذا غيّرت `SX_EXPORT_DIR`).\n- أداة التحقق تعمل دون اتصال بالشبكة، وتفحص الجداول الـ16، وصحة كل سطر JSON، وعدد الصفوف، وبصمة SHA-256.

## الحدود المعروفة
- لا يصدر Auth users أو كلمات المرور أو Storage objects. تصدير `auth.users.encrypted_password` يتطلب مسار قاعدة بيانات موثوقاً/نسخة احتياطية SQL؛ لا تفترض أن Supabase REST API يتيح قراءة مخطط `auth` أو hashes. توضح Supabase أن ترحيل بيانات Auth يتم عبر نسخة احتياطية كاملة أو SQL export/import باستخدام `pg_dump`/`psql`: https://supabase.com/kb/troubleshooting/migrating-auth-users-between-supabase-projects. يجب حماية ملف Auth منفصلاً وعدم تضمينه في مجلد التصدير العام.
- يفترض وجود عمود `id` في جداول المصدر للترتيب الثابت. إذا لم يوجد، يتوقف التصدير بدلاً من إسقاط البيانات.
- يعتمد على REST pagination؛ لذلك يجب إيقاف الكتابة أثناء العملية ومقارنة العدد المتوقع بعد التصدير.
- لا تستورد هذه الملفات إلى Appwrite تلقائياً. لا تستخدم `--apply` أو أدوات نشر المخطط كبديل عن التحقق.
