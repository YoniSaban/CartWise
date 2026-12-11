-- ריקול נשאר באתר עד שמסירים אותו בדשבורד (11.12.2026). אין יותר פקיעה אחרי 30 יום.
-- מריצים פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.

drop policy if exists "product_recalls_read_active" on public.product_recalls;
create policy "product_recalls_read_active" on public.product_recalls
  for select to anon, authenticated
  using (status in ('auto', 'approved'));

create or replace function public.admin_recalls_active()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', x.id, 'barcode', x.barcode, 'product_name', x.product_name, 'title', x.title, 'url', x.url,
        'source', x.source, 'published_at', x.published_at, 'match_type', x.match_type, 'status', x.status,
        'others', (select count(*) from public.product_recalls o
                   where o.barcode = x.barcode and o.id <> x.id and o.status in ('auto', 'approved')))
      order by x.created_at desc)
    from public.product_recalls x
    where x.status in ('auto', 'approved')
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_recalls_active() from public, anon;
grant execute on function public.admin_recalls_active() to authenticated;

-- ---------- דוח הבוקר: אותו תנאי ----------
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
