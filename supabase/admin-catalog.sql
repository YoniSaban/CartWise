-- מיילסטון 24: דשבורד הניהול. ממתינים להוספה (תמונות), סלים אוטומטיים, משתמשים וחיסכון
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי admin.sql ו-admin-status.sql. אפשר להריץ שוב בלי נזק.
--
-- כל פונקציית admin_* בודקת בשורה הראשונה שהמחובר מנהל (is_admin()), ונכשלת אם לא.
-- admin_auto_baskets() עבר ל-admin-settings.sql (מיילסטון 26): המינימום של סל אוטומטי נקרא מ-setting().

-- ---------- הדלי של התמונות ----------
-- פרטי. רק JPG, עד 2MB (גם השרת בודק, לא רק הדפדפן). שם הקובץ: <ברקוד>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('catalog-images', 'catalog-images', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];

-- המדיניות של Storage רצה בהרשאות של המחובר, והוא לא יכול לקרוא ל-is_admin() (פנימית).
-- לכן פונקציה קטנה שמחזירה רק "האם אני מנהל", בלי שום מידע אחר.
create or replace function public.catalog_images_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_admin();
$$;

revoke execute on function public.catalog_images_admin() from public, anon;
grant execute on function public.catalog_images_admin() to authenticated;

-- רק מנהל קורא, מעלה, מחליף ומוחק. אנונימי ותורם רגיל: אין גישה. המפתח הסודי (Claude) עוקף את המדיניות.
drop policy if exists "catalog_images_admin_select" on storage.objects;
create policy "catalog_images_admin_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_images_admin());

drop policy if exists "catalog_images_admin_insert" on storage.objects;
create policy "catalog_images_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'catalog-images' and public.catalog_images_admin());

drop policy if exists "catalog_images_admin_update" on storage.objects;
create policy "catalog_images_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_images_admin())
  with check (bucket_id = 'catalog-images' and public.catalog_images_admin());

drop policy if exists "catalog_images_admin_delete" on storage.objects;
create policy "catalog_images_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_images_admin());

-- ---------- admin_to_add: הצעות שאושרו ועוד לא נוספו ----------
-- לכל מוצר: האם כבר יש תמונה בדלי. יש ← "מוכן", אין ← "מחכה לתמונה".
create or replace function public.admin_to_add()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select jsonb_agg(x.item order by x.decided_at nulls last, x.id) into v_items
  from (
    select s.id, s.decided_at, jsonb_build_object(
      'id', s.id, 'barcode', s.barcode, 'name', s.name, 'size', s.size,
      'manufacturer', s.manufacturer, 'category', s.category, 'decided_at', s.decided_at,
      'image_at', o.updated_at,
      'ref_image_url', s.ref_image_url, 'ref_source', s.ref_source,
      'has_image', o.id is not null) as item
    from public.catalog_suggestions s
    left join storage.objects o
      on o.bucket_id = 'catalog-images' and o.name = s.barcode || '.jpg'
    where s.status = 'approved'
    order by s.decided_at nulls last, s.id
    limit 100
  ) x;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb));
end;
$$;

revoke execute on function public.admin_to_add() from public, anon;
grant execute on function public.admin_to_add() to authenticated;

-- ---------- admin_auto_baskets: עבר ל-admin-settings.sql (מיילסטון 26, קורא ספים מ-setting()) ----------

-- ---------- admin_usage: משתמשים וחיסכון ----------
-- רק מספרים מצטברים. בלי שם, מייל או מזהה של משתמש.
-- שבוע מתחיל ביום ראשון, לפי שעון ישראל. 12 השבועות האחרונים, כולל הנוכחי.
create or replace function public.admin_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_week date;
  v_weeks jsonb;
  v_popular jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  -- יום ראשון של השבוע הנוכחי
  v_week := date_trunc('week', v_today + 1)::date - 1;

  select jsonb_agg(jsonb_build_object('week', w.start, 'amount', coalesce(s.amount, 0), 'count', coalesce(s.cnt, 0)) order by w.start)
    into v_weeks
  from (select (v_week - 7 * g)::date as start from generate_series(0, 11) g) w
  left join (
    select (date_trunc('week', (created_at at time zone 'Asia/Jerusalem')::date + 1)::date - 1) as start,
           sum(amount) as amount, count(*) as cnt
    from public.savings
    where created_at >= ((v_week - 77)::timestamp at time zone 'Asia/Jerusalem')
    group by 1
  ) s on s.start = w.start;

  -- 20 הפופולריים בכל עיר ב-7 הימים האחרונים, כמו popular_products()
  select jsonb_agg(jsonb_build_object('city', c.city, 'items', coalesce((
      select jsonb_agg(jsonb_build_object('barcode', t.barcode, 'adds', t.adds) order by t.adds desc, t.last_at desc)
      from (
        select a.barcode, count(*)::int as adds, max(a.created_at) as last_at
        from public.basket_adds a
        where a.city = c.city and a.created_at > now() - interval '7 days'
        group by a.barcode
        order by count(*) desc, max(a.created_at) desc
        limit 20
      ) t), '[]'::jsonb)) order by c.city)
    into v_popular
  from (select distinct city from public.auto_basket_branches) c;

  return jsonb_build_object(
    'savings_total', (select coalesce(sum(amount), 0) from public.savings),
    'savings_count', (select count(*) from public.savings),
    'weeks', coalesce(v_weeks, '[]'::jsonb),
    'users_total', (select count(*) from public.profiles),
    'users_new_week', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'reports_week', (select count(*) from public.price_reports where created_at > now() - interval '7 days'),
    'requests_week', (select count(*) from public.product_requests where created_at > now() - interval '7 days'),
    'votes_week', (select count(*) from public.request_votes where created_at > now() - interval '7 days'),
    'popular', coalesce(v_popular, '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.admin_usage() from public, anon;
grant execute on function public.admin_usage() to authenticated;
