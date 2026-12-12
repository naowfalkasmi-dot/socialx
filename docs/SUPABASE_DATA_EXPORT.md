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

\`\`\`powershell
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
\`\`\`

مجلد التصدير الافتراضي بجانب مجلد المشروع باسم \`socialx-migration-export\`. لتحديد مسار آخر خارج مجلد المشروع استخدم متغير \`SX_EXPORT_DIR\`.

## فحوصات الأمان قبل التصدير
- يقرأ السكربت وثيقة PostgREST OpenAPI، ويتأكد من ظهور عمود \`id\` في كل جدول قبل إنشاء أي ملف بيانات.
- يطلب العدد الدقيق لكل جدول قبل التصدير، ويرفض البدء إذا لم يتمكن من التحقق منه.
- إذا لم يظهر عمود \`id\` في أي جدول، يتوقف قبل تصدير أي صف. لا تحاول تجاوز هذا الفحص؛ نحتاج حينها تحديد مفتاح ثابت مناسب لذلك الجدول من مخطط المصدر.
- لا ينفذ أي طلب كتابة. طلباته فقط \`GET\` و\`HEAD\`.

## الاستئناف والتحقق
- يحتفظ السكربت بملف \`checkpoint.json\` وملفات \`.part\` عند الانقطاع.
- يسجل نقطة التوقف بعد كل صفحة، بما فيها آخر `id` وموضع البايتات المكتوبة؛ وعند الاستئناف يحذف أي ذيل لم يُسجّل في نقطة التوقف.
- يقارن العدد الحالي لكل جدول بالعدد المسجل في نقطة التوقف، ويرفض الاستئناف إذا تغيّر العدد.
- عند اكتمال كل جدول، ينشئ ملف NDJSON وبصمة SHA-256.
- \`manifest.json\` يسجل الأعداد والبصمات وأسماء الأعمدة.
- بعد اكتمال التصدير، تحقق منه محلياً بالأمر:

\`\`\`powershell
npm run verify-export -- "..\\socialx-migration-export"
\`\`\`

عدّل المسار إذا اخترت مجلداً آخر. أداة التحقق تعمل دون اتصال بالشبكة، وتفحص الجداول الـ16 وصحة كل سطر JSON وعدد الصفوف وبصمة SHA-256.

## الحدود المعروفة
- لا يصدر Auth users أو كلمات المرور أو Storage objects. تصدير \`auth.users.encrypted_password\` يتطلب مسار قاعدة بيانات موثوقاً/نسخة احتياطية SQL؛ لا تفترض أن Supabase REST API يتيح قراءة مخطط \`auth\` أو hashes. توضح Supabase أن ترحيل بيانات Auth يتم عبر نسخة احتياطية كاملة أو SQL export/import باستخدام \`pg_dump\`/\`psql\`: https://supabase.com/kb/troubleshooting/migrating-auth-users-between-supabase-projects. يجب حماية ملف Auth منفصلاً وعدم تضمينه في مجلد التصدير العام.
- يفترض وجود عمود \`id\` ظاهر في PostgREST في جميع الجداول. إذا غاب في أي جدول، يتوقف التصدير قبل كتابة البيانات حتى نحدد مفتاح ترتيب ثابتاً.
- يعتمد على REST pagination؛ لذلك يجب إيقاف الكتابة أثناء العملية ومقارنة العدد المتوقع بعد التصدير.
- لا تستورد هذه الملفات إلى Appwrite تلقائياً. لا تستخدم \`--apply\` أو أدوات نشر المخطط كبديل عن التحقق.
