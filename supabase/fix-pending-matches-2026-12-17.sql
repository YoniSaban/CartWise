-- 17.12.2026: טיפול ב-12 ההתאמות הממתינות (product_matches). לא הורץ. מריצים רק אחרי אישור של יוני.
-- הטריגר product_matches_before_update מנקה את הסטטוס ומעדכן decided_at, והטריגר אחריו סוגר את האירוע בדוח.

begin;

-- דחיות: 160 (יצרן שגוי ושם קטוע, ו-161 מכסה את אותו ברקוד), 209 (ריח אחר, ו-208 מכסה את אותו ברקוד)
update public.product_matches
  set status = 'rejected', reason = 'נדחה: ההתאמה האחרת לאותו ברקוד נכונה יותר'
  where id in (160, 209) and status = 'pending';

-- השלמת יצרן חסר, לפי מוצר הייחוס
update public.product_matches set manufacturer = 'אסם'        where id = 175 and status = 'pending';
update public.product_matches set manufacturer = 'קבוצת יבנה' where id = 197 and status = 'pending';
update public.product_matches set manufacturer = 'תנובה'      where id = 198 and status = 'pending';
update public.product_matches set manufacturer = 'זוגלובק'    where id = 199 and status = 'pending';
update public.product_matches set manufacturer = 'פאמפרו'     where id = 208 and status = 'pending';
update public.product_matches set manufacturer = 'דורות'      where id = 210 and status = 'pending';

-- אישורים
update public.product_matches
  set status = 'approved', verdict = 'same'
  where id in (161, 173, 175, 179, 197, 198, 199, 203, 208, 210) and status = 'pending';

commit;

-- בדיקה אחרי ההרצה: אמור להחזיר 12 שורות, 10 approved ו-2 rejected
-- select id, chain_id, item_code, manufacturer, status from public.product_matches where id in (160,161,173,175,179,197,198,199,203,208,209,210) order by id;
