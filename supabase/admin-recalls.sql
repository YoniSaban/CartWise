-- דשבורד: "בריקול עכשיו באתר" בלשונית הריקולים (10.12.2026).
-- ריקול שאושר אוטומטית עולה ישר לאתר ולא עובר ב"ממתינים", ולכן לא נראה בדשבורד. כאן רואים אותו ואפשר להסיר.
-- מריצים פעם אחת ב-SQL Editor של Supabase, אחרי admin.sql ו-recalls.sql. אפשר להריץ שוב בלי נזק.

-- ---------- הריקולים שהאתר מציג עכשיו ----------
-- אותו תנאי כמו באתר: auto או approved, ועד 30 יום מתאריך הכתבה
create or replace function public.admin_recalls_active()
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
        'id', x.id, 'barcode', x.barcode, 'product_name', x.product_name, 'title', x.title, 'url', x.url,
        'source', x.source, 'published_at', x.published_at, 'match_type', x.match_type, 'status', x.status,
        'ends_at', coalesce(x.published_at, x.created_at) + interval '30 days',
        'others', (select count(*) from public.product_recalls o
                   where o.barcode = x.barcode and o.id <> x.id and o.status in ('auto', 'approved')
                     and coalesce(o.published_at, o.created_at) > now() - interval '30 days'))
      order by x.created_at desc)
    from public.product_recalls x
    where x.status in ('auto', 'approved') and coalesce(x.published_at, x.created_at) > now() - interval '30 days'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_recalls_active() from public, anon;
grant execute on function public.admin_recalls_active() to authenticated;

-- ---------- הסרה מהאתר ----------
-- הסטטוס הופך ל-ended. נרשם ביומן כ"דחייה", ולכן "בטל" (admin_undo) מחזיר את הריקול לאתר.
create or replace function public.admin_recall_end(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select status into v_old from public.product_recalls where id = p_id for update;
  if v_old is null or v_old not in ('auto', 'approved') then
    raise exception 'already_handled';
  end if;

  update public.product_recalls set status = 'ended' where id = p_id;

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values ('reject', 'product_recalls', p_id,
          jsonb_build_object('status', v_old),
          jsonb_build_object('status', 'ended', 'events', '[]'::jsonb,
                             'label', public._admin_label('product_recalls', p_id)))
  returning id into v_log;

  return jsonb_build_object('log_id', v_log, 'status', 'ended');
end;
$$;

revoke all on function public.admin_recall_end(bigint) from public, anon;
grant execute on function public.admin_recall_end(bigint) to authenticated;
