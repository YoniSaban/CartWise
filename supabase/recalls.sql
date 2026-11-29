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

-- ---------- דוח הבוקר: גם הריקולים ----------
-- אותה פונקציה ממיילסטון 17 (quality.sql), עם המקרה product_recalls, recall_run ו-recall_active
create or replace function public.agent_morning_report()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'agent', e.agent, 'kind', e.kind, 'title', e.title,
        'ref_table', e.ref_table, 'ref_id', e.ref_id,
        'created_at', e.created_at, 'reported_at', e.reported_at,
        'detail', case
          when e.ref_table = 'price_reports' then (
            select jsonb_build_object(
              'barcode', r.barcode, 'chain_id', r.chain_id, 'price', r.price,
              'official_price', r.official_price, 'advice', r.agent_advice, 'reason', r.agent_reason,
              'priority', r.agent_priority, 'duplicate_of', r.duplicate_of, 'created_at', r.created_at)
            from public.price_reports r where r.id = e.ref_id)
          when e.ref_table = 'product_requests' then (
            select jsonb_build_object(
              'name', q.name, 'advice', q.agent_advice, 'reason', q.agent_reason,
              'priority', q.agent_priority, 'duplicate_of', q.duplicate_of, 'created_at', q.created_at,
              'duplicate_name', (select d.name from public.product_requests d where d.id = q.duplicate_of),
              'votes', (select count(*) from public.request_votes v where v.request_id = q.id))
            from public.product_requests q where q.id = e.ref_id)
          when e.ref_table = 'promo_runs' then (
            select jsonb_build_object(
              'chain_id', pr.chain_id, 'run_day', pr.run_day, 'ok', pr.ok, 'promos', pr.promos,
              'new_promos', pr.new_promos, 'club', pr.club, 'skipped', pr.skipped,
              'suspicious', pr.suspicious, 'error', pr.error)
            from public.promo_runs pr where pr.id = e.ref_id)
          when e.ref_table = 'product_matches' then (
            select jsonb_build_object(
              'chain_id', m.chain_id, 'barcode', m.barcode, 'item_code', m.item_code,
              'item_name', m.item_name, 'manufacturer', m.manufacturer, 'quantity', m.quantity, 'unit', m.unit,
              'ref_name', m.ref_name, 'status', m.status, 'verdict', m.verdict, 'reason', m.reason)
            from public.product_matches m where m.id = e.ref_id)
          when e.ref_table = 'catalog_suggestions' then (
            select jsonb_build_object(
              'barcode', s.barcode, 'name', s.name, 'size', s.size, 'manufacturer', s.manufacturer,
              'category', s.category, 'source', s.source, 'request_id', s.request_id,
              'votes', (select count(*) from public.request_votes v where v.request_id = s.request_id),
              'branches', s.branches, 'price_min', s.price_min, 'price_max', s.price_max,
              'reason', s.reason, 'status', s.status)
            from public.catalog_suggestions s where s.id = e.ref_id)
          when e.ref_table = 'quality_findings' then (
            select jsonb_build_object(
              'severity', f.severity, 'screen', f.screen, 'text', f.text, 'status', f.status,
              'commit', r.commit, 'run_at', r.run_at)
            from public.quality_findings f join public.quality_runs r on r.id = f.run_id where f.id = e.ref_id)
          when e.ref_table = 'quality_runs' then (
            select jsonb_build_object('commit', r.commit, 'run_at', r.run_at, 'findings', r.findings, 'summary', r.summary)
            from public.quality_runs r where r.id = e.ref_id)
          when e.ref_table = 'product_recalls' then (
            select jsonb_build_object(
              'barcode', x.barcode, 'product_name', x.product_name, 'in_catalog', x.in_catalog,
              'title', x.title, 'url', x.url, 'source', x.source, 'published_at', x.published_at,
              'match_type', x.match_type, 'reason', x.reason, 'status', x.status)
            from public.product_recalls x where x.id = e.ref_id)
        end
      ) order by e.created_at)
      from public.agent_events e
      where e.handled_at is null
    ), '[]'::jsonb),
    'unchecked_requests', (
      select count(*) from public.product_requests where status = 'pending' and agent_checked_at is null
    ),
    'unchecked_reports', (
      select count(*) from public.price_reports where status = 'pending' and agent_checked_at is null
    ),
    'product_match_run', (
      select jsonb_build_object('run_day', r.run_day, 'gemini_ok', r.gemini_ok, 'summary', r.summary)
      from public.product_match_runs r
      where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    ),
    'catalog_run', (
      select jsonb_build_object('run_day', r.run_day, 'ok', r.ok, 'summary', r.summary)
      from public.catalog_runs r
      where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    ),
    'catalog_approved', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'barcode', s.barcode, 'name', s.name, 'size', s.size, 'category', s.category,
        'decided_at', s.decided_at) order by s.decided_at)
      from public.catalog_suggestions s where s.status = 'approved'
    ), '[]'::jsonb),
    'recall_run', (
      select jsonb_build_object('run_day', r.run_day, 'google_ok', r.google_ok, 'gemini_ok', r.gemini_ok, 'summary', r.summary)
      from public.recall_runs r
      where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    ),
    'recall_active', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'barcode', x.barcode, 'product_name', x.product_name, 'title', x.title, 'url', x.url,
        'source', x.source, 'published_at', x.published_at,
        'days_left', 30 - extract(day from now() - coalesce(x.published_at, x.created_at))::integer)
        order by x.published_at desc)
      from public.product_recalls x
      where x.status in ('auto', 'approved') and coalesce(x.published_at, x.created_at) > now() - interval '30 days'
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.agent_morning_report() from public, anon, authenticated;
grant execute on function public.agent_morning_report() to service_role;

-- ---------- הדוח נשלח ----------
-- אותה פונקציה ממיילסטון 17, וגם: אירוע על ריקול שנמחק נסגר
create or replace function public.agent_report_sent(p_ids bigint[])
returns integer
language sql
security definer
set search_path = ''
as $$
  update public.agent_events e set handled_at = now()
    where e.handled_at is null and (
      (e.ref_table = 'price_reports' and not exists (select 1 from public.price_reports r where r.id = e.ref_id))
      or (e.ref_table = 'product_requests' and not exists (select 1 from public.product_requests q where q.id = e.ref_id))
      or (e.ref_table = 'product_matches' and not exists (select 1 from public.product_matches m where m.id = e.ref_id))
      or (e.ref_table = 'catalog_suggestions' and not exists (select 1 from public.catalog_suggestions s where s.id = e.ref_id))
      or (e.ref_table = 'quality_findings' and not exists (select 1 from public.quality_findings f where f.id = e.ref_id))
      or (e.ref_table = 'product_recalls' and not exists (select 1 from public.product_recalls x where x.id = e.ref_id))
    );

  with u as (
    update public.agent_events
      set reported_at = coalesce(reported_at, now()),
          handled_at = case when kind = 'info' then now() else handled_at end
      where id = any (p_ids)
      returning 1
  )
  select count(*)::integer from u;
$$;

revoke execute on function public.agent_report_sent(bigint[]) from public, anon, authenticated;
grant execute on function public.agent_report_sent(bigint[]) to service_role;
