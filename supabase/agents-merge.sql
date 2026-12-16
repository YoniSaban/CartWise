-- איחוד הסוכנים (16.12.2026, spec/plans/agents-merge.md): חלוקת התחומים בין סבתא לגרשון.
-- סבתא בודקת רק נגישות. 31 הממצאים הפתוחים שלה שהם לא נגישות עוברים לגרשון, עם הדרגה והתאריך המקוריים.
-- אצל סבתא הם נסגרים (ignored) ולא נמחקים. ב-design_ref אצל גרשון כתוב המזהה המקורי, כדי שאפשר יהיה להחזיר.
-- הפונקציות שהשתנו באותו יום נמצאות בקבצים שלהן: product-match.sql, security.sql, health.sql,
-- admin-status.sql (ux_open), admin-settings.sql (ux_high).
-- הרצה פעם אחת. הרצה חוזרת לא עושה כלום: הממצאים כבר לא פתוחים אצל סבתא.
do $$
declare
  v_ids constant bigint[] := array[72, 112, 146, 147, 148, 149, 150, 151, 153, 154, 155, 156, 157, 158, 159, 160,
    161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175];
  v_run bigint;
  v_new bigint;
  v_n integer := 0;
  r record;
begin
  if not exists (select 1 from public.quality_findings q where q.id = any (v_ids) and q.status = 'open') then
    return;
  end if;

  insert into public.ux_runs (summary) values ('ממצאים שעברו מסבתא, שבודקת מעכשיו רק נגישות') returning id into v_run;

  for r in select * from public.quality_findings q where q.id = any (v_ids) and q.status = 'open' order by q.id loop
    insert into public.ux_findings (run_id, kind, severity, screen, text, design_ref, created_at)
      values (v_run, 'issue', r.severity, r.screen, r.text, 'עבר מסבתא, ממצא ' || r.id, r.created_at)
      returning id into v_new;
    -- האירוע הפתוח של סבתא עובר כמו שהוא, עם reported_at המקורי: מה שעוד לא דווח במייל יופיע כחדש.
    -- ממצא קל שכבר דווח נסגר בדוח, ולכן אין לו אירוע פתוח להעתיק. העדכון שאחרי סוגר את האירוע של סבתא (הטריגר).
    insert into public.agent_events (agent, kind, title, ref_table, ref_id, created_at, reported_at)
      select 'ux', e.kind, e.title, 'ux_findings', v_new, e.created_at, e.reported_at
      from public.agent_events e
      where e.ref_table = 'quality_findings' and e.ref_id = r.id and e.handled_at is null;
    update public.quality_findings set status = 'ignored' where id = r.id;
    v_n := v_n + 1;
  end loop;

  update public.ux_runs set issues = v_n where id = v_run;
end;
$$;
