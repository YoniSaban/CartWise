-- ברקודים כפולים (14.12.2026): כל ההתאמות הפעילות בין מוצר בקטלוג לברקוד אחר שלו ברשת, וביטול קישור.
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי admin.sql ו-product-match.sql. אפשר להריץ שוב בלי נזק.
-- המסך בדשבורד: אישורים ← קטלוג ← ברקודים כפולים (admin/js/barcodes.js).

-- ---------- admin_barcode_links: כל הקישורים הפעילים ----------
-- פעיל = auto (הסוכן קישר לבד) או approved (יוני אישר). הסדר: לפי מוצר, ואז לפי רשת.
create or replace function public.admin_barcode_links()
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

  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', m.id, 'chain_id', m.chain_id, 'barcode', m.barcode, 'item_code', m.item_code,
        'item_name', m.item_name, 'manufacturer', m.manufacturer, 'quantity', m.quantity, 'unit', m.unit,
        'ref_name', m.ref_name, 'status', m.status, 'verdict', m.verdict, 'reason', m.reason,
        'created_at', m.created_at, 'decided_at', m.decided_at)
      order by m.barcode, m.chain_id, m.id)
    from (
      select * from public.product_matches
      where status in ('auto', 'approved')
      order by barcode, chain_id, id
      limit 5000
    ) m
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_barcode_links() from public, anon;
grant execute on function public.admin_barcode_links() to authenticated;

-- ---------- admin_match_unlink: ביטול קישור ----------
-- הקישור עובר ל-rejected (הסוכן לא יציע שוב את אותו זוג). נרשם ביומן כדחייה, ולכן admin_undo מחזיר אותו.
create or replace function public.admin_match_unlink(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text;
  v_events jsonb;
  v_decided timestamptz;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select status into v_old from public.product_matches where id = p_id for update;
  if v_old is null or v_old not in ('auto', 'approved') then
    raise exception 'already_handled';
  end if;

  update public.product_matches
    set status = 'rejected'
    where id = p_id
    returning decided_at into v_decided;

  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_events
  from public.agent_events where handled_at = now();

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values (
    'reject', 'product_matches', p_id,
    jsonb_build_object('status', v_old, 'siblings', '[]'::jsonb),
    jsonb_build_object('status', 'rejected', 'reason', 'ביטול קישור', 'events', v_events,
                       'label', public._admin_label('product_matches', p_id))
  )
  returning id into v_log;

  return jsonb_build_object('log_id', v_log, 'status', 'rejected', 'decided_at', v_decided);
end;
$$;

revoke all on function public.admin_match_unlink(bigint) from public, anon;
grant execute on function public.admin_match_unlink(bigint) to authenticated;
