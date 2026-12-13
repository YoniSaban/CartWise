// "הגרפיקאי: תמונות", צומת "ייחוס": לכל מוצר שצריך תמונה, מוריד את תמונת הייחוס מהרשת ובונה את הפרומפט.
// אין תמונת ייחוס שמורה: מחפשים לפי ברקוד ברמי לוי אונליין, ואז שופרסל, ואז Open Food Facts.
// התמונה רק להשוואה ולהעתקת האריזה. היא לא עולה לאתר ולא נשמרת בריפו.
const items = $input.all();
const UA = 'Mozilla/5.0 (compatible; CartWise/1.0)';
const OFF_OK = /^https:\/\/(images\.openfoodfacts\.org|res\.cloudinary\.com\/shufersal|img\.rami-levy\.co\.il)\//;
const is404 = (e) => Number(e?.httpCode ?? e?.statusCode ?? e?.response?.status ?? e?.cause?.status) === 404;
const get = (url, opts = {}) => this.helpers.httpRequest({ url, timeout: 20000, headers: { 'User-Agent': UA }, ...opts });

async function fromRami(bc) {
  const d = await this.helpers.httpRequest({ method: 'POST', url: 'https://www.rami-levy.co.il/api/catalog', body: { q: bc, store: 331 }, json: true, timeout: 20000, headers: { 'User-Agent': UA } });
  if (!Array.isArray(d?.data)) throw new Error('rami_bad_answer'); // תשובה לא תקינה היא תקלה, לא "לא נמצא"
  const x = d.data.find((i) => String(i.barcode) === bc);
  const p = x?.images?.original;
  return typeof p === 'string' && p.startsWith('/product/') ? `https://img.rami-levy.co.il${p}` : null;
}
async function fromShufersal(bc) {
  let html;
  try { html = await get(`https://www.shufersal.co.il/online/he/p/P_${bc}`); } catch (e) { if (is404(e)) return null; throw e; }
  const m = String(html).match(new RegExp(`/prod/product_images/products_medium/([A-Z0-9]+)_M_P_${bc}_1\\.png`));
  return m ? `https://res.cloudinary.com/shufersal/image/upload/f_jpg,q_90/prod/product_images/products_large/${m[1]}_L_P_${bc}_1.png` : null;
}
async function fromOff(bc) {
  let r;
  try { r = await get(`https://world.openfoodfacts.org/api/v2/product/${bc}.json?fields=image_front_url`, { json: true }); } catch (e) { if (is404(e)) return null; throw e; }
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
for (const it of items) {
  const x = it.json;
  const res = { id: x.id, barcode: x.barcode, name: x.name, size: x.size, ref_url: x.ref_image_url || null, ref_source: x.ref_source || null, ref_new: false, skip: false };
  let failed = false; // אתר שלא ענה: לא רושמים "לא נמצא", ומנסים שוב בריצה הבאה
  try {
    if (!res.ref_url) {
      for (const [src, fn] of [['rami_levi', fromRami], ['shufersal', fromShufersal], ['off', fromOff]]) {
        let u = null;
        try { u = await fn.call(this, x.barcode); } catch { u = null; failed = true; }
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
