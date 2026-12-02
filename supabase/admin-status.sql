-- מיילסטונים 22 ו-25: מצב הסניפים, מסך הבית וחדר הבקרה של הדשבורד (agent_status ו-admin_agents בסוף הקובץ)
-- branch_runs: כל ריצה של ענף סניף ב-n8n נרשמת כאן, בהצלחה ובכשל, כדי שהדשבורד ידע שסניף נכשל ולמה.
-- admin_home() ו-admin_branches(): קריאה מרוכזת למסך הבית ולמסך המחירים. בודקות מנהל בשורה הראשונה.
-- agent_morning_report(): הגרסה האחרונה (קודם ב-expansion.sql), ועוד מספר הממתינים בשדה pending.
-- להרצה פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
-- הספים קבועים כאן עד מיילסטון 26: סל אוטומטי 20 מוצרים, שינוי מחיר 10%, סניף באיחור מ-18:00.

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

-- ---------- עזר פנימי: מצב כל סניף (לא נגיש לדפדפן) ----------
-- סטטוס לפי שעון ישראל:
--   failed:  הריצה האחרונה היום נכשלה, ואחריה לא היה עדכון
--   updated: העדכון האחרון מהיום
--   late:    לא עודכן היום, והשעה 18:00 ומעלה
--   waiting: כל השאר (גם לפני 09:00)
create or replace function public._branch_state(p_chains text[])
returns table (chain_id text, last_loaded timestamptz, status text, run_at timestamptz, run_ok boolean, error text)
language sql
stable
set search_path = ''
as $$
  with c as (
    select unnest(p_chains) as chain_id
  ), d as (
    select (now() at time zone 'Asia/Jerusalem')::date as today,
           extract(hour from now() at time zone 'Asia/Jerusalem')::int as hour
  ), s as (
    select c.chain_id,
           (select max(i.loaded_at) from public.chain_items i where i.chain_id = c.chain_id) as last_loaded,
           r.run_at, r.ok as run_ok, r.error
    from c
    left join lateral (
      select b.run_at, b.ok, b.error from public.branch_runs b
      where b.chain_id = c.chain_id order by b.run_at desc limit 1
    ) r on true
  )
  select s.chain_id, s.last_loaded,
    case
      when s.run_ok = false and (s.run_at at time zone 'Asia/Jerusalem')::date = d.today
           and (s.last_loaded is null or s.run_at > s.last_loaded) then 'failed'
      when (s.last_loaded at time zone 'Asia/Jerusalem')::date = d.today then 'updated'
      when d.hour >= 18 then 'late'
      else 'waiting'
    end,
    s.run_at, s.run_ok, s.error
  from s cross join d;
$$;

revoke all on function public._branch_state(text[]) from public, anon, authenticated;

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

-- ---------- admin_branches: מסך מחירים וסניפים ----------
-- p_codes: { "<chain_id>": ["<item_code>", ...] } , הברקודים של מוצרי הקטלוג בכל סניף.
-- הדשבורד בונה אותם מ-products.json ו-chains.json של האתר (הקטלוג לא נמצא ב-Supabase).
create or replace function public.admin_branches(p_codes jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_chains text[];
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if jsonb_typeof(p_codes) is distinct from 'object' then
    raise exception 'bad codes';
  end if;
  v_chains := array(select jsonb_object_keys(p_codes));

  return jsonb_build_object(
    'now', now(),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'chain_id', s.chain_id, 'last_loaded', s.last_loaded, 'status', s.status,
        'run_at', s.run_at, 'run_ok', s.run_ok, 'error', s.error,
        'items', (select count(*) from public.chain_items i
                  where i.chain_id = s.chain_id and i.loaded_at = s.last_loaded),
        'found', (select count(distinct i.item_code) from public.chain_items i
                  where i.chain_id = s.chain_id and i.loaded_at = s.last_loaded
                    and i.item_code in (select jsonb_array_elements_text(p_codes -> s.chain_id))),
        'catalog', jsonb_array_length(coalesce(p_codes -> s.chain_id, '[]'::jsonb))))
      from public._branch_state(v_chains) s
    ), '[]'::jsonb),
    -- שינויי מחיר מעל 10% בעדכון האחרון של כל סניף. כמו במייל: מחיר לק"ג כשיש, אחרת מחיר
    'changes', coalesce((
      select jsonb_agg(x order by abs((x ->> 'pct')::numeric) desc)
      from (
        select jsonb_build_object(
          'chain_id', i.chain_id, 'item_code', i.item_code, 'item_name', i.item_name,
          'per_kg', v.per_kg, 'before', v.before, 'after', v.after,
          'pct', round((v.after - v.before) / v.before * 100, 1),
          'changed_at', i.price_changed_at) as x
        from public._branch_state(v_chains) s
        join public.chain_items i
          on i.chain_id = s.chain_id and i.price_changed_at = s.last_loaded
        cross join lateral (
          select (i.price_per_kg is not null and i.previous_price_per_kg is not null) as per_kg
        ) k
        cross join lateral (
          select k.per_kg,
                 case when k.per_kg then i.previous_price_per_kg else i.previous_price end as before,
                 case when k.per_kg then i.price_per_kg else i.price end as after
        ) v
        where i.item_code in (select jsonb_array_elements_text(p_codes -> s.chain_id))
          and v.before > 0 and v.after > 0
          and abs((v.after - v.before) / v.before * 100) > 10
      ) q
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_branches(jsonb) from public, anon;
grant execute on function public.admin_branches(jsonb) to authenticated;

-- ---------- admin_home: מסך הבית ----------
-- p_chains: רשימת הסניפים מ-chains.json
create or replace function public.admin_home(p_chains text[])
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
  if p_chains is null or cardinality(p_chains) = 0 or cardinality(p_chains) > 50 then
    raise exception 'bad chains';
  end if;

  return jsonb_build_object(
    'now', now(),
    'auto_basket_min', 20,
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'chain_id', s.chain_id, 'last_loaded', s.last_loaded, 'status', s.status, 'error', s.error))
      from public._branch_state(p_chains) s
    ), '[]'::jsonb),
    -- הסל האוטומטי של כל עיר. עיר בלי סל מופיעה עם 0
    'auto_baskets', coalesce((
      select jsonb_agg(jsonb_build_object('city', c.city, 'items', coalesce(a.items, 0), 'built_at', a.built_at)
             order by c.city desc)
      from (select distinct city from public.auto_basket_branches) c
      left join (select city, count(*) as items, max(built_at) as built_at from public.auto_basket group by city) a
        on a.city = c.city
    ), '[]'::jsonb),
    'pending', public._admin_pending(),
    'savings', jsonb_build_object(
      'total', (select coalesce(sum(amount), 0) from public.savings),
      'week', (select coalesce(sum(amount), 0) from public.savings where created_at > now() - interval '7 days')),
    -- חברי קהילה: רק מספרים, בלי שמות ומיילים. "מחוברים עכשיו" לא נשמר, לכן: התחברו ב-7 הימים האחרונים
    'members', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'new_week', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
      'active_week', (select count(*) from auth.users u
                      where u.last_sign_in_at > now() - interval '7 days'
                        and exists (select 1 from public.profiles p where p.id = u.id))),
    'quality_high', (select count(*) from public.quality_findings where severity = 'high' and status = 'open'),
    'review_high', (select count(*) from public.review_findings where severity = 'high' and status = 'open'),
    -- "מחכה לך היום": עד 8, לפי חשיבות. ריקולים, דיווחים, בקשות (לפי עדיפות הסוכן), התאמות, הצעות קטלוג
    'queue', coalesce((
      select jsonb_agg(q.item order by q.rank, q.prio desc, q.created_at)
      from (
        select * from (
          select 1 as rank, 0 as prio, x.created_at, jsonb_build_object(
            'kind', 'recall', 'id', x.id, 'name', coalesce(x.product_name, x.barcode),
            'barcode', x.barcode, 'detail', x.title, 'source', x.source, 'reason', x.reason) as item
          from public.product_recalls x where x.status = 'pending'
          union all
          select 2, coalesce(r.agent_priority, -1), r.created_at, jsonb_build_object(
            'kind', 'report', 'id', r.id, 'barcode', r.barcode, 'chain_id', r.chain_id,
            'price', r.price, 'official_price', r.official_price,
            'advice', r.agent_advice, 'reason', r.agent_reason)
          from public.price_reports r where r.status = 'pending'
          union all
          select 3, coalesce(q.agent_priority, -1), q.created_at, jsonb_build_object(
            'kind', 'request', 'id', q.id, 'name', q.name,
            'votes', (select count(*) from public.request_votes v where v.request_id = q.id),
            'advice', q.agent_advice, 'reason', q.agent_reason)
          from public.product_requests q where q.status = 'pending'
          union all
          select 4, 0, m.created_at, jsonb_build_object(
            'kind', 'match', 'id', m.id, 'name', m.ref_name, 'barcode', m.barcode, 'chain_id', m.chain_id,
            'detail', m.item_name, 'advice', m.verdict, 'reason', m.reason)
          from public.product_matches m where m.status = 'pending'
          union all
          select 5, 0, g.created_at, jsonb_build_object(
            'kind', 'suggestion', 'id', g.id, 'name', g.name, 'size', g.size, 'source', g.source,
            'branches', g.branches, 'reason', g.reason)
          from public.catalog_suggestions g where g.status = 'pending'
        ) all_items
        order by rank, prio desc, created_at
        limit 8
      ) q
    ), '[]'::jsonb),
    -- התוצאה של היום לכל סוכן (דוח הבוקר)
    'agents', jsonb_build_object(
      'community', jsonb_build_object(
        'reports', (select count(*) from public.price_reports
                    where (agent_checked_at at time zone 'Asia/Jerusalem')::date = v_today),
        'requests', (select count(*) from public.product_requests
                     where (agent_checked_at at time zone 'Asia/Jerusalem')::date = v_today)),
      'promos', (select jsonb_build_object(
                   'runs', count(*), 'failed', count(*) filter (where not ok),
                   'promos', coalesce(sum(promos), 0), 'new_promos', coalesce(sum(new_promos), 0))
                 from public.promo_runs where run_day = v_today),
      'product_match', (select jsonb_build_object('gemini_ok', r.gemini_ok, 'summary', r.summary)
                        from public.product_match_runs r where r.run_day = v_today
                        order by r.id desc limit 1),
      'catalog', (select jsonb_build_object('ok', r.ok, 'summary', r.summary)
                  from public.catalog_runs r where r.run_day = v_today order by r.id desc limit 1),
      'recall', (select jsonb_build_object('google_ok', r.google_ok, 'gemini_ok', r.gemini_ok, 'summary', r.summary)
                 from public.recall_runs r where r.run_day = v_today order by r.id desc limit 1),
      'expansion', (select jsonb_build_object('run_day', r.run_day, 'gemini_ok', r.gemini_ok)
                    from public.expansion_runs r order by r.id desc limit 1),
      'quality', (select jsonb_build_object('run_at', r.run_at, 'findings', r.findings)
                  from public.quality_runs r order by r.id desc limit 1),
      'review', (select jsonb_build_object('run_at', r.run_at, 'findings', r.findings, 'blocked', r.blocked)
                 from public.review_runs r order by r.id desc limit 1))
  );
end;
$$;

revoke all on function public.admin_home(text[]) from public, anon;
grant execute on function public.admin_home(text[]) to authenticated;

-- ---------- agent_morning_report: הגרסה מ-expansion.sql, ועוד pending ----------
create or replace function public.agent_morning_report()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'pending', public._admin_pending(),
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

-- =====================================================================
-- מיילסטון 25: חדר הבקרה
-- agent_status: שורה אחת לכל סוכן, המצב הנוכחי. n8n ו-.agency/cloud.py כותבים דרך agent_status_set() עם המפתח הסודי.
-- admin_agents(): המצב, 5 הריצות האחרונות והממצאים הפתוחים של כל סוכן, למסך חדר הבקרה ולפס ההתראות בבית.
-- =====================================================================

-- ---------- agent_status ----------
create table if not exists public.agent_status (
  agent text primary key check (agent in
    ('community', 'promos', 'product_match', 'catalog', 'quality', 'recalls', 'review', 'expansion')),
  state text not null check (state in ('working', 'done', 'failed', 'idle')),
  task text check (char_length(task) <= 200),
  progress numeric check (progress between 0 and 1),
  message text check (char_length(message) <= 300),
  updated_at timestamptz not null default now()
);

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
     ('community', 'promos', 'product_match', 'catalog', 'quality', 'recalls', 'review', 'expansion') then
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
      'review', coalesce((
        select jsonb_agg(x) from (
          select jsonb_build_object('severity', f.severity,
                                    'where', f.file || coalesce(':' || f.line, ''), 'text', f.text) as x
          from public.review_findings f where f.status = 'open'
          order by case f.severity when 'high' then 1 when 'medium' then 2 else 3 end, f.created_at desc
          limit 10) q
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
