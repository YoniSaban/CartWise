-- הקשר לכרטיס ההתאמה בדשבורד (18.12.2026).
-- לכל התאמה ממתינה: איך אותו קוד של הרשת נקרא בשאר הרשתות (שם, יצרן, גודל, בכמה רשתות).
-- זה מה שמאפשר להכריע בלי לחפש ידנית: אותו קוד שנקרא "פיסטוק" או "תפוח" ב-12 רשתות הוא לא המוצר שבקטלוג.
-- קריאה בלבד, למנהלים בלבד. admin_queue לא משתנה.
create or replace function public.admin_match_context(p_ids bigint[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if not public.can_view() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select coalesce(jsonb_object_agg(x.id::text, x.ctx), '{}'::jsonb) into v_out
  from (
    select m.id, jsonb_build_object(
      'chains', (select count(distinct c.chain_id) from public.chain_items c where c.item_code = m.item_code),
      'names', coalesce((
        select jsonb_agg(jsonb_build_object('name', g.item_name, 'manufacturer', g.manufacturer, 'size', g.size, 'chains', g.n)
                         order by g.n desc, g.item_name)
        from (
          select c.item_name, max(c.manufacturer) as manufacturer,
                 max(concat_ws(' ', c.quantity, c.unit)) as size, count(distinct c.chain_id) as n
          from public.chain_items c
          where c.item_code = m.item_code
          group by c.item_name
          order by count(distinct c.chain_id) desc, c.item_name
          limit 5
        ) g), '[]'::jsonb)
    ) as ctx
    from public.product_matches m
    where m.id = any(p_ids)
  ) x;

  return v_out;
end;
$$;

revoke all on function public.admin_match_context(bigint[]) from public, anon;
grant execute on function public.admin_match_context(bigint[]) to authenticated;
