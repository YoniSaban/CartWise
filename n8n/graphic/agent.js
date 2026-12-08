// הגרפיקאי (מיילסטון 27): הקוד של הצומת "סוכנים: גרפיקאי". install.cjs מכניס אותו לצומת.
// קורא את המוצרים שמחכים לתמונה מנתוני הדוח (agent_morning_report → graphic_pending), ובונה קובץ MD:
// קודם פרומפט אחד לכל המוצרים, ואחריו פרומפט לכל מוצר בנפרד (לתמונה שצריך לעשות מחדש).
// יש מוצר שעוד לא נשלח במייל ← הקובץ מצורף לדוח הבוקר (binary בשם prompts). בלי מוצרים: אין קובץ.
// הנתונים של הדוח עוברים הלאה כמו שהם, ו-graphic_file מתווסף להם.
const data = $('סוכנים: נתוני הדוח').first().json;
const items = Array.isArray(data.graphic) ? data.graphic.filter((x) => x && x.barcode && x.name) : [];
const fresh = items.filter((x) => !x.sent_at);
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const [y, m, d] = today.split('-');

// אותה תבנית כמו imagePrompt() ב-admin/js/toadd.js ובנספח של מסמך 10 ההיבטים
const RULES = [
  '- Square image, 1:1, at least 1024x1024 pixels.',
  '- Pure white background (#FFFFFF), no gradient, no texture, no floor line.',
  '- The product alone, front view, centered, filling about 80% of the frame.',
  '- Soft, even studio lighting. A very light shadow under the product is OK.',
  '- No hands, no props, no extra products, no text or logos added outside the packaging, no watermark.',
  '- Sharp and realistic, like a photo on a supermarket website.',
];
const label = (x) => `${x.name}${x.size ? `, ${x.size}` : ''}`;
const fence = (s) => '```\n' + s + '\n```';

function onePrompt(x) {
  return [
    `Product: ${label(x)}`,
    `File name: ${x.barcode}.jpg`,
    '',
    'Create a clean e-commerce product photo of this Israeli supermarket product, exactly as it looks on the shelf in Israel (original packaging, Hebrew label, brand colors).',
    '',
    'Requirements:',
    ...RULES,
    '',
    'Save the image as a JPG file with exactly the file name given above, and give me a download link to that file.',
  ].join('\n');
}

function allPrompt(list) {
  const n = list.length;
  return [
    `Create ${n} separate e-commerce product photos, one image per product, of these Israeli supermarket products, each exactly as it looks on the shelf in Israel (original packaging, Hebrew label, brand colors).`,
    '',
    'Products (product, then file name):',
    ...list.map((x, i) => `${i + 1}. ${label(x)}: ${x.barcode}.jpg`),
    '',
    'Requirements for every image:',
    ...RULES,
    '- Never put two products in the same image.',
    '',
    `Save each image as a separate JPG file with exactly the file name given next to its product. Then put all ${n} files in one ZIP file and give me a download link to the ZIP. If you can't make all ${n} in one reply, make as many as you can, tell me which are done, and continue when I write "continue".`,
  ].join('\n');
}

let binary;
let fileName = null;
if (items.length) {
  fileName = `prompts-catalog-${today}.md`;
  const md = [
    `# פרומפטים ל-ChatGPT: ${items.length === 1 ? 'מוצר אחד' : items.length + ' מוצרים'} שמחכים לתמונה (${Number(d)}.${Number(m)}.${y})`,
    '',
    'הקובץ נוצר אוטומטית על ידי הגרפיקאי. שומרים כל תמונה בשם הקובץ שליד המוצר, ומעלים אותה בדשבורד: אישורים, קטלוג, להוספה.',
    '',
    '## פרומפט אחד לכל המוצרים',
    '',
    'מעתיקים את כל מה שבתיבה להודעה אחת ב-ChatGPT.',
    '',
    fence(allPrompt(items)),
    '',
    '## פרומפט לכל מוצר בנפרד',
    '',
    'למוצר שהתמונה שלו לא יצאה טובה. מעתיקים כל פרומפט בנפרד, כמו שהוא.',
    '',
    ...items.map((x, i) => `### ${i + 1}. ${label(x)}\n\n${fence(onePrompt(x))}\n`),
  ].join('\n');
  // מצרפים למייל רק כשיש מוצר חדש. בשאר הימים הסעיף בדוח מזכיר, והקובץ זמין בדשבורד.
  if (fresh.length) {
    binary = { prompts: await this.helpers.prepareBinaryData(Buffer.from(md, 'utf8'), fileName, 'text/markdown') };
  }
}

const out = {
  json: {
    ...data,
    graphic_file: {
      waiting: items.length,
      fresh_ids: fresh.map((x) => x.id),
      attached: Boolean(binary),
      file_name: binary ? fileName : null,
    },
  },
};
if (binary) out.binary = binary;
return [out];
