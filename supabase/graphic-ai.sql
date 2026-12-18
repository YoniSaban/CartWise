-- מיילסטון 33: תמונות מוצר שנוצרות אוטומטית (API של OpenAI), והשוואה לתמונת הייחוס במסך "להוספה".
-- מריצים ב-SQL Editor אחרי graphic.sql ו-admin-catalog.sql. אפשר להריץ שוב בלי נזק.
--
-- הזרימה: זרימת n8n נפרדת ("הגרפיקאי: תמונות") לוקחת מוצרים שאושרו, יש להם תמונת ייחוס, ואין להם תמונה,
-- (אם אין תמונת ייחוס היא מחפשת אחת), יוצרת תמונה, מעלה אותה לדלי catalog-images (אותו קובץ <ברקוד>.jpg כמו העלאה ידנית), ומשווה לייחוס.
-- התמונה מחכה לאישור של יוני במסך "להוספה": img_status = pending. אישור = approved. "צור מחדש" = regen.
-- מוצר נחשב "מוכן" רק עם תמונה שהועלתה ידנית, או תמונה אוטומטית שיוני אישר.
-- אחרי הקובץ הזה מריצים את image-hold.sql (מצב hold: "השאר לטיפול בהמשך"). בלעדיו ההגדרות כאן מוחקות אותו.

alter table public.catalog_suggestions add column if not exists img_source text;
alter table public.catalog_suggestions add column if not exists img_status text;
alter table public.catalog_suggestions add column if not exists img_score integer;
alter table public.catalog_suggestions add column if not exists img_diffs jsonb;
alter table public.catalog_suggestions add column if not exists img_note text;
alter table public.catalog_suggestions add column if not exists img_attempts integer not null default 0;
alter table public.catalog_suggestions add column if not exists img_generated_at timestamptz;
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_img_source_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_img_source_check
  check (img_source is null or img_source in ('ai', 'upload'));
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_img_status_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_img_status_check
  check (img_status is null or img_status in ('pending', 'approved', 'regen'));
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_img_score_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_img_score_check
  check (img_score is null or img_score between 0 and 100);

comment on column public.catalog_suggestions.img_source is 'ai = נוצרה ב-API, upload = הועלתה ידנית (מיילסטון 33)';
comment on column public.catalog_suggestions.img_status is 'pending = מחכה לאישור יוני, approved = אושרה, regen = יוני ביקש ליצור מחדש';
comment on column public.catalog_suggestions.img_score is 'ציון התאמה לתמונת הייחוס, 0 עד 100, ממודל ראייה. מסנן בלבד, לא תחליף לעין של יוני';
comment on column public.catalog_suggestions.img_diffs is 'רשימת הבדלים שמודל הראייה מצא מול תמונת הייחוס';
comment on column public.catalog_suggestions.img_note is 'הערת יוני ל"צור מחדש", נכנסת לפרומפט בניסיון הבא';

-- ---------- graphic_ai_pending: מה ליצור (n8n בלבד) ----------
-- מוצר שאושר, יש לו תמונת ייחוס או שאפשר לחפש אחת, ואין לו תמונה בדלי (או שיוני ביקש "צור מחדש"). עד 3 ניסיונות, עד 25 בריצה.
create or replace function public.graphic_ai_pending()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'barcode', s.barcode, 'name', s.name, 'size', s.size, 'manufacturer', s.manufacturer,
      'ref_image_url', s.ref_image_url, 'ref_source', s.ref_source, 'note', s.img_note, 'diffs', s.img_diffs, 'attempts', s.img_attempts)
      order by (s.ref_image_url is null), s.decided_at nulls last, s.id), '[]'::jsonb)
  from (
    select * from public.catalog_suggestions c
    where c.status = 'approved'
      -- יש תמונת ייחוס, או שעוד לא חיפשו (הזרימה מחפשת בעצמה: רמי לוי, שופרסל, Open Food Facts), או "לא נמצא" לפני יותר מ-7 ימים
      and (c.ref_image_url is not null or c.ref_checked_at is null
           or (c.ref_source = 'none' and c.ref_checked_at < now() - interval '7 days'))
      and c.img_attempts < 3
      and (c.img_status = 'regen'
           or (coalesce(c.img_source, '') <> 'upload' and not exists (
                 select 1 from storage.objects o where o.bucket_id = 'catalog-images' and o.name = c.barcode || '.jpg')))
    -- מוצרים עם תמונת ייחוס קודם: חיפוש שנכשל שוב ושוב לא חוסם אותם
    order by (c.ref_image_url is null), c.decided_at nulls last, c.id
    limit 30
  ) s;
$$;
revoke execute on function public.graphic_ai_pending() from public, anon, authenticated;
grant execute on function public.graphic_ai_pending() to service_role;

-- ---------- graphic_ai_saved: אחרי יצירה והשוואה (n8n בלבד) ----------
-- p: [{"id": 1, "ok": true, "score": 90, "diffs": ["..."]}, ...]. ok=false: ניסיון נספר, התמונה לא השתנתה.
create or replace function public.graphic_ai_saved(p jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with x as (
    select (e ->> 'id')::bigint as id, coalesce((e ->> 'ok')::boolean, false) as ok,
           case when (e ->> 'score') ~ '^[0-9]{1,3}$' then least((e ->> 'score')::integer, 100) end as score,
           case when jsonb_typeof(e -> 'diffs') = 'array' then e -> 'diffs' end as diffs
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
    where (e ->> 'id') ~ '^[0-9]+$'
  ), u as (
    update public.catalog_suggestions s set
      img_attempts = s.img_attempts + 1,
      img_source = case when x.ok then 'ai' else s.img_source end,
      img_status = case when x.ok then 'pending' when s.img_status = 'regen' then 'regen' else s.img_status end,
      img_score = case when x.ok then x.score else s.img_score end,
      img_diffs = case when x.ok then x.diffs else s.img_diffs end,
      img_generated_at = case when x.ok then now() else s.img_generated_at end,
      img_note = case when x.ok then null else s.img_note end
    from x where s.id = x.id and s.status = 'approved'
      -- תמונה שיוני העלה ואישר בזמן שהריצה פעלה לא נדרסת
      and (s.img_source = 'upload' and s.img_status = 'approved') is not true
    returning 1
  )
  select count(*)::integer from u;
$$;
revoke execute on function public.graphic_ai_saved(jsonb) from public, anon, authenticated;
grant execute on function public.graphic_ai_saved(jsonb) to service_role;

-- ---------- admin_image_decide: ההחלטה של יוני ----------
-- approve = אישור תמונה אוטומטית. regen = ליצור מחדש (עם הערה). upload = הועלתה תמונה ידנית, היא קובעת.
create or replace function public.admin_image_decide(p_id bigint, p_decision text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'regen', 'upload', 'undo') then
    raise exception 'bad_decision' using errcode = '22023';
  end if;
  -- ביטול אישור או "צור מחדש": התמונה חוזרת להמתנה לאישור. מוצר שכבר נוסף לאתר לא משתנה
  if p_decision = 'undo' then
    update public.catalog_suggestions s set img_status = 'pending', img_note = null,
      img_source = nullif(s.img_source, 'upload')
    where s.id = p_id and s.status = 'approved' and s.img_status in ('approved', 'regen');
    if not found then
      raise exception 'stale' using errcode = 'P0001';
    end if;
    return;
  end if;
  update public.catalog_suggestions s set
    img_status = case p_decision when 'regen' then 'regen' else 'approved' end,
    img_source = case p_decision when 'upload' then 'upload' else coalesce(s.img_source, 'upload') end,
    img_note = case when p_decision = 'regen' then nullif(left(btrim(coalesce(p_note, '')), 300), '') else null end,
    img_attempts = case when p_decision = 'regen' then 0 else s.img_attempts end
  where s.id = p_id and s.status = 'approved';
end;
$$;
revoke execute on function public.admin_image_decide(bigint, text, text) from public, anon;
grant execute on function public.admin_image_decide(bigint, text, text) to authenticated;

-- ---------- admin_to_add: עם נתוני התמונה האוטומטית ----------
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
      'img_source', s.img_source, 'img_status', s.img_status, 'img_score', s.img_score,
      'img_diffs', s.img_diffs, 'img_note', s.img_note, 'img_attempts', s.img_attempts,
      'has_image', o.id is not null) as item
    from public.catalog_suggestions s
    left join storage.objects o
      on o.bucket_id = 'catalog-images' and o.name = s.barcode || '.jpg'
    where s.status = 'approved'
    order by s.decided_at nulls last, s.id
    limit 500
  ) x;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb));
end;
$$;
revoke execute on function public.admin_to_add() from public, anon;
grant execute on function public.admin_to_add() to authenticated;
