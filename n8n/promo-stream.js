// קריאת קובץ PromoFull בחלקים: נכנס כמו שהוא לצומת "<רשת>: קריאת מבצעים" בסניפי Cerberus.
// למה: קובץ של סניף אחד יכול להגיע ל-680MB אחרי פריסה (מבצעים על כל החנות), ו-Node לא יוצר מחרוזת
// מעל כ-512MB. לכן פורסים את ה-gz בחלקים, ושומרים מכל Promotion רק את השורות של מוצרי הקטלוג.
// הכללים (promo-rules.js) מסתכלים רק על מוצרי הקטלוג בכל מבצע, ולכן התוצאה זהה לקריאת הקובץ המלא.
// gz: Buffer של הקובץ הדחוס. codes: Set של קודי מוצר. zlib: המודול (ב-n8n צריך NODE_FUNCTION_ALLOW_BUILTIN=zlib)
function filterPromoStream(gz, codes, zlib) {
  const OPEN = '<PromotionItem>';
  const CLOSE = '</PromotionItem>';
  const END = '</Promotion>';
  const kept = [];
  let block = ''; // הטקסט של המבצע הנוכחי, בלי שורות מוצר שאינן בקטלוג
  let hits = 0;
  let total = 0; // כמה מבצעים יש בקובץ, כדי להבדיל בין קובץ פגום לקובץ בלי התאמות
  let inItem = false;
  let p = '';
  const itemCode = (s) => {
    const m = s.match(/<ItemCode>\s*([^<\s]*)\s*<\/ItemCode>/i);
    return m ? m[1] : '';
  };
  const work = (last) => {
    for (;;) {
      if (inItem) {
        const e = p.indexOf(CLOSE);
        if (e < 0) return;
        const item = p.slice(0, e + CLOSE.length);
        p = p.slice(e + CLOSE.length);
        inItem = false;
        if (codes.has(itemCode(item))) { block += item; hits++; }
        continue;
      }
      const i = p.indexOf(OPEN);
      const e = p.indexOf(END);
      if (i < 0 && e < 0) {
        // שומרים את הזנב, אולי חצי תגית
        const keep = last ? 0 : OPEN.length;
        if (p.length > keep) { block += p.slice(0, p.length - keep); p = p.slice(p.length - keep); }
        if (block.length > 50e6) throw new Error('מבצע אחד ארוך מדי בלי שורות מוצר');
        return;
      }
      if (e >= 0 && (i < 0 || e < i)) {
        block += p.slice(0, e + END.length);
        p = p.slice(e + END.length);
        total++;
        if (hits) kept.push(block.slice(block.lastIndexOf('<Promotion>')));
        block = '';
        hits = 0;
        continue;
      }
      block += p.slice(0, i);
      p = p.slice(i);
      inItem = true;
    }
  };
  return new Promise((resolve, reject) => {
    const z = zlib.createGunzip();
    const dec = new TextDecoder('utf-8');
    z.on('data', (chunk) => {
      try {
        p += dec.decode(chunk, { stream: true });
        work(false);
      } catch (err) {
        z.destroy();
        reject(err);
      }
    });
    z.on('error', reject);
    z.on('end', () => {
      try {
        p += dec.decode();
        work(true);
        if (!total) throw new Error('בקובץ המבצעים אין רשומות Promotion');
        // מבצעים בלי מוצר מהקטלוג: מבצע ריק אחד, כדי שהכללים יקבלו קובץ תקין עם 0 מבצעים
        resolve('<Root><Promotions>' + (kept.length ? kept.join('') : '<Promotion></Promotion>') + '</Promotions></Root>');
      } catch (err) {
        reject(err);
      }
    });
    z.end(gz);
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { filterPromoStream };
