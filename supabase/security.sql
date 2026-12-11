-- מיילסטון 32: שומר הפרטיות
-- מריצים ב-SQL Editor של Supabase. אחר כך: admin-status.sql, ואחריו morning-report.sql. אפשר להריץ שוב בלי נזק.
--
-- פעם בשבוע (ביום ראשון, בריצה של 06:30) n8n מוריד את כל הריפו הציבורי ובודק אותו לפי tools/privacy-rules.cjs,
-- ושולח את הממצאים ל-security_save(). הפונקציה בודקת גם את ההרשאות ב-Supabase (security_audit()),
-- ושומרת הכל ב-security_findings. הממצאים מופיעים בדוח הבוקר ובחדר הבקרה בדשבורד.
-- security_baseline: מה שמוכר ובכוונה (למשל פונקציה שהדפדפן צריך). הבדיקה מתריעה רק על מה שלא שם.
-- בהרצה הראשונה ה-baseline מתמלא במצב של היום (11.12.2026: 4 פונקציות בלי התחברות, 28 נוספות למשתמש מחובר,
-- 3 policies של קריאה פתוחה), שנבדק ונמצא בכוונה. פונקציות admin_* לא צריכות להיות ברשימה: מספיק שהן בודקות is_admin().
-- הדפדפן לא רואה כלום מזה. יוני מסמן ממצא מהדשבורד דרך admin_security_mark().

-- ---------- הסוכן החדש ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall', 'review', 'privacy'));

-- ---------- טבלאות ----------
create table if not exists public.security_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  files integer not null default 0,
  commits integer not null default 0,
  repo_ok boolean not null default true,
  error text check (char_length(error) <= 300),
  findings integer not null default 0,
  high integer not null default 0
);

create table if not exists public.security_findings (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.security_runs (id) on delete cascade,
  source text not null check (source in ('repo', 'commit', 'supabase')),
  severity text not null check (severity in ('high', 'medium', 'low')),
  kind text not null check (char_length(kind) <= 40),
  place text check (char_length(place) <= 200),
  line integer,
  text text not null check (char_length(text) <= 400),
  fix text check (char_length(fix) <= 400),
  fingerprint text not null check (char_length(fingerprint) <= 700),
  -- known: מוכר ובכוונה (נכנס ל-security_baseline). fixed: תוקן. ignored: מתעלמים
  status text not null default 'open' check (status in ('open', 'fixed', 'ignored', 'known')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists security_findings_open_idx on public.security_findings (fingerprint) where status in ('open', 'ignored');

create table if not exists public.security_baseline (
  kind text not null check (char_length(kind) <= 40),
  place text not null check (char_length(place) <= 200),
  added_at timestamptz not null default now(),
  note text check (char_length(note) <= 200),
  primary key (kind, place)
);

alter table public.security_runs enable row level security;
alter table public.security_findings enable row level security;
alter table public.security_baseline enable row level security;
revoke all on public.security_runs from anon, authenticated;
revoke all on public.security_findings from anon, authenticated;
revoke all on public.security_baseline from anon, authenticated;

-- ---------- ממצא שנסגר: האירוע בדוח נסגר ----------
create or replace function public.security_findings_before_update()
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

revoke execute on function public.security_findings_before_update() from public, anon, authenticated;

drop trigger if exists security_findings_before on public.security_findings;
create trigger security_findings_before
  before update on public.security_findings
  for each row execute function public.security_findings_before_update();

create or replace function public.security_findings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'open' and old.status = 'open' then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'security_findings' and ref_id = new.id and handled_at is null;
  end if;
  -- "מוכר": מעכשיו הבדיקה לא מתריעה על זה
  if new.status = 'known' and old.status <> 'known' and new.source = 'supabase' and new.place is not null then
    insert into public.security_baseline (kind, place, note)
      values (new.kind, new.place, 'סומן מוכר בממצא ' || new.id)
      on conflict (kind, place) do nothing;
  end if;
  return null;
end;
$$;

revoke execute on function public.security_findings_after_update() from public, anon, authenticated;

drop trigger if exists security_findings_after on public.security_findings;
create trigger security_findings_after
  after update on public.security_findings
  for each row execute function public.security_findings_after_update();

-- ---------- security_audit: ההרשאות ב-Supabase ----------
-- מחזירה מערך ממצאים: { source: supabase, severity, kind, place, text, fix }. בלי מה שב-security_baseline.
-- "פונקציה של הדפדפן" = security definer בסכמה public, שהדפדפן יכול להפעיל דרך /rest/v1/rpc.
create or replace function public.security_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := '[]'::jsonb;
  r record;
begin
  -- 1. טבלה בלי RLS
  for r in
    select c.relname from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
      and not exists (select 1 from pg_catalog.pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    v := v || jsonb_build_object('severity', 'high', 'kind', 'rls', 'place', r.relname,
      'text', 'הטבלה ' || r.relname || ' בלי Row Level Security: הדפדפן יכול לקרוא ולכתוב בה.',
      'fix', 'alter table public.' || r.relname || ' enable row level security;');
  end loop;

  -- 2. Policy שנותנת לדפדפן לכתוב בלי תנאי, או לקרוא הכל מטבלה עם נתוני משתמשים
  for r in
    select p.tablename, p.policyname, p.cmd, p.qual, p.with_check,
      exists (select 1 from information_schema.columns k
              where k.table_schema = 'public' and k.table_name = p.tablename
                and k.column_name in ('user_id', 'email', 'phone', 'full_name')) as personal
    from pg_catalog.pg_policies p
    where p.schemaname = 'public' and p.roles && array['anon', 'authenticated', 'public']::name[]
  loop
    if r.cmd <> 'SELECT' and (coalesce(r.qual, 'true') = 'true' and coalesce(r.with_check, r.qual, 'true') = 'true') then
      v := v || jsonb_build_object('severity', 'high', 'kind', 'policy', 'place', r.tablename || '.' || r.policyname,
        'text', 'ה-policy "' || r.policyname || '" נותנת לדפדפן ' || r.cmd || ' בטבלה ' || r.tablename || ' בלי תנאי.',
        'fix', 'מוסיפים תנאי, למשל auth.uid() = user_id, או מוחקים את ה-policy ועוברים לפונקציה.');
    elsif r.cmd in ('SELECT', 'ALL') and coalesce(r.qual, 'true') = 'true' then
      v := v || jsonb_build_object('severity', case when r.personal then 'high' else 'medium' end,
        'kind', 'policy', 'place', r.tablename || '.' || r.policyname,
        'text', 'ה-policy "' || r.policyname || '" נותנת לדפדפן לקרוא את כל הטבלה ' || r.tablename
          || case when r.personal then ', ויש בה נתוני משתמשים.' else '.' end,
        'fix', 'אם הנתונים ציבוריים בכוונה: מסמנים "מוכר". אחרת: מוסיפים תנאי ל-policy.');
    end if;
  end loop;

  -- 3. View שהדפדפן יכול לקרוא, בלי security_invoker (עוקף את ה-RLS של הטבלאות)
  for r in
    select c.relname from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
      and (pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') or pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT'))
      and not coalesce(c.reloptions::text[] && array['security_invoker=true', 'security_invoker=on', 'security_invoker=1', 'security_invoker=yes'], false)
  loop
    v := v || jsonb_build_object('severity', 'high', 'kind', 'view', 'place', r.relname,
      'text', 'ה-View ' || r.relname || ' פתוח לדפדפן ועוקף את ה-RLS של הטבלאות שהוא קורא מהן.',
      'fix', 'alter view public.' || r.relname || ' set (security_invoker = true); או revoke select מ-anon ו-authenticated.');
  end loop;

  -- 4-6. פונקציות
  for r in
    select p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' as sig,
      p.proname, p.prosecdef, p.prosrc,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
      pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth,
      exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) x where x like 'search_path=%') as has_path
    from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and p.prorettype <> 'pg_catalog.trigger'::regtype
      and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    -- פונקציית מנהל: תקינה אם היא סגורה בלי התחברות ובודקת is_admin()
    if r.proname like 'admin\_%' then
      if r.anon or (r.auth and r.prosrc not ilike '%is_admin()%') then
        v := v || jsonb_build_object('severity', 'high', 'kind', 'admin_fn', 'place', r.sig,
          'text', 'פונקציית מנהל ' || r.sig || case when r.anon then ' פתוחה גם בלי התחברות.' else ' בלי בדיקת is_admin().' end,
          'fix', 'מתחילים ב-if not public.is_admin() then raise exception, revoke מ-public ו-anon, grant רק ל-authenticated.');
      end if;
    elsif r.prosecdef and r.anon then
      v := v || jsonb_build_object('severity', 'high', 'kind', 'fn_anon', 'place', r.sig,
        'text', 'הפונקציה ' || r.sig || ' (security definer) פתוחה לדפדפן בלי התחברות, ולא ברשימה המוכרת.',
        'fix', 'אם זה בכוונה: מסמנים "מוכר". אחרת: revoke execute from public, anon.');
    elsif r.prosecdef and r.auth then
      v := v || jsonb_build_object('severity', 'medium', 'kind', 'fn_auth', 'place', r.sig,
        'text', 'הפונקציה ' || r.sig || ' (security definer) פתוחה לכל משתמש מחובר, ולא ברשימה המוכרת.',
        'fix', 'אם זה בכוונה: מסמנים "מוכר". אחרת: revoke execute from public, authenticated.');
    end if;
    if r.prosecdef and not r.has_path then
      v := v || jsonb_build_object('severity', 'medium', 'kind', 'search_path', 'place', r.sig,
        'text', 'הפונקציה ' || r.sig || ' (security definer) בלי search_path קבוע.',
        'fix', 'מוסיפים set search_path = '''' לפונקציה.');
    end if;
  end loop;

  -- 7. Bucket ציבורי ב-Storage
  for r in select b.id from storage.buckets b where b.public loop
    v := v || jsonb_build_object('severity', 'medium', 'kind', 'bucket', 'place', r.id,
      'text', 'ה-Bucket ' || r.id || ' ב-Storage ציבורי: כל אחד עם הקישור רואה כל קובץ בו.',
      'fix', 'אם זה בכוונה (תמונות לאתר): מסמנים "מוכר". אחרת: מכבים את Public ב-Storage.');
  end loop;

  -- בלי מה שמוכר
  return coalesce((
    select jsonb_agg(x || jsonb_build_object('source', 'supabase'))
    from jsonb_array_elements(v) x
    where not exists (select 1 from public.security_baseline b where b.kind = x ->> 'kind' and b.place = x ->> 'place')
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.security_audit() from public, anon, authenticated;
grant execute on function public.security_audit() to service_role;

-- ---------- הרשימה המוכרת: ההרצה הראשונה ----------
-- רק אם הטבלה ריקה, כדי שהרצה חוזרת של הקובץ לא תהפוך חשיפה חדשה ל"מוכרת" בשקט.
do $$
begin
  if not exists (select 1 from public.security_baseline) then
    insert into public.security_baseline (kind, place, note)
    select x ->> 'kind', x ->> 'place', 'המצב ב-11.12.2026 (מיילסטון 32)'
    from jsonb_array_elements(public.security_audit()) x
    where x ->> 'kind' in ('fn_anon', 'fn_auth', 'policy', 'bucket')
    on conflict (kind, place) do nothing;
  end if;
end;
$$;

-- ---------- security_due: הגיע הזמן? ----------
-- כן, אם אין ריצה שהצליחה מאז תחילת יום ראשון האחרון (שעון ישראל). ריצה שנכשלה ביום ראשון: שוב בבדיקה הבאה.
create or replace function public.security_due()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('due', not exists (
    select 1 from public.security_runs r
    where r.repo_ok
      and r.run_at >= ((((now() at time zone 'Asia/Jerusalem')::date
          - extract(dow from (now() at time zone 'Asia/Jerusalem'))::integer)::timestamp) at time zone 'Asia/Jerusalem')
  ));
$$;

revoke execute on function public.security_due() from public, anon, authenticated;
grant execute on function public.security_due() to service_role;

-- ---------- security_save: n8n שומר את הבדיקה השבועית ----------
-- p = { files, commits, error, findings: [{ source: repo|commit, severity, check, file, line, text, fix }] }
-- מוסיף את ממצאי Supabase (security_audit). ממצא שכבר פתוח, ignored או known לא נכפל.
-- ממצא של הריפו או של Supabase שהיה פתוח ולא נמצא הפעם: תוקן (רק אם הריפו נבדק עד הסוף).
create or replace function public.security_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_run bigint;
  v_id bigint;
  v_new integer := 0;
  v_high integer := 0;
  v_ok boolean := coalesce(nullif(trim(p ->> 'error'), ''), '') = '';
  v_fp text;
  v_src text;
  v_seen text[] := '{}';
  v_all jsonb;
begin
  insert into public.security_runs (files, commits, repo_ok, error)
    values (case when p ->> 'files' ~ '^[0-9]+$' then (p ->> 'files')::integer else 0 end,
      case when p ->> 'commits' ~ '^[0-9]+$' then (p ->> 'commits')::integer else 0 end,
      v_ok, left(nullif(trim(p ->> 'error'), ''), 300))
    returning id into v_run;

  v_all := coalesce(p -> 'findings', '[]'::jsonb) || public.security_audit();

  for x in select * from jsonb_array_elements(v_all) loop
    v_src := case when x ->> 'source' in ('repo', 'commit', 'supabase') then x ->> 'source' else 'repo' end;
    if coalesce(x ->> 'severity', '') not in ('high', 'medium', 'low') or coalesce(trim(x ->> 'text'), '') = '' then
      continue;
    end if;
    -- בלי מספר השורה: שורה שזזה היא אותו ממצא
    v_fp := left(v_src || '|' || coalesce(x ->> 'kind', x ->> 'check', '') || '|' || coalesce(x ->> 'place', x ->> 'file', '')
      || '|' || (x ->> 'text'), 700);
    v_seen := v_seen || v_fp;
    if exists (select 1 from public.security_findings f where f.fingerprint = v_fp and f.status in ('open', 'ignored', 'known')) then
      continue;
    end if;
    insert into public.security_findings (run_id, source, severity, kind, place, line, text, fix, fingerprint)
      values (v_run, v_src, x ->> 'severity', left(coalesce(x ->> 'kind', x ->> 'check', 'other'), 40),
        left(coalesce(x ->> 'place', x ->> 'file'), 200),
        case when x ->> 'line' ~ '^[0-9]+$' then (x ->> 'line')::integer end,
        left(x ->> 'text', 400), left(x ->> 'fix', 400), v_fp)
      returning id into v_id;
    v_new := v_new + 1;
    if x ->> 'severity' = 'high' then v_high := v_high + 1; end if;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('privacy', case when x ->> 'severity' = 'low' then 'info' else 'action' end,
        left(coalesce(x ->> 'place', x ->> 'file', '') || ': ' || (x ->> 'text'), 300), 'security_findings', v_id);
  end loop;

  -- מה שלא נמצא הפעם: תוקן. ממצאי commit לא נסגרים לבד (הבדיקה רואה רק את השבוע האחרון)
  update public.security_findings f set status = 'fixed'
    where f.status = 'open' and not (f.fingerprint = any (v_seen))
      and (f.source = 'supabase' or (f.source = 'repo' and v_ok));

  update public.security_runs set findings = v_new, high = v_high where id = v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('privacy', 'info', 'שומר הפרטיות בדק', 'security_runs', v_run);
  return jsonb_build_object('run_id', v_run, 'new', v_new, 'high', v_high);
end;
$$;

revoke execute on function public.security_save(jsonb) from public, anon, authenticated;
grant execute on function public.security_save(jsonb) to service_role;

-- ---------- admin_security_mark: סימון ממצא מהדשבורד ----------
-- fixed: תוקן. ignored: מתעלמים. known: מוכר ובכוונה (רק לממצא של Supabase, נכנס לרשימה המוכרת).
create or replace function public.admin_security_mark(p_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src text;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('fixed', 'ignored', 'known') then
    raise exception 'bad status';
  end if;
  select f.source into v_src from public.security_findings f where f.id = p_id;
  if v_src is null then
    raise exception 'not found';
  end if;
  if p_status = 'known' and v_src <> 'supabase' then
    raise exception 'known only for supabase';
  end if;
  update public.security_findings set status = p_status where id = p_id;
  return jsonb_build_object('id', p_id, 'status', p_status);
end;
$$;

revoke all on function public.admin_security_mark(bigint, text) from public, anon;
grant execute on function public.admin_security_mark(bigint, text) to authenticated;
