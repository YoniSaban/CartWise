// הסניפים והקטלוג נמצאים בקבצים של האתר החי (data/chains.json, data/products.json), לא ב-Supabase.
// כמו המייל ב-n8n: הברקוד של מוצר בסניף הוא chain_codes[codes_from || chain_id] אם יש, אחרת הברקוד שלו.
const BASE = "https://cartwise.co.il/";

let cache = null;

async function getJson(path) {
  const res = await fetch(`${BASE}${path}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.json();
}

function codeFor(product, chain) {
  if (!product.chain_codes) return product.barcode;
  return product.chain_codes[chain.codes_from || chain.chain_id] || null;
}

// רשתות האונליין מוצגות בנפרד מהערים, כמו בבורר "איפה קונים?" באתר
export const ONLINE = "אונליין";
// רשימות מהשרת עם city: הערים לפי א-ב, ו"אונליין" אחרון
export const onlineLast = (list) => [...list].sort((a, b) => (a.city === ONLINE) - (b.city === ONLINE));

export async function loadCatalog({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  const [chains, products] = await Promise.all([getJson("data/chains.json"), getJson("data/products.json")]);
  // place: "אונליין" לרשת אונליין, ולסניף פיזי העיר שלו
  for (const c of chains) c.place = c.online ? ONLINE : c.city;
  // הסדר בכל הדשבורד: לפי עיר, ובתוך העיר לפי שם הרשת (א-ב). אונליין אחרון
  chains.sort((a, b) => Boolean(a.online) - Boolean(b.online) || a.city.localeCompare(b.city, "he") || a.name.localeCompare(b.name, "he"));
  const codes = {};
  const byCode = {};
  for (const c of chains) {
    const map = new Map();
    for (const p of products) {
      const code = codeFor(p, c);
      if (code) map.set(String(code), p);
    }
    codes[c.chain_id] = [...map.keys()];
    byCode[c.chain_id] = map;
  }
  const byBarcode = new Map(products.map((p) => [p.barcode, p]));
  const chainById = new Map(chains.map((c) => [c.chain_id, c]));
  cache = {
    chains,
    // מספר המוצרים בקטלוג של האתר, לכרטיס בבית
    productCount: products.length,
    codes,
    // הקטגוריות הקיימות באתר, לתפריט שינוי הקטגוריה בהצעות
    categories: [...new Set(products.map((p) => p.category).filter(Boolean))],
    chainIds: chains.map((c) => c.chain_id),
    chain: (id) => chainById.get(id),
    // מזהי סניפים באותו סדר (לרשימות שמגיעות מהשרת)
    sortIds: (ids) => {
      const order = new Map(chains.map((c, i) => [c.chain_id, i]));
      return [...ids].sort((a, b) => (order.get(a) ?? chains.length) - (order.get(b) ?? chains.length));
    },
    // שם המוצר לפי הקוד בסניף, או לפי הברקוד של הקטלוג
    product: (chainId, code) => byCode[chainId]?.get(String(code)) || byBarcode.get(String(code)) || null,
    // שם קצר של סניף: "שופרסל, תל אביב". ברשת אונליין השם כבר אומר את זה: "שופרסל אונליין"
    chainLabel: (id) => {
      const c = chainById.get(id);
      if (!c) return id;
      return c.online ? c.name : `${c.name}, ${c.place}`;
    },
    // תמונת מוצר מהאתר החי, או null
    image: (product) => (product?.image ? `${BASE}${product.image}` : null),
    logo: (id) => {
      const file = chainById.get(id)?.logo?.split("/").pop();
      return file ? `assets/chains/${file}` : null;
    },
  };
  return cache;
}
