-- מיילסטונים 22 ו-25: מצב הסניפים, מסך הבית וחדר הבקרה של הדשבורד (agent_status ו-admin_agents בסוף הקובץ)
-- branch_runs: כל ריצה של ענף סניף ב-n8n נרשמת כאן, בהצלחה ובכשל, כדי שהדשבורד ידע שסניף נכשל ולמה.
-- admin_home(), admin_branches() ו-_branch_state(): עברו ל-admin-settings.sql (מיילסטון 26), כי הם קוראים את הספים מ-setting().
-- agent_morning_report() ו-agent_report_sent(): עברו ל-morning-report.sql (מריצים אותו אחרי הקובץ הזה).
-- להרצה פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
-- סדר ההרצה: admin.sql, graphic.sql (מיילסטון 27), admin-status.sql, admin-catalog.sql, ואחריהם admin-settings.sql.

-- ---------- branch_runs ----------
create table if not exists public.branch_runs (
  id bigint generated always as identity primary key,
  chain_id text not null check (chain_id ~ '^[a-z_]{2,40}$'),
  ok boolean not null,
  items integer check (items >= 0),
  error text check (char_length(error) <= 300),
  run_at timestamptz not null default now()
);

create index if not exists branch_runs_chain_run_at on public.branch_runs (chain_id, run_at desc);

alter table public.branch_runs enable row level security;
revoke all on public.branch_runs from anon, authenticated;

comment on table public.branch_runs is 'ריצות עדכון המחירים של כל סניף ב-n8n (מיילסטון 22). נכתבת רק דרך branch_run_save()';

-- n8n קורא לזה בסוף כל ענף סניף, עם המפתח הסודי
create or replace function public.branch_run_save(p_chain text, p_ok boolean, p_items integer default null, p_error text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_chain is null or p_chain !~ '^[a-z_]{2,40}$' then
    raise exception 'bad chain id';
  end if;
  insert into public.branch_runs (chain_id, ok, items, error)
  values (p_chain, coalesce(p_ok, false), greatest(p_items, 0), left(nullif(trim(p_error), ''), 300))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.branch_run_save(text, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.branch_run_save(text, boolean, integer, text) to service_role;

-- ---------- _branch_state: עבר ל-admin-settings.sql (מיילסטון 26, קורא ספים מ-setting()) ----------

-- ---------- עזר פנימי: מספר הממתינים לפי סוג ----------
create or replace function public._admin_pending()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with p as (
    select
      (select count(*) from public.price_reports where status = 'pending') as reports,
      (select count(*) from public.product_requests where status = 'pending') as requests,
      (select count(*) from public.catalog_suggestions where status = 'pending') as suggestions,
      (select count(*) from public.product_matches where status = 'pending') as matches,
      (select count(*) from public.product_recalls where status = 'pending') as recalls
  )
  select jsonb_build_object(
    'reports', reports, 'requests', requests, 'suggestions', suggestions,
    'matches', matches, 'recalls', recalls,
    'total', reports + requests + suggestions + matches + recalls)
  from p;
$$;

revoke all on function public._admin_pending() from public, anon, authenticated;

-- ---------- admin_branches: עבר ל-admin-settings.sql (מיילסטון 26, קורא ספים מ-setting()) ----------

-- ---------- admin_home: עבר ל-admin-settings.sql (מיילסטון 26, קורא ספים מ-setting()) ----------

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.

-- =====================================================================
-- מיילסטון 25: חדר הבקרה
-- agent_status: שורה אחת לכל סוכן, המצב הנוכחי. n8n ו-.agency/cloud.py כותבים דרך agent_status_set() עם המפתח הסודי.
-- admin_agents(): המצב, 5 הריצות האחרונות והממצאים הפתוחים של כל סוכן, למסך חדר הבקרה ולפס ההתראות בבית.
-- =====================================================================

-- ---------- agent_status ----------
create table if not exists public.agent_status (
  agent text primary key check (agent in
    ('community', 'promos', 'product_match', 'catalog', 'quality', 'recalls', 'review', 'expansion', 'graphic', 'privacy', 'match_check', 'ux', 'health')),
  state text not null check (state in ('working', 'done', 'failed', 'idle')),
  task text check (char_length(task) <= 200),
  progress numeric check (progress between 0 and 1),
  message text check (char_length(message) <= 300),
  updated_at timestamptz not null default now()
);

-- מיילסטון 27: הגרפיקאי נוסף. מיילסטון 32: שומר הפרטיות. 13.12.2026: בודק ההתאמות (match_check) וגרשון (ux). בטבלה שכבר קיימת, הבדיקה מוחלפת כאן
alter table public.agent_status drop constraint if exists agent_status_agent_check;
alter table public.agent_status add constraint agent_status_agent_check check (agent in
  ('community', 'promos', 'product_match', 'catalog', 'quality', 'recalls', 'review', 'expansion', 'graphic', 'privacy', 'match_check', 'ux', 'health'));

alter table public.agent_status enable row level security;
revoke all on public.agent_status from anon, authenticated;

comment on table public.agent_status is 'המצב הנוכחי של כל סוכן לחדר הבקרה בדשבורד (מיילסטון 25). נכתבת רק דרך agent_status_set()';

-- n8n ו-.agency/cloud.py קוראים לזה בתחילת ובסוף כל סוכן, עם המפתח הסודי
create or replace function public.agent_status_set(
  p_agent text, p_state text, p_task text default null, p_progress numeric default null, p_message text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_agent is null or p_agent not in
     ('community', 'promos', 'product_match', 'catalog', 'quality', 'recalls', 'review', 'expansion', 'graphic', 'privacy', 'match_check', 'ux', 'health') then
    raise exception 'bad agent';
  end if;
  if p_state is null or p_state not in ('working', 'done', 'failed', 'idle') then
    raise exception 'bad state';
  end if;
  insert into public.agent_status (agent, state, task, progress, message, updated_at)
  values (p_agent, p_state,
          left(nullif(trim(p_task), ''), 200),
          least(greatest(p_progress, 0), 1),
          left(nullif(trim(p_message), ''), 300),
          now())
  on conflict (agent) do update set
    state = excluded.state, task = excluded.task, progress = excluded.progress,
    message = excluded.message, updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.agent_status_set(text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.agent_status_set(text, text, text, numeric, text) to service_role;

-- ---------- admin_agents: מסך חדר הבקרה ----------
create or replace function public.admin_agents()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'now', now(),
    'status', coalesce((
      select jsonb_object_agg(s.agent, jsonb_build_object(
        'state', s.state, 'task', s.task, 'progress', s.progress,
        'message', s.message, 'updated_at', s.updated_at))
      from public.agent_status s
    ), '{}'::jsonb),
    -- מבצעים היום: הריצה של כל סניף (אחת ליום לכל סניף)
    'promos_today', coalesce((
      select jsonb_agg(jsonb_build_object('chain_id', r.chain_id, 'ok', r.ok, 'promos', r.promos,
                                          'error', r.error, 'at', r.created_at) order by r.created_at)
      from public.promo_runs r where r.run_day = v_today
    ), '[]'::jsonb),
    'runs', jsonb_build_object(
      -- לקהילה אין טבלת ריצות: כמה נבדקו בכל יום, 5 הימים האחרונים
      'community', coalesce((
        select jsonb_agg(jsonb_build_object('day', d.day, 'reports', d.reports, 'requests', d.requests) order by d.day desc)
        from (
          select x.day, sum(x.reports)::int as reports, sum(x.requests)::int as requests
          from (
            select (r.agent_checked_at at time zone 'Asia/Jerusalem')::date as day, 1 as reports, 0 as requests
            from public.price_reports r where r.agent_checked_at is not null
            union all
            select (q.agent_checked_at at time zone 'Asia/Jerusalem')::date, 0, 1
            from public.product_requests q where q.agent_checked_at is not null
          ) x
          group by x.day order by x.day desc limit 5
        ) d
      ), '[]'::jsonb),
      'promos', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('chain_id', r.chain_id, 'ok', r.ok, 'promos', r.promos,
                                    'new_promos', r.new_promos, 'error', r.error, 'at', r.created_at) as x
          from public.promo_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'product_match', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          -- summary.failed: הודעת שגיאה (טקסט) כשנכשל, אחרת חסר
          select jsonb_build_object('ok', coalesce(r.summary -> 'failed', 'false'::jsonb) in ('false'::jsonb, 'null'::jsonb, '""'::jsonb),
                                    'gemini_ok', r.gemini_ok, 'summary', r.summary, 'at', r.created_at) as x
          from public.product_match_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'catalog', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', r.ok, 'summary', r.summary, 'at', r.created_at) as x
          from public.catalog_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'recalls', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', r.google_ok, 'gemini_ok', r.gemini_ok, 'summary', r.summary, 'at', r.created_at) as x
          from public.recall_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'expansion', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', true, 'gemini_ok', r.gemini_ok, 'summary', r.summary, 'at', r.created_at) as x
          from public.expansion_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'graphic', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', true, 'waiting', r.waiting, 'new_items', r.new_items,
                                    'attached', r.attached, 'at', r.created_at) as x
          from public.graphic_runs r order by r.created_at desc limit 5) q
      ), '[]'::jsonb),
      'quality', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', true, 'findings', r.findings, 'summary', r.summary, 'at', r.run_at) as x
          from public.quality_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb),
      'review', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', not r.blocked, 'findings', r.findings, 'blocked', r.blocked,
                                    'summary', r.summary, 'at', r.run_at) as x
          from public.review_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb),
      -- שומר הפרטיות (מיילסטון 32, security.sql)
      'privacy', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', r.repo_ok, 'files', r.files, 'findings', r.findings, 'high', r.high,
                                    'error', r.error, 'at', r.run_at) as x
          from public.security_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb),
      -- גרשון, סוקר ה-UX/UI (13.12.2026, ux-review.sql)
      'ux', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', true, 'issues', r.issues, 'ideas', r.ideas, 'summary', r.summary, 'at', r.run_at) as x
          from public.ux_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb),
      -- בודק ההתאמות (13.12.2026, match-check.sql)
      'match_check', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', r.error is null, 'products', r.products, 'findings', r.findings, 'high', r.high,
                                    'open', r.open, 'error', r.error, 'at', r.run_at) as x
          from public.match_check_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb),
      -- שומר התקינות והעלויות (14.12.2026, health.sql)
      'health', coalesce((
        select jsonb_agg(x order by (x ->> 'at') desc) from (
          select jsonb_build_object('ok', r.problems = 0, 'problems', r.problems, 'warnings', r.warnings,
                                    'openai_usd', r.openai_usd, 'db_mb', r.db_mb, 'at', r.run_at) as x
          from public.health_runs r order by r.run_at desc limit 5) q
      ), '[]'::jsonb)
    ),
    -- ממצאים פתוחים: סבתא, סוקר הקוד (עד 10, החמורים קודם), והמלצות ההתרחבות מהריצה האחרונה
    'findings', jsonb_build_object(
      'quality', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('severity', f.severity, 'where', f.screen, 'text', f.text) as x
          from public.quality_findings f where f.status = 'open'
          order by case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.created_at desc
          limit 10) q
      ), '[]'::jsonb),
      -- גרשון: בעיות והמלצות פתוחות (עד 15, החמורות קודם). המלצה מסומנת ב"איפה"
      'ux', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('severity', f.severity,
                                    'where', concat_ws(' · ', case when f.kind = 'idea' then 'המלצה' end, nullif(f.screen, '')),
                                    'text', f.text || coalesce(' הצעה: ' || f.fix, '') || coalesce(' (נחוץ ' || f.needed_at || ')', '')) as x
          from public.ux_findings f where f.status = 'open'
          order by case f.kind when 'issue' then 1 else 2 end,
                   case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.created_at desc
          limit 15) q
      ), '[]'::jsonb),
      'review', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('severity', f.severity,
                                    'where', f.file || coalesce(':' || f.line, ''), 'text', f.text) as x
          from public.review_findings f where f.status = 'open'
          order by case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.created_at desc
          limit 10) q
      ), '[]'::jsonb),
      -- שומר הפרטיות: עם המזהה, לכפתורים "תוקן", "מתעלמים" ו"מוכר"
      'privacy', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('id', f.id, 'severity', f.severity, 'source', f.source,
                                    'where', f.place || coalesce(':' || f.line, ''), 'text', f.text, 'fix', f.fix) as x
          from public.security_findings f where f.status = 'open'
          order by case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.created_at desc
          limit 20) q
      ), '[]'::jsonb),
      -- בודק ההתאמות: עם המזהה, לכפתורים "תוקן" ו"מתעלמים". עד 60, הקריטיים קודם
      'match_check', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('id', f.id, 'severity', f.severity, 'kind', f.kind, 'barcode', f.barcode,
                                    'where', f.product, 'text', f.text, 'fix', f.fix) as x
          from public.match_check_findings f where f.status = 'open'
          order by case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.kind, f.created_at desc
          limit 60) q
      ), '[]'::jsonb),
      'match_check_open', (select count(*) from public.match_check_findings f where f.status = 'open'),
      'ux_open', (select count(*) from public.ux_findings f where f.status = 'open'),
      -- שומר התקינות: מה שלא תקין בריצה האחרונה
      'health', coalesce((
        select jsonb_agg(jsonb_build_object('severity', case c ->> 'status' when 'fail' then 'high' else 'medium' end,
                                            'where', (c ->> 'group') || ' · ' || (c ->> 'name'), 'text', c ->> 'text'))
        from (select r.checks from public.health_runs r order by r.run_at desc limit 1) r,
             jsonb_array_elements(r.checks) c
        where c ->> 'status' <> 'ok'
      ), '[]'::jsonb),
      'expansion', coalesce((
        select jsonb_agg(jsonb_build_object('kind', s.kind, 'rank', s.rank, 'name', s.name) order by s.kind, s.rank)
        from public.expansion_suggestions s
        where s.status = 'suggested'
          and s.run_id = (select max(r.id) from public.expansion_runs r)
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.admin_agents() from public, anon;
grant execute on function public.admin_agents() to authenticated;
