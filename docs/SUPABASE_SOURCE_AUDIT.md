# تشغيل جرد مصدر Supabase بأمان

هذه الأداة مخصصة لمرحلة ما قبل الترحيل، ولا تنقل البيانات.

## ما الذي تفعله

- ترسل طلبات `HEAD` إلى REST لكل جدول من الجداول الـ16 لقراءة عدد الصفوف إذا أعاد PostgREST ترويسة `Content-Range`.
- تقرأ وثيقة PostgREST OpenAPI لاستخراج أسماء الجداول والأعمدة وأنواعها فقط، دون قراءة الصفوف.
- تتحقق من إمكانية الوصول إلى Admin Users endpoint دون حفظ بيانات المستخدمين. لا تعتبر عينة المستخدمين عدداً إجمالياً.
- تقرأ أسماء مخازن Storage فقط؛ لا تسرد الملفات ولا تنزّلها.
- لا تنفذ أي طلب `POST` أو `PATCH` أو `PUT` أو `DELETE`، ولا تتصل بـAppwrite.

## المتطلبات

- Node.js 22 أو أحدث.
- `SUPABASE_URL` (اختياري؛ يوجد عنوان افتراضي للمشروع القديم).
- `SUPABASE_SERVICE_ROLE_KEY` في متغير بيئة محلي فقط. هذا مفتاح شديد الحساسية ويجب عدم وضعه في GitHub أو إرساله في المحادثة أو تضمينه في ملف.

## التشغيل في PowerShell على Windows

من مجلد المشروع:

```powershell
$env:SUPABASE_URL = "https://ouchxygnnujvrncvsagf.supabase.co"
$secure = Read-Host "Supabase service role key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  npm run source-audit
}
finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
  $secure.Dispose()
}
```

احتفظ بالمخرجات محلياً في مكان آمن. لا ترفع تقريراً يتضمن أي معلومات تشغيلية حساسة إلى GitHub.

## حدود هذه المرحلة

- هذه أداة جرد Metadata/Counts وليست Backup ولا Export ولا Migration.
- عدد Auth الدقيق غير مستنتج من عينة Admin Users؛ سيبقى `exactCount: null` إلى أن نضيف مساراً آمناً وموثقاً لحسابه.
- أسماء مخازن Storage لا تمثل عدد الملفات أو أحجامها.
- قد لا يعرض PostgREST كل جداول قاعدة البيانات إذا كانت مخفية عن مخطط API أو محمية؛ يجب مقارنة النتيجة مع مخطط Supabase الفعلي.
- لا يوجد أي استيراد أو رفع ملفات إلى Appwrite.
- يجب أخذ نسخة احتياطية قابلة للاستعادة بشكل مستقل قبل أي ترحيل فعلي.
