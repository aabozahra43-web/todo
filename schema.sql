-- =====================================================================
-- schema.sql — مواعيدي (PWA + Supabase)
-- شغّل هذا الملف كاملاً من: Supabase Dashboard → SQL Editor → New query → Run
-- يمكن تشغيله أكثر من مرة بأمان تقريباً (IF NOT EXISTS / DROP IF EXISTS).
-- =====================================================================

-- ---------- 1) جدول المهام والمواعيد ----------
create table if not exists public.tasks (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title                     text not null check (char_length(title) between 1 and 120),
  notes                     text check (notes is null or char_length(notes) <= 500),
  due_at                    timestamptz not null,                 -- الموعد (UTC داخل قاعدة البيانات)
  reminder_offset_minutes   int check (reminder_offset_minutes is null or reminder_offset_minutes in (0, 5, 15, 30, 60)),
  reminder_at               timestamptz,                          -- يحسبه الـ trigger تلقائياً
  priority                  text not null default 'normal' check (priority in ('high', 'medium', 'normal')),
  category                  text not null default 'other'  check (category in ('work', 'study', 'personal', 'other')),
  completed                 boolean not null default false,
  is_notified               boolean not null default false,
  notified_at               timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create index if not exists tasks_user_due_idx on public.tasks (user_id, due_at);
create index if not exists tasks_pending_reminders_idx
  on public.tasks (reminder_at)
  where completed = false and is_notified = false and reminder_at is not null;

-- ---------- 2) اشتراكات Web Push (اشتراك لكل جهاز) ----------
create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  device_label  text,
  user_agent    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists push_subs_user_idx on public.push_subscriptions (user_id);

-- ---------- 3) Triggers ----------
-- يحسب reminder_at، ويعيد ضبط التنبيه إذا تغير الموعد أو وقت التذكير
create or replace function public.tasks_before_write()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();

  if new.reminder_offset_minutes is null then
    new.reminder_at := null;
  else
    new.reminder_at := new.due_at - make_interval(mins => new.reminder_offset_minutes);
  end if;

  if tg_op = 'UPDATE' and (
       new.due_at is distinct from old.due_at
    or new.reminder_offset_minutes is distinct from old.reminder_offset_minutes
  ) then
    new.is_notified := false;
    new.notified_at := null;
  end if;

  return new;
end;
$$;

drop trigger if exists tasks_before_write on public.tasks;
create trigger tasks_before_write
  before insert or update on public.tasks
  for each row execute function public.tasks_before_write();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists push_subs_touch on public.push_subscriptions;
create trigger push_subs_touch
  before update on public.push_subscriptions
  for each row execute function public.touch_updated_at();

-- ---------- 4) Row Level Security: كل مستخدم يرى صفوفه فقط ----------
alter table public.tasks enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "tasks_select_own" on public.tasks;
drop policy if exists "tasks_insert_own" on public.tasks;
drop policy if exists "tasks_update_own" on public.tasks;
drop policy if exists "tasks_delete_own" on public.tasks;

create policy "tasks_select_own" on public.tasks
  for select to authenticated using (auth.uid() = user_id);
create policy "tasks_insert_own" on public.tasks
  for insert to authenticated with check (auth.uid() = user_id);
create policy "tasks_update_own" on public.tasks
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "tasks_delete_own" on public.tasks
  for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "push_select_own" on public.push_subscriptions;
drop policy if exists "push_insert_own" on public.push_subscriptions;
drop policy if exists "push_update_own" on public.push_subscriptions;
drop policy if exists "push_delete_own" on public.push_subscriptions;

create policy "push_select_own" on public.push_subscriptions
  for select to authenticated using (auth.uid() = user_id);
create policy "push_insert_own" on public.push_subscriptions
  for insert to authenticated with check (auth.uid() = user_id);
create policy "push_update_own" on public.push_subscriptions
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "push_delete_own" on public.push_subscriptions
  for delete to authenticated using (auth.uid() = user_id);

-- ---------- 5) Realtime: المزامنة الفورية بين اللابتوب والموبايل ----------
alter table public.tasks replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.tasks;
exception
  when duplicate_object then null;
end
$$;

-- =====================================================================
-- 6) الجدولة كل دقيقة (pg_cron + pg_net) — اختياري لكنه مطلوب للإشعارات الخلفية
-- الخطوات:
--   أ) فعّل الإضافتين من: Database → Extensions: pg_cron و pg_net
--   ب) استبدل YOUR-PROJECT-REF و YOUR-CRON-SECRET بالقيم الحقيقية
--      (نفس CRON_SECRET الذي وضعته في supabase secrets)
--   ج) انسخ الأوامر أدناه (بدون علامات --) ثم شغّلها في SQL Editor
--
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
--
-- select cron.schedule(
--   'send-task-reminders',
--   '* * * * *',
--   $$
--   select net.http_post(
--     url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-reminders',
--     headers := jsonb_build_object(
--                  'Content-Type', 'application/json',
--                  'x-cron-secret', 'YOUR-CRON-SECRET'
--                ),
--     body    := '{}'::jsonb
--   );
--   $$
-- );
--
-- لإيقاف الجدولة لاحقاً:
-- select cron.unschedule('send-task-reminders');
--
-- ملاحظة أمنية: أوامر cron مخزّنة في جدول cron.job ولا يقرأها إلا مدير قاعدة البيانات.
-- =====================================================================
