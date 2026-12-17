-- צופה בדשבורד: גישת קריאה בלבד, משעת התחלה ועד תאריך תפוגה (למרצה, דצמבר 2026)
-- מריצים את כל הקובץ ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
--
-- הצופים בטבלה נפרדת ולא ב-admins: מי שרשום ב-admins הוא מנהל מלא, וכך טעות או הרצה חוזרת של admin.sql
-- לא יכולה להפוך צופה למנהל. is_admin() לא משתנה, ולכן כל פונקציה שמשנה נתונים נשארת חסומה לצופה.
-- רק 14 פונקציות הקריאה עוברות מ-is_admin() ל-can_view(). ההתחלה והתפוגה נבדקות בכל קריאה.
-- הרצה חוזרת של קובץ SQL אחר שמגדיר פונקציית קריאה מחזירה אותה למנהל בלבד: מריצים שוב את הקובץ הזה.
-- המייל של הצופה לא נכנס לריפו: ממלאים אותו רק ב-SQL Editor (ראה סוף הקובץ).

begin;

-- ---------- הצופים ----------
create table if not exists public.dashboard_viewers (
  email text primary key check (email = lower(trim(email)) and char_length(email) <= 254),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- לפני starts_at הצופה חסום. בלי ערך: מתחיל מיד
alter table public.dashboard_viewers add column if not exists starts_at timestamptz not null default now();

alter table public.dashboard_viewers enable row level security;
-- בלי מדיניות בכלל: סגורה לגמרי לדפדפן
revoke all on public.dashboard_viewers from anon, authenticated;
comment on table public.dashboard_viewers is 'צופים בדשבורד, קריאה בלבד מ-starts_at עד expires_at. המנהלים ב-admins';

-- ---------- האם המחובר צופה בתוקף ----------
create or replace function public.is_viewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.dashboard_viewers w on w.email = lower(u.email)
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and w.starts_at <= now()
      and w.expires_at > now()
  );
$$;

-- מנהל או צופה בתוקף. רק לפונקציות קריאה!
create or replace function public.can_view()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin() or public.is_viewer();
$$;

-- פנימיות: רק פונקציות admin_* (security definer) קוראות להן
revoke execute on function public.is_viewer() from public, anon, authenticated;
revoke execute on function public.can_view() from public, anon, authenticated;

-- ---------- admin_me(): גם התפקיד והתפוגה ----------
create or replace function public.admin_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_view() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'email', (select lower(u.email) from auth.users u where u.id = auth.uid()),
    'role', case when public.is_admin() then 'admin' else 'viewer' end,
    'expires_at', case when public.is_admin() then null else (
      select w.expires_at from public.dashboard_viewers w
      join auth.users u on w.email = lower(u.email) where u.id = auth.uid()) end
  );
end;
$$;

revoke execute on function public.admin_me() from public, anon;
grant execute on function public.admin_me() to authenticated;

-- ---------- שאר פונקציות הקריאה: השורה הראשונה בלבד משתנה ----------
-- אם פונקציה לא נראית כמו שציפינו, הכול נעצר ושום דבר לא משתנה.
do $patch$
declare
  v_fn text;
  v_def text;
  v_old constant text := 'if not public.is_admin() then';
  v_new constant text := 'if not public.can_view() then';
begin
  foreach v_fn in array array[
    'admin_agents()', 'admin_auto_baskets()', 'admin_barcode_links()', 'admin_branches(jsonb)', 'admin_categories()',
    'admin_home(text[])', 'admin_log_list()', 'admin_promo_status()', 'admin_queue(text)', 'admin_recalls_active()',
    'admin_settings_get()', 'admin_to_add()', 'admin_usage()'
  ] loop
    v_def := pg_get_functiondef(('public.' || v_fn)::regprocedure);

    if position(v_new in v_def) = 0 then
      if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
        raise exception 'בדיקת המנהל לא נמצאה ב-%', v_fn;
      end if;
      v_def := replace(v_def, v_old, v_new);
    end if;

    -- חדר הבקרה: ממצאי הפרטיות הפתוחים רק למנהל
    if v_fn = 'admin_agents()' and position('f.status = ''open'' and public.is_admin()' in v_def) = 0 then
      if position('from public.security_findings f where f.status = ''open''' in v_def) = 0 then
        raise exception 'ממצאי הפרטיות לא נמצאו ב-%', v_fn;
      end if;
      v_def := replace(v_def, 'from public.security_findings f where f.status = ''open''',
                              'from public.security_findings f where f.status = ''open'' and public.is_admin()');
    end if;

    -- סטטוס המבצעים: העדכון של בקשות ישנות רק כשמנהל קורא, כי הוא כותב לטבלה
    if v_fn = 'admin_promo_status()' and position('if public.is_admin() then perform' in v_def) = 0 then
      if position('perform public._admin_requests_tick();' in v_def) = 0 then
        raise exception 'עדכון הבקשות לא נמצא ב-%', v_fn;
      end if;
      v_def := replace(v_def, 'perform public._admin_requests_tick();',
                              'if public.is_admin() then perform public._admin_requests_tick(); end if;');
    end if;

    execute v_def;
  end loop;

  -- שומר הפרטיות: can_view() מותרת רק בפונקציות הקריאה. בכל פונקציית admin_* אחרת הוא יתריע
  v_def := pg_get_functiondef('public.security_audit()'::regprocedure);
  if position('public.can_view()' in v_def) = 0 then
    if position('r.prosrc not ilike ''%is_admin()%''' in v_def) = 0 then
      raise exception 'הבדיקה לא נמצאה ב-security_audit()';
    end if;
    v_def := replace(v_def, 'r.prosrc not ilike ''%is_admin()%''',
      '(case when r.prosrc ilike ''%public.can_view()%'' then r.proname <> all (array[''admin_me'', ''admin_agents'', ''admin_auto_baskets'', '
      || '''admin_barcode_links'', ''admin_branches'', ''admin_categories'', ''admin_home'', ''admin_log_list'', ''admin_promo_status'', '
      || '''admin_queue'', ''admin_recalls_active'', ''admin_settings_get'', ''admin_to_add'', ''admin_usage'']) '
      || 'else r.prosrc not ilike ''%is_admin()%'' end)');
    execute v_def;
  end if;
end;
$patch$;

-- ---------- תמונות הקטלוג: הצופה רק קורא ----------
-- המדיניות של העלאה, החלפה ומחיקה לא משתנה (catalog_images_admin, מנהל בלבד).
create or replace function public.catalog_images_viewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_viewer();
$$;

revoke execute on function public.catalog_images_viewer() from public, anon;
grant execute on function public.catalog_images_viewer() to authenticated;

drop policy if exists "catalog_images_viewer_select" on storage.objects;
create policy "catalog_images_viewer_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_images_viewer());

insert into public.security_baseline (kind, place, note)
values ('fn_auth', 'catalog_images_viewer()', 'מחזירה רק האם המחובר צופה בדשבורד')
on conflict (kind, place) do nothing;

commit;

-- ---------- הוספת צופה (רק ב-SQL Editor, לא בריפו) ----------
-- מחליפים את הכתובת במייל של חשבון Google של הצופה, מסירים את המקפים ומריצים. הרצה חוזרת מעדכנת את התאריכים.
-- insert into public.dashboard_viewers (email, starts_at, expires_at)
-- values (lower(trim('viewer@example.com')), '2026-12-22 16:00+02', '2026-12-31 23:59:59+02')
-- on conflict (email) do update set starts_at = excluded.starts_at, expires_at = excluded.expires_at;
--
-- סגירת הגישה מיד:
-- delete from public.dashboard_viewers where email = lower('viewer@example.com');
