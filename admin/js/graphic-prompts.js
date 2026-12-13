// הגרפיקאי (מיילסטונים 27 ו-29): הפרומפטים ל-ChatGPT, קובץ ה-MD וקובץ ה-ZIP של תמונות הייחוס.
// מקור אחד לשני מקומות: הדשבורד מייבא את הקובץ (toadd.js), ו-n8n/graphic/install.cjs מעתיק אותו לצומת "סוכנים: גרפיקאי".
// לכן בלי import, בלי DOM ובלי Node: רק פונקציות על מחרוזות ומערכי בתים (Uint8Array).
// התבנית לפי הנספח של מסמך 10 ההיבטים (spec/dashboard/product-10-definitions.md).
// item: { name, size, barcode, manufacturer, ref_image_url }. תמונת ייחוס רק לפרומפט, אף פעם לא לאתר.

const GP_RULES = [
  "- Never translate, transliterate or rewrite any text on the packaging: every word stays in the language and alphabet it has on the real product. English stays English, Hebrew stays Hebrew. Product names given here are only for identification.",
  "- Square image, 1:1, at least 1024x1024 pixels.",
  "- Pure white background (#FFFFFF), no gradient, no texture, no floor line.",
  "- The product alone, front view, centered, filling about 80% of the frame.",
  "- Soft, even studio lighting. A very light shadow under the product is OK.",
  "- No hands, no props, no extra products, no text or logos added outside the packaging, no watermark.",
  "- Sharp and realistic, like a photo on a supermarket website.",
];
const GP_MATCH = "Match the packaging in the reference photo exactly: same colors, logo, text, shape and proportions. Only the background and lighting change.";

const gpLabel = ({ name, size }) => `${name}${size ? `, ${size}` : ""}`;
export const refFileName = (item) => `ref-${item.barcode}.jpg`;
export const REF_SOURCE = { off: "Open Food Facts", shufersal: "שופרסל אונליין", rami_levi: "רמי לוי אונליין" };

// חיפוש תמונות בגוגל לפי שם, יצרן ומשקל: לבדיקה ידנית, ולמוצר בלי תמונת ייחוס
export function refSearchUrl(item) {
  const q = [item.name, item.manufacturer, item.size].filter(Boolean).join(" ");
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

// עמוד המוצר בחנות האונליין של טיב טעם, לפי ברקוד. קישור בלבד: שרת התמונות שלהם לא מגיש הורדה אוטומטית
export const tivTaamUrl = (item) => `https://www.tivtaam.co.il/search/${encodeURIComponent(item.barcode)}`;

export function imagePrompt(item) {
  return [
    `Product: ${gpLabel(item)}`,
    ...(item.manufacturer ? [`Manufacturer: ${item.manufacturer}`] : []),
    `File name: ${item.barcode}.jpg`,
    "",
    "Before creating the image, open and read the links below, and use the real product photo you find there as the reference:",
    ...(item.ref_image_url ? [`- Reference photo of the real packaging: ${refFileName(item)} (attached) or ${item.ref_image_url}`] : []),
    `- Product page in the Tiv Taam online store: ${tivTaamUrl(item)}`,
    `- Image search by product name, manufacturer and weight: ${refSearchUrl(item)}`,
    "If you cannot open any of them and no photo is attached, tell me and ask me to attach a photo. Do not guess what the packaging looks like.",
    "",
    "Create a clean e-commerce product photo of this Israeli supermarket product, exactly as it looks on the shelf in Israel (original packaging, original label text in its original language, brand colors).",
    "",
    GP_MATCH,
    "",
    "Requirements:",
    ...GP_RULES,
    "",
    "Save the image as a JPG file with exactly the file name given above, and give me a download link to that file.",
  ].join("\n");
}

export function allImagesPrompt(list) {
  const n = list.length;
  const anyRef = list.some((x) => x.ref_image_url);
  return [
    `Create ${n} separate e-commerce product photos, one image per product, of these Israeli supermarket products, each exactly as it looks on the shelf in Israel (original packaging, original label text in its original language, brand colors).`,
    "",
    "Products (product, then file name):",
    ...list.map((x, i) => `${i + 1}. ${gpLabel(x)}: ${x.barcode}.jpg` + (x.ref_image_url ? ` (reference photo: ${refFileName(x)})` : "")),
    ...(anyRef
      ? [
          "",
          "I attached a ZIP file with reference photos of the real packaging, named ref-<barcode>.jpg. " +
            "For each product that has one, match the packaging in its reference photo exactly: same colors, logo, text, shape and proportions. Only the background and lighting change. " +
            "For a product without a reference photo, use the real packaging sold in Israel.",
        ]
      : []),
    "",
    "Requirements for every image:",
    ...GP_RULES,
    "- Never put two products in the same image.",
    "",
    `Save each image as a separate JPG file with exactly the file name given next to its product. Then put all ${n} files in one ZIP file and give me a download link to the ZIP. If you can't make all ${n} in one reply, make as many as you can, tell me which are done, and continue when I write "continue".`,
  ].join("\n");
}

// קובץ ה-MD: פרומפט אחד לכולם, טבלת תמונות הייחוס, ופרומפט לכל מוצר בנפרד. day: "YYYY-MM-DD"
export function promptsMarkdown(list, day) {
  const [y, m, d] = day.split("-");
  const fence = (t) => "```\n" + t + "\n```";
  const anyRef = list.some((x) => x.ref_image_url);
  const refRows = list.map((x, i) =>
    `| ${i + 1} | ${gpLabel(x)} | ${x.ref_image_url ? `[${refFileName(x)}](${x.ref_image_url}) (${REF_SOURCE[x.ref_source] || "מהרשת"})` : "לא נמצאה"} | [חיפוש בגוגל](${refSearchUrl(x)}) |`);
  return [
    `# פרומפטים ל-ChatGPT: ${list.length === 1 ? "מוצר אחד" : list.length + " מוצרים"} שמחכים לתמונה (${Number(d)}.${Number(m)}.${y})`,
    "",
    "הקובץ נוצר אוטומטית על ידי הגרפיקאי. שומרים כל תמונה בשם הקובץ שליד המוצר, ומעלים אותה בדשבורד: אישורים, קטלוג, להוספה.",
    "",
    "## פרומפט אחד לכל המוצרים",
    "",
    anyRef
      ? "מעלים ל-ChatGPT את קובץ ה-ZIP של תמונות הייחוס, ומעתיקים את כל מה שבתיבה לאותה הודעה."
      : "מעתיקים את כל מה שבתיבה להודעה אחת ב-ChatGPT.",
    "",
    fence(allImagesPrompt(list)),
    "",
    "## תמונות הייחוס",
    "",
    "תמונה אמיתית של האריזה, רק כדי ש-ChatGPT יעתיק אותה. לא מעלים אותה לאתר. כדאי להעיף מבט: תמונה ממאגר פתוח יכולה להיות של אריזה ישנה.",
    "",
    "| מס' | מוצר | תמונת ייחוס | בדיקה ידנית |",
    "|---:|---|---|---|",
    ...refRows,
    "",
    "## פרומפט לכל מוצר בנפרד",
    "",
    "למוצר שהתמונה שלו לא יצאה טובה. מעתיקים כל פרומפט בנפרד, כמו שהוא, ומעלים איתו את תמונת הייחוס שלו.",
    "",
    ...list.map((x, i) => `### ${i + 1}. ${gpLabel(x)}\n\n${fence(imagePrompt(x))}\n`),
  ].join("\n");
}

// ---------- ZIP בלי דחיסה (STORE): JPG ממילא דחוס. files: [{ name, data: Uint8Array }] ----------
const GP_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function gpCrc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = GP_CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function makeZip(files) {
  // TextEncoder קיים בדפדפן וב-Node. גיבוי לקידוד UTF-8 ידני, למקרה שאין אותו בצומת של n8n.
  const enc = typeof TextEncoder === 'function' ? new TextEncoder() : { encode: (str) => Uint8Array.from(unescape(encodeURIComponent(str)), (ch) => ch.charCodeAt(0)) };
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = gpCrc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // שמות ב-UTF-8
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of all) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
