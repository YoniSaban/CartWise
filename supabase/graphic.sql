-- מיילסטון 27: הגרפיקאי. מכין כל בוקר קובץ MD עם פרומפט ל-ChatGPT לכל מוצר שאושר לקטלוג ועוד אין לו תמונה.
-- מריצים ב-SQL Editor של Supabase אחרי catalog.sql, ולפני admin-status.sql ו-morning-report.sql.
-- אפשר להריץ שוב בלי נזק.
--
-- הזרימה ב-n8n (צמתי "סוכנים: גרפיקאי"): agent_morning_report() מחזירה את הרשימה מ-graphic_pending().
-- צומת הקוד בונה את הקובץ. יש מוצר חדש (שעוד לא נשלח במייל) ← הקובץ מצורף לדוח הבוקר.
-- אחרי השליחה graphic_save() מסמנת את המוצרים שנשלחו ושומרת שורה ב-graphic_runs (לחדר הבקרה).
-- "מחכה לתמונה" = אין <ברקוד>.jpg בדלי catalog-images, כמו ב-admin_to_add().

-- ---------- מתי נשלח הפרומפט של המוצר במייל ----------
alter table public.catalog_suggestions add column if not exists prompt_sent_at timestamptz;
comment on column public.catalog_suggestions.prompt_sent_at is
  'מתי הגרפיקאי צירף את הפרומפט של המוצר לדוח הבוקר בפעם הראשונה (מיילסטון 27)';

-- ---------- graphic_runs: ריצה אחת לכל יום ----------
create table if not exists public.graphic_runs (
  id bigint generated always as identity primary key,
  run_day date not null unique,
  waiting integer not null default 0,
  new_items integer not null default 0,
  attached boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.graphic_runs enable row level security;
revoke all on public.graphic_runs from anon, authenticated;
comment on table public.graphic_runs is 'הריצות של הגרפיקאי (מיילסטון 27): כמה מוצרים מחכים לתמונה, כמה חדשים, והאם הקובץ צורף למייל';

-- ---------- graphic_pending: המוצרים שמחכים לתמונה ----------
create or replace function public.graphic_pending()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'barcode', s.barcode, 'name', s.name, 'size', s.size,
      'decided_at', s.decided_at, 'sent_at', s.prompt_sent_at)
      order by s.decided_at nulls last, s.id), '[]'::jsonb)
  from public.catalog_suggestions s
  where s.status = 'approved'
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'catalog-images' and o.name = s.barcode || '.jpg');
$$;

revoke execute on function public.graphic_pending() from public, anon, authenticated;
grant execute on function public.graphic_pending() to service_role;

-- ---------- graphic_save: אחרי שדוח הבוקר נשלח ----------
-- p_ids: המוצרים שהפרומפט שלהם צורף היום בפעם הראשונה. שורה אחת ליום: ריצה שנייה באותו יום מעדכנת אותה.
create or replace function public.graphic_save(p_ids bigint[], p_waiting integer, p_attached boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.catalog_suggestions
    set prompt_sent_at = now()
    where id = any (coalesce(p_ids, '{}')) and prompt_sent_at is null;

  insert into public.graphic_runs (run_day, waiting, new_items, attached)
  values ((now() at time zone 'Asia/Jerusalem')::date, greatest(coalesce(p_waiting, 0), 0),
          coalesce(cardinality(p_ids), 0), coalesce(p_attached, false))
  on conflict (run_day) do update set
    waiting = excluded.waiting,
    new_items = public.graphic_runs.new_items + excluded.new_items,
    attached = public.graphic_runs.attached or excluded.attached,
    created_at = now();
$$;

revoke execute on function public.graphic_save(bigint[], integer, boolean) from public, anon, authenticated;
grant execute on function public.graphic_save(bigint[], integer, boolean) to service_role;
