-- סניפי אונליין (מיילסטון 35, 14.12.2026): שופרסל אונליין, רמי לוי אונליין וקרפור אונליין.
-- שופרסל ורמי לוי אונליין בשתי הערים. קרפור אונליין (כפר סבא) רק בהרצליה (החלטה של יוני, 14.12). סך הכל 18 סניפים.
-- מריצים פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.

-- 1. רשימת הסניפים לבקשות "עדכון מבצעים" מהדשבורד: 18 סניפים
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
               'shufersal_online', 'rami_levi_online', 'carrefour_online'];
$$;

revoke all on function public._promo_chains() from public, anon, authenticated;

-- 2. הסל האוטומטי: סניף יכול להיות בכמה ערים, ולכן המפתח הוא (סניף, עיר)
alter table public.auto_basket_branches drop constraint if exists auto_basket_branches_pkey;
alter table public.auto_basket_branches add primary key (chain_id, city);

insert into public.auto_basket_branches (chain_id, city) values
('shufersal_online','תל אביב'),
('shufersal_online','הרצליה'),
('rami_levi_online','תל אביב'),
('rami_levi_online','הרצליה'),
('carrefour_online','הרצליה')
on conflict do nothing;

-- קרפור אונליין לא מספק לתל אביב
delete from public.auto_basket_branches where chain_id = 'carrefour_online' and city = 'תל אביב';

select public.refresh_auto_basket();

-- בדיקה: 10 סניפים בתל אביב ו-10 בהרצליה
select city, count(*) as branches from public.auto_basket_branches group by city order by city;
