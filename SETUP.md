# دليل الإعداد — مواعيدي (PWA + Supabase + Web Push)

هذا الدليل يشرح كيف تشغّل التطبيق من الصفر: قاعدة البيانات، الإشعارات، الأيقونات، الرفع على الإنترنت، ثم الاختبار على اللابتوب والموبايل.

---

## 0) المتطلبات

- حساب على [supabase.com](https://supabase.com) (مجاني).
- Node.js مثبت على جهازك، فقط لتوليد مفاتيح VAPID وتشغيل Supabase CLI.
- حساب مجاني على واحدة من خدمات الاستضافة: Netlify أو Cloudflare Pages أو GitHub Pages.
- ملاحظة: الإشعارات تحتاج **HTTPS** (أو `localhost` للتجربة). لا تعمل إذا فتحت `index.html` مباشرة بالنقر المزدوج.

---

## 1) إنشاء مشروع Supabase

1. ادخل إلى Supabase Dashboard ثم **New project**.
2. اختر اسم المشروع، واحفظ **Database Password** في مكان آمن.
3. اختر أقرب منطقة (مثلاً Frankfurt أو Europe) ثم انتظر حتى ينتهي الإنشاء.
4. من **Project Settings → API** انسخ القيمتين التاليتين، وسنحتاجهما في الخطوة 6:
   - **Project URL** مثل `https://abcxyz.supabase.co`
   - **anon public key**
   - **Project Ref** هو الجزء `abcxyz` من الرابط، وسنحتاجه لاحقاً.

> **لا تنسخ** مفتاح `service_role` إلى أي ملف في الواجهة أبداً.

---

## 2) تعطيل تأكيد البريد الإلكتروني للتجربة

هذه الخطوة تجعل الدخول فورياً بعد التسجيل، وهي مناسبة للتجربة الشخصية فقط.

1. من القائمة الجانبية: **Authentication → Sign In / Providers** (أو **Providers → Email**).
2. أطفئ الخيار **Confirm email**.
3. احفظ التغييرات.

> إذا أبقيته مفعّلاً، فسيُطلب من المستخدم تأكيد بريده قبل الدخول، وسيعرض التطبيق رسالة عربية توضح ذلك. لتأكيد البريد لاحقاً، فعّله مرة أخرى.

---

## 3) تشغيل ملف `schema.sql`

1. من القائمة الجانبية: **SQL Editor → New query**.
2. افتح ملف `schema.sql` وانسخ محتواه كاملاً (القسم 6 المعلّق خاص بالجدولة، اتركه معلّقاً الآن).
3. اضغط **Run**.
4. تحقق من وجود الجدولين: **Table Editor** يجب أن يعرض `tasks` و `push_subscriptions`.
5. تحقق من Realtime: **Database → Replication**. يجب أن يكون `tasks` مفعّلاً ضمن `supabase_realtime`. الملف يفعّله تلقائياً.

---

## 4) توليد مفاتيح VAPID

مفاتيح VAPID هي التي تسمح للخادم بإرسال إشعارات موقّعة إلى متصفحات المستخدمين.

في مجلد على جهازك شغّل:

```bash
npx web-push generate-vapid-keys
```

سيعرض لك نتيجتين:

- **Public Key**: يوضع في مكانين:
  - `config.js` تحت `VAPID_PUBLIC_KEY` (الواجهة تحتاجه للاشتراك).
  - أسرار Supabase باسم `VAPID_PUBLIC_KEY` (الدالة تحتاجه).
- **Private Key**: يوضع **فقط** في أسرار Supabase باسم `VAPID_PRIVATE_KEY`. لا تضعه في أي ملف من ملفات المشروع، ولا تشاركه.

واختر أيضاً بريداً للتواصل يُكتب بصيغة `mailto:` مثل `mailto:you@example.com`، وسيُستخدم باسم `VAPID_SUBJECT`.

---

## 5) تثبيت Supabase CLI وربط المشروع

```bash
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
```

استبدل `YOUR-PROJECT-REF` بالقيمة من الخطوة 1.

---

## 6) إضافة الأسرار (Secrets) في Supabase

أولاً، أنشئ سراً عشوائياً للجدولة:

```bash
# macOS / Linux
openssl rand -hex 32

# Windows / أي نظام عبر Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

احفظ الناتج، فهو **CRON_SECRET** وسنستخدمه في الخطوة 9.

ثم من داخل مجلد المشروع (الذي يحتوي مجلد `supabase/`) شغّل:

```bash
npx supabase secrets set \
  VAPID_PUBLIC_KEY="PUBLIC_KEY_FROM_STEP_4" \
  VAPID_PRIVATE_KEY="PRIVATE_KEY_FROM_STEP_4" \
  VAPID_SUBJECT="mailto:you@example.com" \
  CRON_SECRET="THE_RANDOM_SECRET_FROM_ABOVE"
```

> المتغيرات `SUPABASE_URL` و `SUPABASE_ANON_KEY` و `SUPABASE_SERVICE_ROLE_KEY` متوفرة تلقائياً، لا تحتاج لإضافتها.

---

## 7) رفع دالة `send-reminders`

```bash
npx supabase functions deploy send-reminders --no-verify-jwt
```

**لماذا `--no-verify-jwt`؟** لأن pg_cron لا يرسل JWT. الدالة نفسها تتحقق من الهوية: إما `x-cron-secret` للجدولة، أو JWT المستخدم لوضع الاختبار.

### إذا فشل النشر بسبب `npm:web-push`

- اقرأ سبب الخطأ في الطرفية، ثم راجع السجلات بالأمر:
  ```bash
  npx supabase functions logs send-reminders
  ```
- جرّب تثبيت نسخة أخرى من الحزمة داخل الملف: غيّر السطر إلى `import webpush from "npm:web-push@3.6.6";` ثم أعد النشر.
- إذا استمر الفشل، فالسبب غالباً توافق الحزمة مع بيئة Deno. أخبرني بنص الخطأ بالضبط لأعيد كتابة إرسال Web Push بـ Web Crypto مباشرة بدون هذه الحزمة.

---

## 8) تفعيل الجدولة (pg_cron + pg_net)

1. من **Database → Extensions** فعّل `pg_cron` و `pg_net`.
2. افتح **SQL Editor** وشغّل الأمر التالي، مع استبدال القيمتين:

```sql
select cron.schedule(
  'send-task-reminders',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-cron-secret', 'YOUR-CRON-SECRET'
               ),
    body    := '{}'::jsonb
  );
  $$
);
```

- `YOUR-PROJECT-REF`: قيمة المشروع من الخطوة 1.
- `YOUR-CRON-SECRET`: نفس القيمة التي وضعتها في `CRON_SECRET` في الخطوة 6 **بالضبط**.

3. تحقق من الجدولة:
   ```sql
   select * from cron.job;
   select id, status_code, created from net._http_response order by id desc limit 5;
   ```
   يجب أن تظهر استجابات برمز `200` كل دقيقة تقريباً.

**لإيقاف الجدولة:** `select cron.unschedule('send-task-reminders');`

---

## 9) توليد الأيقونات

1. افتح الملف `generate-icons.html` في المتصفح بنقرة مزدوجة.
2. اضغط **تنزيل الكل** (أو حمّل كل ملف على حدة).
3. ضع الملفات الثلاثة بجانب `index.html` بنفس الأسماء:
   - `icon-192.png`
   - `icon-512.png`
   - `apple-touch-icon.png`

---

## 10) إنشاء `config.js`

1. انسخ `config.example.js` إلى ملف جديد باسم `config.js` بجانب `index.html`.
2. عبّئه بالقيم التالية:

```js
window.APP_CONFIG = {
  SUPABASE_URL: 'https://abcxyz.supabase.co',     // من الخطوة 1
  SUPABASE_ANON_KEY: 'eyJhbGciOi...',             // anon public key
  VAPID_PUBLIC_KEY: 'BPxxxx...'                   // Public Key من الخطوة 4
};
```

> `config.js` لا يحتوي على أي سر، لكن أضفه إلى `.gitignore` إذا كنت تستخدم Git، لتبقى الإعدادات خارج المستودع العام.

---

## 11) رفع الواجهة على استضافة HTTPS

ارفع الملفات التالية فقط (لا تحتاج مجلد `supabase/` ولا `schema.sql` للرفع):

```
index.html
styles.css
app.js
config.js
sw.js
manifest.json
icon-192.png
icon-512.png
apple-touch-icon.png
```

**Netlify (الأسهل):** ادخل إلى [app.netlify.com/drop](https://app.netlify.com/drop) واسحب مجلد الملفات إلى الصفحة. ستحصل على رابط بصيغة `https://...netlify.app`.

**Cloudflare Pages:** Workers & Pages → Create → Pages → Upload assets، ثم ارفع المجلد.

**GitHub Pages:** أنشئ مستودعاً، ارفع الملفات، ثم من **Settings → Pages** اختر الفرع `main` والمجلد `/root`.

**بعد الحصول على الرابط**، عدّل إعدادات Supabase لتعمل روابط إعادة تعيين كلمة المرور:
- **Authentication → URL Configuration**
- **Site URL**: رابط الاستضافة (مثل `https://your-app.netlify.app`).
- **Redirect URLs**: أضف الرابط نفسه.

---

## 12) خطوات الاختبار

### أ) اختبار الحساب بين الأجهزة

1. من **اللابتوب** افتح رابط التطبيق، أنشئ حساباً جديداً بالاسم والإيميل وكلمة المرور.
2. أضف موعداً تجريبياً.
3. من **الموبايل** افتح نفس الرابط، وسجّل الدخول بنفس الإيميل وكلمة المرور.
4. يجب أن تظهر المواعيد نفسها. وإذا أضفت موعداً من الموبايل سيظهر على اللابتوب فورياً بفضل Realtime.

### ب) تثبيت التطبيق على الآيفون

1. افتح الرابط في **Safari** (وليس Chrome، فالتثبيت على الآيفون يعمل من Safari فقط).
2. اضغط زر **المشاركة** ثم **إضافة إلى الشاشة الرئيسية**.
3. افتح التطبيق **من الأيقونة على الشاشة الرئيسية** (لا من المتصفح). هذا شرط لعمل إشعارات الخلفية على iOS 16.4 فما فوق.
4. اضغط **تفعيل الإشعارات** ووافق على طلب الإذن.
5. تحقق من أن حالة الإشعارات أصبحت «مفعّل على هذا الجهاز ✅».

### ج) تثبيت التطبيق على أندرويد

- افتح الرابط في Chrome، ثم اختر **تثبيت التطبيق** أو **إضافة إلى الشاشة الرئيسية** من قائمة المتصفح. ثم اتبع الخطوة 4 أعلاه.

### د) إرسال إشعار تجريبي

1. اضغط **إرسال إشعار تجريبي**.
2. يجب أن تظهر رسالة «تم الإرسال إلى 1 جهاز».
3. **اقفل الشاشة أو أغلق التطبيق تماماً**، ثم انتظر بضع ثوانٍ. يجب أن يصل إشعار النظام.

### هـ) اختبار تذكير حقيقي

1. أضف موعداً بعد 3 دقائق من الآن، ووقت التذكير «في نفس الموعد».
2. اقفل الموبايل وانتظر.
3. يجب أن يصلك الإشعار في الدقيقة المناسبة.

---

## 13) حلول المشكلات الشائعة

| المشكلة | السبب المحتمل | الحل |
|---|---|---|
| بعد التسجيل تظهر «البريد غير مؤكد» | تأكيد البريد مفعّل | عطّل Confirm email من الخطوة 2 |
| «البريد أو كلمة المرور غير صحيحة» | كلمة المرور خاطئة أو الحساب غير مؤكد | تأكد من البيانات، أو فعّل إعادة التعيين |
| الإشعار التجريبي يرجع 0 جهاز | لم يُفعّل الإشعار على هذا الجهاز | اضغط «تفعيل الإشعارات» أولاً وتحقق من جدول `push_subscriptions` |
| الدالة ترجع 401 | `CRON_SECRET` غير متطابق، أو نشرت الدالة بدون `--no-verify-jwt` | أعد النشر وتأكد من تطابق السر في SQL والأسرار |
| لا يصل إشعار على الآيفون | التطبيق مفتوح من Safari وليس من الأيقونة، أو iOS أقدم من 16.4 | ثبّت التطبيق وافتحه من الأيقونة، وتحقق من الإشعارات في إعدادات الآيفون |
| إشعار محظور | رفضت الإذن سابقاً | من إعدادات المتصفح أو الجهاز اسمح بالإشعارات للموقع، ثم حدّث الصفحة |
| تحديث الاشتراك بعد تغيير الجهاز أو المتصفح | الاشتراك القديم لم يعد صالحاً | اضغط «إلغاء على هذا الجهاز» ثم «تفعيل الإشعارات» من جديد |
| «الإعداد غير مكتمل» | `config.js` غير موجود أو القيم ما زالت `YOUR-...` | تحقق من الخطوة 10 |
| `cron.job` فارغ | لم تُشغّل أمر الجدولة | نفّذ الخطوة 8 |

**ملاحظة:** تحديث الاشتراك يتم عبر الإلغاء ثم التفعيل من جديد، ولا يوجد زر منفصل لذلك في الواجهة الحالية.

---

## 14) ملاحظات أمنية

- مفتاح **service_role** و **VAPID_PRIVATE_KEY** و **CRON_SECRET** تبقى في أسرار Supabase فقط.
- مفتاح **anon public** ومفتاح **VAPID_PUBLIC_KEY** آمنان للنشر في الواجهة.
- RLS مفعّل على الجدولين، وكل مستخدم يرى بياناته فقط.
- عند تسجيل الخروج يُحذف اشتراك الجهاز الحالي حتى لا تصل تذكيرات الحساب إلى جهاز خرج منه صاحبه.
