// "הגרפיקאי: תמונות", צומת "סיכום": מה לשמור ב-Supabase. תמונה נחשבת שנוצרה רק אם ההעלאה לדלי הצליחה.
const conv = $('המרה').all();
const upl = $('העלאה').all();
const chk = $('בדיקת התאמה').all();
const saved = [];
const refsFound = [];
const stats = { total: conv.length, ok: 0, failed: 0 };
for (let i = 0; i < conv.length; i++) {
  const c = conv[i].json;
  if (c.ref_new && c.ref_url) refsFound.push({ id: c.id, url: c.ref_url, source: c.ref_source });
  if (!c.ok) {
    // אין תמונת ייחוס באף מקור: מסמנים "לא נמצא" (נבדק שוב אחרי 7 ימים), כדי שלא יחסום את התור
    // ref_failed (תקלה בחיפוש): לא שומרים כלום, כך שהמוצר חוזר בריצה הבאה בלי לבזבז ניסיון
    if (c.error === 'ref_failed') { stats.failed++; continue; }
    if (c.error === 'no_ref') refsFound.push({ id: c.id, url: null, source: 'none' }); else saved.push({ id: c.id, ok: false });
    stats.failed++;
    continue;
  }
  const uploaded = !upl[i]?.json?.error && (upl[i]?.json?.Key || upl[i]?.json?.Id);
  if (!uploaded) { saved.push({ id: c.id, ok: false }); stats.failed++; continue; }
  let score = null; let diffs = [];
  try {
    const t = chk[i]?.json?.candidates?.[0]?.content?.parts?.[0]?.text;
    const j = JSON.parse(t);
    score = Math.max(0, Math.min(100, Math.round(Number(j.score))));
    if (j.same_product === false) score = Math.min(score, 40);
    diffs = (Array.isArray(j.differences) ? j.differences : []).map((d) => String(d).slice(0, 160)).slice(0, 5);
  } catch { score = null; diffs = ['בדיקת ההתאמה האוטומטית לא הצליחה. בדוק בעצמך']; }
  saved.push({ id: c.id, ok: true, score, diffs });
  stats.ok++;
}
return [{ json: { saved, refs: refsFound, stats } }];
