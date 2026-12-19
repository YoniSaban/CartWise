// הפונקציה ב-Vercel: POST /api/substitutes
// גוף: { missing: [{ chain_id, barcode }] }. תשובה: { results: [{ chain_id, barcode, suggested_item_code, reason, cached }] }
// המסלול: מטמון בטבלה substitutes, מועמדים מ-chain_items לפי keywords, קריאה ל-Gemini, בדיקה בקוד ושמירה.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const products = require("../data/products.json");
const chains = require("../data/chains.json");

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL;
const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL;

const MAX_PAIRS = 67;
const MAX_CANDIDATES = 30;
// מנות קטנות שרצות במקביל (עד 4 בבת אחת): כל קריאה קצרה יותר, והבקשה כולה נגמרת בזמן של מנה אחת או שתיים
const BATCH_SIZE = 5;
const PARALLEL = 4;
const MAX_REASON = 120;
// תשובה איטית מהמודל נחשבת כשל, כדי שהמשתמש לא יחכה דקות.
// 20 שניות למודל הראשי ועוד 20 לחלופי. אחרי שהראשי נכשל פעם אחת, שאר המנות הולכות ישר לחלופי.
// אחרי 45 שניות לא נשלחות מנות חדשות, כך שגם במקרה הגרוע הבקשה כולה נגמרת בערך בתוך דקה וחצי.
const GEMINI_TIMEOUT_MS = 20000;
const REQUEST_BUDGET_MS = 45000;

// הגבלת בקשות: עד 20 בקשות ל-10 דקות מכל כתובת IP, כדי שאף אחד לא יגמור את המכסה של Gemini.
// הספירה בזיכרון של מופע הפונקציה: הגנה בסיסית, לא מושלמת (מופע חדש מתחיל מאפס).
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const hits = new Map();

function rateLimited(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  // ניקוי כתובות ישנות, כדי שהזיכרון לא יגדל בלי סוף
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] >= RATE_WINDOW_MS) hits.delete(k);
  return recent.length > RATE_LIMIT;
}

const byBarcode = new Map(products.map((p) => [p.barcode, p]));
const chainIds = new Set(chains.map((c) => c.chain_id));

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && origin === ALLOWED_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  res.setHeader("Vary", "Origin");
  return !origin || origin === ALLOWED_ORIGIN;
}

// קריאה ל-Supabase עם המפתח הסודי. רק כאן, בצד השרת.
// מפתח מהסוג החדש (sb_secret_) נשלח רק בכותרת apikey, לא כ-Bearer.
async function supabase(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SECRET_KEY,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}`);
  return res.status === 204 || res.status === 201 ? null : res.json();
}

const key = (chainId, barcode) => `${chainId}:${barcode}`;
const inList = (values) => `in.(${values.map((v) => `"${v}"`).join(",")})`;

// הקוד של המוצר ברשת: בדרך כלל הברקוד, אלא אם הרשת משתמשת בקוד אחר.
// סניף נוסף של אותה רשת (codes_from) משתמש בקודים של הסניף הראשון שלה
const chainById = new Map(chains.map((c) => [c.chain_id, c]));
function codeIn(chainId, product) {
  return product.chain_codes?.[chainById.get(chainId)?.codes_from ?? chainId] ?? product.barcode;
}

// מוצר שהרשת הפסיקה למכור: השורה שלו ישנה ביותר מ-12 שעות מהעדכון האחרון של הרשת
// (אותו כלל כמו splitUnavailable ב-js/compare.js). שורה כזו לא נחשבת חלופה.
const UNAVAILABLE_GAP_MS = 12 * 60 * 60 * 1000;
const FRESH_TTL_MS = 5 * 60 * 1000;
const freshCache = new Map();

// מתי מתחילות השורות העדכניות של הרשת (ISO), או null אם אין לה שורות. נשמר בזיכרון 5 דקות
async function freshSince(chainId) {
  const memo = freshCache.get(chainId);
  if (memo && Date.now() - memo.at < FRESH_TTL_MS) return memo.since;
  const [row] = await supabase(`chain_items?select=loaded_at&chain_id=eq.${chainId}&order=loaded_at.desc&limit=1`);
  const since = row?.loaded_at ? new Date(new Date(row.loaded_at).getTime() - UNAVAILABLE_GAP_MS).toISOString() : null;
  freshCache.set(chainId, { at: Date.now(), since });
  return since;
}
const freshFilter = (since) => (since ? `&loaded_at=gte.${encodeURIComponent(since)}` : "");

// המטמון: תשובות קודמות, כל עוד החלופה עדיין נמכרת ברשת (התעדכנה בעדכון האחרון שלה)
async function readCache(pairs) {
  const rows = await supabase(
    `substitutes?select=chain_id,missing_barcode,suggested_item_code,reason` +
      `&missing_barcode=${encodeURIComponent(inList([...new Set(pairs.map((p) => p.barcode))]))}`
  );
  const wanted = new Set(pairs.map((p) => key(p.chain_id, p.barcode)));
  const hits = rows.filter((r) => wanted.has(key(r.chain_id, r.missing_barcode)));

  const suggested = hits.filter((r) => r.suggested_item_code);
  const alive = new Set();
  for (const chainId of new Set(suggested.map((r) => r.chain_id))) {
    const codes = suggested.filter((r) => r.chain_id === chainId).map((r) => r.suggested_item_code);
    const found = await supabase(
      `chain_items?select=item_code&chain_id=eq.${chainId}&item_code=${encodeURIComponent(inList(codes))}` +
        freshFilter(await freshSince(chainId))
    );
    for (const f of found) alive.add(key(chainId, f.item_code));
  }

  const cache = new Map();
  for (const r of hits) {
    if (r.suggested_item_code && !alive.has(key(r.chain_id, r.suggested_item_code))) continue;
    cache.set(key(r.chain_id, r.missing_barcode), r);
  }
  return cache;
}

// "750" + "מ"ל" מהשם בקובץ ומ-products.json: מספר להשוואת גודל בלבד
function sizeNumber(text) {
  const m = String(text || "").match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

// מספר היחידות במארז: מהכמות של הרשת רק כשהיחידה שלה היא יחידות (אחרת זה גרם או מ"ל),
// ואם היא 1 או חסרה, מהשם ("ביצים 18יח"). לא ידוע: null
function packCount(row) {
  const q = Number(row.quantity);
  if (q > 1 && /יח/.test(String(row.unit || ""))) return q;
  const m = String(row.item_name).match(/(\d+)\s?(יח|יחידות)/);
  return m ? Number(m[1]) : null;
}

// מארז במשקל או בנפח ("4 × 160 גרם"): מספר היחידות, הכמות ביחידה והכמות הכוללת (גרם או מ"ל). כל גודל אחר: null
const toBase = (amount, unit) => (/ק"ג|קילו/.test(unit) || /^ליטר/.test(unit) ? amount * 1000 : amount);
function packOf(size) {
  const m = String(size || "").trim().match(/^(\d+)\s*[×x*]\s*(\d+(?:\.\d+)?)\s*(גרם|ק"ג|מ"ל|ליטר)/);
  if (!m) return null;
  const each = toBase(Number(m[2]), m[3]);
  return { count: Number(m[1]), each, total: Number(m[1]) * each };
}

// הכמות הכוללת אצל המועמד, בגרם או במ"ל. היחידה בקבצים: "100 גרם", "100 מ"ל", "ליטר", ויש רשת שכותבת "לא ידוע".
// יש רשתות שרושמות מארז לפי יחידה אחת ("4*160", כמות 160). מכפילים רק כשהכמות קרובה ליחידה אחת יותר מאשר למארז כולו,
// ולפי מילה ("רביעייה") רק כשהיא אותו מספר כמו במוצר החסר: 168 גרם ב"שלישייה" הוא כבר המשקל של שלושתן
// וגם כשהכמות כמעט שווה ליחידה אחת: 1.32 ליטר ב"רביעייה" הוא כבר 4 פחיות, ולא בקבוק של 1.5 ליטר
const PACK_WORDS = [[/שלישי/, 3], [/רביעי|רבעי/, 4], [/שישי/, 6], [/שמיני/, 8]];
function totalAmount(row, pack) {
  const unit = String(row.unit || "");
  const q = Number(row.quantity);
  if (!(q > 0)) return null;
  if (!/גרם|קילו|ק"ג|ליטר|מ"ל/.test(unit) && !(/לא ידוע/.test(unit) && q >= 50)) return null;
  const big = /קילו|ק"ג|(^|[^י])ליטר/.test(unit) && !/מיליליטר/.test(unit);
  // 1.98 ב"100 מ"ל" הוא 1.98 ליטר. "1" בלי יחידה גדולה הוא ערך ריק של הרשת, לא קילו
  const amount = q <= 20 && (big || q > 1) ? q * 1000 : q;
  const far = (goal) => Math.abs(Math.log(amount / goal));
  if (far(pack.each) >= far(pack.total)) return amount;
  const name = String(row.item_name);
  const m = name.match(/(\d+)\s*[×xX*]\s*(\d+(?:\.\d+)?)/);
  const pair = m ? [Number(m[1]), Number(m[2])].sort((x, y) => x - y) : null;
  if (pair && pair[0] > 1 && (pair[1] === amount || pair[1] * 1000 === amount)) return pair[0] * amount;
  const word = PACK_WORDS.find(([re]) => re.test(name));
  return word && word[1] === pack.count && Math.abs(amount - pack.each) <= pack.each * 0.1 ? pack.count * amount : amount;
}

// מוצר שהוא מארז: מועמד רק אם הכמות הכוללת ידועה וקרובה. פחית אחת במקום רביעייה הייתה מוזילה את הסל בלי שהוא באמת זהה
function fitsPack(row, pack) {
  const total = totalAmount(row, pack);
  return total != null && total >= pack.total * 0.69 && total <= pack.total * 1.5;
}

// הכמות שנשלחת למודל: "2*750" בשם וכמות 750 הם 1500, אחרת המודל משווה יחידה אחת (אותו כלל כמו itemSize ב-js/compare.js)
function realQuantity(row) {
  const unit = String(row.unit || "");
  const big = /קילו|ק"ג|(^|[^י])ליטר/.test(unit) && !/מיליליטר/.test(unit);
  const q = Number(row.quantity) * (big && Number(row.quantity) <= 20 ? 1000 : 1);
  const m = String(row.item_name).match(/(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)/);
  if (!m || !(q > 1) || !/גרם|קילו|ק"ג|ליטר|מ"ל/.test(unit)) return row.quantity;
  const isEach = (n) => n === q || n * 1000 === q;
  const isCount = (n, max) => Number.isInteger(n) && n > 1 && n <= max;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const count = isEach(b) && isCount(a, 48) ? a : isEach(a) && isCount(b, 12) ? b : 1;
  return count > 1 ? Number(row.quantity) * count : row.quantity;
}

// תחליף חלב לתינוקות: לא מציעים במקומו מוצר אחר, גם לא מהמטמון (אותו כלל כמו isFormula ב-js/compare.js)
function isFormula(product) {
  return (product.keywords || []).includes('תמ"ל') || /תמ"ל|מטרנה|סימילאק|נוטרילון|תחליף חלב/.test(product.name);
}

// סכיני גילוח: לא מציעים סכינים לנשים במקום סכינים שלא מיועדים לנשים, ולא סכינים לגבר במקום סכינים לנשים.
// "ונוס", "סילק" ו"אינטואישן" הן סדרות לנשים, גם כשהמילה "לנשים" לא כתובה בשם
const isRazor = (name) => /סכיני?\s+גילוח/.test(name);
const FOR_WOMEN = /(?<![א-ת])ל?(נשים|אי?שה)(?![א-ת])|(?<![א-ת])וו?י?נוס|סילק|אינטוא|שיק אינט(?![א-ת])|venus/i;
const FOR_MEN = /(?<![א-ת])ל?(גבר|גברים)(?![א-ת])/;
// סכין חד פעמי, לפי המילה או לפי הסדרה
const DISPOSABLE = /חד[ -]?פעמי|חד["״']?פ(?![א-ת])|אקסטרים|אקסטרא|אקזקטה|בלו\s?(2|3|II)|סימפל|לה בלה|la belle/i;
// ראשי גילוח להחלפה מתאימים רק לידית של אותה סדרה
const RAZOR_SERIES = [/אדג|edge(?!well)|גילוח לחות מוג/i, /מאך/, /פיוז|(גילט|ג'ילט) פיו(?![א-ת])/, /(?<![א-ת])וו?י?נוס|venus/i, /שיק הייד/, /אינטוא|שיק אינט(?![א-ת])/];
const seriesOf = (name) => RAZOR_SERIES.find((re) => re.test(name));
function fitsRazor(row, product) {
  if (!isRazor(product.name)) return true;
  const name = row.all_names || row.item_name;
  if ((FOR_WOMEN.test(product.name) ? FOR_MEN : FOR_WOMEN).test(name)) return false;
  // מכשיר עם ידית הוא מוצר אחר
  if (/מכשיר|ידית/.test(name)) return false;
  if (DISPOSABLE.test(product.name)) return DISPOSABLE.test(name) || !seriesOf(name);
  const series = seriesOf(product.name);
  return !DISPOSABLE.test(name) && (!series || series.test(name));
}

// רשת אחת כותבת "סכיני גילוח ללא טרימר", ורשת אחרת כותבת על אותו ברקוד שזה פיוז'ן. לסכינים בודקים את כל השמות
// של הברקוד (all_names). כשל כאן לא עוצר את החיפוש
async function addRazorNames(jobs) {
  const rows = jobs.filter((job) => isRazor(job.product.name)).flatMap((job) => job.candidates).filter((r) => r.item_code.length >= 12);
  const codes = [...new Set(rows.map((r) => r.item_code))];
  const parts = [];
  for (let i = 0; i < codes.length; i += 50) parts.push(codes.slice(i, i + 50));
  const names = (await Promise.all(parts.map((part) =>
    supabase(`chain_items?select=item_code,item_name&item_code=${encodeURIComponent(inList(part))}`)))).flat();
  const byCode = new Map();
  for (const n of names) byCode.set(n.item_code, (byCode.get(n.item_code) || new Set()).add(n.item_name));
  for (const row of rows) row.all_names = [row.item_name, ...(byCode.get(row.item_code) || [])].join(" ; ");
}

// הנימוק לסכינים נכתב בקוד: המודל כתב שם יצרן שלא מופיע במוצר, ולא ציין את מספר הלהבים. הכמות כבר נבדקה ב-checkAnswer
function razorReason(row) {
  const blades = row.item_name.match(/(\d)\s?להב/);
  return blades ? `סכיני גילוח עם ${blades[1]} להבים, באותה כמות` : "סכיני גילוח, באותה כמות";
}

// יש רשתות שחותכות שמות ב-20 תווים ("טונה סטארקיסט רביעיו"), ואז המודל לא יודע אם זה במים או בשמן.
// לאותו ברקוד לוקחים שם מלא מרשת אחרת (אותו כלל כמו completeNames ב-js/substitutes.js). כשל כאן לא עוצר את החיפוש
async function completeNames(rows) {
  const cut = rows.filter((r) => r.item_code.length >= 12 && [19, 20].includes(r.item_name.trim().length));
  const codes = [...new Set(cut.map((r) => r.item_code))];
  // קבוצות קטנות: עד 1,000 שורות בתשובה, ובערך 18 סניפים לכל ברקוד
  const parts = [];
  for (let i = 0; i < codes.length; i += 50) parts.push(codes.slice(i, i + 50));
  const names = (await Promise.all(parts.map((part) =>
    supabase(`chain_items?select=item_code,item_name&item_code=${encodeURIComponent(inList(part))}`)))).flat();
  const byCode = new Map();
  for (const n of names) byCode.set(n.item_code, [...(byCode.get(n.item_code) || []), n]);
  for (const row of cut) {
    const words = row.item_name.trim().split(/\s+/);
    const shared = (name) => words.filter((w) => name.includes(w)).length;
    const [best] = (byCode.get(row.item_code) || [])
      .filter((n) => n.item_name.trim().length > 20)
      .map((n) => n.item_name.trim())
      .sort((a, b) => shared(b) - shared(a) || b.length - a.length);
    if (best) row.item_name = best;
  }
}

// מוצר נטול או דל לקטוז: חלופה בלי הפחתת לקטוז אסורה, גם אם הטעם או השומן שלה זהים (לקטוז קודם לטעם).
// 2 = נטול/ללא לקטוז, 1 = דל לקטוז, 0 = בלי הפחתה
const lactoseLevel = (name) => (/(נטול|ללא)[\s-]לקטוז/.test(name) ? 2 : /דלת?[\s-]לקטוז/.test(name) ? 1 : 0);

// קפה, תה ומאצה הם סוגים שונים: לא מציעים "מאצה לאטה וניל" במקום קפה קר בטעם וניל.
// "לקפה" ("חלב לקפה") הוא לא קפה. מוצר או מועמד שהסוג שלו לא ברור מהשם לא נפסל כאן
const hotKind = (name) => (/מאצ/.test(name) ? "matcha" : /(?<!ל)קפה|אספרסו|קפוצ/.test(name) ? "coffee" : /(^|\s)תה(\s|$)|חליט/.test(name) ? "tea" : null);
function fitsKind(row, product) {
  const want = hotKind(product.name);
  const got = hotKind(row.item_name);
  return !want || !got || want === got;
}

// מועמדים בקוד: שורות של אותה רשת שהשם שלהן מכיל לפחות מילת מפתח אחת.
// מיון לפי מספר מילות המפתח שנמצאו, ואז קרבה בגודל. המוצר המקורי לא נכלל, וגם לא מוצר שהרשת הפסיקה למכור.
async function findCandidates(chainId, product) {
  const original = codeIn(chainId, product);
  const fresh = freshFilter(await freshSince(chainId));
  const lists = await Promise.all(
    product.keywords.map((word) =>
      supabase(
        `chain_items?select=item_code,item_name,manufacturer,quantity,unit` +
          `&chain_id=eq.${chainId}&item_name=${encodeURIComponent(`ilike.*${word}*`)}${fresh}&limit=300`
      )
    )
  );

  const rows = new Map();
  for (const row of lists.flat()) if (row.item_code !== original) rows.set(row.item_code, row);

  const lactoseOnly = lactoseLevel(product.name) > 0;
  const pack = packOf(product.size);
  const target = pack ? pack.total : sizeNumber(product.size);
  const score = (row) => product.keywords.filter((w) => row.item_name.includes(w)).length;
  // מארז שהרשת רושמת ככמות 1 ("ביצים 18יח"): מספר היחידות לוקחים מהשם
  const distance = (row) => {
    const q = pack ? totalAmount(row, pack) : packCount(row) ?? Number(row.quantity);
    return target && q ? Math.abs(Math.log(q / target)) : 10;
  };
  return [...rows.values()]
    .filter((row) => (!pack || fitsPack(row, pack)) && fitsRazor(row, product) && fitsKind(row, product))
    .sort((a, b) => (lactoseOnly ? lactoseLevel(b.item_name) - lactoseLevel(a.item_name) : 0) || score(b) - score(a) || distance(a) - distance(b))
    .slice(0, MAX_CANDIDATES);
}

const PROMPT = `אתה עוזר שמציע חלופה למוצר שחסר ברשת סופרמרקטים.
לכל מוצר חסר תקבל את שמו וגודלו, ורשימת מועמדים מאותה רשת (קוד, שם, יצרן, כמות, יחידה).

שלוש מגבלות, בלי יוצא מן הכלל:
1. בחר רק item_code מתוך רשימת המועמדים שקיבלת לאותו מוצר. אסור להמציא מוצר או מחיר.
2. רק מוצר מאותו סוג ובגודל קרוב. אם אין כזה, החזר null. אל תחליף בשקט בין סוגים, גדלים או כמויות.
3. התבסס רק על הרשימה שקיבלת, לא על ידע כללי. אם אין מוצר מתאים, דווח null במקום לנחש.
4. לקטוז קודם לטעם: אם המוצר נטול לקטוז או דל לקטוז, בחר מועמד נטול לקטוז או דל לקטוז, גם אם הטעם או אחוז השומן שונים. אסור לבחור מועמד בלי הפחתת לקטוז. מועמד נטול לקטוז עדיף על דל לקטוז. בנימוק כתוב רק מה שמופיע בשם המועמד (למשל "חלב נטול לקטוז"), בלי להזכיר את הכלל הזה ובלי לטעון לגודל או לאחוז שומן שלא כתובים בשם.

לכל מוצר החזר אובייקט אחד: id (כמו שקיבלת), suggested_item_code (או null), ו-reason: משפט קצר בעברית, עד 10 מילים, שמסביר את הבחירה (למשל "אותו סוג שמן, אותו גודל") או למה אין חלופה.`;

const RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      suggested_item_code: { type: "STRING", nullable: true },
      reason: { type: "STRING" },
    },
    required: ["id", "suggested_item_code", "reason"],
  },
};

class QuotaError extends Error {}

// כל דור של המודל מכבה את שלב החשיבה אחרת. Flash-Lite חושב מעט ממילא, ולכן בלי הגדרה.
function thinkingConfig(model) {
  if (model.includes("flash-lite")) return {};
  if (model.includes("2.5")) return { thinkingConfig: { thinkingBudget: 0 } };
  if (model.includes("3.6-flash")) return { thinkingConfig: { thinkingLevel: "minimal" } };
  return { thinkingConfig: { thinkingLevel: "low" } };
}

async function callGemini(model, input) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
          // בלי שלב "חשיבה": הבחירה מתוך רשימה קצרה לא צריכה אותו, והוא מאט מאוד
          ...thinkingConfig(model),
        },
      }),
    }
  );
  if (res.status === 429) throw new QuotaError("quota");
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
  const why = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || "unknown";
  if (!text) {
    // תשובה ריקה (למשל עומס או חסימה): רושמים את הסיבה ללוג ומנסים את המודל החלופי
    console.error(`empty answer from ${model}:`, why);
    throw new Error("Gemini empty");
  }
  try {
    return JSON.parse(text);
  } catch {
    // תשובה שנקטעה באמצע (JSON שבור): כמו תשובה ריקה, עוברים למודל החלופי
    console.error(`broken JSON from ${model}:`, why, text.length);
    throw new Error("Gemini parse");
  }
}

// שגיאות זמניות של המודל: מכסה (429), עומס או תקלה בצד של Google (5xx), או תשובה איטית מדי
function isTransient(err) {
  return err instanceof QuotaError || err.name === "TimeoutError" || err.name === "TypeError"
    || /^Gemini (5\d\d|empty)$/.test(err.message);
}

// קריאה אחת לכל עד BATCH_SIZE מוצרים. בשגיאה זמנית או ב-JSON שבור: ניסיון אחד עם המודל החלופי.
// state.primaryDown: הראשי כבר נכשל בבקשה הזו בשגיאה זמנית, אז שאר המנות לא מחכות לו שוב
async function askModel(input, state) {
  try {
    if (state.primaryDown && GEMINI_FALLBACK_MODEL) throw Object.assign(new Error("primary down"), { skip: true });
    return { answer: await callGemini(GEMINI_MODEL, input), model: GEMINI_MODEL };
  } catch (err) {
    if (!err.skip && !(isTransient(err) || err.message === "Gemini parse")) throw err;
    if (!GEMINI_FALLBACK_MODEL) throw err;
    if (isTransient(err)) state.primaryDown = true;
    if (!err.skip) console.error(`primary model failed (${err.message}), trying fallback`);
    return { answer: await callGemini(GEMINI_FALLBACK_MODEL, input), model: GEMINI_FALLBACK_MODEL };
  }
}

// בדיקת התשובה בקוד: כל suggested_item_code חייב להיות ברשימת המועמדים של אותו מוצר. אחרת null.
function checkAnswer(answer, jobs) {
  const byId = new Map(Array.isArray(answer) ? answer.filter((a) => a && typeof a === "object").map((a) => [String(a.id), a]) : []);
  return jobs.map((job, i) => {
    const a = byId.get(String(i));
    const code = typeof a?.suggested_item_code === "string" ? a.suggested_item_code.trim() : null;
    const pick = code ? job.candidates.find((c) => c.item_code === code) : null;
    // מוצר שנמכר רק ביחידות ("18 יחידות", לא "8 יחידות, 500 גרם"): חלופה רק עם כמות ידועה וקרובה (עד 20% הבדל).
    // כמות שלא ידועה נדחית, כי מארז קטן יותר היה מוריד את מחיר הסל בלי שהסל באמת זהה
    const want = String(job.product.size || "").trim().match(/^(\d+)\s*יחידות$/);
    const count = pick && want ? packCount(pick) : null;
    const wrongCount = Boolean(pick && want && (!count || Math.abs(count - Number(want[1])) > Number(want[1]) * 0.2));
    // המוצר נטול או דל לקטוז והחלופה בלי הפחתת לקטוז: לא חלופה (גם אם הטעם זהה)
    const noLactose = Boolean(pick) && lactoseLevel(job.product.name) > 0 && lactoseLevel(pick.item_name) === 0;
    const valid = Boolean(pick) && !wrongCount && !noLactose;
    let reason = typeof a?.reason === "string" ? a.reason.trim().slice(0, MAX_REASON) : "";
    // מילים באנגלית מהפרומפט או מהסכמה ("Missing", "null") לא מגיעות למשתמש. שם מותג באנגלית מהמוצר עצמו נשאר
    if (/\b(missing|candidate|null|none|id)\b/i.test(reason)) reason = valid ? "אותו סוג מוצר, בגודל הקרוב ביותר" : "";
    if (wrongCount) reason = "אין ברשת אריזה עם אותה כמות";
    else if (!valid) reason = code ? "לא נמצאה חלופה מתאימה ברשת" : reason || "לא נמצאה חלופה מתאימה ברשת";
    else if (isRazor(job.product.name)) reason = razorReason(pick);
    return { chain_id: job.chain_id, barcode: job.barcode, suggested_item_code: valid ? code : null, reason };
  });
}

async function solveBatch(jobs, state) {
  // מוצר בלי מועמדים לא נשלח למודל
  const ask = jobs.filter((j) => j.candidates.length);
  const results = jobs
    .filter((j) => !j.candidates.length)
    .map((j) => ({ chain_id: j.chain_id, barcode: j.barcode, suggested_item_code: null, reason: "אין ברשת מוצרים דומים", model: null }));
  if (!ask.length) return results;

  const input = ask.map((job, i) => ({
    id: String(i),
    missing: { name: job.product.name, size: job.product.size, manufacturer: job.product.manufacturer || null },
    candidates: job.candidates.map((c) => ({
      item_code: c.item_code,
      name: c.item_name,
      manufacturer: c.manufacturer,
      quantity: realQuantity(c),
      unit: c.unit,
    })),
  }));
  const { answer, model } = await askModel(input, state);
  return results.concat(checkAnswer(answer, ask).map((r) => ({ ...r, model })));
}

async function saveCache(results) {
  if (!results.length) return;
  const now = new Date().toISOString();
  await supabase("substitutes?on_conflict=chain_id,missing_barcode", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(
      results.map((r) => ({
        chain_id: r.chain_id,
        missing_barcode: r.barcode,
        suggested_item_code: r.suggested_item_code,
        reason: r.reason,
        model: r.model,
        created_at: now,
      }))
    ),
  });
}

function parsePairs(body) {
  const missing = body?.missing;
  if (!Array.isArray(missing) || !missing.length || missing.length > MAX_PAIRS) return null;
  const seen = new Set();
  const pairs = [];
  for (const m of missing) {
    if (!chainIds.has(m?.chain_id) || !byBarcode.has(m?.barcode)) return null;
    const k = key(m.chain_id, m.barcode);
    if (!seen.has(k)) pairs.push({ chain_id: m.chain_id, barcode: m.barcode });
    seen.add(k);
  }
  return pairs;
}

export default async function handler(req, res) {
  const allowed = setCors(req, res);

  if (!allowed) {
    return res.status(403).json({ error: "המקור לא מורשה" });
  }
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "רק POST" });
  }
  if (rateLimited(req)) {
    res.setHeader("Retry-After", String(RATE_WINDOW_MS / 1000));
    return res.status(429).json({ error: "יותר מדי בקשות. נסו שוב בעוד כמה דקות" });
  }

  const pairs = parsePairs(req.body);
  if (!pairs) {
    return res.status(400).json({ error: "בקשה לא תקינה" });
  }

  try {
    const cache = await readCache(pairs);
    const results = [];
    const jobs = [];
    for (const p of pairs) {
      const hit = cache.get(key(p.chain_id, p.barcode));
      // למוצרים במשקל אין חלופות בגרסה הזו
      if (byBarcode.get(p.barcode).unit === "kg") {
        results.push({ ...p, suggested_item_code: null, reason: "אין חלופה למוצרים במשקל", cached: false });
      } else if (isFormula(byBarcode.get(p.barcode))) {
        results.push({ ...p, suggested_item_code: null, reason: "לא מציעים חלופה לתחליף חלב לתינוקות", cached: false });
      } else if (hit) {
        results.push({ ...p, suggested_item_code: hit.suggested_item_code, reason: hit.reason, cached: true });
      } else {
        jobs.push({ ...p, product: byBarcode.get(p.barcode) });
      }
    }

    await Promise.all(jobs.map(async (job) => (job.candidates = await findCandidates(job.chain_id, job.product))));
    // פעם אחת לכל הבקשה, ולא לכל מוצר
    await completeNames(jobs.flatMap((job) => job.candidates)).catch(() => {});
    await addRazorNames(jobs).catch(() => {});
    // שוב אחרי השלמת השמות: "לנשים" יכול להיות בחלק שהרשת חתכה, או רק בשם של רשת אחרת
    for (const job of jobs) job.candidates = job.candidates.filter((row) => fitsRazor(row, job.product) && fitsKind(row, job.product));

    // מנה שנכשלה לא נשמרת, כדי שאפשר יהיה לנסות שוב. המוצרים בה חוזרים בלי חלופה.
    let downCode = null; // Gemini לא זמין: מנות שעוד לא נשלחו לא מחכות שוב
    const state = { primaryDown: false };
    const started = Date.now();
    const batches = [];
    for (let i = 0; i < jobs.length; i += BATCH_SIZE) batches.push(jobs.slice(i, i + BATCH_SIZE));
    const runBatch = async (batch) => {
      const stop = downCode || (Date.now() - started > REQUEST_BUDGET_MS ? "timeout" : null);
      if (stop) {
        for (const j of batch) {
          results.push({ chain_id: j.chain_id, barcode: j.barcode, suggested_item_code: null, reason: null, cached: false, error: stop });
        }
        return;
      }
      try {
        const solved = await solveBatch(batch, state);
        await saveCache(solved);
        for (const { model, ...r } of solved) results.push({ ...r, cached: false });
      } catch (err) {
        console.error("batch failed:", err.message);
        // קוד שגיאה קצר שלנו (למשל "Gemini 404"), בלי ההודעה הגולמית של הספק
        const code = /^(Gemini|Supabase) (\d+|empty)$/.test(err.message) ? err.message
          : err instanceof QuotaError ? "quota" : err.name === "TimeoutError" ? "timeout" : "parse";
        if (isTransient(err)) downCode = code;
        for (const j of batch) {
          results.push({ chain_id: j.chain_id, barcode: j.barcode, suggested_item_code: null, reason: null, cached: false, error: code });
        }
      }
    };
    // עד PARALLEL מנות בבת אחת: כל "עובד" לוקח את המנה הבאה בתור
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, async () => {
      while (next < batches.length) await runBatch(batches[next++]);
    }));

    return res.status(200).json({ results });
  } catch (err) {
    console.error("substitutes failed:", err.message);
    return res.status(500).json({ error: "לא הצלחנו לבדוק חלופות כרגע" });
  }
}
