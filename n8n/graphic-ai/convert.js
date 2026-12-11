// "הגרפיקאי: תמונות", צומת "המרה": מהתשובה של OpenAI לקובץ JPG, ובניית הבקשה לבדיקת ההתאמה (Gemini).
// מוצר שהיצירה שלו נכשלה (או שאין לו ייחוס) עובר הלאה בלי תמונה ומסומן, והצמתים אחריו מדלגים עליו.
const gen = $input.all();
const refs = $('ייחוס').all();
const out = [];
for (let i = 0; i < gen.length; i++) {
  const r = refs[i].json;
  const g = gen[i].json;
  const b64 = g?.data?.[0]?.b64_json;
  const meta = { id: r.id, barcode: r.barcode, name: r.name, ref_url: r.ref_url, ref_source: r.ref_source, ref_new: r.ref_new };
  if (r.skip || !b64) {
    out.push({ json: { ...meta, ok: false, error: r.skip ? r.error : String(g?.error?.message || g?.error || 'no_image').slice(0, 120) } });
    continue;
  }
  const buf = Buffer.from(b64, 'base64');
  const bin = await this.helpers.prepareBinaryData(buf, `${r.barcode}.jpg`, 'image/jpeg');
  const prompt = 'You are a strict QA checker for product photos. Image 1 is the REAL packaging photo from a retailer website. Image 2 is an AI-generated catalog photo of the same product. ' +
    'Compare them: same brand and logo, same product name and flavor, same colors, same Hebrew text (including small print), same shape and proportions. Image 2 must also be on a pure white background with only the product, no extra text, no watermark. ' +
    'Be strict about text: any wrong, missing, garbled or invented word or number is a difference. Answer ONLY JSON: {"score": 0-100 (100 = identical packaging), "same_product": true/false, "differences": [up to 5 short Hebrew sentences, each describing one concrete difference]}.';
  const gemini = { contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: r.ref_mime, data: r.ref_b64 } }, { inline_data: { mime_type: 'image/jpeg', data: b64 } }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } };
  out.push({ json: { ...meta, ok: true, gemini }, binary: { data: bin } });
}
return out;
