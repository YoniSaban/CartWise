-- דוח הבוקר: המקור היחיד של agent_morning_report() ו-agent_report_sent().
-- עד עכשיו כל מיילסטון שהוסיף סוכן כתב גרסה חדשה של שתי הפונקציות בקובץ שלו (agents, promos, product-match,
-- catalog, quality, recalls, review, expansion, admin-status). מיילסטון 32: שומר הפרטיות (security.sql). הרצה של קובץ ישן דרסה את הגרסה החדשה.
-- מעכשיו הן נמצאות רק כאן. סוכן חדש שנכנס לדוח הבוקר: מעדכנים את הקובץ הזה, ולא מעתיקים את הפונקציה לקובץ שלו.
--
-- מריצים ב-SQL Editor של Supabase אחרי כל שאר הקבצים (הפונקציות קוראות לטבלאות של כולם, ול-_admin_pending
-- מ-admin-status.sql). אפשר להריץ שוב בלי נזק. התוכן זהה למה שרץ היום (2.12.2026) ב-Supabase.
-- n8n קורא לשתיהן עם המפתח הסודי (service_role). הדפדפן לא יכול להריץ אותן.

-- ---------- agent_morning_report: נתוני דוח הבוקר ----------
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
          -- שומר הפרטיות (מיילסטון 32, security.sql)
          when e.ref_table = 'security_findings' then (
            select jsonb_build_object(
              'severity', f.severity, 'source', f.source, 'kind', f.kind, 'place', f.place, 'line', f.line,
              'text', f.text, 'fix', f.fix, 'status', f.status, 'run_at', r.run_at)
            from public.security_findings f join public.security_runs r on r.id = f.run_id where f.id = e.ref_id)
          when e.ref_table = 'security_runs' then (
            select jsonb_build_object('run_at', r.run_at, 'files', r.files, 'commits', r.commits, 'repo_ok', r.repo_ok,
              'error', r.error, 'findings', r.findings, 'high', r.high,
              'open', (select count(*) from public.security_findings f where f.status = 'open'))
            from public.security_runs r where r.id = e.ref_id)
          -- גרשון, סוקר ה-UX/UI (ux-review.sql)
          when e.ref_table = 'ux_findings' then (
            select jsonb_build_object(
              'kind', f.kind, 'severity', f.severity, 'screen', f.screen, 'text', f.text,
              'design_ref', f.design_ref, 'fix', f.fix, 'needed_at', f.needed_at, 'status', f.status,
              'commit', r.commit, 'run_at', r.run_at)
            from public.ux_findings f join public.ux_runs r on r.id = f.run_id where f.id = e.ref_id)
          when e.ref_table = 'ux_runs' then (
            select jsonb_build_object('commit', r.commit, 'run_at', r.run_at, 'issues', r.issues, 'ideas', r.ideas,
              'summary', r.summary, 'scale', r.scale)
            from public.ux_runs r where r.id = e.ref_id)
          -- בודק ההתאמות (13.12.2026, match-check.sql)
          when e.ref_table = 'match_check_findings' then (
            select jsonb_build_object(
              'severity', f.severity, 'kind', f.kind, 'barcode', f.barcode, 'chain_id', f.chain_id,
              'product', f.product, 'text', f.text, 'fix', f.fix, 'status', f.status)
            from public.match_check_findings f where f.id = e.ref_id)
          when e.ref_table = 'match_check_runs' then (
            select jsonb_build_object('run_at', r.run_at, 'products', r.products, 'rows', r.rows_checked,
              'findings', r.findings, 'high', r.high, 'error', r.error,
              'open', (select count(*) from public.match_check_findings f where f.status = 'open'),
              'open_by_kind', (select jsonb_object_agg(k.kind, k.n) from (
                select f.kind, count(*) as n from public.match_check_findings f where f.status = 'open' group by f.kind) k))
            from public.match_check_runs r where r.id = e.ref_id)
          -- שומר התקינות והעלויות (14.12.2026, health.sql)
          when e.ref_table = 'health_runs' then (
            select jsonb_build_object('run_at', r.run_at, 'problems', r.problems, 'warnings', r.warnings, 'checks', r.checks,
              'openai_usd', r.openai_usd, 'openai_images', r.openai_images, 'db_mb', r.db_mb)
            from public.health_runs r where r.id = e.ref_id)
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
    -- הגרפיקאי (מיילסטון 27): מוצרים שאושרו ומחכים לתמונה, מ-graphic.sql
    'graphic', public.graphic_pending(),
    'recall_run', (
      select jsonb_build_object('run_day', r.run_day, 'google_ok', r.google_ok, 'gemini_ok', r.gemini_ok, 'summary', r.summary)
      from public.recall_runs r
      where r.run_day = (now() at time zone 'Asia/Jerusalem')::date
    ),
    'recall_active', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'barcode', x.barcode, 'product_name', x.product_name, 'title', x.title, 'url', x.url,
        'source', x.source, 'published_at', x.published_at)
        order by x.published_at desc)
      from public.product_recalls x
      where x.status in ('auto', 'approved')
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

-- ---------- agent_report_sent: הדוח נשלח ----------
-- מסמן את האירועים שנכנסו לדוח (reported_at). אירוע מידע נסגר מיד. אירוע שהשורה שלו נמחקה נסגר.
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
      or (e.ref_table = 'security_findings' and not exists (select 1 from public.security_findings f where f.id = e.ref_id))
      or (e.ref_table = 'ux_findings' and not exists (select 1 from public.ux_findings f where f.id = e.ref_id))
      or (e.ref_table = 'match_check_findings' and not exists (select 1 from public.match_check_findings f where f.id = e.ref_id))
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
