// הגרפיקאי, מיילסטון 29: הקוד של הצומת "סוכנים: גרפיקאי, ייחוס". install.cjs מכניס אותו לצומת.
// לכל מוצר שמחכה לתמונה וצריך חיפוש (ref_due), מחפש תמונה אמיתית של האריזה לפי ברקוד:
//   1. Open Food Facts (מאגר פתוח, בלי מפתח): תמונת החזית בגודל מלא.
//   2. שופרסל אונליין: דף המוצר לפי ברקוד, ומתוכו כתובת התמונה (גודל גדול, JPG).
//   לא נמצא או תקלה ברשת: לא שומרים כלום, בלי לעצור את הדוח.
// התוצאה: updates לשמירה ב-graphic_refs(), ו-refs (ברקוד → כתובת ומקור) לצומת "סוכנים: גרפיקאי".
// תמונת הייחוס רק לפרומפט ל-ChatGPT. לא עולה לאתר.
const data = $('סוכנים: נתוני הדוח').first().json;
const items = (Array.isArray(data.graphic) ? data.graphic : []).filter((x) => x && x.barcode).slice(0, 20);
const UA = 'CartWise/1.0 (grocery price comparison; product reference photos)';
const get = (url, json) => this.helpers.httpRequest({ url, json, timeout: 15000, headers: { 'User-Agent': UA } });

const is404 = (e) => Number(e?.httpCode ?? e?.statusCode ?? e?.response?.status ?? e?.cause?.status) === 404;

async function fromOff(barcode) {
  let r;
  try {
    r = await get(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=image_front_url`, true);
  } catch (e) {
    if (is404(e)) return null; // המוצר לא במאגר
    throw e;
  }
  const u = r?.product?.image_front_url;
  if (typeof u !== 'string' || !u.startsWith('https://images.openfoodfacts.org/')) return null;
  return u.replace(/\.(100|200|400)\.jpg$/, '.full.jpg');
}

async function fromShufersal(barcode) {
  let html;
  try {
    html = await get(`https://www.shufersal.co.il/online/he/p/P_${barcode}`, false);
  } catch (e) {
    if (is404(e)) return null; // שופרסל לא מוכרת את המוצר
    throw e;
  }
  const m = String(html).match(new RegExp(`/prod/product_images/products_medium/([A-Z0-9]+)_M_P_${barcode}_1\\.png`));
  if (!m) return null;
  return `https://res.cloudinary.com/shufersal/image/upload/f_jpg,q_90/prod/product_images/products_large/${m[1]}_L_P_${barcode}_1.png`;
}

const updates = [];
const refs = {};
for (const x of items) {
  if (x.ref_image_url && !x.ref_due) {
    refs[x.barcode] = { url: x.ref_image_url, source: x.ref_source };
    continue;
  }
  if (!x.ref_due) continue;
  let url = null;
  let source = 'none';
  try {
    url = await fromOff(x.barcode);
    if (url) source = 'off';
  } catch {
    // אתר שלא ענה: ננסה במקור הבא
  }
  if (!url) {
    try {
      url = await fromShufersal(x.barcode);
      if (url) source = 'shufersal';
    } catch {
      // אתר שלא ענה
    }
  }
  // "לא נמצא" לא נשמר מכאן: כאן לא בודקים ברמי לוי. את זה קובעת "הגרפיקאי: תמונות", שבודקת את כל המקורות
  if (url) updates.push({ id: x.id, url, source });
  if (url) refs[x.barcode] = { url, source };
}

return [{ json: { updates, refs, searched: updates.length, found: updates.filter((u) => u.url).length } }];
