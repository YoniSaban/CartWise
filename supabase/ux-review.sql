-- גרשון: סוקר ה-UX/UI של האתר הציבורי (13.12.2026)
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי security.sql ולפני morning-report.sql. אפשר להריץ שוב בלי נזק.
--
-- Claude מפעיל את גרשון (.claude/agents/cw-ux-gershon.md) על https://cartwise.co.il, ושומר דרך ux_save().
-- שני סוגי פריטים: issue (בעיה באתר היום) ו-idea (המלצה לשימושיות לקראת עוד מוצרים, רשתות וערים).
-- הפריטים מופיעים בדוח הבוקר בסעיף "גרשון". יוני מסמן בעורך הטבלאות: בטבלה ux_findings, בעמודה status,
-- כותב fixed (תוקן), ignored (נשאר בכוונה) או later (המלצה לאחר כך: יוצאת מהדוח ונשארת בטבלה).
-- הדפדפן לא רואה כלום מזה.

-- ---------- הסוכן ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall', 'review', 'privacy', 'ux', 'match_check'));

-- ---------- ריצות ופריטים ----------
create table if not exists public.ux_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  commit text check (char_length(commit) <= 40),
  issues integer not null default 0,
  ideas integer not null default 0,
  summary text check (char_length(summary) <= 500),
  scale jsonb  -- היקף האתר בזמן הבדיקה: { products, categories, chains, branches, cities }
);

create table if not exists public.ux_findings (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.ux_runs (id) on delete cascade,
  kind text not null default 'issue' check (kind in ('issue', 'idea')),
  severity text not null check (severity in ('high', 'medium', 'low')),
  screen text check (char_length(screen) <= 60),
  text text not null check (char_length(text) <= 400),          -- מה רואים, או מה ההמלצה
  design_ref text check (char_length(design_ref) <= 200),      -- מה כתוב במערכת העיצוב
  fix text check (char_length(fix) <= 300),                    -- מה להציע
  needed_at text check (char_length(needed_at) <= 80),         -- בהמלצה: מאיזה שלב היא נחוצה, למשל "מ-5 ערים"
  status text not null default 'open' check (status in ('open', 'fixed', 'ignored', 'later')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create index if not exists ux_findings_run_idx on public.ux_findings (run_id);

alter table public.ux_runs enable row level security;
alter table public.ux_findings enable row level security;
revoke all on public.ux_runs from anon, authenticated;
revoke all on public.ux_findings from anon, authenticated;

-- יוני כותב בעורך: הסטטוס באותיות קטנות, ומתי הוחלט
create or replace function public.ux_findings_before_update()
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

revoke execute on function public.ux_findings_before_update() from public, anon, authenticated;

drop trigger if exists ux_findings_before on public.ux_findings;
create trigger ux_findings_before
  before update on public.ux_findings
  for each row execute function public.ux_findings_before_update();

-- פריט שסומן (fixed, ignored או later): האירוע בדוח נסגר
create or replace function public.ux_findings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'open' and old.status = 'open' then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'ux_findings' and ref_id = new.id and handled_at is null;
  end if;
  return null;
end;
$$;

revoke execute on function public.ux_findings_after_update() from public, anon, authenticated;

drop trigger if exists ux_findings_after on public.ux_findings;
create trigger ux_findings_after
  after update on public.ux_findings
  for each row execute function public.ux_findings_after_update();

-- ---------- שמירת בדיקה (Claude, דרך Supabase) ----------
-- p = { commit, summary, scale: {...},
--       findings: [{ kind: issue|idea, severity: high|medium|low, screen, text, design_ref, fix, needed_at }] }
-- פריט שכבר פתוח או נדחה לאחר כך (אותו סוג, מסך וטקסט) לא נכפל.
-- חמור ובינוני: אירוע action. קל: info. גם בדיקה בלי פריטים נשמרת, עם אירוע info, כדי שהדוח יגיד שגרשון בדק.
create or replace function public.ux_save(p jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_run bigint;
  v_id bigint;
  v_kind text;
  v_issues integer := 0;
  v_ideas integer := 0;
begin
  insert into public.ux_runs (commit, summary, scale)
    values (left(p ->> 'commit', 40), left(p ->> 'summary', 500),
      case when jsonb_typeof(p -> 'scale') = 'object' then p -> 'scale' end)
    returning id into v_run;

  for x in select * from jsonb_array_elements(coalesce(p -> 'findings', '[]'::jsonb)) loop
    if coalesce(x ->> 'severity', '') not in ('high', 'medium', 'low') or coalesce(trim(x ->> 'text'), '') = '' then
      continue;
    end if;
    v_kind := case when x ->> 'kind' = 'idea' then 'idea' else 'issue' end;
    if exists (select 1 from public.ux_findings f
        where f.status in ('open', 'later') and f.kind = v_kind
          and coalesce(f.screen, '') = coalesce(left(x ->> 'screen', 60), '') and f.text = left(x ->> 'text', 400)) then
      continue;
    end if;
    insert into public.ux_findings (run_id, kind, severity, screen, text, design_ref, fix, needed_at)
      values (v_run, v_kind, x ->> 'severity', left(x ->> 'screen', 60), left(x ->> 'text', 400),
        left(nullif(trim(x ->> 'design_ref'), ''), 200), left(nullif(trim(x ->> 'fix'), ''), 300),
        left(nullif(trim(x ->> 'needed_at'), ''), 80))
      returning id into v_id;
    if v_kind = 'idea' then v_ideas := v_ideas + 1; else v_issues := v_issues + 1; end if;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('ux', case when x ->> 'severity' = 'low' then 'info' else 'action' end,
        left(case when v_kind = 'idea' then 'המלצה · ' else '' end
          || coalesce(x ->> 'screen', '') || ': ' || (x ->> 'text'), 300), 'ux_findings', v_id);
  end loop;

  update public.ux_runs set issues = v_issues, ideas = v_ideas where id = v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('ux', 'info', 'גרשון בדק את האתר', 'ux_runs', v_run);
  return v_run;
end;
$$;

revoke execute on function public.ux_save(jsonb) from public, anon, authenticated;
grant execute on function public.ux_save(jsonb) to service_role;

-- ---------- agent_morning_report ו-agent_report_sent: ב-morning-report.sql ----------
