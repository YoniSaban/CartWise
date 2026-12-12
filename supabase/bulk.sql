-- מיילסטון 35: אישור במנות, ומגבלות שמאפשרות קטלוג של 1,000 מוצרים.
-- admin_suggestions_decide: מאשר ודוחה הרבה הצעות קטלוג בבת אחת. כל החלטה עוברת דרך admin_decide, ולכן נרשמת ביומן.
create or replace function public.admin_suggestions_decide(p_approve bigint[], p_reject bigint[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_approved integer := 0;
  v_rejected integer := 0;
  v_skipped integer := 0;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_approve), 0) + coalesce(cardinality(p_reject), 0) > 600 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  foreach v_id in array coalesce(p_approve, '{}') loop
    begin
      perform public.admin_decide('catalog_suggestions', v_id, 'approved');
      v_approved := v_approved + 1;
    exception when raise_exception then
      v_skipped := v_skipped + 1;
    end;
  end loop;
  foreach v_id in array coalesce(p_reject, '{}') loop
    begin
      perform public.admin_decide('catalog_suggestions', v_id, 'rejected', 'נדחה באישור במנות');
      v_rejected := v_rejected + 1;
    exception when raise_exception then
      v_skipped := v_skipped + 1;
    end;
  end loop;
  return jsonb_build_object('approved', v_approved, 'rejected', v_rejected, 'skipped', v_skipped);
end;
$$;
revoke execute on function public.admin_suggestions_decide(bigint[], bigint[]) from public, anon;
grant execute on function public.admin_suggestions_decide(bigint[], bigint[]) to authenticated;
