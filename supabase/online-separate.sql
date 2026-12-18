-- הפרדת אונליין מהערים (18.12.2026): רשתות האונליין נספרות תחת "אונליין", ולא תחת תל אביב או הרצליה.
-- משפיע על הסל האוטומטי, על רישום ההוספות לסל ועל "פופולריים השבוע". המחירים לא משתנים.
-- מריצים פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
begin;

delete from public.auto_basket_branches
where chain_id in ('shufersal_online', 'rami_levi_online', 'carrefour_online');

insert into public.auto_basket_branches (chain_id, city) values
('shufersal_online','אונליין'),
('rami_levi_online','אונליין'),
('carrefour_online','אונליין');

select public.refresh_auto_basket();

commit;

-- בדיקה: אונליין 3, הרצליה 7, תל אביב 8
select b.city, count(*) as branches, (select count(*) from public.auto_basket a where a.city = b.city) as items
from public.auto_basket_branches b group by b.city order by b.city;
