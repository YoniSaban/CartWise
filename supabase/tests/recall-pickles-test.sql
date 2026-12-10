-- בדיקה לסוכן הריקולים: מלפפונים במלח של קבוצת יבנה (7290002057352), ריקול מ-19.11.2026.
-- הסוכן כבר קרא את הכתבות ב-30.11, לפני שהמוצר היה בקטלוג, ולכן לא יקרא אותן שוב בלי זה.
-- מריצים פעם אחת ב-SQL Editor של Supabase, ורק אחרי שהמוצר כבר באתר.
-- חשוב: עד 18.12.2026. אחרי 30 יום מתאריך הכתבה הסוכן כבר לא מתייחס אליה.

begin;

-- 1. ההצעה שבוטלה מסומנת כנוספה לקטלוג
update public.catalog_suggestions
  set status = 'added', reason = 'נוסף ב-10.12.2026 לבדיקת סוכן הריקולים'
  where barcode = '7290002057352';

-- 2. הכתבות על המלפפונים ייקראו שוב
delete from public.recall_articles where title like '%מלפפו%';

-- 3. הסוכן ירוץ שוב גם אם כבר רץ היום
delete from public.recall_runs where run_day = (now() at time zone 'Asia/Jerusalem')::date;

commit;

-- אחרי הריצה הבאה של n8n, הבדיקה (צריכה להחזיר שורה עם status = auto):
-- select barcode, product_name, status, match_type, source, published_at from public.product_recalls where barcode = '7290002057352';
