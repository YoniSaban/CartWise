// "הגרפיקאי: חיפוש ייחוס", צומת "חיפוש": מחפש תמונת ייחוס לכל מוצר שאושר, בלי לחכות ליצירת התמונות.
// lookup.js נכנס לפני הקוד הזה. מוצר שהחיפוש שלו נתקע (אתר לא ענה) לא נשמר, וחוזר בריצה הבאה.
const T0 = Date.now();
const refs = [];
let failed = 0;
for (const it of $input.all()) {
  if (Date.now() - T0 > 200000) break; // השאר בריצה הבאה, 5 דקות אחרי
  const x = it.json;
  if (!x?.id || !x.barcode) continue;
  const f = await findRef.call(this, x);
  if (f.failed) { failed++; continue; }
  refs.push({ id: x.id, url: f.url, source: f.source });
}
return refs.length ? [{ json: { refs, failed } }] : [];
