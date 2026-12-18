-- שומר התקינות והעלויות (14.12.2026). תוכנית: spec/plans/health-guardian.md
-- מריצים ב-SQL Editor של Supabase. אחריו: admin-status.sql, ואחריו morning-report.sql. אפשר להריץ שוב בלי נזק.
--
-- כל בוקר, בריצה של 06:30, n8n בודק שהאתר, הדשבורד, Supabase ו-Vercel עונים, ושולח את התוצאות ל-health_save().
-- הפונקציה מוסיפה את הבדיקות שב-Supabase: 15 הסניפים התעדכנו היום, הסל האוטומטי והמבצעים, הסוכנים,
-- הערכת העלות של OpenAI החודש, ונפח ה-DB. שומרת שורה ב-health_runs, והתוצאה בדוח הבוקר ובחדר הבקרה.
-- רק בודקת ומתריעה. הדפדפן לא רואה כלום מזה.

-- ---------- הסוכן החדש ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall', 'review', 'privacy', 'ux', 'match_check', 'health'));

-- ---------- טבלאות ----------
create table if not exists public.health_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  problems integer not null default 0,
  warnings integer not null default 0,
  -- [{ group, name, status: ok|warn|fail, text }]
  checks jsonb not null default '[]'::jsonb,
  openai_usd numeric,
  openai_images integer,
  db_mb numeric
);

-- כל תמונה שנוצרה ב-OpenAI (הגרפיקאי: img_attempts עלה), להערכת העלות החודשית
create table if not exists public.openai_image_log (
  id bigint generated always as identity primary key,
  barcode text,
  created_at timestamptz not null default now()
);
-- המחיר לתמונה, בדולרים, לפי הטוקנים ש-OpenAI מחזירה (gpt-image-2, 1024x1024, עם תמונת ייחוס): 30 דולר למיליון טוקנים של פלט, 8 לקלט.
-- איכות נמוכה (מ-17.12.2026): 196 פלט ובערך 1,080 קלט, 0.015. בינונית (לפני כן): 1,756 פלט, 0.061.
-- שינוי איכות ב-n8n/graphic-ai: מעדכנים כאן את ברירת המחדל. השורות הקיימות נשארות במחיר שלהן.
alter table public.openai_image_log add column if not exists usd numeric not null default 0.061;
alter table public.openai_image_log alter column usd set default 0.061;
create index if not exists openai_image_log_created_idx on public.openai_image_log (created_at);

alter table public.health_runs enable row level security;
alter table public.openai_image_log enable row level security;
revoke all on public.health_runs from anon, authenticated;
revoke all on public.openai_image_log from anon, authenticated;

create or replace function public.openai_image_log_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.img_attempts, 0) > coalesce(old.img_attempts, 0) then
    insert into public.openai_image_log (barcode) values (new.barcode);
  end if;
  return null;
end;
$$;

revoke execute on function public.openai_image_log_trigger() from public, anon, authenticated;

drop trigger if exists catalog_suggestions_openai_log on public.catalog_suggestions;
create trigger catalog_suggestions_openai_log
  after update of img_attempts on public.catalog_suggestions
  for each row execute function public.openai_image_log_trigger();

-- ---------- health_save ----------
-- p = { http: [{ name, url, ok, status, ms, error }], chains: [{ chain_id, name }] }
-- מחזירה { run_id, problems, warnings, checks }
create or replace function public.health_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- הגבולות: תקרה חודשית ל-OpenAI (המחיר לתמונה: openai_image_log.usd), נפח ה-DB בתוכנית החינמית
  c_openai_cap constant numeric := 50;
  c_db_mb constant numeric := 500;
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_month timestamptz := (date_trunc('month', now() at time zone 'Asia/Jerusalem')) at time zone 'Asia/Jerusalem';
  v_checks jsonb := '[]'::jsonb;
  x jsonb;
  r record;
  v_n integer;
  v_usd numeric;
  v_images integer;
  v_db numeric;
  v_run bigint;
  v_fail integer;
  v_warn integer;
begin
  -- 1. אתרים ושירותים (n8n בדק). רשימה ריקה: צומת הבדיקה נכשל, וזו בעיה ולא "הכל תקין"
  if jsonb_array_length(coalesce(p -> 'http', '[]'::jsonb)) = 0 then
    v_checks := v_checks || jsonb_build_object('group', 'שירותים', 'name', 'n8n', 'status', 'fail', 'text', 'השירותים לא נבדקו: הצומת ב-n8n לא החזיר תוצאות');
  end if;
  for x in select * from jsonb_array_elements(coalesce(p -> 'http', '[]'::jsonb)) loop
    v_checks := v_checks || jsonb_build_object('group', 'שירותים', 'name', left(x ->> 'name', 60),
      'status', case when (x ->> 'ok')::boolean then 'ok' else 'fail' end,
      'text', case when (x ->> 'ok')::boolean then 'עונה (' || coalesce(x ->> 'ms', '?') || ' מ"ש)'
        else 'לא עונה: ' || left(coalesce(nullif(x ->> 'error', ''), 'סטטוס ' || coalesce(x ->> 'status', '?')), 150) end);
  end loop;

  -- 2. סניפים: ריצה מוצלחת היום. רשימה ריקה: בעיה
  if jsonb_array_length(coalesce(p -> 'chains', '[]'::jsonb)) = 0 then
    v_checks := v_checks || jsonb_build_object('group', 'סניפים', 'name', 'רשימת הסניפים', 'status', 'fail', 'text', 'רשימת הסניפים ריקה, ולכן הסניפים והמבצעים לא נבדקו');
  end if;
  for r in
    select c ->> 'chain_id' as chain_id, coalesce(c ->> 'name', c ->> 'chain_id') as name,
      (select max(b.run_at) from public.branch_runs b where b.chain_id = c ->> 'chain_id' and b.ok) as last_ok,
      (select b.error from public.branch_runs b where b.chain_id = c ->> 'chain_id' and not b.ok
         and (b.run_at at time zone 'Asia/Jerusalem')::date = v_today order by b.run_at desc limit 1) as err
    from jsonb_array_elements(coalesce(p -> 'chains', '[]'::jsonb)) c
  loop
    if r.last_ok is null or (r.last_ok at time zone 'Asia/Jerusalem')::date < v_today then
      v_checks := v_checks || jsonb_build_object('group', 'סניפים', 'name', r.name, 'status', 'fail',
        'text', 'לא התעדכן היום. עדכון אחרון: ' || coalesce(to_char(r.last_ok at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI'), 'אף פעם')
          || coalesce('. שגיאה: ' || left(r.err, 150), ''));
    end if;
  end loop;
  select count(*) into v_n from jsonb_array_elements(v_checks) c where c ->> 'group' = 'סניפים';
  v_checks := v_checks || jsonb_build_object('group', 'סניפים', 'name', 'מחירים', 'status', case when v_n = 0 and jsonb_array_length(coalesce(p -> 'chains', '[]'::jsonb)) > 0 then 'ok' else 'fail' end,
    'text', (jsonb_array_length(coalesce(p -> 'chains', '[]'::jsonb)) - v_n) || ' מתוך ' || jsonb_array_length(coalesce(p -> 'chains', '[]'::jsonb)) || ' סניפים התעדכנו היום');

  -- 3. מבצעים והסל האוטומטי
  select count(distinct pr.chain_id) into v_n from public.promo_runs pr where pr.run_day = v_today and pr.ok;
  v_checks := v_checks || jsonb_build_object('group', 'סניפים', 'name', 'מבצעים',
    'status', case when v_n >= jsonb_array_length(coalesce(p -> 'chains', '[]'::jsonb)) and v_n > 0 then 'ok' else 'fail' end,
    'text', v_n || ' סניפים עם עדכון מבצעים היום');
  select count(*) into v_n from public.auto_basket a where (a.built_at at time zone 'Asia/Jerusalem')::date = v_today;
  v_checks := v_checks || jsonb_build_object('group', 'סניפים', 'name', 'הסל האוטומטי',
    'status', case when v_n > 0 then 'ok' else 'fail' end,
    'text', case when v_n > 0 then 'נבנה היום' else 'לא נבנה היום. נבנה לאחרונה: '
      || coalesce((select to_char(max(a.built_at) at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI') from public.auto_basket a), 'אף פעם') end);

  -- 4. סוכנים: נכשל, או "עובד" יותר משעתיים. הסוכנים היומיים שרצים לפני הבדיקה הזו צריכים עדכון היום
  -- (הגרפיקאי רץ אחרי נתוני הדוח, ולכן לא ברשימה)
  for r in select s.* from public.agent_status s order by s.agent loop
    if r.state = 'failed' then
      v_checks := v_checks || jsonb_build_object('group', 'סוכנים', 'name', r.agent, 'status', 'fail',
        'text', 'נכשל: ' || coalesce(left(r.message, 150), 'בלי הודעה'));
    elsif r.state = 'working' and r.updated_at < now() - interval '2 hours' then
      v_checks := v_checks || jsonb_build_object('group', 'סוכנים', 'name', r.agent, 'status', 'fail',
        'text', 'תקוע ב"עובד" מאז ' || to_char(r.updated_at at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI'));
    elsif r.agent in ('community', 'product_match', 'catalog', 'recalls', 'match_check', 'promos', 'privacy')
      and (r.updated_at at time zone 'Asia/Jerusalem')::date < v_today then
      v_checks := v_checks || jsonb_build_object('group', 'סוכנים', 'name', r.agent, 'status', 'fail',
        'text', 'לא רץ היום. ריצה אחרונה: ' || to_char(r.updated_at at time zone 'Asia/Jerusalem', 'DD.MM HH24:MI'));
    end if;
  end loop;
  -- סוכן ההתאמה: הכשל נשמר ב-summary.failed. רק הריצה האחרונה, ורק אם הסטטוס עוד לא דיווח על הכשל למעלה
  for r in select m.run_day, m.summary ->> 'failed' as failed from public.product_match_runs m
           where m.run_day >= v_today - 1 and m.run_day = (select max(l.run_day) from public.product_match_runs l)
             and coalesce(m.summary ->> 'failed', '') not in ('', 'false')
             and not exists (select 1 from public.agent_status s where s.agent = 'product_match' and s.state = 'failed') loop
    v_checks := v_checks || jsonb_build_object('group', 'סוכנים', 'name', 'product_match', 'status', 'fail',
      'text', 'הריצה של ' || to_char(r.run_day, 'DD.MM') || ' נכשלה: ' || left(r.failed, 150));
  end loop;
  select count(*) into v_n from jsonb_array_elements(v_checks) c where c ->> 'group' = 'סוכנים';
  if v_n = 0 then
    v_checks := v_checks || jsonb_build_object('group', 'סוכנים', 'name', 'כל הסוכנים', 'status', 'ok', 'text', 'כולם רצו כמתוכנן');
  end if;

  -- 5. OpenAI: הערכה לפי סכום המחירים (usd) של התמונות החודש
  select count(*), round(coalesce(sum(l.usd), 0), 2) into v_images, v_usd from public.openai_image_log l where l.created_at >= v_month;
  v_checks := v_checks || jsonb_build_object('group', 'עלויות', 'name', 'OpenAI',
    'status', case when v_usd >= c_openai_cap then 'fail' when v_usd >= c_openai_cap * 0.8 then 'warn' else 'ok' end,
    'text', 'הערכה: ' || v_images || ' תמונות החודש, בערך $' || v_usd || ' מתוך תקרה של $' || c_openai_cap
      || ' (נספר מ-14.12.2026)');

  -- 6. נפח ה-DB
  v_db := round(pg_catalog.pg_database_size(current_database()) / 1048576.0, 1);
  v_checks := v_checks || jsonb_build_object('group', 'עלויות', 'name', 'נפח Supabase',
    'status', case when v_db >= c_db_mb * 0.9 then 'fail' when v_db >= c_db_mb * 0.7 then 'warn' else 'ok' end,
    'text', v_db || 'MB מתוך ' || c_db_mb || 'MB בתוכנית החינמית');

  select count(*) filter (where c ->> 'status' = 'fail'), count(*) filter (where c ->> 'status' = 'warn')
    into v_fail, v_warn from jsonb_array_elements(v_checks) c;

  insert into public.health_runs (problems, warnings, checks, openai_usd, openai_images, db_mb)
    values (v_fail, v_warn, v_checks, v_usd, v_images, v_db)
    returning id into v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('health', 'info', case when v_fail = 0 then 'הכל תקין' else v_fail || ' בעיות' end, 'health_runs', v_run);

  return jsonb_build_object('run_id', v_run, 'problems', v_fail, 'warnings', v_warn);
end;
$$;

revoke execute on function public.health_save(jsonb) from public, anon, authenticated;
grant execute on function public.health_save(jsonb) to service_role;
