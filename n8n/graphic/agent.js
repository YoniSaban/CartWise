// הגרפיקאי (מיילסטונים 27 ו-29): הקוד של הצומת "סוכנים: גרפיקאי". install.cjs מכניס אותו לצומת,
// ובמקום השורה GRAPHIC_PROMPTS מעתיק את admin/js/graphic-prompts.js (אותה תבנית כמו בדשבורד).
// קורא את המוצרים שמחכים לתמונה מנתוני הדוח, ואת תמונות הייחוס מהצומת "סוכנים: גרפיקאי, ייחוס".
// בונה שני קבצים: prompts-catalog-<תאריך>.md, ו-refs-catalog-<תאריך>.zip עם תמונות הייחוס (ref-<ברקוד>.jpg).
// יש מוצר שעוד לא נשלח במייל ← שני הקבצים מצורפים לדוח הבוקר (binary בשם prompts ו-refs). בלי מוצרים: אין קבצים.
// הנתונים של הדוח עוברים הלאה כמו שהם, ו-graphic_file מתווסף להם.

/* GRAPHIC_PROMPTS */

const data = $('סוכנים: נתוני הדוח').first().json;
let refs = {};
try {
  refs = $('סוכנים: גרפיקאי, ייחוס').first().json.refs || {};
} catch {
  refs = {}; // צומת הייחוס נכשל: הפרומפט בלי תמונות ייחוס
}
const items = (Array.isArray(data.graphic) ? data.graphic : [])
  .filter((x) => x && x.barcode && x.name)
  .map((x) => ({ ...x, ref_image_url: refs[x.barcode]?.url || x.ref_image_url || null, ref_source: refs[x.barcode]?.source || x.ref_source || null }));
const fresh = items.filter((x) => !x.sent_at);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

// תמונות הייחוס ל-ZIP. תמונה שלא ירדה או גדולה מ-3MB: המוצר נשאר בלי ייחוס בקובץ.
const MAX_REF = 3 * 1024 * 1024;
const files = [];
if (fresh.length) {
  for (const x of items) {
    if (!x.ref_image_url) continue;
    try {
      const buf = await this.helpers.httpRequest({ url: x.ref_image_url, encoding: 'arraybuffer', timeout: 20000, headers: { 'User-Agent': 'CartWise/1.0' } });
      const bytes = new Uint8Array(buf);
      if (bytes.length > 100 && bytes.length <= MAX_REF && bytes[0] === 0xff && bytes[1] === 0xd8) files.push({ name: refFileName(x), data: bytes });
      else x.ref_image_url = null;
    } catch {
      x.ref_image_url = null;
    }
  }
}

const binary = {};
let fileName = null;
let refsName = null;
if (items.length && fresh.length) {
  // מצרפים למייל רק כשיש מוצר חדש. בשאר הימים הסעיף בדוח מזכיר, והקבצים זמינים בדשבורד.
  fileName = `prompts-catalog-${today}.md`;
  binary.prompts = await this.helpers.prepareBinaryData(Buffer.from(promptsMarkdown(items, today), 'utf8'), fileName, 'text/markdown');
  if (files.length) {
    refsName = `refs-catalog-${today}.zip`;
    binary.refs = await this.helpers.prepareBinaryData(Buffer.from(makeZip(files)), refsName, 'application/zip');
  }
}

const out = {
  json: {
    ...data,
    graphic: items,
    graphic_file: {
      waiting: items.length,
      fresh_ids: fresh.map((x) => x.id),
      attached: Boolean(binary.prompts),
      file_name: fileName,
      refs_name: refsName,
      refs: files.length,
    },
  },
};
if (binary.prompts) out.binary = binary;
return [out];
