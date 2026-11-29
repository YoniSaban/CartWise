-- מיילסטון 20: סוכן ההתרחבות
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי review.sql. אפשר להריץ שוב בלי נזק.
--
-- פעם בחודש (ב-1 לחודש בריצה של 09:30, או בריצה הראשונה שאחריו) הסוכן ב-n8n מוריד את קובצי הסניפים
-- הציבוריים של כל הרשתות, וממליץ על 3 ערים ו-3 רשתות שהכי קל להוסיף לאתר, בגוש דן והשרון.
-- ממליץ בלבד: לא מוסיף כלום לאתר. ההמלצות מופיעות בדוח הבוקר ביום הריצה.
-- יוני יכול לסמן בעורך הטבלאות: בטבלה expansion_suggestions, בעמודה status, approved או rejected.
-- approved הוא רק סימן לשיחה הבאה עם Claude. rejected: העיר או הרשת לא מומלצת שוב 180 יום.
-- הדפדפן לא רואה כלום מזה.

-- ---------- ריצה חודשית ----------
-- ריצה נרשמת רק אם לפחות רשת אחת ענתה. gemini_ok = Gemini כתב את הנימוקים (אחרת נימוק מתבנית).
create table if not exists public.expansion_runs (
  id bigint generated always as identity primary key,
  run_day date not null default (now() at time zone 'Asia/Jerusalem')::date unique,
  gemini_ok boolean not null,
  summary jsonb,
  created_at timestamptz not null default now()
);

alter table public.expansion_runs enable row level security;
revoke all on public.expansion_runs from anon, authenticated;

-- ---------- ההמלצות ----------
create table if not exists public.expansion_suggestions (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.expansion_runs (id) on delete cascade,
  kind text not null check (kind in ('city', 'chain')),
  rank integer not null check (rank between 1 and 3),
  name text not null check (char_length(name) <= 80),
  chains integer,
  branches integer,
  details jsonb,
  reason text check (char_length(reason) <= 400),
  status text not null default 'suggested' check (status in ('suggested', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (run_id, kind, rank)
);

alter table public.expansion_suggestions enable row level security;
revoke all on public.expansion_suggestions from anon, authenticated;

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.expansion_suggestions_before_update()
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

revoke execute on function public.expansion_suggestions_before_update() from public, anon, authenticated;

drop trigger if exists expansion_suggestions_before on public.expansion_suggestions;
create trigger expansion_suggestions_before
  before update on public.expansion_suggestions
  for each row execute function public.expansion_suggestions_before_update();

-- ---------- n8n: הגיע הזמן? ----------
-- due: אין ריצה מאז ה-1 לחודש הנוכחי (כולל היום). כך ב-1 לחודש רץ, ואם המחשב היה כבוי, רץ בריצה הראשונה שאחריו.
-- rejected: ערים ורשתות שיוני דחה ב-180 הימים האחרונים.
create or replace function public.expansion_due()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'Asia/Jerusalem')::date as d)
  select jsonb_build_object(
    'due', not exists (
      select 1 from public.expansion_runs r, today
      where r.run_day >= date_trunc('month', today.d)::date
    ),
    'rejected', coalesce((
      select jsonb_agg(distinct jsonb_build_object('kind', s.kind, 'name', s.name))
      from public.expansion_suggestions s
      where s.status = 'rejected' and coalesce(s.decided_at, s.created_at) > now() - interval '180 days'
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.expansion_due() from public, anon, authenticated;
grant execute on function public.expansion_due() to service_role;

-- ---------- n8n: שמירה ----------
-- p = { ran, gemini_ok, summary, suggestions: [{ kind, rank, name, chains, branches, details, reason }] }
-- ran = false (לא הגיע הזמן, או שאף רשת לא ענתה): לא נשמר כלום, וניסיון חוזר מחר.
create or replace function public.expansion_save(p jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_run bigint;
  v_new integer;
  saved integer := 0;
begin
  if coalesce((p ->> 'ran')::boolean, false) is not true then
    return 0;
  end if;

  insert into public.expansion_runs (gemini_ok, summary)
    values (coalesce((p ->> 'gemini_ok')::boolean, false), p -> 'summary')
    on conflict (run_day) do update set gemini_ok = excluded.gemini_ok, summary = excluded.summary, created_at = now()
    returning id into v_run;

  -- ריצה חוזרת באותו יום: ההמלצות שעוד לא הוחלט עליהן מתחלפות
  delete from public.expansion_suggestions where run_id = v_run and status = 'suggested';

  for x in select * from jsonb_array_elements(coalesce(p -> 'suggestions', '[]'::jsonb)) loop
    if coalesce(x ->> 'kind', '') not in ('city', 'chain')
        or coalesce(nullif(x ->> 'rank', '')::integer, 0) not between 1 and 3 then
      continue;
    end if;
    insert into public.expansion_suggestions (run_id, kind, rank, name, chains, branches, details, reason)
      values (v_run, x ->> 'kind', (x ->> 'rank')::integer, left(x ->> 'name', 80),
        nullif(x ->> 'chains', '')::integer, nullif(x ->> 'branches', '')::integer, x -> 'details', left(x ->> 'reason', 400))
      on conflict (run_id, kind, rank) do nothing
      returning 1 into v_new;
    saved := saved + coalesce(v_new, 0);
    v_new := null;
  end loop;

  return saved;
end;
$$;

revoke execute on function public.expansion_save(jsonb) from public, anon, authenticated;
grant execute on function public.expansion_save(jsonb) to service_role;

-- ---------- דוח הבוקר: גם ההתרחבות ----------
-- אותה פונקציה ממיילסטון 19 (review.sql), עם expansion_run: הריצה של היום וההמלצות שלה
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
          when e.ref_table = 'review_findings' then (
            select jsonb_build_object(
              'severity', f.severity, 'file', f.file, 'line', f.line, 'text', f.text, 'fix', f.fix,
              'status', f.status, 'commit', r.commit, 'run_at', r.run_at, 'scope', r.scope)
            from public.review_findings f join public.review_runs r on r.id = f.run_id where f.id = e.ref_id)
          when e.ref_table = 'review_runs' then (
            select jsonb_build_object('commit', r.commit, 'run_at', r.run_at, 'scope', r.scope, 'files', r.files,
              'findings', r.findings, 'blocked', r.blocked, 'summary', r.summary)
            from public.review_runs r where r.id = e.ref_id)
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
    ), '[]'::jsonb),
    'expansion_run', (
      select jsonb_build_object('id', r.id, 'run_day', r.run_day, 'gemini_ok', r.gemini_ok, 'summary', r.summary,
        'suggestions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'kind', s.kind, 'rank', s.rank, 'name', s.name, 'chains', s.chains,
            'branches', s.branches, 'details', s.details, 'reason', s.reason, 'status', s.status)
            order by s.kind, s.rank)
          from public.expansion_suggestions s where s.run_id = r.id
        ), '[]'::jsonb))
      from public.expansion_runs r
      where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    )
  );
$$;

revoke execute on function public.agent_morning_report() from public, anon, authenticated;
grant execute on function public.agent_morning_report() to service_role;
