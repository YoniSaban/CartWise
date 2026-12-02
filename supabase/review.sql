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

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.

-- ---------- agent_report_sent: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.
