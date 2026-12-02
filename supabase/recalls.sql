-- מיילסטון 18: סוכן הריקולים
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי quality.sql. אפשר להריץ שוב בלי נזק.
--
-- פעם ביום (בריצה של 09:30, או בריצה הראשונה שאחריה) הסוכן ב-n8n קורא כתבות ריקול מ-Google News
-- (ynet, mako, N12, ישראל היום, וואלה, רשת 13), ואם Google News לא עונה, מה-RSS הישיר של 4 אתרים.
-- כל כתבה נבדקת פעם אחת. התאמה למוצר מהקטלוג (או להצעה לקטלוג) נשמרת ב-product_recalls:
--   ברקוד זהה, או Gemini "אותו מוצר": status = auto, והאתר מציג תווית "ריקול" והודעה.
--   Gemini "אולי", או Gemini לא ענה: status = pending, ומחכה ליוני.
-- יוני מחליט בעורך הטבלאות: בטבלה product_recalls, בעמודה status, כותב approved, rejected או ended.
-- הסימון באתר יורד לבד 30 יום אחרי תאריך הכתבה.

-- ---------- הסוכן החדש ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall'));

-- ---------- ריקולים ----------
create table if not exists public.product_recalls (
  id bigint generated always as identity primary key,
  barcode text not null,
  product_name text check (char_length(product_name) <= 120),
  in_catalog boolean not null default true,
  title text not null check (char_length(title) <= 300),
  url text not null check (url ~ '^https://' and char_length(url) <= 1000),
  source text check (char_length(source) <= 40),
  published_at timestamptz,
  match_type text not null check (match_type in ('barcode', 'gemini', 'rules')),
  reason text check (char_length(reason) <= 300),
  status text not null default 'pending' check (status in ('auto', 'pending', 'approved', 'rejected', 'ended')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (barcode, url)
);

-- הדפדפן רואה רק ריקול פעיל: auto או approved, ועד 30 יום מתאריך הכתבה. רק העמודות שהאתר צריך
alter table public.product_recalls enable row level security;
revoke all on public.product_recalls from anon, authenticated;
grant select (barcode, title, url, source, published_at) on public.product_recalls to anon, authenticated;

drop policy if exists "product_recalls_read_active" on public.product_recalls;
create policy "product_recalls_read_active" on public.product_recalls
  for select to anon, authenticated
  using (status in ('auto', 'approved') and coalesce(published_at, created_at) > now() - interval '30 days');

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.product_recalls_before_update()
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

revoke execute on function public.product_recalls_before_update() from public, anon, authenticated;

drop trigger if exists product_recalls_before on public.product_recalls;
create trigger product_recalls_before
  before update on public.product_recalls
  for each row execute function public.product_recalls_before_update();

-- אחרי החלטה: האירוע בדוח נסגר
create or replace function public.product_recalls_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'product_recalls' and ref_id = new.id and handled_at is null;
  end if;
  return null;
end;
$$;

revoke execute on function public.product_recalls_after_update() from public, anon, authenticated;

drop trigger if exists product_recalls_after on public.product_recalls;
create trigger product_recalls_after
  after update on public.product_recalls
  for each row execute function public.product_recalls_after_update();

-- ---------- כתבות שכבר נבדקו ----------
create table if not exists public.recall_articles (
  url text primary key,
  title text,
  source text,
  published_at timestamptz,
  matches integer not null default 0,
  checked_at timestamptz not null default now()
);

alter table public.recall_articles enable row level security;
revoke all on public.recall_articles from anon, authenticated;

-- ---------- ריצה יומית ----------
-- google_ok = Google News ענה (אחרת נבדק הגיבוי). gemini_ok = Gemini ענה על כל הזוגות (או שלא היה צורך).
create table if not exists public.recall_runs (
  id bigint generated always as identity primary key,
  run_day date not null default (now() at time zone 'Asia/Jerusalem')::date unique,
  google_ok boolean not null,
  gemini_ok boolean not null,
  summary jsonb,
  created_at timestamptz not null default now()
);

alter table public.recall_runs enable row level security;
revoke all on public.recall_runs from anon, authenticated;

-- ---------- n8n: מה לבדוק ----------
-- p_urls: הקישורים של כל כתבות הריקול שנמצאו היום.
-- due: עוד לא רץ היום. new_urls: הקישורים שעוד לא נבדקו.
-- suggestions: הצעות לקטלוג שממתינות או אושרו, כדי לבדוק גם אותן (כמו המלפפונים של 29.11).
create or replace function public.recall_input(p_urls text[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'due', not exists (
      select 1 from public.recall_runs r where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    ),
    'new_urls', coalesce((
      select jsonb_agg(u) from unnest(p_urls) u
      where not exists (select 1 from public.recall_articles a where a.url = u)
    ), '[]'::jsonb),
    'suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'barcode', s.barcode, 'name', s.name, 'size', s.size, 'manufacturer', s.manufacturer))
      from public.catalog_suggestions s where s.status in ('pending', 'approved')
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.recall_input(text[]) from public, anon, authenticated;
grant execute on function public.recall_input(text[]) to service_role;

-- ---------- n8n: שמירה ----------
-- p = { ran, articles: [{ url, title, source, published_at, matches }],
--       rows: [{ barcode, product_name, in_catalog, title, url, source, published_at, match_type, reason, status }],
--       google_ok, gemini_ok, summary }
-- status בשורה: auto או pending בלבד. אירוע בדוח: pending = action (נשאר עד החלטה), auto = info (פעם אחת, באדום).
create or replace function public.recall_save(p jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_id bigint;
  v_status text;
  saved integer := 0;
begin
  -- ran = false (כבר רץ היום, או שכל הפידים נכשלו): לא נשמר כלום
  if coalesce((p ->> 'ran')::boolean, false) is not true then
    return 0;
  end if;

  for x in select * from jsonb_array_elements(coalesce(p -> 'articles', '[]'::jsonb)) loop
    insert into public.recall_articles (url, title, source, published_at, matches)
      values (x ->> 'url', left(x ->> 'title', 300), left(x ->> 'source', 40),
        nullif(x ->> 'published_at', '')::timestamptz, coalesce(nullif(x ->> 'matches', '')::integer, 0))
      on conflict (url) do nothing;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p -> 'rows', '[]'::jsonb)) loop
    v_status := case when x ->> 'status' = 'auto' then 'auto' else 'pending' end;
    insert into public.product_recalls (barcode, product_name, in_catalog, title, url, source, published_at,
        match_type, reason, status)
      values (x ->> 'barcode', left(x ->> 'product_name', 120), coalesce((x ->> 'in_catalog')::boolean, true),
        left(x ->> 'title', 300), x ->> 'url', left(x ->> 'source', 40),
        nullif(x ->> 'published_at', '')::timestamptz, x ->> 'match_type', left(x ->> 'reason', 300), v_status)
      on conflict (barcode, url) do nothing
      returning id into v_id;
    if v_id is null then
      continue;
    end if;
    saved := saved + 1;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('recall', case when v_status = 'auto' then 'info' else 'action' end,
        left(coalesce(x ->> 'product_name', '') || ': ' || coalesce(x ->> 'title', ''), 300), 'product_recalls', v_id)
      on conflict do nothing;
    v_id := null;
  end loop;

  insert into public.recall_runs (google_ok, gemini_ok, summary)
    values (coalesce((p ->> 'google_ok')::boolean, false), coalesce((p ->> 'gemini_ok')::boolean, false), p -> 'summary')
    on conflict (run_day) do update set google_ok = excluded.google_ok, gemini_ok = excluded.gemini_ok,
      summary = excluded.summary, created_at = now();

  return saved;
end;
$$;

revoke execute on function public.recall_save(jsonb) from public, anon, authenticated;
grant execute on function public.recall_save(jsonb) to service_role;

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.

-- ---------- agent_report_sent: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.
