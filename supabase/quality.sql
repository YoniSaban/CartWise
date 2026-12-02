-- מיילסטון 17: בודקת האיכות (סבתא)
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי catalog.sql. אפשר להריץ שוב בלי נזק.
--
-- אחרי כל דחיפה שמשנה את האתר, Claude מפעיל את סבתא (.claude/agents/cw-quality-grandma.md) על הלינק החי,
-- ושומר את הממצאים דרך quality_save(). הממצאים מופיעים בדוח הבוקר: חמור באדום.
-- יוני מסמן בעורך הטבלאות: בטבלה quality_findings, בעמודה status, כותב fixed או ignored.
-- הדפדפן לא רואה כלום מזה.

-- ---------- הסוכן החדש ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality'));

-- ---------- בדיקות וממצאים ----------
create table if not exists public.quality_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  commit text check (char_length(commit) <= 40),
  findings integer not null default 0,
  summary text check (char_length(summary) <= 500)
);

create table if not exists public.quality_findings (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.quality_runs (id) on delete cascade,
  severity text not null check (severity in ('high', 'medium', 'low')),
  screen text check (char_length(screen) <= 60),
  text text not null check (char_length(text) <= 400),
  status text not null default 'open' check (status in ('open', 'fixed', 'ignored')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

alter table public.quality_runs enable row level security;
alter table public.quality_findings enable row level security;
revoke all on public.quality_runs from anon, authenticated;
revoke all on public.quality_findings from anon, authenticated;

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.quality_findings_before_update()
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

revoke execute on function public.quality_findings_before_update() from public, anon, authenticated;

drop trigger if exists quality_findings_before on public.quality_findings;
create trigger quality_findings_before
  before update on public.quality_findings
  for each row execute function public.quality_findings_before_update();

-- ממצא שטופל (fixed) או שהוחלט להשאיר (ignored): האירוע בדוח נסגר
create or replace function public.quality_findings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'open' and old.status = 'open' then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'quality_findings' and ref_id = new.id and handled_at is null;
  end if;
  return null;
end;
$$;

revoke execute on function public.quality_findings_after_update() from public, anon, authenticated;

drop trigger if exists quality_findings_after on public.quality_findings;
create trigger quality_findings_after
  after update on public.quality_findings
  for each row execute function public.quality_findings_after_update();

-- ---------- שמירת בדיקה (Claude, דרך Supabase) ----------
-- p = { commit, summary, findings: [{ severity: high|medium|low, screen, text }] }
-- ממצא שכבר פתוח (אותו מסך ואותו טקסט) לא נכפל. חמור ובינוני: אירוע action. קל: info.
-- גם בדיקה בלי ממצאים נשמרת, עם אירוע info, כדי שהדוח יגיד שסבתא בדקה.
create or replace function public.quality_save(p jsonb)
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
begin
  insert into public.quality_runs (commit, summary)
    values (left(p ->> 'commit', 40), left(p ->> 'summary', 500))
    returning id into v_run;

  for x in select * from jsonb_array_elements(coalesce(p -> 'findings', '[]'::jsonb)) loop
    if coalesce(x ->> 'severity', '') not in ('high', 'medium', 'low') or coalesce(trim(x ->> 'text'), '') = '' then
      continue;
    end if;
    if exists (select 1 from public.quality_findings f
        where f.status = 'open' and coalesce(f.screen, '') = coalesce(x ->> 'screen', '') and f.text = left(x ->> 'text', 400)) then
      continue;
    end if;
    insert into public.quality_findings (run_id, severity, screen, text)
      values (v_run, x ->> 'severity', left(x ->> 'screen', 60), left(x ->> 'text', 400))
      returning id into v_id;
    v_new := v_new + 1;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('quality', case when x ->> 'severity' = 'low' then 'info' else 'action' end,
        left(coalesce(x ->> 'screen', '') || ': ' || (x ->> 'text'), 300), 'quality_findings', v_id);
  end loop;

  update public.quality_runs set findings = v_new where id = v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('quality', 'info', 'סבתא בדקה את האתר', 'quality_runs', v_run);
  return v_run;
end;
$$;

revoke execute on function public.quality_save(jsonb) from public, anon, authenticated;
grant execute on function public.quality_save(jsonb) to service_role;

-- ---------- agent_morning_report: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.

-- ---------- agent_report_sent: עבר ל-morning-report.sql ----------
-- הגרסה היחידה של הפונקציה נמצאת ב-supabase/morning-report.sql, כדי שהרצה של קובץ ישן לא תדרוס את הגרסה החדשה.
