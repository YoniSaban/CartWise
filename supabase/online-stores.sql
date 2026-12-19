-- סניפי אונליין (מיילסטון 35, 14.12.2026): שופרסל אונליין, רמי לוי אונליין וקרפור אונליין.
-- שופרסל ורמי לוי אונליין בשתי הערים. קרפור אונליין (כפר סבא) רק בהרצליה (החלטה של יוני, 14.12). סך הכל 18 סניפים (21 אחרי supabase/freshmarket-herzliya.sql).
-- מיילסטון 40 (18.12.2026): האונליין הופרד מהערים. אחרי הקובץ הזה מריצים את supabase/online-separate.sql.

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
               'yohananof', 'freshmarket', 'freshmarket_herzliya', 'freshmarket_galil_yam', 'freshmarket_greenberg',
               'shufersal_online', 'rami_levi_online', 'carrefour_online'];
$$;

revoke all on function public._promo_chains() from public, anon, authenticated;

-- 2. הסל האוטומטי: סניף יכול להיות בכמה ערים, ולכן המפתח הוא (סניף, עיר)
alter table public.auto_basket_branches drop constraint if exists auto_basket_branches_pkey;
alter table public.auto_basket_branches add primary key (chain_id, city);

-- השורות של סניפי האונליין: supabase/online-separate.sql (מיילסטון 40). עד אז הן היו תחת תל אביב והרצליה
