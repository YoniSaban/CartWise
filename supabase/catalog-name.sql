-- תיקון שם של הצעת קטלוג בשלב אישור התמונות (18.12.2026).
-- השם נשמר בהצעה, ובהוספה לאתר (add-approved.py) משתמשים בו כמו שהוא. לא נוגע בתמונה.
-- רק הצעות שעוד לא באתר (pending, approved). למנהלים בלבד, כמו admin_suggestion_category.
create or replace function public.admin_suggestion_name(p_id bigint, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if n is null or char_length(n) < 2 or char_length(n) > 100 or n ~ '[<>]' then
    raise exception 'bad_name' using errcode = '22023';
  end if;
  update public.catalog_suggestions s set name = n
  where s.id = p_id and s.status in ('pending', 'approved');
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.admin_suggestion_name(bigint, text) from public, anon;
grant execute on function public.admin_suggestion_name(bigint, text) to authenticated;
