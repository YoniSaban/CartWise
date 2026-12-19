-- תת-קטגוריה להצעת קטלוג (19.12.2026). להריץ פעם אחת ב-SQL Editor. אפשר להריץ שוב בלי נזק.
-- ריק = אוטומטי: האתר משייך לפי שם המוצר (js/subcats.js). ערך = בחירה ידנית בדשבורד, שעוברת ל-products.json ב-add-approved.py.
begin;

alter table public.catalog_suggestions add column if not exists subcategory text;

-- בחירה ידנית. למנהלים בלבד, כמו admin_suggestion_category. null = חזרה לאוטומטי
create or replace function public.admin_suggestion_subcategory(p_id bigint, p_subcategory text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c text := nullif(btrim(regexp_replace(coalesce(p_subcategory, ''), '\s+', ' ', 'g')), '');
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if c is not null and (char_length(c) > 40 or c ~ '[<>"\\]') then
    raise exception 'bad_subcategory' using errcode = '22023';
  end if;
  update public.catalog_suggestions s set subcategory = c
  where s.id = p_id and s.status in ('pending', 'approved');
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.admin_suggestion_subcategory(bigint, text) from public, anon;
grant execute on function public.admin_suggestion_subcategory(bigint, text) to authenticated;

-- שינוי קטגוריה מחזיר את תת-הקטגוריה לאוטומטי (אותה פונקציה כמו ב-catalog-category.sql)
create or replace function public.admin_suggestion_category(p_id bigint, p_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c text := nullif(btrim(regexp_replace(coalesce(p_category, ''), '\s+', ' ', 'g')), '');
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if c is not null and (char_length(c) > 30 or c ~ '[<>"\\]') then
    raise exception 'bad_category' using errcode = '22023';
  end if;
  update public.catalog_suggestions s set category = c,
    subcategory = case when s.category is distinct from c then null else s.subcategory end
  where s.id = p_id and s.status in ('pending', 'approved');
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.admin_suggestion_category(bigint, text) from public, anon;
grant execute on function public.admin_suggestion_category(bigint, text) to authenticated;

-- שתי פונקציות הקריאה מחזירות גם subcategory. משנים את הגרסה שרצה בפועל, במקום אחד בלבד.
-- אם פונקציה לא נראית כמו שציפינו, הכול נעצר ושום דבר לא משתנה.
do $patch$
declare
  v_fn text;
  v_def text;
  v_old constant text := '''category'', s.category,';
  v_new constant text := '''category'', s.category, ''subcategory'', s.subcategory,';
begin
  foreach v_fn in array array['admin_queue(text)', 'admin_to_add()'] loop
    v_def := pg_get_functiondef(('public.' || v_fn)::regprocedure);
    if position(v_new in v_def) = 0 then
      if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
        raise exception 'הקטגוריה לא נמצאה ב-%', v_fn;
      end if;
      execute replace(v_def, v_old, v_new);
    end if;
  end loop;
end;
$patch$;

commit;
