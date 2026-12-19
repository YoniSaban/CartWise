-- מיילסטון 26: הגדרות (ספים) ו"מבצעים: בדיקה ידנית" בדשבורד
-- מריצים ב-SQL Editor של Supabase, אחרי admin.sql, admin-status.sql, admin-catalog.sql, catalog.sql, agents.sql,
-- community.sql ו-promos.sql. אפשר להריץ שוב בלי נזק (הערכים ששמרת בדשבורד נשארים).
--
-- חלק 1: admin_settings, setting(), admin_settings_get(), admin_settings_set().
-- חלק 2: admin_requests, admin_promo_check(), admin_promo_status(), admin_request_pick() (n8n).
-- חלק 3: כל מה שקורא את הספים. הפונקציות עברו לכאן מהקבצים המקוריים, כדי שתהיה להן גרסה אחת.
--        המדיניות price_reports_read נשארת גם ב-community.sql (עם 3 ימים קבועים): אחרי הרצה שלו, מריצים שוב את הקובץ הזה.
--
-- כל פונקציית admin_* בודקת בשורה הראשונה שהמחובר מנהל (is_admin()), ונכשלת אם לא.

-- =====================================================================
-- חלק 1: הספים
-- =====================================================================

-- ברירות המחדל והטווחים, במקום אחד. setting() חוזרת לכאן אם אין שורה בטבלה, כך ששום דבר לא נשבר אם היא ריקה.
create or replace function public._settings_defaults()
returns table (key text, label text, unit text, default_value numeric, min_value numeric, max_value numeric, ord integer)
language sql
immutable
set search_path = ''
as $$
  values
    ('auto_basket_min',     'מינימום מוצרים בסל אוטומטי',            'מוצרים', 20::numeric, 5::numeric,  100::numeric, 1),
    ('price_change_pct',    'שינוי מחיר שמקפיץ התראה',                '%',      10,          1,           50,           2),
    ('branch_late_hour',    'השעה שאחריה סניף שלא עודכן נחשב באיחור', 'שעה',    18,          9,           23,           3),
    ('report_valid_days',   'תוקף מחיר מדווח באתר',                   'ימים',   3,           1,           14,           4),
    ('catalog_max_pending', 'מקסימום הצעות קטלוג ממתינות',            'הצעות',  300,         1,           500,          5),
    ('split_min_saving',    'חיסכון מינימלי להצגת סל מפוצל באתר',     '₪',      50,          3,           200,          6);
$$;

revoke all on function public._settings_defaults() from public, anon, authenticated;

create table if not exists public.admin_settings (
  key text primary key,
  value numeric not null,
  updated_at timestamptz not null default now()
);

alter table public.admin_settings enable row level security;
revoke all on public.admin_settings from anon, authenticated;

comment on table public.admin_settings is 'הספים של הדשבורד (מיילסטון 26). שורה רק לסף ששונה מברירת המחדל. נכתבת רק דרך admin_settings_set()';

-- הערך של סף. אם אין שורה: ברירת המחדל. מפתח לא מוכר: null.
-- פתוחה לכולם, כי ה-RLS של price_reports רץ בהרשאות הגולש, ו-n8n והאתר קוראים אותה עם המפתח הציבורי.
-- מחזירה רק מספר, ורק למפתחות שב-_settings_defaults(). הטבלה עצמה סגורה.
create or replace function public.setting(p_key text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.value from public.admin_settings s where s.key = p_key),
    (select d.default_value from public._settings_defaults() d where d.key = p_key));
$$;

revoke all on function public.setting(text) from public;
grant execute on function public.setting(text) to anon, authenticated, service_role;

-- ---------- admin_settings_get: מסך ההגדרות ----------
create or replace function public.admin_settings_get()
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
  return (
    select jsonb_agg(jsonb_build_object(
      'key', d.key, 'label', d.label, 'unit', d.unit,
      'value', coalesce(s.value, d.default_value), 'default', d.default_value,
      'min', d.min_value, 'max', d.max_value, 'updated_at', s.updated_at) order by d.ord)
    from public._settings_defaults() d
    left join public.admin_settings s on s.key = d.key
  );
end;
$$;

revoke all on function public.admin_settings_get() from public, anon;
grant execute on function public.admin_settings_get() to authenticated;

-- ---------- admin_settings_set: שינוי סף, או איפוס (p_value ריק) ----------
-- ערך מחוץ לטווח, או לא מספר שלם: שגיאה out_of_range (הדשבורד מציג את הטווח). נרשם ביומן, בלי "בטל".
create or replace function public.admin_settings_set(p_key text, p_value numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d record;
  v_old numeric;
  v_new numeric;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into d from public._settings_defaults() x where x.key = p_key;
  if d.key is null then
    raise exception 'bad_key';
  end if;

  v_new := coalesce(p_value, d.default_value);
  if v_new < d.min_value or v_new > d.max_value or v_new <> trunc(v_new) then
    raise exception 'out_of_range' using hint = d.min_value || '-' || d.max_value;
  end if;

  v_old := public.setting(p_key);
  if v_new = d.default_value then
    delete from public.admin_settings where key = p_key;
  else
    insert into public.admin_settings (key, value, updated_at) values (p_key, v_new, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;

  if v_old is distinct from v_new then
    insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
    values ('setting', 'admin_settings', null,
            jsonb_build_object('status', v_old::text, 'key', p_key),
            jsonb_build_object('status', v_new::text, 'key', p_key, 'reset', p_value is null,
                               'label', jsonb_build_object('name', d.label)));
  end if;

  return public.admin_settings_get();
end;
$$;

revoke all on function public.admin_settings_set(text, numeric) from public, anon;
grant execute on function public.admin_settings_set(text, numeric) to authenticated;

-- =====================================================================
-- חלק 2: "מבצעים: בדיקה ידנית"
-- הדשבורד רושם בקשה. n8n (בשרת בענן, 06:00 עד 21:00) בודק כל 5 דקות עם admin_request_pick(),
-- ומריץ את המבצעים של כל הסניפים בלי לעדכן מחירים. כל סניף כותב ל-promo_runs כמו בריצה הרגילה.
-- הבקשה נסגרת כשיש ריצה לכל הסניפים מאז שנאספה (או אחרי 45 דקות, עם מה שיש).
-- בקשה שלא נאספה תוך שעתיים מתבטלת (n8n לא אסף אותה).
-- =====================================================================

create table if not exists public.admin_requests (
  id bigint generated always as identity primary key,
  kind text not null default 'promo_check' check (kind in ('promo_check')),
  status text not null default 'sent' check (status in ('sent', 'running', 'done', 'failed', 'cancelled')),
  result text check (char_length(result) <= 300),
  detail jsonb,
  created_at timestamptz not null default now(),
  picked_at timestamptz,
  finished_at timestamptz
);

-- בקשה פתוחה אחת בכל רגע
create unique index if not exists admin_requests_one_open on public.admin_requests (kind) where status in ('sent', 'running');

alter table public.admin_requests enable row level security;
revoke all on public.admin_requests from anon, authenticated;

comment on table public.admin_requests is 'בקשות "מבצעים: בדיקה ידנית" מהדשבורד (מיילסטון 26). n8n אוסף אותן כל 5 דקות';

-- 18 הסניפים (כולל 3 סניפי אונליין, מיילסטון 35), כמו ברשימה של n8n ("בין 06:00 ל-20:00?")
create or replace function public._promo_chains()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['shufersal', 'wolt', 'tiv_taam', 'rami_levi', 'ampm', 'carrefour',
               'shufersal_herzliya', 'tiv_taam_herzliya', 'stop_market',
               'carrefour_herzliya', 'ampm_herzliya', 'wolt_herzliya', 'rami_levi_herzliya',
               'yohananof', 'freshmarket',
               'freshmarket_herzliya', 'freshmarket_galil_yam', 'freshmarket_greenberg',
               'shufersal_online', 'rami_levi_online', 'carrefour_online'];
$$;

revoke all on function public._promo_chains() from public, anon, authenticated;

-- עזר פנימי: מבטל בקשות ישנות, וסוגר בקשה שרצה כשכל הסניפים סיימו
create or replace function public._admin_requests_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.admin_requests;
  v_chains text[] := public._promo_chains();
  v_ok text[];
  v_failed text[];
  v_promos integer;
  v_done integer;
begin
  update public.admin_requests
    set status = 'cancelled', finished_at = now(),
        result = 'n8n לא אסף את הבקשה תוך שעתיים. נסה שוב בין 06:00 ל-20:55'
    where status = 'sent' and created_at < now() - interval '2 hours';

  for r in select * from public.admin_requests where status = 'running' for update loop
    select coalesce(array_agg(p.chain_id order by p.chain_id) filter (where p.ok), '{}'),
           coalesce(array_agg(p.chain_id order by p.chain_id) filter (where not p.ok), '{}'),
           coalesce(sum(p.promos) filter (where p.ok), 0)
      into v_ok, v_failed, v_promos
      from public.promo_runs p
      where p.chain_id = any (v_chains) and p.created_at >= r.picked_at;
    v_done := cardinality(v_ok) + cardinality(v_failed);

    if v_done >= cardinality(v_chains) or r.picked_at < now() - interval '45 minutes' then
      update public.admin_requests
        set status = case when cardinality(v_ok) > 0 then 'done' else 'failed' end,
            finished_at = now(),
            result = case
              when cardinality(v_ok) = 0 and v_done = 0 then 'n8n לא סיים את הבדיקה'
              when cardinality(v_ok) = 0 then 'כל הסניפים נכשלו'
              else v_promos || ' מבצעים ב-' || cardinality(v_ok) || ' סניפים' end,
            detail = jsonb_build_object(
              'promos', v_promos, 'ok', to_jsonb(v_ok), 'failed', to_jsonb(v_failed),
              'missing', to_jsonb(array(select c from unnest(v_chains) c
                                        where c <> all (v_ok) and c <> all (v_failed))))
        where id = r.id;
    end if;
  end loop;
end;
$$;

revoke all on function public._admin_requests_tick() from public, anon, authenticated;

-- הבקשה האחרונה, כמו שהדשבורד מציג אותה
create or replace function public._admin_request_view()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'request', (select jsonb_build_object(
                  'id', r.id, 'status', r.status, 'result', r.result, 'detail', r.detail,
                  'created_at', r.created_at, 'picked_at', r.picked_at, 'finished_at', r.finished_at)
                from public.admin_requests r where r.kind = 'promo_check' order by r.id desc limit 1),
    'now', now());
$$;

revoke all on function public._admin_request_view() from public, anon, authenticated;

-- ---------- admin_promo_status: הסטטוס של הבקשה האחרונה ----------
create or replace function public.admin_promo_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  perform public._admin_requests_tick();
  return public._admin_request_view();
end;
$$;

revoke all on function public.admin_promo_status() from public, anon;
grant execute on function public.admin_promo_status() to authenticated;

-- ---------- admin_promo_check: בקשה חדשה ----------
-- יש כבר בקשה פתוחה: שגיאה already_open. נרשם ביומן.
create or replace function public.admin_promo_check()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  perform public._admin_requests_tick();

  if exists (select 1 from public.admin_requests where kind = 'promo_check' and status in ('sent', 'running')) then
    raise exception 'already_open';
  end if;

  begin
    insert into public.admin_requests (kind) values ('promo_check') returning id into v_id;
  exception when unique_violation then
    raise exception 'already_open';
  end;

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values ('promo_check', 'admin_requests', v_id, null,
          jsonb_build_object('status', 'sent', 'label', jsonb_build_object('name', 'מבצעים: בדיקה ידנית')));

  return public._admin_request_view();
end;
$$;

revoke all on function public.admin_promo_check() from public, anon;
grant execute on function public.admin_promo_check() to authenticated;

-- ---------- admin_request_pick: n8n אוסף בקשה (כל 5 דקות) ----------
-- רק service_role. מחזיר {"id": <מספר>} אם יש בקשה חדשה (והיא עוברת ל-running), אחרת {"id": null}.
create or replace function public.admin_request_pick()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform public._admin_requests_tick();
  update public.admin_requests
    set status = 'running', picked_at = now()
    where id = (select id from public.admin_requests
                where kind = 'promo_check' and status = 'sent'
                order by id limit 1 for update skip locked)
    returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.admin_request_pick() from public, anon, authenticated;
grant execute on function public.admin_request_pick() to service_role;

-- =====================================================================
-- חלק 3: מה שקורא את הספים
-- =====================================================================

-- ---------- RLS של price_reports: דיווחים מאושרים בתוקף ----------
-- (select ...) כדי ש-setting() תחושב פעם אחת לשאילתה, ולא לכל שורה
drop policy if exists "price_reports_read" on public.price_reports;
create policy "price_reports_read" on public.price_reports
  for select to anon, authenticated
  using (
    (status = 'approved' and decided_at > now() - interval '1 day' * (select public.setting('report_valid_days')))
    or (select auth.uid()) = user_id
  );

-- ---- במקור ב-admin-status.sql ----
-- ---------- עזר פנימי: מצב כל סניף (לא נגיש לדפדפן) ----------
-- סטטוס לפי שעון ישראל:
--   failed:  הריצה האחרונה היום נכשלה, ואחריה לא היה עדכון
--   updated: העדכון האחרון מהיום
--   late:    לא עודכן היום, והשעה היא setting('branch_late_hour') ומעלה (ברירת מחדל 18:00)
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
           extract(hour from now() at time zone 'Asia/Jerusalem')::int as hour,
           public.setting('branch_late_hour') as late_hour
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
      when d.hour >= d.late_hour then 'late'
      else 'waiting'
    end,
    s.run_at, s.run_ok, s.error
  from s cross join d;
$$;

revoke all on function public._branch_state(text[]) from public, anon, authenticated;

-- ---- במקור ב-admin-status.sql ----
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
  v_pct numeric := public.setting('price_change_pct');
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
    'pct', v_pct,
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
    -- שינויי מחיר מעל הסף (setting('price_change_pct')) בעדכון האחרון של כל סניף. כמו במייל: מחיר לק"ג כשיש, אחרת מחיר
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
          and abs((v.after - v.before) / v.before * 100) > v_pct
      ) q
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_branches(jsonb) from public, anon;
grant execute on function public.admin_branches(jsonb) to authenticated;

-- ---- במקור ב-admin-status.sql ----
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
    'auto_basket_min', public.setting('auto_basket_min'),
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
    'ux_high', (select count(*) from public.ux_findings where kind = 'issue' and severity = 'high' and status = 'open'),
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

-- ---- במקור ב-admin-catalog.sql ----
-- ---------- admin_auto_baskets: הסל של כל עיר ----------
create or replace function public.admin_auto_baskets()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cities jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select jsonb_agg(jsonb_build_object(
      'city', c.city,
      'branches', c.branches,
      'items', coalesce(a.items, 0),
      'built_at', a.built_at,
      'products', coalesce((
        select jsonb_agg(jsonb_build_object(
            'barcode', b.barcode, 'name', k.name, 'position', b.position,
            'chains_found', b.chains_found, 'chains_total', b.chains_total)
          order by b.position)
        from public.auto_basket b
        left join public.auto_basket_candidates k on k.barcode = b.barcode
        where b.city = c.city), '[]'::jsonb))
    order by c.city) into v_cities
  from (select city, count(*) as branches from public.auto_basket_branches group by city) c
  left join (select city, count(*) as items, max(built_at) as built_at from public.auto_basket group by city) a
    on a.city = c.city;

  return jsonb_build_object('min', public.setting('auto_basket_min'), 'cities', coalesce(v_cities, '[]'::jsonb));
end;
$$;

revoke execute on function public.admin_auto_baskets() from public, anon;
grant execute on function public.admin_auto_baskets() to authenticated;

-- ---- במקור ב-catalog.sql ----
-- ---------- n8n: מועמדים ----------
-- p_codes: כל הקודים של הקטלוג (ברקודים ו-chain_codes).
-- due: אין ריצה מוצלחת מאז יום ראשון האחרון (כולל היום). כך ביום ראשון רץ, ואם המחשב היה כבוי או ש-Gemini לא ענה, רץ למחרת.
-- slots: כמה הצעות חדשות (setting('catalog_max_pending'), ברירת מחדל 100, פחות הממתינות).
-- requests: בקשות מאושרות בלי הצעה, לפי קולות, ועד 5 מוצרים דומים בשם לכל אחת.
-- popular: עד 250 ברקודים שנמכרים ב-9 סניפים ומעלה (ואחריהם ב-6 סניפי תל אביב ומעלה), לפי פער המחירים.
create or replace function public.catalog_candidates(p_codes text[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with today as (
    select (now() at time zone 'Asia/Jerusalem')::date as d
  ),
  week as (
    select d - extract(dow from d)::integer as sunday from today
  ),
  state as (
    select
      not exists (select 1 from public.catalog_runs r, week w where r.ok and r.run_day >= (select today.d from today)) as due,
      (select count(*) from public.catalog_suggestions where status = 'pending') as pending
  ),
  -- כל ברקוד ארוז: בכמה סניפים, המחיר הזול והיקר, והשם הארוך ביותר (פחות חתוך)
  items as materialized (
    select item_code,
      count(distinct chain_id) as branches,
      count(distinct chain_id) filter (where chain_id in ('shufersal', 'tiv_taam', 'wolt', 'rami_levi', 'ampm', 'carrefour', 'yohananof', 'freshmarket')) as ta,
      min(price) as price_min, max(price) as price_max,
      (array_agg(item_name order by length(item_name) desc))[1] as item_name,
      (array_agg(manufacturer order by length(coalesce(manufacturer, '')) desc))[1] as manufacturer,
      (array_agg(quantity))[1] as quantity, (array_agg(unit))[1] as unit
    from public.chain_items
    where item_code ~ '^\d{8,13}$' and price_per_kg is null and price > 0
      and (select due from state)
    group by item_code
  ),
  excluded as (
    select unnest(p_codes) as code
    union select item_code from public.product_matches where status <> 'rejected'
    union select barcode from public.catalog_suggestions
  ),
  popular as (
    select i.*, round((i.price_max - i.price_min) / i.price_min * 100) as spread
    from items i
    where (i.branches >= 9 or i.ta >= 6)
      and i.item_code not in (select code from excluded)
    order by i.branches desc, (i.price_max - i.price_min) / i.price_min desc, i.item_code
    limit 1000
  ),
  reqs as (
    select q.id, q.name,
      (select count(*) from public.request_votes v where v.request_id = q.id) as votes
    from public.product_requests q
    where q.status = 'approved' and (select due from state)
      and not exists (select 1 from public.catalog_suggestions s where s.request_id = q.id and s.status <> 'rejected')
  ),
  req_words as (
    select distinct r.id, w from reqs r, unnest(string_to_array(public.pm_norm(r.name), ' ')) w where length(w) >= 2
  ),
  req_count as (
    select id, count(*) as n from req_words group by id
  ),
  -- מוצרים שמכילים לפחות מילה אחת מהבקשה (3 תווים ומעלה), ואז ניקוד לפי כמה מילים נמצאו
  req_items as materialized (
    select distinct rw.id, i.item_code
    from req_words rw
    join items i on length(rw.w) >= 3 and position(rw.w in public.pm_norm(i.item_name)) > 0
    where i.item_code not in (select unnest(p_codes))
  ),
  req_hits as (
    select ri.id, ri.item_code, count(distinct rw.w) as h
    from req_items ri
    join items i on i.item_code = ri.item_code
    join req_words rw on rw.id = ri.id
    cross join lateral unnest(string_to_array(public.pm_norm(i.item_name), ' ')) x
    where x = rw.w or (length(rw.w) >= 3 and x like rw.w || '%') or (length(x) >= 3 and rw.w like x || '%')
    group by 1, 2
  ),
  req_top as (
    select h.id, i.*, round(h.h::numeric / c.n, 2) as score,
      row_number() over (partition by h.id order by h.h::numeric / c.n desc, i.branches desc, i.item_code) as rn
    from req_hits h join req_count c using (id) join items i on i.item_code = h.item_code
    where h.h::numeric / c.n >= 0.5
  )
  select jsonb_build_object(
    'due', (select due from state),
    'pending', (select pending from state),
    'slots', greatest(0, public.setting('catalog_max_pending')::integer - (select pending from state)),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'request_id', r.id, 'name', r.name, 'votes', r.votes,
        'candidates', coalesce((
          select jsonb_agg(jsonb_build_object(
            'barcode', t.item_code, 'item_name', t.item_name, 'manufacturer', t.manufacturer,
            'quantity', t.quantity, 'unit', t.unit, 'branches', t.branches,
            'price_min', t.price_min, 'price_max', t.price_max, 'score', t.score) order by t.rn)
          from req_top t where t.id = r.id and t.rn <= 5
        ), '[]'::jsonb)
      ) order by r.votes desc, r.id)
      from reqs r
    ), '[]'::jsonb),
    'popular', coalesce((
      select jsonb_agg(jsonb_build_object(
        'barcode', p.item_code, 'item_name', p.item_name, 'manufacturer', p.manufacturer,
        'quantity', p.quantity, 'unit', p.unit, 'branches', p.branches,
        'price_min', p.price_min, 'price_max', p.price_max, 'spread', p.spread))
      from popular p
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.catalog_candidates(text[]) from public, anon, authenticated;
grant execute on function public.catalog_candidates(text[]) to service_role;

-- ---- במקור ב-agents.sql ----
-- ---------- קלט לסוכן מנהל הקהילה ----------
-- כל הדיווחים הממתינים, דיווחים מאושרים בתוקף (setting('report_valid_days'), ברירת מחדל 3 ימים), הבקשות, והוספות לסל מ-7 הימים האחרונים.
-- במקום user_id: קוד קצר (reporter) שמספיק כדי לספור מדווחים שונים, בלי לחשוף מי הם.
create or replace function public.agent_community_input()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'barcode', r.barcode, 'chain_id', r.chain_id, 'price', r.price,
        'official_price', r.official_price, 'status', r.status, 'created_at', r.created_at,
        'decided_at', r.decided_at, 'checked', r.agent_checked_at is not null,
        'reporter', left(md5(r.user_id::text), 10),
        'current_price', ci.price, 'current_price_per_kg', ci.price_per_kg
      ) order by r.id)
      from public.price_reports r
      left join lateral (
        select c.price, c.price_per_kg from public.chain_items c
        where c.chain_id = r.chain_id and c.item_code = r.item_code
        limit 1
      ) ci on true
      where r.status = 'pending'
         or (r.status = 'approved' and r.decided_at > now() - interval '1 day' * public.setting('report_valid_days'))
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'name', q.name, 'status', q.status, 'checked', q.agent_checked_at is not null,
        'votes', (select count(*) from public.request_votes v where v.request_id = q.id)
      ) order by q.id)
      from public.product_requests q
      where q.status in ('pending', 'approved', 'added')
    ), '[]'::jsonb),
    'adds', coalesce((
      select jsonb_object_agg(barcode, n)
      from (
        select barcode, count(*) as n from public.basket_adds
        where created_at > now() - interval '7 days'
        group by barcode
      ) a
    ), '{}'::jsonb)
  );
$$;

revoke execute on function public.agent_community_input() from public, anon, authenticated;
grant execute on function public.agent_community_input() to service_role;

-- ---- במקור ב-community.sql ----

-- הדיווחים של המשתמש המחובר, עם הסטטוס (בלי לחשוף user_id בטבלה).
-- מיילסטון 26: דיווח מאושר שעבר את התוקף (setting('report_valid_days')) חוזר עם הסטטוס expired
create or replace function public.my_reports()
returns table (id bigint, barcode text, chain_id text, price numeric, status text, reject_reason text, created_at timestamptz, decided_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select id, barcode, chain_id, price,
    case when status = 'approved' and decided_at <= now() - interval '1 day' * public.setting('report_valid_days')
         then 'expired' else status end,
    reject_reason, created_at, decided_at
  from public.price_reports
  where user_id = auth.uid()
  order by created_at desc
  limit 50;
$$;

revoke execute on function public.my_reports() from public, anon;
grant execute on function public.my_reports() to authenticated;

