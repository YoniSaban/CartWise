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

-- ---------- תמונת ייחוס (מיילסטון 29) ----------
-- תמונה אמיתית של האריזה, רק לפרומפט ל-ChatGPT. לא עולה לאתר ולא נשמרת בריפו.
-- ref_source: off (Open Food Facts), shufersal (שופרסל אונליין), rami_levi (רמי לוי אונליין, מיילסטון 33), none (לא נמצא). none נבדק שוב אחרי 7 ימים.
alter table public.catalog_suggestions add column if not exists ref_image_url text;
alter table public.catalog_suggestions add column if not exists ref_source text;
alter table public.catalog_suggestions add column if not exists ref_checked_at timestamptz;
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_ref_source_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_ref_source_check
  check (ref_source is null or ref_source in ('off', 'shufersal', 'rami_levi', 'none'));
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_ref_image_url_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_ref_image_url_check
  check (ref_image_url is null or ref_image_url ~ '^https://(images\.openfoodfacts\.org|res\.cloudinary\.com/shufersal|img\.rami-levy\.co\.il)/');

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
      'decided_at', s.decided_at, 'sent_at', s.prompt_sent_at, 'manufacturer', s.manufacturer,
      'ref_image_url', s.ref_image_url, 'ref_source', s.ref_source,
      -- צריך לחפש: עוד לא חיפשו, או שלא נמצא לפני יותר מ-7 ימים
      'ref_due', s.ref_checked_at is null or (s.ref_source = 'none' and s.ref_checked_at < now() - interval '7 days'))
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

-- ---------- graphic_refs: שמירת תמונות הייחוס שנמצאו (מיילסטון 29) ----------
-- p: [{"id": 1, "url": "https://...", "source": "off"}, ...]. כתובת שלא מאחד משני האתרים נשמרת כ"לא נמצא".
create or replace function public.graphic_refs(p jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with x as (
    select (e ->> 'id')::bigint as id, e ->> 'url' as url, e ->> 'source' as source
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
    where (e ->> 'id') ~ '^[0-9]+$'
  ), ok as (
    select id,
      case when source in ('off', 'shufersal', 'rami_levi')
            and url ~ '^https://(images\.openfoodfacts\.org|res\.cloudinary\.com/shufersal|img\.rami-levy\.co\.il)/' then url end as url,
      case when source in ('off', 'shufersal', 'rami_levi')
            and url ~ '^https://(images\.openfoodfacts\.org|res\.cloudinary\.com/shufersal|img\.rami-levy\.co\.il)/' then source else 'none' end as source
    from x
  ), u as (
    update public.catalog_suggestions s
      set ref_image_url = ok.url, ref_source = ok.source, ref_checked_at = now()
      from ok where s.id = ok.id and s.status = 'approved'
      returning 1
  )
  select count(*)::integer from u;
$$;

revoke execute on function public.graphic_refs(jsonb) from public, anon, authenticated;
grant execute on function public.graphic_refs(jsonb) to service_role;
