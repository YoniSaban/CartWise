// "הגרפיקאי: תמונות", צומת "ייחוס": לכל מוצר שצריך תמונה, מוריד את תמונת הייחוס מהרשת ובונה את הפרומפט.
// אין תמונת ייחוס שמורה: מחפשים לפי ברקוד ברמי לוי אונליין, ואז שופרסל, ואז Open Food Facts.
// התמונה רק להשוואה ולהעתקת האריזה. היא לא עולה לאתר ולא נשמרת בריפו.
// מקבלים רק ברקוד זהה: חיפוש לפי שם משמש רק כדי למצוא את אותו ברקוד, אף פעם לא מוצר דומה.
// עד MAX מוצרים בריצה, כדי שהריצה תסתיים לפני מגבלת הזמן (19 דקות). ריצה שנחתכת לא שומרת כלום.
const MAX = 20;
const items = $input.all().slice(0, MAX);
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

async function ramiSearch(q) {
  const d = await this.helpers.httpRequest({ method: 'POST', url: 'https://www.rami-levy.co.il/api/catalog', body: { q, store: 331 }, json: true, timeout: 20000, headers: { 'User-Agent': UA } });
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

const RULES = [
  'Create a clean e-commerce product photo of this Israeli supermarket product, exactly as it looks on the shelf in Israel (original packaging, original label text in its original language, brand colors).',
  'Match the packaging in the reference photo exactly: same colors, logo, text, shape and proportions. Only the background and lighting change. Do not invent or alter any text; keep the small print as it appears on the reference.',
  'Never translate, transliterate or rewrite any text on the packaging: every word stays in the language and alphabet it has on the real product. English stays English, Hebrew stays Hebrew. The product name below is only for identification and must not be added to the packaging.',
  'Requirements: Square image, 1:1. Pure white background (#FFFFFF), no gradient, no texture, no floor line. The product alone, front view, centered, filling about 80% of the frame.',
  'Soft, even studio lighting. A very light shadow under the product is OK. No hands, no props, no extra products, no text or logos added outside the packaging, no watermark. Sharp and realistic, like a photo on a supermarket website.',
].join(' ');

const out = [];
const T0 = Date.now(); // אתרים איטיים: אחרי 4 דקות מפסיקים לחפש, והשאר חוזרים בריצה הבאה
for (const it of items) {
  const x = it.json;
  const res = { id: x.id, barcode: x.barcode, name: x.name, size: x.size, ref_url: x.ref_image_url || null, ref_source: x.ref_source || null, ref_new: false, skip: false };
  let failed = false; // אתר שלא ענה: לא רושמים "לא נמצא", ומנסים שוב בריצה הבאה
  try {
    if (!res.ref_url && Date.now() - T0 > 240000) { res.skip = true; res.error = 'ref_failed'; out.push({ json: res }); continue; }
    if (!res.ref_url) {
      for (const [src, fn] of [['rami_levi', fromRami], ['shufersal', fromShufersal], ['off', fromOff]]) {
        let u = null;
        try { u = await fn.call(this, String(x.barcode), x); } catch { u = null; failed = true; }
        if (u && OFF_OK.test(u)) { res.ref_url = u; res.ref_source = src; res.ref_new = true; break; }
      }
    }
    if (!res.ref_url) { res.skip = true; res.error = failed ? 'ref_failed' : 'no_ref'; out.push({ json: res }); continue; }
    const buf = await get(res.ref_url, { encoding: 'arraybuffer', returnFullResponse: false });
    const b = Buffer.from(buf);
    if (b.length < 3000) throw new Error('ref_too_small');
    res.ref_b64 = b.toString('base64');
    const mime = b[0] === 0x89 ? 'image/png' : 'image/jpeg';
    res.ref_mime = mime;
    const bin = await this.helpers.prepareBinaryData(b, `ref-${x.barcode}.${mime === 'image/png' ? 'png' : 'jpg'}`, mime);
    const notes = [];
    if (x.note) notes.push(`Important correction requested by the editor: ${x.note}`);
    if (Array.isArray(x.diffs) && x.diffs.length) notes.push(`A previous attempt had these differences from the reference, avoid them: ${x.diffs.join('; ')}`);
    res.prompt = `${RULES} ${notes.join(' ')} Product: ${x.name}${x.size ? ', ' + x.size : ''}`;
    out.push({ json: res, binary: { data: bin } });
  } catch (e) {
    res.skip = true; res.error = String(e?.message || e).slice(0, 120);
    out.push({ json: res });
  }
}
return out;
