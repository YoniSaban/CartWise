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

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.
