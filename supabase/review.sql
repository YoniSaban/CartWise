-- מיילסטון 19: סוקר הקוד
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי recalls.sql. אפשר להריץ שוב בלי נזק.
--
-- לפני כל דחיפה של קוד, Claude מריץ את הבדיקות הקבועות (tools/review-checks.cjs) ואת הסוכן
-- (.claude/agents/cw-code-reviewer.md), ושומר את הממצאים דרך review_save(). ממצא קריטי (high) עוצר את הדחיפה.
-- הממצאים מופיעים בדוח הבוקר: קריטי באדום.
-- יוני מסמן בעורך הטבלאות: בטבלה review_findings, בעמודה status, כותב fixed או ignored.
-- הדפדפן לא רואה כלום מזה.

-- ---------- הסוכן החדש ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall', 'review'));

-- ---------- סקירות וממצאים ----------
create table if not exists public.review_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  commit text check (char_length(commit) <= 40),
  scope text not null default 'diff' check (scope in ('diff', 'all')),
  files integer not null default 0,
  findings integer not null default 0,
  blocked boolean not null default false,
  summary text check (char_length(summary) <= 500)
);

create table if not exists public.review_findings (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.review_runs (id) on delete cascade,
  severity text not null check (severity in ('high', 'medium', 'low')),
  file text check (char_length(file) <= 200),
  line integer,
  text text not null check (char_length(text) <= 400),
  fix text check (char_length(fix) <= 400),
  status text not null default 'open' check (status in ('open', 'fixed', 'ignored')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

alter table public.review_runs enable row level security;
alter table public.review_findings enable row level security;
revoke all on public.review_runs from anon, authenticated;
revoke all on public.review_findings from anon, authenticated;

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.review_findings_before_update()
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

revoke execute on function public.review_findings_before_update() from public, anon, authenticated;

drop trigger if exists review_findings_before on public.review_findings;
create trigger review_findings_before
  before update on public.review_findings
  for each row execute function public.review_findings_before_update();

-- ממצא שטופל (fixed) או שהוחלט להשאיר (ignored): האירוע בדוח נסגר
create or replace function public.review_findings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'open' and old.status = 'open' then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'review_findings' and ref_id = new.id and handled_at is null;
  end if;
  return null;
end;
$$;

revoke execute on function public.review_findings_after_update() from public, anon, authenticated;

drop trigger if exists review_findings_after on public.review_findings;
create trigger review_findings_after
  after update on public.review_findings
  for each row execute function public.review_findings_after_update();

-- ---------- מה כבר ידוע (לסוכן, לפני הסקירה) ----------
-- הסוכן לא חוזר על ממצא שעוד פתוח, ולא על ממצא שיוני סימן ignored.
create or replace function public.review_known()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'severity', f.severity, 'file', f.file, 'line', f.line, 'text', f.text, 'status', f.status)
    order by f.id), '[]'::jsonb)
  from public.review_findings f
  where f.status in ('open', 'ignored');
$$;

revoke execute on function public.review_known() from public, anon, authenticated;
grant execute on function public.review_known() to service_role;

-- ---------- שמירת סקירה (Claude, דרך Supabase) ----------
-- p = { commit, scope: diff|all, files, blocked, summary,
--       findings: [{ severity: high|medium|low, file, line, text, fix }] }
-- ממצא שכבר פתוח או ignored (אותו קובץ ואותו טקסט) לא נכפל. קריטי וחשוב: אירוע action. שיפור: info.
-- גם סקירה בלי ממצאים נשמרת, עם אירוע info, כדי שהדוח יגיד שהסוקר בדק.
create or replace function public.review_save(p jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_run bigint;
  v_id bigint;
  v_new integer := 0;
  v_line integer;
begin
  insert into public.review_runs (commit, scope, files, blocked, summary)
    values (left(p ->> 'commit', 40),
      case when p ->> 'scope' = 'all' then 'all' else 'diff' end,
      case when p ->> 'files' ~ '^[0-9]+$' then (p ->> 'files')::integer else 0 end,
      coalesce(p ->> 'blocked', 'false') = 'true',
      left(p ->> 'summary', 500))
    returning id into v_run;

  for x in select * from jsonb_array_elements(coalesce(p -> 'findings', '[]'::jsonb)) loop
    if coalesce(x ->> 'severity', '') not in ('high', 'medium', 'low') or coalesce(trim(x ->> 'text'), '') = '' then
      continue;
    end if;
    if exists (select 1 from public.review_findings f
        where f.status in ('open', 'ignored') and coalesce(f.file, '') = coalesce(left(x ->> 'file', 200), '')
          and f.text = left(x ->> 'text', 400)) then
      continue;
    end if;
    v_line := case when x ->> 'line' ~ '^[0-9]+$' then (x ->> 'line')::integer end;
    insert into public.review_findings (run_id, severity, file, line, text, fix)
      values (v_run, x ->> 'severity', left(x ->> 'file', 200), v_line, left(x ->> 'text', 400), left(x ->> 'fix', 400))
      returning id into v_id;
    v_new := v_new + 1;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('review', case when x ->> 'severity' = 'low' then 'info' else 'action' end,
        left(coalesce(x ->> 'file', '') || ': ' || (x ->> 'text'), 300), 'review_findings', v_id);
  end loop;

  update public.review_runs set findings = v_new where id = v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('review', 'info', 'סוקר הקוד בדק', 'review_runs', v_run);
  return v_run;
end;
$$;

revoke execute on function public.review_save(jsonb) from public, anon, authenticated;
grant execute on function public.review_save(jsonb) to service_role;

-- ---------- דוח הבוקר: גם סוקר הקוד ----------
-- אותה פונקציה ממיילסטון 18 (recalls.sql), עם המקרים review_findings ו-review_runs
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
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.agent_morning_report() from public, anon, authenticated;
grant execute on function public.agent_morning_report() to service_role;

-- ---------- הדוח נשלח ----------
-- אותה פונקציה ממיילסטון 18, וגם: אירוע על ממצא של הסוקר שנמחק נסגר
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
      or (e.ref_table = 'review_findings' and not exists (select 1 from public.review_findings f where f.id = e.ref_id))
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
