// "הגרפיקאי: תמונות", צומת "ייחוס": לכל מוצר שצריך תמונה, מוריד את תמונת הייחוס מהרשת ובונה את הפרומפט.
// בדרך כלל התמונה כבר נמצאה ב"הגרפיקאי: חיפוש ייחוס". אם לא, מחפשים כאן (lookup.js, נכנס לפני הקוד הזה).
// התמונה רק להשוואה ולהעתקת האריזה. היא לא עולה לאתר ולא נשמרת בריפו.
// עד MAX מוצרים בריצה, כדי שהריצה תסתיים לפני מגבלת הזמן (19 דקות). ריצה שנחתכת לא שומרת כלום.
const MAX = 20;
const items = $input.all().slice(0, MAX);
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
      const f = await findRef.call(this, x);
      failed = f.failed;
      if (f.url) { res.ref_url = f.url; res.ref_source = f.source; res.ref_new = true; }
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
