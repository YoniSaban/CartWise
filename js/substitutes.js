// קריאה ל-/api/substitutes, ואז השם והמחיר של כל חלופה מ-Supabase.
// המחיר מגיע רק מ-chain_items, אף פעם לא מהמודל.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, FUNCTION_URL } from "./config.js?v=11";
import { splitUnavailable } from "./compare.js?v=23";

const MAX_PAIRS = 67;

// pairs: [{ chain_id, barcode }]. מחזיר [{ chain_id, barcode, suggested_item_code, reason, error? }]
async function requestSubstitutes(pairs) {
  // הפונקציה מקבלת עד 67 זוגות בבקשה אחת: סל גדול בעיר עם הרבה סניפים נשלח בכמה בקשות
  if (pairs.length > MAX_PAIRS) {
    const parts = [];
    let failure = null;
    for (let i = 0; i < pairs.length; i += MAX_PAIRS) {
      const part = pairs.slice(i, i + MAX_PAIRS);
      try {
        parts.push(await requestSubstitutes(part));
      } catch (err) {
        // חלק שנכשל לא מוחק את מה שכבר נמצא
        failure = err;
        parts.push(part.map((p) => ({ ...p, suggested_item_code: null, reason: null, error: true })));
      }
    }
    if (failure && parts.flat().every((r) => r.error)) throw failure;
    return parts.flat();
  }
  const res = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ missing: pairs }),
  });
  if (res.status === 429) throw Object.assign(new Error("rate limited"), { rateLimited: true });
  if (!res.ok) throw new Error(`function ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.results)) throw new Error("bad response");
  return data.results;
}

async function fetchItems(chainId, codes) {
  const params = new URLSearchParams({
    select: "chain_id,item_code,item_name,price,quantity,unit,loaded_at",
    chain_id: `eq.${chainId}`,
    item_code: `in.(${codes.join(",")})`,
  });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/chain_items?${params}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}`);
  return res.json();
}

// רשת שחותכת שמות ב-20 תווים משאירה שם לא ברור ("פאולנר ביתר חיטה מעו"). לאותו ברקוד לוקחים שם מלא
// מרשת אחרת: זה שיש בו הכי הרבה מהמילים של השם הקטוע, ואם שווה, הארוך. קוד פנימי של רשת (קצר) לא משווים
const CUT_LENGTHS = [19, 20];

async function completeNames(rows) {
  const cut = rows.filter((r) => r.item_code.length >= 12 && CUT_LENGTHS.includes(r.item_name.trim().length));
  if (!cut.length) return;
  const params = new URLSearchParams({
    select: "item_code,item_name",
    item_code: `in.(${[...new Set(cut.map((r) => r.item_code))].join(",")})`,
  });
  const res = await fetch(`${SUPABASE_URL}/rest/v1/chain_items?${params}`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!res.ok) return;
  const names = await res.json();
  for (const row of cut) {
    const words = row.item_name.trim().split(/\s+/);
    const shared = (name) => words.filter((w) => name.includes(w)).length;
    const [best] = names
      .filter((n) => n.item_code === row.item_code && n.item_name.trim().length > 20)
      .map((n) => n.item_name.trim())
      .sort((a, b) => shared(b) - shared(a) || b.length - a.length);
    if (best) row.item_name = best;
  }
}

// מחזיר Map "chain:barcode" -> { chain_id, barcode, item: { item_code, item_name, price, quantity, unit } | null, reason, error }
// חלופה שאין לה מחיר ב-chain_items נחשבת "אין חלופה", וגם חלופה שהרשת הפסיקה למכור (מחיר ישן).
// updates: Map chain_id -> loaded_at האחרון של הרשת (fetchChainUpdates)
export async function findSubstitutes(pairs, updates = new Map()) {
  const results = await requestSubstitutes(pairs);

  const codesByChain = new Map();
  for (const r of results) {
    if (!r.suggested_item_code) continue;
    if (!codesByChain.has(r.chain_id)) codesByChain.set(r.chain_id, []);
    codesByChain.get(r.chain_id).push(r.suggested_item_code);
  }
  const items = new Map();
  await Promise.all(
    [...codesByChain].map(async ([chainId, codes]) => {
      const { fresh } = splitUnavailable(await fetchItems(chainId, [...new Set(codes)]), updates);
      for (const row of fresh) {
        if (row.price != null) items.set(`${chainId}:${row.item_code}`, row);
      }
    })
  );
  // שם מלא הוא רק תוספת: כשל כאן משאיר את השם של הרשת
  await completeNames([...items.values()]).catch(() => {});

  const found = new Map();
  for (const r of results) {
    const item = r.suggested_item_code ? items.get(`${r.chain_id}:${r.suggested_item_code}`) ?? null : null;
    found.set(`${r.chain_id}:${r.barcode}`, {
      chain_id: r.chain_id,
      barcode: r.barcode,
      item,
      reason: r.reason,
      error: Boolean(r.error),
    });
  }
  return found;
}
