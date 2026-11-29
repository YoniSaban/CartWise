-- מיילסטון 21: דשבורד הניהול, בסיס ההרשאות
-- מריצים פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
--
-- רק מייל שרשום בטבלה admins הוא מנהל. כל פונקציית admin_* בודקת את זה בשורה הראשונה
-- (is_admin()), ונכשלת אם לא. הדפדפן לא רואה את הטבלה בכלל.
-- המייל של המנהל לא נכנס לריפו: ממלאים אותו בשורה שבסוף הקובץ, ב-SQL Editor בלבד.

-- ---------- המנהלים ----------
create table if not exists public.admins (
  email text primary key check (email = lower(email) and char_length(email) <= 254),
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;
-- בלי מדיניות בכלל: סגורה לגמרי ל-anon ול-authenticated
revoke all on public.admins from anon, authenticated;

-- ---------- האם המחובר מנהל ----------
-- המייל נלקח מ-auth.users לפי המשתמש שבטוקן, ורק אם המייל אומת (בכניסה עם Google הוא תמיד מאומת).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.admins a on a.email = lower(u.email)
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
  );
$$;

-- פנימית: רק פונקציות admin_* (security definer) קוראות לה
revoke execute on function public.is_admin() from public, anon, authenticated;

-- ---------- admin_me(): כניסה לדשבורד ----------
-- מנהל: מחזירה { email }. כל מחובר אחר: שגיאה not_admin. בלי טוקן: אין הרשאה בכלל.
create or replace function public.admin_me()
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
  return jsonb_build_object(
    'email', (select lower(u.email) from auth.users u where u.id = auth.uid())
  );
end;
$$;

revoke execute on function public.admin_me() from public, anon;
grant execute on function public.admin_me() to authenticated;

-- ---------- המייל של המנהל ----------
-- מחליפים את הכתובת במייל של חשבון Google שלך, מסירים את שני המקפים בתחילת השורה, ומריצים.
-- insert into public.admins (email) values (lower('your-email@example.com')) on conflict do nothing;
