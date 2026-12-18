-- לא בשימוש באתר: התכונה בוטלה ב-18.12.2026 (spec/plans/cancelled-product-card.md). הפונקציה קיימת ב-Supabase.
-- בכמה רשתות נמכר כל מוצר ("נמכר ב-8 מתוך 10").
-- פונקציית קריאה בלבד. לא יוצרת טבלה ולא טריגר, ולא נוגעת בעדכון המחירים של הלילה.
-- להריץ פעם אחת ב-Supabase: SQL Editor, הדבקה, Run. אפשר להריץ שוב בלי נזק.

create or replace function public.product_branch_counts(p_chains text[], p_codes text[])
returns jsonb
language sql
stable
security invoker
set search_path to ''
as $$
  with codes as (
    -- התקרות: הפונקציה פתוחה לכל מי שנכנס לאתר
    select distinct c from unnest(p_codes[1:5000]) as c
  ),
  latest as (
    select ch.id, (select max(x.loaded_at) from public.chain_items x where x.chain_id = ch.id) as at
    from (select distinct id from unnest(p_chains[1:30]) as id) ch
  ),
  found as (
    -- אותו ברקוד. מוצר ששורתו ישנה מהעדכון האחרון ביותר מ-12 שעות ירד מהסניף
    select l.id, k.c
    from latest l
    cross join codes k
    join public.chain_items i on i.chain_id = l.id and i.item_code = k.c
    where i.price > 0 and i.loaded_at >= l.at - interval '12 hours'
    union
    -- אותו מוצר עם ברקוד אחר בסניף (Mr. OCD). ההרשאות (RLS) מחזירות רק התאמות פעילות, ולאתר אין גישה לעמודה status
    select l.id, m.barcode
    from latest l
    join public.product_matches m on m.chain_id = l.id
    join codes k on k.c = m.barcode
    join public.chain_items i on i.chain_id = l.id and i.item_code = m.item_code
    where i.price > 0 and i.loaded_at >= l.at - interval '12 hours'
  )
  select coalesce(jsonb_object_agg(q.c, q.n), '{}'::jsonb)
  from (select c, count(*) as n from found group by c) q;
$$;

revoke all on function public.product_branch_counts(text[], text[]) from public;
grant execute on function public.product_branch_counts(text[], text[]) to anon, authenticated;
