-- "לא בטוח" בהתאמות (19.12.2026): ההתאמה יורדת מהרשימה לשבוע בלי להידחות, וחוזרת לבד.
-- חוזרת מוקדם יותר אם באחת הרשתות הופיע שם או יצרן חדש לאותו קוד (נבדק בכל ריצה של סוכן ההתאמות).
-- הסטטוס נשאר pending, ולכן לא מוצג מחיר באתר, והזוג לא הולך לאיבוד.
-- מריצים ב-SQL Editor אחרי admin.sql, admin-status.sql, admin-settings.sql, product-match.sql ו-morning-report.sql, ושוב אחרי כל הרצה חוזרת שלהם.
-- בטבלת הסיכום לפי סניף בדוח הבוקר (product_match_candidates) התאמה שבצד עדיין נספרת כממתינה, בכוונה: אחרת היא הייתה נספרת שם כ"בלי מועמד".
-- אפשר להריץ שוב בלי נזק: הקובץ מוסיף תנאי לפונקציות החיות, ולא דורס אותן.

alter table public.product_matches
  add column if not exists snoozed_until timestamptz,
  add column if not exists snooze_info text[];
comment on column public.product_matches.snoozed_until is 'עד מתי ההתאמה בצד ("לא בטוח"). null או עבר: מוצגת כרגיל';
comment on column public.product_matches.snooze_info is 'השמות והיצרנים של הקוד בכל הרשתות ברגע שהונחה בצד. משהו חדש מחזיר אותה';

-- ---------- מה ידוע על הקוד בכל הרשתות ----------
create or replace function public._match_info(p_code text)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.v), '{}'::text[])
  from public.chain_items c
  cross join lateral (values ('n:' || public.pm_norm(c.item_name)), ('m:' || public.pm_norm(c.manufacturer))) x(v)
  where c.item_code = p_code and x.v not in ('n:', 'm:', 'm:לא ידוע');
$$;
revoke all on function public._match_info(text) from public, anon, authenticated;

-- ---------- הדשבורד: להניח בצד, או להחזיר ----------
-- p_days = 7: בצד לשבוע. p_days = 0: להחזיר עכשיו (p_id = null: את כולן).
create or replace function public.admin_match_snooze(p_id bigint, p_days integer default 7)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_code text;
  v_until timestamptz;
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_days is null or p_days < 0 or p_days > 30 or (p_id is null and p_days <> 0) then
    raise exception 'bad days';
  end if;

  if p_id is null then
    update public.product_matches set snoozed_until = null, snooze_info = null
      where status = 'pending' and snoozed_until > now();
    get diagnostics v_count = row_count;
    return jsonb_build_object('returned', v_count);
  end if;

  select status, item_code into v_status, v_code from public.product_matches where id = p_id for update;
  if v_status is distinct from 'pending' then
    raise exception 'already_handled';
  end if;
  if p_days > 0 then
    v_until := now() + make_interval(days => p_days);
  end if;
  update public.product_matches
    set snoozed_until = v_until,
        snooze_info = case when v_until is null then null else public._match_info(v_code) end
    where id = p_id;
  return jsonb_build_object('snoozed_until', v_until);
end;
$$;
revoke all on function public.admin_match_snooze(bigint, integer) from public, anon;
grant execute on function public.admin_match_snooze(bigint, integer) to authenticated;

-- ---------- סוכן ההתאמות: מידע חדש מחזיר התאמה לפני הזמן ----------
create or replace function public.match_snooze_wake()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.product_matches
    set snoozed_until = null, snooze_info = null
    where status = 'pending' and snoozed_until > now()
      and not (public._match_info(item_code) <@ coalesce(snooze_info, '{}'::text[]));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.match_snooze_wake() from public, anon, authenticated;
grant execute on function public.match_snooze_wake() to service_role;

-- ---------- הפונקציות הקיימות: לא סופרות ולא מציגות מה שבצד ----------
do $patch$
declare
  r record;
  d text;
begin
  for r in select * from (values
    ('public._admin_pending()',
     $a$(select count(*) from public.product_matches where status = 'pending') as matches$a$,
     $b$(select count(*) from public.product_matches where status = 'pending' and (snoozed_until is null or snoozed_until <= now())) as matches$b$),
    ('public.admin_home(text[])',
     $a$from public.product_matches m where m.status = 'pending'$a$,
     $b$from public.product_matches m where m.status = 'pending' and (m.snoozed_until is null or m.snoozed_until <= now())$b$),
    ('public.admin_queue(text)',
     $a$      from public.product_matches m
      where m.status = 'pending'
      order by m.created_at
      limit 100
    ) x;
$a$,
     $b$      from public.product_matches m
      where m.status = 'pending' and (m.snoozed_until is null or m.snoozed_until <= now())
      order by m.created_at
      limit 100
    ) x;
    -- "לא בטוח": כמה בצד, ומתי תחזור האחרונה
    select jsonb_build_object('snoozed', count(*), 'snoozed_until', max(m.snoozed_until)) into v_extra
    from public.product_matches m where m.status = 'pending' and m.snoozed_until > now();
$b$),
    ('public.agent_morning_report()',
     $a$      from public.agent_events e
      where e.handled_at is null
$a$,
     $b$      from public.agent_events e
      where e.handled_at is null
        and not (e.ref_table = 'product_matches' and exists (
          select 1 from public.product_matches s where s.id = e.ref_id and s.status = 'pending' and s.snoozed_until > now()))
$b$),
    ('public.product_match_save(jsonb)',
     $a$
begin
  for x in select$a$,
     $b$
begin
  perform public.match_snooze_wake();
  for x in select$b$)
  ) v(fn, old_text, new_text)
  loop
    d := replace(pg_get_functiondef(r.fn::regprocedure), E'\r\n', E'\n');
    r.old_text := replace(r.old_text, E'\r\n', E'\n');
    r.new_text := replace(r.new_text, E'\r\n', E'\n');
    if position(r.new_text in d) > 0 then
      continue; -- כבר הורץ
    end if;
    if (length(d) - length(replace(d, r.old_text, ''))) <> length(r.old_text) then
      raise exception 'match-snooze: הקטע להחלפה לא נמצא בדיוק פעם אחת ב-%', r.fn;
    end if;
    execute replace(d, r.old_text, r.new_text);
  end loop;
end;
$patch$;
