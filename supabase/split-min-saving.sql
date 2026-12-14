-- סף החיסכון של הסל המפוצל (split_min_saving): האתר מציג סל מפוצל רק כשהוא חוסך לפחות כך מול הסל הזול ברשת אחת.
-- ברירת מחדל ₪50, טווח 3-200 (מתחת ל-₪3 האתר ממילא לא מציג סל מפוצל, MIN_SPLIT_SAVING ב-compare.js), בדשבורד ← הגדרות. מחליף רק את טבלת ברירות המחדל (אותה הגדרה כמו ב-admin-settings.sql).
-- אפשר להריץ שוב בלי נזק. הערכים ששמרת בדשבורד נשארים.
create or replace function public._settings_defaults()
returns table (key text, label text, unit text, default_value numeric, min_value numeric, max_value numeric, ord integer)
language sql
immutable
set search_path = ''
as $$
  values
    ('auto_basket_min',     'מינימום מוצרים בסל אוטומטי',            'מוצרים', 20::numeric, 5::numeric,  100::numeric, 1),
    ('price_change_pct',    'שינוי מחיר שמקפיץ התראה',                '%',      10,          1,           50,           2),
    ('branch_late_hour',    'השעה שאחריה סניף שלא עודכן נחשב באיחור', 'שעה',    18,          9,           23,           3),
    ('report_valid_days',   'תוקף מחיר מדווח באתר',                   'ימים',   3,           1,           14,           4),
    ('catalog_max_pending', 'מקסימום הצעות קטלוג ממתינות',            'הצעות',  300,         1,           500,          5),
    ('split_min_saving',    'חיסכון מינימלי להצגת סל מפוצל באתר',     '₪',      50,          3,           200,          6);
$$;

revoke all on function public._settings_defaults() from public, anon, authenticated;
