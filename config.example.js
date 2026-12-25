// =====================================================================
// config.example.js
// انسخ هذا الملف إلى config.js (بجانب index.html) وضع فيه قيم مشروعك.
// config.js يُستخدم في الواجهة، لذلك لا تضع هنا أبداً:
//   ✖ مفتاح service_role
//   ✖ VAPID_PRIVATE_KEY
//   ✖ CRON_SECRET
// هذه الأسرار تُضاف فقط كـ Secrets داخل Supabase (راجع SETUP.md).
// =====================================================================
window.APP_CONFIG = {
  // من Supabase: Project Settings → API → Project URL
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',

  // من Supabase: Project Settings → API → anon public key (مفتاح عام آمن للواجهة)
  SUPABASE_ANON_KEY: 'YOUR-ANON-PUBLIC-KEY',

  // المفتاح العام VAPID (الناتج من: npx web-push generate-vapid-keys)
  VAPID_PUBLIC_KEY: 'YOUR-VAPID-PUBLIC-KEY'
};
