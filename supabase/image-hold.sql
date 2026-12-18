-- "השאר לטיפול בהמשך": תמונה שיוני דחה אבל לא רוצה שתיווצר מחדש אוטומטית ולא שתעלה לאתר (18.12.2026).
-- img_status = 'hold'. הגרפיקאי מדלג עליה, add-approved.py לא מוסיף אותה, והיא נשארת בדשבורד עם הערה.
-- אחר כך אפשר לאשר אותה, ליצור מחדש, להעלות תמונה ידנית או להחזיר להמתנה לאישור ("undo").
-- אפשר להריץ שוב בלי נזק.
alter table public.catalog_suggestions drop constraint if exists catalog_suggestions_img_status_check;
alter table public.catalog_suggestions add constraint catalog_suggestions_img_status_check
  check (img_status is null or img_status in ('pending', 'approved', 'regen', 'hold'));
comment on column public.catalog_suggestions.img_status is 'pending = מחכה לאישור יוני, approved = אושרה, regen = יוני ביקש ליצור מחדש, hold = יוני השאיר לטיפול בהמשך (img_note = למה)';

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
  if p_decision not in ('approve', 'regen', 'upload', 'undo', 'hold') then
    raise exception 'bad_decision' using errcode = '22023';
  end if;
  if p_decision = 'undo' then
    update public.catalog_suggestions s set img_status = 'pending', img_note = null, img_source = nullif(s.img_source, 'upload')
    where s.id = p_id and s.status = 'approved' and s.img_status in ('approved', 'regen', 'hold');
    if not found then
      raise exception 'stale' using errcode = 'P0001';
    end if;
    return;
  end if;
  update public.catalog_suggestions s set
    img_status = case p_decision when 'regen' then 'regen' when 'hold' then 'hold' else 'approved' end,
    img_source = case p_decision when 'upload' then 'upload' when 'hold' then s.img_source else coalesce(s.img_source, 'upload') end,
    img_note = case when p_decision in ('regen', 'hold') then nullif(left(btrim(coalesce(p_note, '')), 300), '') else null end,
    img_attempts = case when p_decision = 'regen' then 0 else s.img_attempts end
  where s.id = p_id and s.status = 'approved';
end;
$$;
revoke execute on function public.admin_image_decide(bigint, text, text) from public, anon;
grant execute on function public.admin_image_decide(bigint, text, text) to authenticated;

-- הגרפיקאי מדלג על תמונה ב-hold גם אם יש לה סיבה אחרת להיבחר
do $$ begin
  if position('<> ''hold''' in pg_get_functiondef('public.graphic_ai_pending()'::regprocedure)) = 0 then
    execute replace(pg_get_functiondef('public.graphic_ai_pending()'::regprocedure), 'img_attempts < 3', 'img_attempts < 3 and coalesce(c.img_status, '''') <> ''hold''');
  end if;
end $$;

-- graphic_ai_saved: ריצה של הגרפיקאי שהסתיימה אחרי ההחלטה לא דורסת hold
do $$ begin
  if position('distinct from ''hold''' in pg_get_functiondef('public.graphic_ai_saved(jsonb)'::regprocedure)) = 0 then
    execute replace(pg_get_functiondef('public.graphic_ai_saved(jsonb)'::regprocedure), 'is not true', 'is not true and s.img_status is distinct from ''hold''');
  end if;
end $$;
