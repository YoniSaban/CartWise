// רשימת הקניות (מיילסטון 28): צילום של התוצאה שנבחרה, שמור בטלפון במפתח נפרד מהסל.
// שינוי בסל לא משנה את הרשימה. הרשימה נמחקת רק ב"סיימתי לקנות".
// הסכומים באגורות. המחירים רק מהשורות של ההשוואה: shelf הוא מחיר המדף ליחידה (או לק"ג),
// promos המבצעים של השורה ברשת, ו-subPrice מחיר החלופה שאושרה. פריט חופשי ומוצר חסר: בלי מחיר.
import { promoLine } from "./compare.js?v=20";

const STORAGE_KEY = "cartwise_list";
export const MAX_QTY = 99;
const KG_STEP = 0.5;
const FREE_MAX = 40;
const FREE_LEN = 60;
export const OLD_MS = 7 * 24 * 60 * 60 * 1000;

let list = null;

function save() {
  try {
    if (list) localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // localStorage לא זמין (גלישה פרטית): הרשימה עובדת, רק לא נשמרת
  }
}

// רשימה שמורה שנראית תקינה. אחרת: אין רשימה
function valid(x) {
  return x && x.v === 1 && Array.isArray(x.groups) && Array.isArray(x.lines) && Array.isArray(x.free) && Array.isArray(x.missing);
}

export function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    list = valid(saved) ? saved : null;
  } catch {
    list = null;
  }
  return list;
}

export function get() {
  return list;
}

export function create(snapshot) {
  list = { v: 1, ...snapshot };
  save();
  return list;
}

export function clear() {
  list = null;
  save();
}

function find(id) {
  return list?.lines.find((l) => l.id === id) ?? list?.free.find((f) => f.id === id) ?? null;
}

// מחיר השורה בכמות הנוכחית. null: אין מחיר
export function lineAmount(line) {
  if (line.subPrice != null) return Math.round(line.subPrice * line.qty);
  if (line.shelf == null) return null;
  return promoLine(line.shelf, line.qty, line.promos || [], Boolean(line.kg)).amount;
}

// המבצע שחל על השורה בכמות הנוכחית, אם יש
export function linePromo(line) {
  if (line.subPrice != null || line.shelf == null) return null;
  return promoLine(line.shelf, line.qty, line.promos || [], Boolean(line.kg)).promo;
}

export function toggle(id) {
  const item = find(id);
  if (!item) return;
  item.done = !item.done;
  save();
}

function step(line) {
  return line.kg ? KG_STEP : 1;
}

export function minQty(line) {
  return step(line);
}

// direction: 1 או -1. מחזיר את הכמות החדשה, או 0 כשהקטנה תוריד מתחת למינימום (ואז השורה לא משתנה)
export function changeQty(id, direction) {
  const line = list?.lines.find((l) => l.id === id);
  if (!line) return null;
  const next = Math.round((line.qty + direction * step(line)) / step(line)) * step(line);
  if (next < step(line)) return 0;
  line.qty = Math.min(MAX_QTY, next);
  save();
  return line.qty;
}

export function remove(id) {
  if (!list) return;
  list.lines = list.lines.filter((l) => l.id !== id);
  list.free = list.free.filter((f) => f.id !== id);
  save();
}

// פריט חופשי שלא בקטלוג, בלי מחיר. מחזיר את הפריט, או null אם השם ריק או שיש יותר מדי
export function addFree(name) {
  const text = String(name || "").replace(/\s+/g, " ").trim().slice(0, FREE_LEN);
  if (!list || !text || list.free.length >= FREE_MAX) return null;
  const id = `f${Date.now().toString(36)}${list.free.length}`;
  const item = { id, name: text, done: false };
  list.free.push(item);
  save();
  return item;
}

export function setCounted(value) {
  if (!list) return;
  list.counted = value;
  save();
}

// כל מה שאפשר לסמן: שורות עם מחיר ופריטים חופשיים. "חסר כאן" לא נספר
export function totals() {
  const all = [...(list?.lines ?? []), ...(list?.free ?? [])];
  let total = 0;
  let left = 0;
  let paid = 0;
  for (const l of list?.lines ?? []) {
    const a = lineAmount(l);
    if (a == null) continue;
    total += a;
    if (l.done) paid += a;
    else left += a;
  }
  const done = all.filter((x) => x.done).length;
  return { total, left, paid, done, count: all.length, open: all.length - done };
}

// הסכום של רשת אחת בסל מפוצל
export function groupTotal(index) {
  return (list?.lines ?? []).filter((l) => l.group === index).reduce((s, l) => s + (lineAmount(l) ?? 0), 0);
}
