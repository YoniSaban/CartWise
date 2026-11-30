// הסניפים והקטלוג נמצאים בקבצים של האתר החי (data/chains.json, data/products.json), לא ב-Supabase.
// כמו המייל ב-n8n: הברקוד של מוצר בסניף הוא chain_codes[codes_from || chain_id] אם יש, אחרת הברקוד שלו.
const BASE = "https://yonisaban.github.io/CartWise/";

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

export async function loadCatalog({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  const [chains, products] = await Promise.all([getJson("data/chains.json"), getJson("data/products.json")]);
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
    codes,
    chainIds: chains.map((c) => c.chain_id),
    chain: (id) => chainById.get(id),
    // שם המוצר לפי הקוד בסניף, או לפי הברקוד של הקטלוג
    product: (chainId, code) => byCode[chainId]?.get(String(code)) || byBarcode.get(String(code)) || null,
    // שם קצר של סניף: "שופרסל, תל אביב"
    chainLabel: (id) => {
      const c = chainById.get(id);
      return c ? `${c.name}, ${c.city}` : id;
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
