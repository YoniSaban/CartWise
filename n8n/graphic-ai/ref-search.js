// "הגרפיקאי: חיפוש ייחוס", צומת "חיפוש": מחפש תמונת ייחוס לכל מוצר שאושר, בלי לחכות ליצירת התמונות.
// מוצר שהחיפוש שלו נתקע (אתר לא ענה) לא נשמר, וחוזר בריצה הבאה.
// חיפוש תמונת ייחוס לפי ברקוד: רמי לוי אונליין, ואז שופרסל, ואז Open Food Facts.
// מקבלים רק ברקוד זהה: חיפוש לפי שם משמש רק כדי למצוא את אותו ברקוד, אף פעם לא מוצר דומה.
const UA = 'Mozilla/5.0 (compatible; CartWise/1.0)';
const OFF_OK = /^https:\/\/(images\.openfoodfacts\.org|res\.cloudinary\.com\/shufersal|img\.rami-levy\.co\.il)\//;
const get = (url, opts = {}) => this.helpers.httpRequest({ url, timeout: 20000, headers: { 'User-Agent': UA }, ...opts });
// 404 הוא "לא נמצא", לא תקלה. כל סטטוס אחר שאינו 200 הוא תקלה (ננסה שוב בריצה הבאה)
async function page(url, opts = {}) {
  const r = await get(url, { ...opts, ignoreHttpStatusErrors: true, returnFullResponse: true });
  if (r.statusCode === 404) return null;
  if (r.statusCode !== 200) throw new Error(`http_${r.statusCode}`);
  return r.body;
}
// שופרסל שומרת מוצרים של יצרנים ותיקים בקוד מקוצר: 7290000064871 הוא P_64871, 7290004136857 הוא P_4136857
const codes = (bc) => {
  const c = [bc];
  if (/^729000\d{7}$/.test(bc)) c.push(bc.slice(6).replace(/^0+/, ''));
  return c;
};

// רמי לוי חוסם זמנית (429) כשהחיפושים צפופים: מחכים בין חיפוש לחיפוש, ואחרי חסימה לא פונים אליו עד הריצה הבאה
const RAMI_GAP = 1200;
let ramiLast = 0;
let ramiBlocked = false;

async function ramiSearch(q) {
  if (ramiBlocked) throw new Error('rami_blocked');
  const wait = ramiLast + RAMI_GAP - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  ramiLast = Date.now();
  const r = await get('https://www.rami-levy.co.il/api/catalog', { method: 'POST', body: { q, store: 331 }, json: true, ignoreHttpStatusErrors: true, returnFullResponse: true });
  if (r.statusCode === 429) ramiBlocked = true;
  if (r.statusCode !== 200) throw new Error(`rami_${r.statusCode}`);
  const d = r.body;
  if (!Array.isArray(d?.data)) throw new Error('rami_bad_answer'); // תשובה לא תקינה היא תקלה, לא "לא נמצא"
  return d.data;
}
async function fromRami(bc, x) {
  // חיפוש לפי ברקוד לא תמיד מחזיר את המוצר, אז מחפשים גם לפי השם, ומקבלים רק את אותו ברקוד
  for (const q of [bc, x.name].filter(Boolean)) {
    const hit = (await ramiSearch.call(this, q)).find((i) => String(i.barcode) === bc);
    const p = hit?.images?.original;
    if (typeof p === 'string' && p.startsWith('/product/')) return `https://img.rami-levy.co.il${p}`;
  }
  return null;
}
async function fromShufersal(bc) {
  for (const c of codes(bc)) {
    const html = await page(`https://www.shufersal.co.il/online/he/p/P_${c}`);
    const m = html && String(html).match(new RegExp(`/prod/product_images/products_medium/([A-Z0-9]+)_M_P_${c}_1\\.png`));
    if (m) return `https://res.cloudinary.com/shufersal/image/upload/f_jpg,q_90/prod/product_images/products_large/${m[1]}_L_P_${c}_1.png`;
  }
  return null;
}
async function fromOff(bc) {
  const r = await page(`https://world.openfoodfacts.org/api/v2/product/${bc}.json?fields=image_front_url`, { json: true });
  const u = r?.product?.image_front_url;
  return typeof u === 'string' && u.startsWith('https://images.openfoodfacts.org/') ? u.replace(/\.(100|200|400)\.jpg$/, '.full.jpg') : null;
}

// url: הכתובת שנמצאה. failed: אתר שלא ענה ולא נמצאה תמונה באתר אחר, לכן אסור לרשום "לא נמצא"
async function findRef(x) {
  let failed = false;
  for (const [source, fn] of [['rami_levi', fromRami], ['shufersal', fromShufersal], ['off', fromOff]]) {
    let url = null;
    try { url = await fn.call(this, String(x.barcode), x); } catch { failed = true; }
    if (url && OFF_OK.test(url)) return { url, source, failed: false };
  }
  return { url: null, source: 'none', failed };
}

const T0 = Date.now();
const refs = [];
let failed = 0;
let inRow = 0; // 5 כישלונות ברצף: האתרים לא עונים, מפסיקים עד הריצה הבאה
for (const it of $input.all()) {
  if (Date.now() - T0 > 150000) break; // השאר בריצה הבאה. מוצר אחד יכול לקחת עד 100 שניות, והריצה נחתכת אחרי 290
  const x = it.json;
  if (!x?.id || !x.barcode) continue;
  const f = await findRef.call(this, x);
  if (f.failed) { failed++; if (++inRow >= 5) break; continue; }
  inRow = 0;
  refs.push({ id: x.id, url: f.url, source: f.source });
}
if (failed && !refs.length) throw new Error(`החיפוש נכשל ב-${failed} מוצרים, ואף מוצר לא נשמר`); // כדי שהתקלה תופיע ב-n8n
return refs.length ? [{ json: { refs, failed } }] : [];
