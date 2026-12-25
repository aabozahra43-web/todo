// =====================================================================
// supabase/functions/send-reminders/index.ts
// ترسل إشعارات Web Push للتذكيرات المستحقة، ويُستدعى بوضعين:
//   1) وضع الجدولة: من pg_cron بترويسة x-cron-secret (كل دقيقة)
//   2) وضع الاختبار: من التطبيق بـ { mode: "test" } مع JWT المستخدم
//
// الأسرار (تُضاف عبر supabase secrets، لا تُكتب هنا أبداً):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET
// المتغيرات التالية متوفرة تلقائياً داخل Supabase Edge Functions:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// =====================================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com";
const CRON_SECRET = Deno.env.get("CRON_SECRET") || "";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// عميل بصلاحيات كاملة (يتجاوز RLS) لاستخدامه داخل الخادم فقط
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

type Payload = { title: string; body: string; tag: string; url?: string };

async function sendToUser(userId: string, payload: Payload) {
  const { data: subs, error } = await admin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) throw error;

  let sent = 0;
  let removed = 0;

  await Promise.allSettled(
    (subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 3600, urgency: "high" },
        );
        sent++;
      } catch (err: any) {
        // 404 / 410 تعني أن الاشتراك منتهٍ أو ألغاه المستخدم، فنحذفه
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await admin.from("push_subscriptions").delete().eq("id", s.id);
          removed++;
        } else {
          console.error("push failed:", err?.statusCode, err?.body);
        }
      }
    }),
  );

  return { sent, removed };
}

async function runCron() {
  const nowIso = new Date().toISOString();

  const { data: due, error } = await admin
    .from("tasks")
    .select("id, user_id, title, notes, due_at")
    .eq("completed", false)
    .eq("is_notified", false)
    .not("reminder_at", "is", null)
    .lte("reminder_at", nowIso)
    .limit(200);
  if (error) throw error;

  let processed = 0;
  let sent = 0;

  for (const t of due ?? []) {
    // نحجز التذكير أولاً بشرط is_notified = false لمنع الإرسال المكرر
    const { data: claimed } = await admin
      .from("tasks")
      .update({ is_notified: true, notified_at: nowIso })
      .eq("id", t.id)
      .eq("is_notified", false)
      .select("id");

    if (!claimed || claimed.length === 0) continue;
    processed++;

    const r = await sendToUser(t.user_id, {
      title: "⏰ " + t.title,
      body: t.notes ? String(t.notes).slice(0, 120) : "حان وقت التذكير",
      tag: "task-" + t.id,
      url: "./",
    });
    sent += r.sent;
  }

  return { processed, sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    // ----- وضع الجدولة (pg_cron) -----
    const cronHeader = req.headers.get("x-cron-secret");
    if (cronHeader !== null) {
      if (!CRON_SECRET || cronHeader !== CRON_SECRET) {
        return json({ error: "Unauthorized" }, 401);
      }
      const result = await runCron();
      return json({ ok: true, ...result });
    }

    // ----- وضع الاختبار (مستخدم مسجّل) -----
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return json({ error: "Missing token" }, 401);
    }

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Invalid token" }, 401);

    const body = await req.json().catch(() => ({}));
    if (body?.mode === "test") {
      const r = await sendToUser(user.id, {
        title: "✅ اختبار الإشعارات",
        body: "إذا وصلك هذا الإشعار والتطبيق مقفول، فالإعداد يعمل بنجاح.",
        tag: "test-" + Date.now(),
        url: "./",
      });
      return json({ ok: true, ...r });
    }

    return json({ error: "Unknown mode" }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: "Internal error" }, 500);
  }
});
