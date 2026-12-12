# جرد Supabase Storage محلياً وبشكل آمن

هذه الأداة تنشئ تقريراً محلياً عن بيانات الملفات الوصفية فقط. لا تنزّل الملفات ولا تنشئ روابط تنزيل/توقيع ولا ترفع شيئاً إلى Appwrite.

## التشغيل على Windows PowerShell

من مجلد المشروع:

```powershell
$env:SUPABASE_URL = "https://ouchxygnnujvrncvsagf.supabase.co"
$secure = Read-Host "Supabase service role key" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:SUPABASE_SERVICE_ROLE_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  npm run storage-audit
}
finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
  $secure.Dispose()
}
```

## ما الذي يُجمع؟

- أسماء buckets وحالة public/private إن أعادها المصدر.
- مسار كل object ومعرّفه إن توفر.
- owner وowner_id إن توفر.
- created/updated/last-accessed timestamps.
- قائمة محددة من metadata: MIME type والحجم وcache control وETag وlast modified.
- اكتمال الصفحات وعدد الملفات لكل bucket.

تُستبعد الحقول غير المعروفة، وأي signed URL أو download URL أو محتوى الملف. طلب listing يستخدم POST لأن هذا هو عقد Supabase Storage API، لكنه طلب قراءة فقط إلى endpoint القائمة. لا تستدعي الأداة endpoints الرفع أو التحديث أو النقل أو النسخ أو الحذف.

## مكان التقرير وحمايته

افتراضياً يُكتب التقرير خارج مجلد المشروع في مجلد `socialx-storage-inventory` بجانب مجلد المشروع، مع صلاحيات ملفات مقيدة قدر الإمكان. يحتوي التقرير على مسارات وبيانات مالكين؛ لذلك لا ترفعه إلى GitHub ولا ترسله دون تنقيح. المخرجات الظاهرة في الطرفية لا تتضمن المسارات أو المالكين.

يمكن تخصيص المجلد بتعديل استدعاء الدالة برمجياً عبر `outputDir`، لكن الأداة ترفض أي مسار داخل مجلد المشروع.

## حدود مهمة

- يتطلب Service Role key محلياً؛ لا تضعه في GitHub أو في المحادثة.
- يعتمد تعداد المجلدات على عناصر المجلد التي يعيدها Storage list API؛ إذا لم يسمح المصدر بسرد كامل أو أعاد خطأً، تتوقف الأداة ولا تعلن اكتمال الجرد.
- التقرير لا يثبت الملكية الدلالية ولا نوع الاستخدام داخل التطبيق. لا تصنف ملفاً كـ `social` أو `private` أو `match_media` أو `direct_message` اعتماداً على اسمه وحده.
- هذه ليست نسخة احتياطية ولا أداة ترحيل. لا اتصال بـ Appwrite، ولا نقل ملفات، ولا تغيير إعدادات أو صلاحيات.
