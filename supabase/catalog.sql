-- מיילסטון 16: סוכן הרחבת הקטלוג
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי agents.sql, promos.sql ו-product-match.sql. אפשר להריץ שוב בלי נזק.
--
-- פעם בשבוע (יום ראשון, 09:30, או בריצה הראשונה שאחריו) הסוכן ב-n8n מציע מוצרים חדשים לקטלוג, עד 10 ממתינים בכל רגע.
-- קודם בקשות קהילה מאושרות (לפי קולות), אחר כך מוצרים שנמכרים ב-9 סניפים ומעלה, לפי פער המחירים. Gemini בוחר ומנסח.
-- יוני מאשר בעורך הטבלאות: בטבלה catalog_suggestions, בעמודה status, כותב approved או rejected.
-- ההוספה לאתר (products.json ותמונה) נעשית בשיחה עם Claude, ואז status = added. הדפדפן לא רואה כלום מזה.

-- ---------- ההצעות ----------
create table if not exists public.catalog_suggestions (
  id bigint generated always as identity primary key,
  barcode text not null unique,
  name text not null check (char_length(name) <= 120),
  size text check (char_length(size) <= 40),
  manufacturer text check (char_length(manufacturer) <= 80),
  category text,
  keywords jsonb,
  source text not null check (source in ('request', 'popular')),
  request_id bigint references public.product_requests (id) on delete set null,
  branches integer,
  price_min numeric,
  price_max numeric,
  reason text check (char_length(reason) <= 200),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'added')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

alter table public.catalog_suggestions enable row level security;
revoke all on public.catalog_suggestions from anon, authenticated;

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.catalog_suggestions_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := lower(trim(new.status));
  if new.status is distinct from old.status then
    new.decided_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.catalog_suggestions_before_update() from public, anon, authenticated;

drop trigger if exists catalog_suggestions_before on public.catalog_suggestions;
create trigger catalog_suggestions_before
  before update on public.catalog_suggestions
  for each row execute function public.catalog_suggestions_before_update();

-- אחרי החלטה: האירוע בדוח נסגר. מוצר שנוסף לאתר: גם בקשת הקהילה שלו הופכת ל-added
create or replace function public.catalog_suggestions_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'catalog_suggestions' and ref_id = new.id and handled_at is null;
  end if;
  if new.status = 'added' and old.status <> 'added' and new.request_id is not null then
    update public.product_requests set status = 'added'
      where id = new.request_id and status = 'approved';
  end if;
  return null;
end;
$$;

revoke execute on function public.catalog_suggestions_after_update() from public, anon, authenticated;

drop trigger if exists catalog_suggestions_after on public.catalog_suggestions;
create trigger catalog_suggestions_after
  after update on public.catalog_suggestions
  for each row execute function public.catalog_suggestions_after_update();

-- ---------- ריצה שבועית ----------
-- שורה לכל ריצה. ok = Gemini ענה וההצעות נשמרו. השבוע מתחיל ביום ראשון.
create table if not exists public.catalog_runs (
  id bigint generated always as identity primary key,
  run_day date not null default (now() at time zone 'Asia/Jerusalem')::date unique,
  ok boolean not null,
  summary jsonb,
  created_at timestamptz not null default now()
);

alter table public.catalog_runs enable row level security;
revoke all on public.catalog_runs from anon, authenticated;

-- ---------- catalog_candidates: עבר ל-admin-settings.sql (מיילסטון 26, קורא ספים מ-setting()) ----------

-- ---------- n8n: שמירה ----------
-- p = { ran, ok, rows: [{ barcode, name, size, manufacturer, category, keywords, source, request_id, branches,
--       price_min, price_max, reason, title }], not_found: [{ request_id, title }], summary }
-- ran = false (לא יום ריצה): לא נשמר כלום. ok = false (Gemini לא ענה): רק שורת ריצה, וניסיון חוזר מחר.
create or replace function public.catalog_save(p jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_id bigint;
  saved integer := 0;
begin
  if coalesce((p ->> 'ran')::boolean, false) is not true then
    return 0;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p -> 'rows', '[]'::jsonb)) loop
    insert into public.catalog_suggestions (barcode, name, size, manufacturer, category, keywords, source,
        request_id, branches, price_min, price_max, reason)
      values (x ->> 'barcode', left(x ->> 'name', 120), left(x ->> 'size', 40), left(x ->> 'manufacturer', 80),
        x ->> 'category', x -> 'keywords', x ->> 'source', nullif(x ->> 'request_id', '')::bigint,
        nullif(x ->> 'branches', '')::integer, nullif(x ->> 'price_min', '')::numeric,
        nullif(x ->> 'price_max', '')::numeric, left(x ->> 'reason', 200))
      on conflict (barcode) do nothing
      returning id into v_id;
    if v_id is null then
      continue;
    end if;
    saved := saved + 1;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('catalog', 'action', left(coalesce(x ->> 'title', 'הצעה לקטלוג'), 300), 'catalog_suggestions', v_id)
      on conflict do nothing;
    v_id := null;
  end loop;

  -- בקשה שלא נמצאה ברשתות: לידיעה, בכל ריצה עד שתימצא
  for x in select * from jsonb_array_elements(coalesce(p -> 'not_found', '[]'::jsonb)) loop
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('catalog', 'info', left(coalesce(x ->> 'title', 'בקשה לא נמצאה ברשתות'), 300), 'product_requests',
        nullif(x ->> 'request_id', '')::bigint)
      on conflict do nothing;
  end loop;

  insert into public.catalog_runs (ok, summary)
    values (coalesce((p ->> 'ok')::boolean, false), p -> 'summary')
    on conflict (run_day) do update set ok = excluded.ok, summary = excluded.summary, created_at = now();

  return saved;
end;
$$;

revoke execute on function public.catalog_save(jsonb) from public, anon, authenticated;
grant execute on function public.catalog_save(jsonb) to service_role;

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.

-- ---------- agent_report_sent: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.
