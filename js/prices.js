// קריאת מחירים מ-Supabase דרך ה-REST API, עם המפתח הציבורי (קריאה בלבד)
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js?v=11";

// קטלוג גדול: הקודים נשלחים במנות (כדי שהכתובת לא תהיה ארוכה מדי), והתוצאות נקראות בדפים של 1,000 (התקרה של Supabase)
const CHUNK = 100;
const PAGE = 1000;

async function fetchByCodes(table, select, codes, chainIds, order) {
  const chunks = [];
  for (let i = 0; i < codes.length; i += CHUNK) chunks.push(codes.slice(i, i + CHUNK));
  const results = await Promise.all(chunks.map(async (chunk) => {
    const all = [];
    for (let offset = 0; ; offset += PAGE) {
      const params = new URLSearchParams({
        select,
        item_code: `in.(${chunk.join(",")})`,
        chain_id: `in.(${chainIds.join(",")})`,
        order,
        limit: String(PAGE),
        offset: String(offset),
      });
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${params}`, {
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      });
      if (!res.ok) throw new Error(`Supabase ${res.status}`);
      const rows = await res.json();
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  }));
  return results.flat();
}

// מחזיר את כל השורות של ברקודי הסל, בכל הרשתות: [{ chain_id, item_code, price, price_per_kg, loaded_at }]
export async function fetchPrices(barcodes, chainIds) {
  if (!barcodes.length) return [];
  return fetchByCodes("chain_items", "chain_id,item_code,price,price_per_kg,loaded_at", barcodes, chainIds, "chain_id,item_code");
}

// העדכון האחרון של כל רשת: השורה החדשה ביותר שלה. בקשה קטנה לכל רשת, במקביל. מחזיר Map chain_id -> loaded_at
export async function fetchChainUpdates(chainIds) {
  const latest = await Promise.all(chainIds.map(async (id) => {
    const params = new URLSearchParams({ select: "loaded_at", chain_id: `eq.${id}`, order: "loaded_at.desc", limit: "1" });
    const res = await fetch(`${SUPABASE_URL}/rest/v1/chain_items?${params}`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}`);
    return [id, (await res.json())[0]?.loaded_at ?? null];
  }));
  return new Map(latest.filter(([, at]) => at));
}

// הסל האוטומטי של העיר: נבנה ב-Supabase מחדש אחרי כל עדכון מחירים. מחזיר רשימת ברקודים לפי הסדר
export async function fetchAutoBasket(city) {
  const params = new URLSearchParams({ select: "barcode,position", city: `eq.${city}`, order: "position.asc" });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/auto_basket?${params}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}`);
  return (await res.json()).map((r) => r.barcode);
}

// המבצעים בתוקף של ברקודי הסל (מיילסטון 14). הטבלה מחזירה רק מבצעים בתוקף (הרשאות).
// מחזיר Map "chain_id:item_code" -> [מבצע]
export async function fetchPromos(codes, chainIds) {
  if (!codes.length) return new Map();
  const rows = await fetchByCodes("chain_promos", "chain_id,item_code,promo_id,description,kind,min_qty,bundle_price,discount_rate,max_qty,club_only,ends_at", codes, chainIds, "chain_id,item_code,promo_id");
  const promos = new Map();
  for (const p of rows) {
    const key = `${p.chain_id}:${p.item_code}`;
    if (!promos.has(key)) promos.set(key, []);
    promos.get(key).push(p);
  }
  return promos;
}

// התאמות מוצרים (מיילסטון 15): אותו מוצר עם קוד אחר בסניף. הטבלה מחזירה רק התאמות פעילות (הרשאות).
// מחזיר [{ chain_id, barcode, item_code }]
export async function fetchMatches() {
  const params = new URLSearchParams({ select: "chain_id,barcode,item_code" });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/product_matches?${params}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}`);
  return res.json();
}

// ריקולים (מיילסטון 18): הטבלה מחזירה רק ריקולים פעילים (הרשאות). פעיל עד שמסירים אותו בדשבורד.
// מחזיר Map ברקוד -> { title, url, source, published_at }, הכתבה האחרונה לכל מוצר
export async function fetchRecalls() {
  const params = new URLSearchParams({
    select: "barcode,title,url,source,published_at",
    order: "published_at.desc",
  });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/product_recalls?${params}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}`);
  const recalls = new Map();
  for (const r of await res.json()) if (!recalls.has(r.barcode)) recalls.set(r.barcode, r);
  return recalls;
}

// סף מהגדרות הדשבורד (public.setting, פתוחה למפתח הציבורי). אם הבקשה נכשלת, או שהמפתח עוד לא קיים: fallback
export async function fetchSetting(key, fallback) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/setting`, {
      method: "POST",
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: key }),
    });
    if (!res.ok) return fallback;
    const raw = await res.json();
    const value = Number(raw);
    return raw !== null && Number.isFinite(value) && value >= 0 ? value : fallback;
  } catch {
    return fallback;
  }
}
