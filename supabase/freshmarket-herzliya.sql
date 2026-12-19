-- פרשמרקט (19.12.2026): הרצליה הנדיב 71 (002) וגליל ים (001), ותל אביב גרינברג 25 (004). סך הכל 21 סניפים.
-- מריצים פעם אחת ב-Supabase, אחרי ייבוא ה-Workflow ל-n8n.

-- 1. רשימת הסניפים לבקשות "עדכון מבצעים" מהדשבורד: 21 סניפים
create or replace function public._promo_chains()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['shufersal', 'wolt', 'tiv_taam', 'rami_levi', 'ampm', 'carrefour',
               'shufersal_herzliya', 'tiv_taam_herzliya', 'stop_market',
               'carrefour_herzliya', 'ampm_herzliya', 'wolt_herzliya', 'rami_levi_herzliya',
               'yohananof', 'freshmarket',
               'freshmarket_herzliya', 'freshmarket_galil_yam', 'freshmarket_greenberg',
               'shufersal_online', 'rami_levi_online', 'carrefour_online'];
$$;

revoke all on function public._promo_chains() from public, anon, authenticated;

-- 2. הסל האוטומטי. סניפי הרצליה (freshmarket_herzliya, freshmarket_galil_yam) יתווספו לכאן רק כשקובצי המחירים שלהם יקראו (ראו spec/plans/freshmarket-herzliya.md)
insert into public.auto_basket_branches (chain_id, city) values
('freshmarket_greenberg','תל אביב')
on conflict (chain_id, city) do nothing;

select public.refresh_auto_basket();
