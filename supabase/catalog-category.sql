-- מיילסטון 33: שינוי קטגוריה של הצעת קטלוג בדשבורד (גם קטגוריה חדשה שעוד לא קיימת באתר).
-- הקטגוריה נשמרת בהצעה, ובהוספה לאתר משתמשים בה כמו שהיא. האתר בונה את כפתורי הקטגוריות מ-products.json,
-- ולכן קטגוריה חדשה מופיעה באתר לבד כשמוצר ראשון איתה עולה.
create or replace function public.admin_suggestion_category(p_id bigint, p_category text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c text := nullif(btrim(regexp_replace(coalesce(p_category, ''), '\s+', ' ', 'g')), '');
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if c is not null and (char_length(c) > 30 or c ~ '[<>"\\]') then
    raise exception 'bad_category' using errcode = '22023';
  end if;
  update public.catalog_suggestions s set category = c,
    -- קטגוריה אחרת: תת-הקטגוריה חוזרת לאוטומטי (catalog-subcategory.sql)
    subcategory = case when s.category is distinct from c then null else s.subcategory end
  where s.id = p_id and s.status in ('pending', 'approved');
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.admin_suggestion_category(bigint, text) from public, anon;
grant execute on function public.admin_suggestion_category(bigint, text) to authenticated;

-- admin_categories: הקטגוריות שכבר ניתנו להצעות, כדי שקטגוריה חדשה תופיע בכל הבוררים גם לפני שהיא באתר.
create or replace function public.admin_categories()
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
  return coalesce((select jsonb_agg(distinct category) from public.catalog_suggestions
                    where status in ('pending', 'approved') and category is not null), '[]'::jsonb);
end;
$$;
revoke execute on function public.admin_categories() from public, anon;
grant execute on function public.admin_categories() to authenticated;

-- ברירת מחדל לפי מילה בשם: תינוקות, חד פעמי ונייר, גלידות, נקניקים, תבלינים ואפייה, עוגות וממתקים (12.12.2026). שם שמתחיל ב"חרדל" נכנס ל"שמנים ורטבים" (18.12.2026), "ממרח", ריבה וקונפיטורה נכנסים ל"ממרחים", "בירה" ל"בירה", תה בשקיקים ואבקות קפה ל"קפה ותה", מוצרים מוקפאים ל"קפואים", ומוצרי טיפוח ל"היגיינה אישית" (אפשר לשנות אחר כך בדשבורד).
create or replace function public._suggestion_default_category()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.name ~ 'חיתול|מגבונים לחים|מטרנה|סימילאק|נוטרילון|(^|\s)(תמ"ל|דייסה|דייסת|לתינוק|לתינוקות)(\s|$)|פמפרס' and new.name !~ 'כביסה|אסלה|רצפ|רכב|כלב|חתול|משטח|ניקוי|איפור|מטבח' then
    new.category := 'תינוקות';
  elsif new.name ~ '(נייר טואלט|מגבות (נייר|מטבח)|ממחטות|טישו|מפיות|שקיות (אשפה|זבל|אוכל|מזון|להקפאה|צלייה)|(ניילון|נילון) נצמד|רדיד אלומ|נייר אלומ|נייר (אפ|אפי)|חד[ -]?פעמי)' and new.name !~ 'גילוח|מגבון' then
    new.category := 'חד פעמי ונייר';
  elsif new.name ~ 'שמפו|גילוח|די?אודורא?נט|סבון (גוף|רחצה|ידיים)|אל[ -]?סבון|תחליב (רחצה|גוף)|מרכך (שיער|לשיער)' and new.name !~ 'שטיח|רכב|כלב|חתול|ריפוד' then
    new.category := 'היגיינה אישית';
  elsif new.name ~ '^\s*חרדל(\s|$)' then
    new.category := 'שמנים ורטבים';
  elsif new.name ~ 'טבעוני|(^|\s)טופו(\s|$)|משקה (שיבולת|שקדים|אורז|קוקוס)|(משקה|חלב|מעדן|יוגורט) סויה|ממרח .*צמחי' then
    new.category := 'טבעוני';
  elsif new.name ~ '(^|\s)(גלידה|גלידת|גלידות|שלגונים|שלגון|שלגוני|ארטיק|ארטיקים|קרטיב|קרטיבים|טילון|מגנום|קרמיסימו)(\s|$)' and new.name !~ 'גביעי|יוגורט|משקה' then
    new.category := 'גלידות';
  elsif new.name ~ '(^|\s)(נקניק|נקניקיה|נקניקייה|נקניקיות|פסטרמות|פסטרמה|פסטרמת|קבנוס|סלמי)(\s|$)' and new.name !~ 'צמח|חטיף|פיצה|מוקפא' then
    new.category := 'נקניקים ופסטרמות';
  elsif new.name ~ '^\s*(תבלין|תבלינים|תבליני|פפריקה|כמון|כורכום|קינמון|אורגנו|זעתר|פלפל (שחור|לבן|אנגלי)|סוכר|קמח|סולת|מלח|שמרים|סודה לשתייה|אבקת (אפייה|אפיה|סוכר|שום|בצל)|תמצית|קקאו|נטיפי שוקולד|שוקולד צ.יפס|תערובת להכנת|אינסטנט פודינג|פירורי לחם|פירורית)(\s|$)' and new.name !~ 'מדיח|אמבט' then
    new.category := 'תבלינים ואפייה';
  elsif new.name ~ '^\s*(עוגה|עוגת|עוגות|עוגיות|ביסקוויט|ביסקוויטים|ופל|ופלים|וופל|פתי בר|מאפין|בראוניז|קרואסון|רוגלך|ערגליות)(\s|$)' then
    new.category := 'עוגות, עוגיות וביסקוויטים';
  elsif new.name ~ '^\s*(טבלת שוקולד|שוקולד|חטיף שוקולד|חטיף אצבעות|חטיף קינדר|חטיף קליק|קינדר|סוכריות|מסטיק|בונבוניירה|בונבונירה|קרמבו|מרשמלו|ממתקי)(\s|$)' and new.name !~ 'להמסה|לאפי|לבישול' then
    new.category := 'ממתקים ושוקולד';
  elsif new.name ~ '(^|\s)(מוקפא|מוקפאת|מוקפאים|מוקפאות|קפוא|קפואה|קפואים|קפואות)(\s|$)' or (new.name ~ 'שניצל' and new.name ~ 'מאמא עוף') then
    new.category := 'קפואים';
  elsif new.name ~ '(^|\s)(נסקפה|נס קפה|קפה ([^ ]+ ){0,2}(נמס|טורקי|טחון|שחור))(\s|$)' then
    new.category := 'קפה ותה';
  elsif new.name ~ '^\s*דגני בוקר' then
    new.category := 'דגנים';
  elsif new.name ~ '(^|\s)ממרח חמאה(\s|$)' then
    new.category := 'ביצים, חלב ומוצריו';
  elsif new.name ~ '(^|\s)(ממרח|קונפיטורה|קונפיטורת|ריבה|ריבת)(\s|$)' then
    new.category := 'ממרחים';
  elsif new.name ~ '(^|\s)ה?בירה(\s|$)' then
    new.category := 'בירה';
  elsif new.name ~ '(^|\s)תה(\s|$)' and concat_ws(' ', new.name, new.size) ~ 'שקי(ק|ות|ת)' then
    new.category := 'קפה ותה';
  end if;
  return new;
end;
$$;
revoke execute on function public._suggestion_default_category() from public, anon, authenticated;
drop trigger if exists suggestion_default_category on public.catalog_suggestions;
create trigger suggestion_default_category before insert on public.catalog_suggestions
  for each row execute function public._suggestion_default_category();
