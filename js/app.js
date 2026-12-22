// מעבר בין מסכים: "בניית סל", "הסל שלי", "המלצת חלופות", "הסל הזול שלכם" (התוצאות) ו"מבצעים"
import * as basket from "./basket.js?v=15";
import { fetchAutoBasket, fetchChainUpdates, fetchMatches, fetchPrices, fetchPromos, fetchRecalls, fetchSetting } from "./prices.js?v=21";
import { allCodes, codeIn, compareBasket, formatPrice, isFormula, itemSize as chainSize, parseSizeText, promoAmount, splitBasket, sizeInName, splitUnavailable, unitPrice } from "./compare.js?v=25";
import { findSubstitutes } from "./substitutes.js?v=22";
import * as auth from "./auth.js?v=1";
import * as community from "./community.js?v=5";
import * as shoppingList from "./list.js?v=8";
import * as tips from "./tips.js?v=5";
import { subcategories, subcategory } from "./subcats.js?v=10";

const $ = (id) => document.getElementById(id);

let products = [];
// כל הסניפים מ-chains.json, והסניפים של המקום שנבחר: עיר (סניפים פיזיים בלבד) או "אונליין". ההשוואה רק ביניהם
let allChains = [];
let chains = [];
let byBarcode = new Map();
let matchesReady = Promise.resolve();
// ריקולים פעילים (מיילסטון 18): ברקוד -> { title, url, source, published_at }
let recalls = new Map();
let activeCategory = null;
// תת-הקטגוריה שנבחרה בתוך activeCategory (מיילסטון 39). null: כל הקטגוריה
let activeSub = null;
// כמה מוצרים מוצגים בכל קטגוריה לפני "הצג עוד", ואילו קטגוריות כבר נפתחו
const CATEGORY_PREVIEW = 12;
const expandedCats = new Set();
let autoBarcodes = [];

// ההשוואה האחרונה: הסל, המחירים מ-Supabase, וההצעות לחלופות ("chain:barcode" -> הצעה)
let lastItems = [];
let lastCity = null; // העיר של ההשוואה האחרונה
let lastRows = [];
// המבצעים בתוקף של הסל (מיילסטון 14). null: לא נטענו, ואז מחירי מדף בלבד
let lastPromos = null;
// סל מפוצל מוצג רק כשהוא חוסך לפחות כך (₪) מול הסל הזול ברשת אחת. נקבע בהגדרות הדשבורד (split_min_saving)
let splitMinSaving = 50;
fetchSetting("split_min_saving", 50).then((v) => { splitMinSaving = v; });
// מוצרים שהרשת הפסיקה למכור ("chain_id:item_code"), והעדכון האחרון של כל רשת (chain_id -> loaded_at)
let lastUnavailable = new Set();
let lastUpdates = new Map();
let suggestions = new Map();
// דיווחי "מצאתי זול יותר" מאושרים ובתוקף: "chain_id:barcode" -> מחיר בשקלים
let lastReports = new Map();
// האם כבר נספרה קנייה במונה בהשוואה הנוכחית ("chain" / "split")
let lastSaved = null;
// מזהה ההשוואה הנוכחית. רשימת קניות שנוצרה ממנה זוכרת אותו, כדי שהחיסכון לא ייספר פעמיים
let compareId = "";
// ההשוואה של הקנייה האחרונה שנספרה במונה, גם אחרי חזרה מ-Google. ביטול מהתפריט מחזיר את הרשימה שלה ל"לא נספר"
let lastCountedId = "";
// מוצרים שלא נמצאו באף רשת בהשוואה הנוכחית. ברשימת הקניות הם ב"חסר כאן"
let lastNotFound = [];

// החיפוש מתעלם מגרשיים, ממרכאות ומרווחים מיותרים: קוטג' = קוטג
function normalize(text) {
  return text.replace(/['"׳״`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

// החיפוש בודק את שם המוצר, מילות המפתח והיצרן: "מיץ" מוצא גם את פריגת.
// כמה מילים נמצאות בכל סדר: "פרה אגוזים" מוצא "שוקולד פרה חלב עם שברי אגוזים"
function searchTexts(p) {
  return [p.name, p.manufacturer, ...(p.keywords || [])].filter(Boolean).map(normalize);
}

// גם הגודל: "קוקה קולה 1 ליטר". בגודל המילה חייבת להיות שלמה, כדי ש"1" לא ימצא "1.5"
function matches(p, query) {
  if (inSection(p, query)) return true;
  const texts = searchTexts(p);
  const size = normalize(String(p.size)).split(/[\s*]+/);
  return query.replace(/(\d)(?=[א-ת])/g, "$1 ").split(" ")
    .every((word) => size.includes(word) || texts.some((text) => text.includes(word)));
}

// מילה שלמה: אחת המילים בשם, ביצרן או במילות המפתח היא המילה שחיפשו (גם עם ו/ה/ב/ל/מ/ש/כ לפניה).
// "חלב" מוצא "חלב 3%" ו"משקה חלב", אבל לא "חלבון" ולא "תחליב". בכמה מילים כל אחת צריכה להיות שלמה, ומספר ("3%") מספיק שמופיע
function wholeWord(p, query) {
  if (inSection(p, query)) return true;
  const texts = searchTexts(p);
  const words = texts.flatMap((text) => text.split(/[\s,.\-()%0-9]+/));
  return query.split(" ").every((word) => (/\d/.test(word)
    ? texts.some((text) => text.includes(word))
    : words.some((w) => w === word || (w.length === word.length + 1 && "והבלמשכ".includes(w[0]) && w.slice(1) === word))));
}

// המילה היא שם של קטגוריה או תת-קטגוריה ("ממרחים", "יוגורטים"): כל המוצרים שבה הם תוצאות
const sections = new WeakMap();
function inSection(p, query) {
  if (!sections.has(p)) sections.set(p, [p.category, subcategory(p)].filter(Boolean).map(normalize));
  return sections.get(p).includes(query);
}

// סדר תוצאות החיפוש: קודם שם שמתחיל במילה, אחריו מוצר שהקטגוריה או תת-הקטגוריה שלו היא המילה ("בשר" -> המבורגר לפני נקניק),
// (פירות וירקות טריים לפני קפואים: "פירות" -> בננות לפני פירות יער קפואים),
// ואחריו מוצר שמילת מפתח שלו היא המילה ("חלב" -> חלב לפני תחליב רחצה עם חלב).
// בכמה מילים: קודם שם שמכיל אותן ברצף, אחר כך שם שמכיל את כולן
function rank(p, query) {
  const keys = (p.keywords || []).map(normalize);
  const name = normalize(p.name);
  const words = name.split(/\s+/);
  if (name === query) return -2;
  if (words[0] === query || (query.includes(" ") && name.startsWith(query))) return -1;
  if (p.category === "ירקות ופירות" && keys.includes(query)) return -0.75;
  if (inSection(p, query)) return -0.5;
  if (words[0].startsWith(query) || keys.includes(query) || (query.includes(" ") && name.includes(query))) return 0;
  if (keys.some((k) => k.startsWith(query))) return 1;
  if (query.split(" ").every((word) => words.includes(word))) return 2;
  return 3;
}

// בחיפוש, טואלטיקה וניקיון אחרי כל השאר: "חלב" מציג את החלב לפני סבון "חלב ודבש"
const NOT_FOOD = new Set(["היגיינה אישית", "טואלטיקה וניקיון"]);

// השם מבודד (FSI...PDI), כדי שמילה באנגלית בסוף השם ("XL") לא תקפוץ אחרי הנקודה
function label(p) {
  // רווח קשיח לפני הנקודה: אם השורה נשברת, הנקודה נשארת בסוף השם ולא פותחת שורה חדשה ("· 150 גרם")
  return `⁨${p.name}⁩\u00a0· ${String(p.size).replace(/ /g, "\u00a0")}`;
}

function announce(text) {
  $("announcer").textContent = text;
}

// כמות להצגה: "3" ליחידות, "1.5 ק"ג" למוצר במשקל
function qtyText(barcode, qty) {
  return byBarcode.get(barcode)?.unit === "kg" ? `${qty} ק"ג` : String(qty);
}

function countText(n) {
  return n === 1 ? "מוצר אחד" : `${n} מוצרים`;
}

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    node.setAttribute(k, v === true ? "" : v);
  }
  if (text != null) node.textContent = text;
  return node;
}

function productInfo(p, withMeta) {
  const info = el("div", { class: "item-info" });
  info.append(el("span", { class: "item-name" }, label(p)));
  // השורה הקטנה: היצרן, ואם אין, הקטגוריה
  if (withMeta) info.append(el("span", { class: "item-meta" }, p.manufacturer || p.category));
  const note = recallNote(p);
  if (note) info.append(note);
  return info;
}

// הודעת ריקול מתחת לשם המוצר, עם קישור לכתבה. מוצר בריקול אי אפשר להוסיף לסל
// short: בכרטיס הקטן בגריד, הודעה קצרה
function recallNote(p, short = false) {
  const r = recalls.get(p.barcode);
  if (!r) return null;
  const note = el("p", { class: "recall-note" });
  if (short) note.append(el("strong", {}, "⚠ ריקול: אי אפשר להוסיף לסל. "));
  else note.append(el("strong", {}, "⚠ ריקול: "), "פורסם ריקול למוצר הזה. בדקו אם הוא נוגע לאריזה שלכם. ");
  if (/^https:\/\//.test(r.url)) {
    note.append(el("a", { href: r.url, target: "_blank", rel: "noopener", "aria-label": `פרטי הריקול של ${p.name} בכתבה (נפתח בחלון חדש)` }, short ? "פרטים" : "לפרטים בכתבה"));
  }
  return note;
}

// מסמן כרטיס לפי מצב הסל. נקרא גם אחרי לחיצה, בלי לצייר מחדש את כל הגריד: ציור מחדש מזיז את הרשימה
function markCard(btn, p) {
  const inBasket = basket.has(p.barcode);
  const recalled = recalls.has(p.barcode);
  btn.parentElement.classList.toggle("in-basket", inBasket);
  // לחיצה על מוצר שכבר בסל מוציאה אותו מהסל. מוצר בריקול לא נכנס לסל
  btn.setAttribute("aria-label", recalled ? `${p.name}. פורסם ריקול, אי אפשר להוסיף לסל` : inBasket ? `${p.name} בסל. לחצו כדי להסיר` : `הוסף ${p.name} לסל`);
  btn.setAttribute("aria-pressed", String(inBasket));
  const badge = btn.querySelector(".add-badge");
  if (badge) badge.textContent = inBasket ? "✓" : "+";
}

function renderProducts() {
  const query = normalize($("search").value);
  let shown = products.filter(
    (p) => (!activeCategory || p.category === activeCategory) && (!activeSub || subcategory(p) === activeSub) && (!query || matches(p, query))
  );
  // כשיש מוצרים עם המילה השלמה, רק הם מוצגים. בזמן הקלדה ("חל") עדיין מוצג כל מה שמכיל את האותיות
  const whole = query ? shown.filter((p) => wholeWord(p, query)) : [];
  if (whole.length) shown = whole;
  // מוצרים מאותה קטגוריה זה ליד זה, בסדר של כפתורי הקטגוריה, ובתוך הקטגוריה לפי שם. בחיפוש, ההתאמה קודמת
  const order = categoryOrder();
  shown.sort((a, b) =>
    (query ? NOT_FOOD.has(a.category) - NOT_FOOD.has(b.category) || rank(a, query) - rank(b, query) : 0) ||
    order.indexOf(a.category) - order.indexOf(b.category) ||
    a.name.localeCompare(b.name, "he"));
  const list = $("products");
  list.replaceChildren();
  // בלי חיפוש: כותרת לכל קטגוריה. בחיפוש הסדר לפי ההתאמה, ולכן רשימה אחת בלי כותרות
  let group = null;
  let grid = null;
  // בכל המוצרים (בלי חיפוש ובלי קטגוריה): עד CATEGORY_PREVIEW בכל קטגוריה, וכפתור "הצג עוד" (גרשון)
  const preview = !query && !activeCategory;
  const counts = new Map();
  for (const p of shown) counts.set(p.category, (counts.get(p.category) || 0) + 1);
  let inGroup = 0;
  const openGroup = (category) => {
    group = category;
    inGroup = 0;
    const item = el("li", { class: "category-group" });
    grid = el("ul", { class: "list products" });
    if (category) {
      grid.setAttribute("aria-label", activeSub ?? category);
      const title = el("h3", { class: "category-title" }, activeSub ?? category);
      title.append(" ", el("span", { class: "category-count" }, `(${counts.get(category)})`));
      item.append(title);
    }
    item.append(grid);
    const hidden = preview && !expandedCats.has(category) ? counts.get(category) - CATEGORY_PREVIEW : 0;
    if (hidden > 0) {
      item.append(el("button", { type: "button", class: "btn-secondary btn-more", "data-action": "more", "data-category": category },
        hidden === 1 ? "הצג עוד מוצר אחד" : `הצג עוד ${hidden} מוצרים`));
    }
    list.append(item);
  };

  // כרטיס לכל מוצר: תמונה גדולה עם "+" בפינה. כל התמונה היא כפתור אחד שמוסיף לסל
  for (const p of shown) {
    const category = query ? "" : p.category;
    if (!grid || category !== group) openGroup(category);
    if (preview && !expandedCats.has(category) && inGroup >= CATEGORY_PREVIEW) continue;
    inGroup++;
    const recalled = recalls.has(p.barcode);
    const li = el("li", { class: recalled ? "product-card recalled" : "product-card" });
    const btn = el("button", {
      type: "button",
      class: "product-add",
      "data-action": "add",
      "data-barcode": p.barcode,
    });
    if (recalled) btn.setAttribute("aria-disabled", "true");
    btn.append(
      el("img", { src: p.image, alt: p.name, loading: "lazy", width: 200, height: 200 })
    );
    if (!recalled) btn.append(el("span", { class: "add-badge", "aria-hidden": "true" }, "+"));
    if (recalled) btn.append(el("span", { class: "recall-badge", "aria-hidden": "true" }, "ריקול"));
    const info = el("div", { class: "product-info" });
    info.append(
      el("span", { class: "item-name" }, p.name),
      el("span", { class: "item-meta" }, [p.size, p.manufacturer].filter(Boolean).join(" · "))
    );
    const note = recallNote(p, true);
    if (note) info.append(note);
    li.append(btn, info);
    markCard(btn, p);
    grid.append(li);
  }

  // בחיפוש: כמה מוצרים נמצאו, כדי שיהיה ברור כמה יש לגלול (גרשון)
  const status = !shown.length ? "לא נמצאו מוצרים"
    : !query ? "" : shown.length === 1 ? "נמצא מוצר אחד" : `נמצאו ${shown.length} מוצרים`;
  // רק כשהטקסט השתנה, כדי שקורא מסך לא יכריז אותו שוב אחרי כל + או − בסל
  if ($("products-status").textContent !== status) $("products-status").textContent = status;
  $("request-hint").hidden = Boolean(shown.length) || !query;
}

// ---- מעקב הוספות ומבצעים ----

const ADDS_KEY = "cartwise-adds";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// הוספה ידנית לסל נשלחת ל-Supabase בלי זהות: עיר וברקוד.
// אותו מוצר מאותו דפדפן נספר פעם בשבוע, כדי שהוספה והסרה חוזרות לא ינפחו את הדירוג
function trackAdd(barcode) {
  const city = $("city").value;
  const key = `${city}:${barcode}`;
  const now = Date.now();
  let seen = {};
  try {
    seen = JSON.parse(localStorage.getItem(ADDS_KEY)) || {};
  } catch {
    seen = {};
  }
  for (const k of Object.keys(seen)) if (!(now - seen[k] < WEEK_MS)) delete seen[k];
  if (seen[key]) return;
  seen[key] = now;
  try {
    localStorage.setItem(ADDS_KEY, JSON.stringify(seen));
  } catch {
    // localStorage לא זמין: נספר בכל זאת
  }
  community.logBasketAdd(city, barcode).catch(() => {});
}

// ---- מסך המבצעים (מיילסטון 34) ----
// כל מוצרי הקטלוג שיש עליהם מבצע בסניף של רשת אחת בעיר, מההנחה הגדולה לקטנה.
// לכל מוצר בכל סניף: המבצע עם המחיר ליחידה הכי נמוך. מבצע מועדון מוצג רק כשאין מבצע לכולם.
// לחיצה מוסיפה לסל את כל כמות המבצע ("4 ב-15" מוסיף 4), ולחיצה נוספת מסירה.
// מוצר במשקל: המחיר לק"ג, ולחיצה מוסיפה ק"ג אחד, כמו בגריד
// promoState: המבצעים של העיר. נטענים פעם אחת לכל עיר, ומעבר בין רשתות מיידי
let promoState = { city: null, loading: false, error: false, deals: [] };
let promoChain = null;
let promoCategory = null;
let scrollToChain = false;
// המקום ברשימת הקניות לפני מעבר למבצעים, כדי לחזור אליו
let listScrollY = null;

const dealQty = (deal) => (deal.kg ? 1 : Math.min(basket.MAX_QTY, Math.max(1, Number(deal.promo.min_qty) || 1)));

// "ב" לפני שם רשת: "בשופרסל", ולפני שם באנגלית עם מקף: "ב-AM:PM"
function inName(name) {
  return /^[\u0590-\u05FF]/.test(name) ? `ב${name}` : `ב-\u2068${name}\u2069`;
}

function shortDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${d.getDate()}.${d.getMonth() + 1}`;
}

function bestDeal(p, chain, price, list) {
  let best = null;
  for (const promo of list) {
    const qty = p.unit === "kg" ? 1 : Math.max(1, Number(promo.min_qty) || 1);
    const amount = promoAmount(price, qty, promo, p.unit === "kg");
    if (amount == null) continue;
    const off = 1 - amount / (price * qty);
    const unit = amount / qty;
    if (!(off > 0)) continue;
    const club = Boolean(promo.club_only);
    // מבצע לכולם קודם למבצע מועדון. בין שניים מאותו סוג: המחיר ליחידה הכי נמוך
    const better = !best || (best.club && !club) || (best.club === club && (unit < best.unit || (unit === best.unit && off > best.off)));
    if (better) best = { barcode: p.barcode, chainId: chain.chain_id, promo, club, off, unit, shelf: price, kg: p.unit === "kg" };
  }
  return best;
}

let promoRequest = 0;
async function loadPromos() {
  const request = ++promoRequest;
  const city = $("city").value;
  const cityChains = chains;
  promoState = { city, loading: true, error: false, deals: [] };
  promoCategory = null;
  renderPromos();
  let found = [];
  let error = false;
  try {
    await matchesReady;
    const codes = [...new Set(products.flatMap((p) => cityChains.map((c) => codeIn(c, p))))];
    const ids = cityChains.map((c) => c.chain_id);
    // קודם המבצעים, ואז מחירים רק לקודים שיש עליהם מבצע. כך הבקשה קטנה גם כשהקטלוג גדל
    const [promos, updates] = await Promise.all([fetchPromos(codes, ids), fetchChainUpdates(ids)]);
    const promoCodes = [...new Set([...promos.keys()].map((k) => k.slice(k.indexOf(":") + 1)))];
    const rows = await fetchPrices(promoCodes, ids);
    // מוצר שהרשת הפסיקה למכור לא מוצג במבצע, כמו בהשוואה
    const shelf = new Map(splitUnavailable(rows, updates).fresh.map((r) => [`${r.chain_id}:${r.item_code}`, r]));
    for (const p of products) {
      for (const chain of cityChains) {
        const key = `${chain.chain_id}:${codeIn(chain, p)}`;
        const row = shelf.get(key);
        const price = Math.round(Number(p.unit === "kg" ? row?.price_per_kg : row?.price) * 100);
        if (!price) continue;
        const deal = bestDeal(p, chain, price, promos.get(key) || []);
        if (deal) found.push(deal);
      }
    }
  } catch {
    found = [];
    error = true;
  }
  if (request !== promoRequest) return;
  promoState = { city, loading: false, error, deals: found.sort((a, b) => b.off - a.off) };
  renderPromos();
}

// המבצעים שמוצגים: בלי מוצרים בריקול
function visibleDeals(chainId) {
  return promoState.deals.filter((d) => d.chainId === chainId && !recalls.has(d.barcode) && byBarcode.has(d.barcode));
}

function findDeal(barcode) {
  return visibleDeals(promoChain).find((d) => d.barcode === barcode);
}

function renderPromoChains() {
  const box = $("promos-chains");
  box.replaceChildren();
  for (const chain of chains) {
    const pressed = chain.chain_id === promoChain;
    const n = promoState.loading || promoState.error ? null : visibleDeals(chain.chain_id).length;
    const btn = el("button", {
      type: "button",
      class: "promo-chain",
      "data-chain": chain.chain_id,
      "aria-pressed": String(pressed),
      "aria-label": n == null ? chain.name : `${chain.name}, ${n === 1 ? "מבצע אחד" : `${n} מבצעים`}`,
    });
    if (chain.logo) {
      const logo = el("img", { class: "promo-chain-logo", src: chain.logo, alt: "", width: 72, height: 22 });
      logo.addEventListener("error", () => { logo.hidden = true; });
      btn.append(logo);
    }
    btn.append(el("span", { class: "promo-chain-name" }, chain.name));
    if (n != null) btn.append(el("span", { class: "promo-chain-count", "aria-hidden": "true" }, String(n)));
    box.append(btn);
  }
  // אחרי החלפת עיר נבחרת רשת אחרת: מגלגלים את הפס כך שהכפתור שלה נראה (רק בפס, בלי להזיז את הדף)
  const on = box.querySelector('[aria-pressed="true"]');
  if (on && !$("screen-promos").hidden) {
    const b = box.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (r.left < b.left) box.scrollBy({ left: r.left - b.left - 8 });
    else if (r.right > b.right) box.scrollBy({ left: r.right - b.right + 8 });
  }
}

function renderPromoCats(deals) {
  const box = $("promos-cats");
  box.replaceChildren();
  const cats = [...new Set(deals.map((d) => byBarcode.get(d.barcode).category))];
  if (promoCategory && !cats.includes(promoCategory)) promoCategory = null;
  box.hidden = cats.length < 2;
  for (const cat of [null, ...cats]) {
    box.append(el("button", { type: "button", class: "chip", "data-cat": cat ?? "", "aria-pressed": String(cat === promoCategory) }, cat ?? "הכל"));
  }
}

function promoCard(deal) {
  const p = byBarcode.get(deal.barcode);
  const inBasket = basket.has(p.barcode);
  const qty = dealQty(deal);
  const per = deal.kg ? ' לק"ג' : "";
  const text = dealText(deal.promo, deal.kg);
  const li = el("li", { class: ["product-card", "promo-card", inBasket && "in-basket"].filter(Boolean).join(" ") });
  const btn = el("button", {
    type: "button",
    class: "product-add",
    "data-action": "deal",
    "data-barcode": p.barcode,
    "aria-label": inBasket ? `${p.name} בסל. לחצו כדי להסיר`
      : `${p.name}, ${text}${deal.club ? ", למועדון" : ""}. הוסף לסל${qty > 1 ? ` ${qty} יחידות` : ""}`,
    "aria-pressed": String(inBasket),
  });
  btn.append(
    el("img", { src: p.image, alt: "", loading: "lazy", width: 200, height: 200 }),
    el("span", { class: "add-badge", "aria-hidden": "true" }, inBasket ? "✓" : "+")
  );
  const info = el("div", { class: "product-info" });
  info.append(
    el("span", { class: "item-name" }, p.name),
    el("span", { class: "item-meta" }, [p.size, p.manufacturer].filter(Boolean).join(" · ")),
    el("span", { class: "promo-deal" }, text)
  );
  if (deal.club) {
    info.append(el("span", { class: "promo-tags" }, null));
    info.lastChild.append(el("span", { class: "tag tag-club" }, "למועדון"));
  }
  info.append(el("span", { class: "promo-price" }, `מחיר מדף ${formatPrice(deal.shelf)}${per}`));
  const inQty = inBasket ? basket.items().find((it) => it.barcode === p.barcode)?.qty : null;
  if (!deal.kg && deal.promo.kind !== "unit" && Number(deal.promo.min_qty) > 1) info.append(el("span", { class: "promo-price" }, `${formatPrice(Math.round(deal.unit))} ליחידה במבצע`));
  const until = deal.promo.ends_at ? shortDate(deal.promo.ends_at) : "";
  if (until) info.append(el("span", { class: "promo-until" }, `המבצע בתוקף עד ${until}`));
  // כמה נכנס לסל: לחיצה על "4 ב-15" מכניסה 4
  if (inQty) info.append(el("span", { class: "promo-in-basket" }, `✓ בסל: ${deal.kg ? `${inQty} ק"ג` : `${inQty} יח'`}`));
  li.append(btn, info);
  return li;
}

function renderPromos() {
  if ($("screen-promos").hidden) return;
  if (!chains.some((c) => c.chain_id === promoChain)) promoChain = chains[0]?.chain_id ?? null;
  renderPromoChains();
  // אחרי פתיחת המסך: הרשת שנבחרה נראית בשורה, גם כשהיא בסוף. בלי גלילה של הדף
  if (scrollToChain) {
    const btn = document.querySelector('#promos-chains [aria-pressed="true"]');
    const box = $("promos-chains");
    if (btn) box.scrollLeft += btn.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - btn.offsetWidth) / 2;
    if (!promoState.loading) scrollToChain = false;
  }
  const chain = chains.find((c) => c.chain_id === promoChain);
  $("promos-store").textContent = chain ? [`${chain.name}, ${chain.store_name}`, deliveryArea(chain)].filter(Boolean).join(" · ") : "";
  const list = $("promos-list");
  list.replaceChildren();
  const status = $("promos-status");
  if (promoState.loading) {
    $("promos-cats").replaceChildren();
    status.textContent = "טוענים את המבצעים...";
    return;
  }
  if (promoState.error) {
    $("promos-cats").replaceChildren();
    status.replaceChildren("לא הצלחנו לטעון את המבצעים. ", el("button", { type: "button", class: "link-btn", id: "btn-promos-retry" }, "נסו שוב"));
    return;
  }
  const deals = chain ? visibleDeals(chain.chain_id) : [];
  renderPromoCats(deals);
  const shown = deals.filter((d) => !promoCategory || byBarcode.get(d.barcode).category === promoCategory);
  for (const deal of shown) list.append(promoCard(deal));
  status.textContent = shown.length ? "" : `אין כרגע מבצעים על מוצרי הקטלוג ${chain ? inName(chain.name) : "ברשת הזו"}`;
}

// פתיחת מסך המבצעים. chainId: הרשת לפתוח (מכרטיס בתוצאות). בלי: הרשת האחרונה, או הראשונה בעיר
function goPromos(chainId) {
  if (chainId) promoChain = chainId;
  scrollToChain = true;
  promoCategory = null;
  showScreen("screen-promos");
  $("promos-city").value = $("city").value;
  if (promoState.city !== $("city").value) loadPromos();
  else renderPromos();
  $("promos-title").focus();
}

function setupPromos() {
  const own = $("promos-city");
  own.replaceChildren(...[...$("city").options].map((o) => el("option", { value: o.value }, o.value)));
  // עיר אחת לכל האתר: החלפה כאן מחליפה גם בבניית הסל
  own.addEventListener("change", () => {
    $("city").value = own.value;
    $("city").dispatchEvent(new Event("change"));
  });
  $("btn-promos").addEventListener("click", () => goPromos());
  $("btn-promos-back").addEventListener("click", () => {
    if ((history.state?.depth ?? 0) > 0) history.back();
    else goBuild();
  });
  $("btn-promos-basket").addEventListener("click", goBasket);
  $("promos-list").addEventListener("click", handleClick);
  $("promos-chains").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-chain]");
    if (!btn) return;
    promoChain = btn.dataset.chain;
    promoCategory = null;
    scrollToChain = true;
    renderPromos();
    const chain = chains.find((c) => c.chain_id === promoChain);
    const n = visibleDeals(promoChain).length;
    announce(`${chain.name}: ${n === 1 ? "מבצע אחד" : `${n} מבצעים`}`);
    document.querySelector(`#promos-chains [data-chain="${promoChain}"]`)?.focus({ preventScroll: true });
  });
  $("promos-cats").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-cat]");
    if (!btn) return;
    promoCategory = btn.dataset.cat || null;
    renderPromos();
    document.querySelector(`#promos-cats [data-cat="${btn.dataset.cat}"]`)?.focus({ preventScroll: true });
  });
  $("promos-status").addEventListener("click", (event) => {
    if (event.target.id === "btn-promos-retry") loadPromos();
  });
}

// כפתור קטגוריה מסנן את הרשימה. לחיצה נוספת על אותה קטגוריה מבטלת את הסינון.
// שורה אחת שגוללת לצדדים, ו"כל הקטגוריות" פותח את כולן ברשימה, בטלפון ובמחשב. בסדר א'-ב'

// סדר הקטגוריות, גם בכפתורים וגם ברשת המוצרים. "אלכוהול" בסוף, אחרי "תינוקות" (13.12.2026)
function categoryOrder() {
  const last = (c) => (c === "אלכוהול" ? 1 : 0);
  return [...new Set(products.map((p) => p.category))].sort((a, b) => last(a) - last(b) || a.localeCompare(b, "he"));
}

function categoryButton(label, category, onSelect) {
  const pressed = category === activeCategory;
  const btn = el("button", { type: "button", class: "chip", "aria-pressed": String(pressed) }, label);
  // מספר המוצרים מוצג רק בעמודת הקטגוריות במחשב
  const n = category ? products.filter((p) => p.category === category).length : products.length;
  btn.append(el("span", { class: "chip-count" }, ` (${n})`));
  btn.addEventListener("click", () => onSelect(pressed));
  return btn;
}

function selectCategory(category) {
  activeCategory = category;
  activeSub = null;
  $("search").value = "";
  $("search-clear").hidden = true;
  renderCategories();
  renderProducts();
  scrollToResults();
}

// שורת תתי-הקטגוריות, רק בקטגוריה שיש לה חלוקה. לחיצה נוספת על תת-קטגוריה, או "הכל", מחזירה את כל הקטגוריה
function renderSubcats() {
  const row = $("subcats");
  const subs = activeCategory ? subcategories(activeCategory, products) : [];
  const scroll = row.scrollLeft;
  row.hidden = !subs.length;
  const total = subs.reduce((sum, [, n]) => sum + n, 0);
  row.replaceChildren(...(subs.length ? [["הכל", total], ...subs] : []).map(([name, n], i) => {
    const sub = i ? name : null;
    const btn = el("button", { type: "button", class: "chip", "aria-pressed": String(sub === activeSub) }, `${name} (${n})`);
    btn.addEventListener("click", () => {
      activeSub = sub === activeSub ? null : sub;
      renderSubcats();
      renderProducts();
      scrollToResults({ keepSubs: true });
      row.children[i].focus({ preventScroll: true });
      revealChip(row.children[i]);
    });
    return btn;
  }));
  peekSubcats();
  // בתוך אותה קטגוריה השורה נשארת במקום. קטגוריה חדשה מתחילה מ"הכל"
  row.scrollLeft = row.dataset.category === activeCategory ? scroll : 0;
  row.dataset.category = activeCategory ?? "";
}

// בטלפון: השבב האחרון שרואים נחתך באמצע, כדי שיהיה ברור שיש עוד בצד. אם השורה נגמרת בין שבבים, משנים מעט את הרווח
function peekSubcats() {
  const row = $("subcats");
  const scroll = row.scrollLeft;
  row.style.columnGap = "";
  if (row.hidden || row.scrollWidth <= row.clientWidth + 1) return;
  const widths = [...row.children].map((chip) => chip.offsetWidth);
  for (const gap of [8, 7, 9, 6, 10, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
    let start = 8;
    const cut = widths.some((width) => {
      const seen = row.clientWidth - start;
      start += width + gap;
      return seen >= 12 && width - seen >= 16;
    });
    if (cut) {
      row.style.columnGap = `${gap}px`;
      row.scrollLeft = scroll;
      return;
    }
  }
}

// השבב נכנס כולו לשורה שלו (קטגוריות או תתי-קטגוריות): אחרי בחירה ובמעבר במקלדת
function revealChip(target) {
  const row = target.parentElement;
  const box = row.getBoundingClientRect();
  const chip = target.getBoundingClientRect();
  if (chip.left < box.left + 8) row.scrollLeft += chip.left - box.left - 8;
  else if (chip.right > box.right - 8) row.scrollLeft += chip.right - box.right + 8;
}
// רק במקלדת: בעכבר הפוקוס מגיע לפני הלחיצה, והשבב היה זז מתחת לסמן
for (const id of ["categories", "subcats"]) {
  $(id).addEventListener("focusin", ({ target }) => {
    if (target.matches(":focus-visible")) revealChip(target);
  });
}
new ResizeObserver(peekSubcats).observe($("subcats"));

// גובה מה שדבוק למעלה: שורת החיפוש, שורת הקטגוריות ושורת תתי-הקטגוריות
const stuckHeight = (row) => (getComputedStyle(row).position === "sticky" ? row.offsetHeight : 0);
function stickyHeight({ subs = true } = {}) {
  return document.querySelector("#screen-build .toolbar").offsetHeight
    + stuckHeight($("categories")) + (subs ? stuckHeight($("subcats")) : 0);
}

// אחרי סינון או חיפוש מלמטה: חוזרים לתחילת התוצאות, מתחת לשורת הקטגוריות. תתי-הקטגוריות הן חלק מהתוצאות
// keepSubs: אחרי בחירה בתת-קטגוריה עוצרים במקום שבו השורה שלה כבר קבועה, כדי שהשבבים לא יזוזו מתחת לאצבע
function scrollToResults({ keepSubs = false } = {}) {
  const row = $("subcats");
  const start = keepSubs && stuckHeight(row) ? row : $("products-title");
  // שורה קבועה מדווחת איפה היא דבוקה. לרגע היא לא קבועה, כדי למדוד את המקום שלה בדף
  if (start === row) row.style.position = "static";
  const top = start.getBoundingClientRect().top + window.scrollY - stickyHeight({ subs: false });
  row.style.position = "";
  if (window.scrollY > top) window.scrollTo(0, top);
}

// ---- מסך רחב: קטגוריות, מוצרים וסל זה לצד זה (מיילסטון 36) ----

const wide = window.matchMedia("(min-width: 1100px)");

// הסל והקטגוריות עוברים לעמודות הצד באותו DOM, וחוזרים למקומם כשהחלון צר. כך יש סל אחד ומזהה אחד לכל רכיב
function placeColumns() {
  const basketHome = wide.matches ? $("build-basket") : $("screen-basket");
  const from = wide.matches ? $("screen-basket") : $("build-basket");
  basketHome.append(...from.childNodes);
  // בעמודת הצד "הסל שלי" הוא כותרת משנה של בניית הסל
  if (wide.matches) $("basket-title").setAttribute("aria-level", "2");
  else $("basket-title").removeAttribute("aria-level");
  if (wide.matches) $("build-cats").append($("categories"));
  else document.querySelector("#build-main .toolbar").after($("categories"));
}

// הכפתור שפותח את "הסל שלי" כשהסל לא בצד: בטלפון בניווט התחתון, ומ-840 בפס של בניית הסל
function basketButton() {
  const nav = document.querySelector('#bottom-nav [data-nav="basket"]');
  return nav.getClientRects().length ? nav : $("btn-to-basket");
}

function setupColumns() {
  placeColumns();
  wide.addEventListener("change", () => {
    const focused = document.activeElement;
    placeColumns();
    // "הסל שלי" היה פתוח והחלון הורחב: הסל עכשיו בצד של בניית הסל
    if (wide.matches && !$("screen-basket").hidden) {
      goBasket();
    } else if (focused && focused !== document.body) {
      // העברה ב-DOM מאבדת את הפוקוס. החלון הוצר והסל עבר למסך שלו: הפוקוס לכפתור שפותח אותו
      const target = focused.getClientRects().length ? focused : $("screen-basket").contains(focused) ? basketButton() : null;
      target?.focus({ preventScroll: true });
    }
    updateStickyHeight();
    updateScrollUi();
  });
  window.addEventListener("resize", updateScrollUi);
  $("skip-basket").addEventListener("click", (e) => {
    e.preventDefault();
    (wide.matches ? $("basket-title") : basketButton()).focus();
  });
  // בסל ארוך יש עשרות כפתורים לפני "השווה" (סבתא)
  $("skip-compare").addEventListener("click", (e) => {
    e.preventDefault();
    document.querySelector("#build-basket .js-compare")?.focus();
  });
}

// עמודות הצד לא גבוהות מהמסך, כדי ש"השווה" יהיה גלוי גם בראש הדף וגם אחרי גלילה
function updateColumns() {
  if (!wide.matches || $("screen-build").hidden) return;
  const top = Math.max(8, $("build-main").getBoundingClientRect().top);
  $("screen-build").style.setProperty("--side-h", `${Math.max(280, window.innerHeight - top - 8)}px`);
}

// ---- מקום בבניית הסל, וכפתור "למעלה" ----

// שומרים את המוצר הראשון שרואים ולא רק מספר פיקסלים, כי הציור מחדש משנה גבהים
let buildPlace = null;

function saveBuildPlace() {
  // מתחת לשורות הדבוקות ולכותרת הקטגוריה, כדי שהכרטיס שמקבל פוקוס יהיה גלוי במלואו
  const under = stickyHeight()
    + (document.querySelector("#products .category-title")?.offsetHeight ?? 0);
  const card = window.scrollY
    ? [...$("products").querySelectorAll(".product-add")].find((b) => {
        const r = b.getBoundingClientRect();
        return r.top >= under && r.top < window.innerHeight;
      })
    : null;
  buildPlace = { y: window.scrollY, barcode: card?.dataset.barcode, top: card?.getBoundingClientRect().top };
}

// אחרי render(). מחזיר את כפתור המוצר שחזרו אליו, או null
function restoreBuildPlace() {
  if (!buildPlace?.y) return null;
  const { y, barcode, top } = buildPlace;
  // מוצר שעוד מתחת לשורת החיפוש הרגילה (ראש הדף): מספיק מספר הפיקסלים
  const listTop = $("products").getBoundingClientRect().top + window.scrollY;
  const card = barcode && y > listTop ? $("products").querySelector(`.product-add[data-barcode="${barcode}"]`) : null;
  if (!card) {
    window.scrollTo(0, y);
    return null;
  }
  const align = () => window.scrollBy(0, card.getBoundingClientRect().top - top);
  align();
  // כרטיסים שהדפדפן צייר רק עכשיו יכולים להזיז מעט
  requestAnimationFrame(align);
  return card;
}

// אחרי חזרה לבניית הסל: אותו מקום, והפוקוס על המוצר שם. בראש הדף: על הכותרת
function returnToBuild() {
  const card = restoreBuildPlace();
  const target = toBasket ? $("basket-title") : card;
  toBasket = false;
  (target ?? $("build-title")).focus({ preventScroll: true });
}

function updateScrollUi() {
  updateColumns();
  const bar = document.querySelector("#screen-build .toolbar");
  bar.classList.toggle("stuck", !$("screen-build").hidden && bar.getBoundingClientRect().top <= 0);
  const top = $("btn-to-top");
  top.hidden = window.scrollY < window.innerHeight * 2;
  // בטלפון "למעלה" יושב בתוך הפס הדבוק בתחתית (שמפנה לו מקום), ולא צף מעל התוכן (סבתא, גרשון).
  // בסוף הדף הפס מפסיק להיות דבוק ועולה עם התוכן, ואז הכפתור מוסתר. הוא חוזר כשגוללים למעלה
  // במסך הרחב "השווה" בעמודת הסל, ולא בתחתית הדף
  // בטלפון הפס הוא הניווט התחתון (מיילסטון 38), חוץ ממסך החלופות
  const nav = $("bottom-nav").getClientRects().length ? $("bottom-nav") : null;
  const actions = nav ?? (wide.matches && !$("screen-build").hidden ? null
    : document.querySelector(".screen:not([hidden]) .actions, .screen:not([hidden]) .action-bar"));
  if (!top.hidden && actions && actions.getBoundingClientRect().bottom < window.innerHeight - 1) top.hidden = true;
  // בטלפון, אחרי גלילה ארוכה, הכפתור המסומן בסרגל הופך ל"למעלה". כך שום כפתור בסרגל לא זז,
  // ושום כפתור לא צף מעל התוכן (גרשון). גם בתוצאות: "הסל שלי" חוזר כשגוללים למעלה.
  // במסך הסיכום אחרי "סיימתי לקנות" אין רשימה, ושם "למעלה" נשאר הכפתור הצף
  let page = nav?.querySelector("[aria-current]");
  if (page?.dataset.nav === "list" && !shoppingList.get()) page = null;
  for (const btn of $("bottom-nav").querySelectorAll("[data-nav]")) setNavDeep(btn, Boolean(page) && !top.hidden && btn === page);
  if (page) top.hidden = true;
  document.body.classList.toggle("to-top-on", !top.hidden && Boolean(actions));
}

// כותרות הקטגוריה נדבקות מתחת לשורות הדבוקות, שגובהן משתנה בין טלפון למחשב
function updateStickyHeight() {
  const screen = $("screen-build");
  if (screen.hidden) return;
  screen.style.setProperty("--toolbar-h", `${screen.querySelector(".toolbar").offsetHeight}px`);
  screen.style.setProperty("--subcats-top", `${stickyHeight({ subs: false })}px`);
  screen.style.setProperty("--sticky-h", `${stickyHeight()}px`);
}

function setupScrollUi() {
  window.addEventListener("scroll", updateScrollUi, { passive: true });
  // גם כשהשורות מצוירות או כשהמסך משנה גודל
  const sizes = new ResizeObserver(updateStickyHeight);
  sizes.observe(document.querySelector("#screen-build .toolbar"));
  sizes.observe($("categories"));
  sizes.observe($("subcats"));
  // שינוי של גובה החלון בלבד מפעיל או מבטל את הקיבוע של תתי-הקטגוריות (ב-style.css), בלי לשנות גודל של שורה
  // וכך גם של שורת הקטגוריות
  for (const query of ["(min-height: 560px)", "(min-height: 560px) and (max-width: 839px), (min-height: 720px)"]) {
    window.matchMedia(query).addEventListener("change", updateStickyHeight);
  }
  $("btn-to-top").addEventListener("click", () => {
    window.scrollTo(0, 0);
    document.querySelector(".screen:not([hidden]) h1")?.focus({ preventScroll: true });
    updateScrollUi();
  });
}

function renderCategories() {
  const row = $("categories");
  // הציור מחדש לא מחזיר את השורה להתחלה
  const scroll = row.scrollLeft;
  const sideScroll = $("build-cats").scrollTop;
  row.replaceChildren();
  // "כל המוצרים" ראשון ומוסתר (הסינון מתבטל בלחיצה נוספת או ב"כל הקטגוריות"). הקטגוריות מתחילות במקום 1
  const all = categoryButton("כל המוצרים", null, () => {
    selectCategory(null);
    row.children[0].focus({ preventScroll: true });
  });
  all.classList.add("chip-all-row");
  row.append(all);
  categoryOrder().forEach((category, i) => {
    row.append(categoryButton(category, category, (pressed) => {
      selectCategory(pressed ? null : category);
      row.children[i + 1].focus({ preventScroll: true });
      revealChip(row.children[i + 1]);
    }));
  });
  row.scrollLeft = scroll;
  $("build-cats").scrollTop = sideScroll;
  renderSubcats();
}

function openCategories() {
  const categories = categoryOrder();
  const pick = (category) => {
    closeDialog("categories-dialog");
    selectCategory(category);
    // הקטגוריה שנבחרה נראית גם בשורה. רק גלילה לצדדים, כדי שהדף לא יקפוץ לראשו
    const row = $("categories");
    const chip = category && row.children[categories.indexOf(category) + 1];
    if (chip) row.scrollLeft += chip.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - chip.offsetWidth) / 2;
  };
  const all = categoryButton("כל המוצרים", null, () => pick(null));
  all.classList.add("chip-all");
  $("categories-all").replaceChildren(all, ...categories.map((c) => categoryButton(c, c, (pressed) => pick(pressed ? null : c))));
  openDialog("categories-dialog");
}

function renderBasket() {
  // ההודעה על הסל האוטומטי נכונה רק עד השינוי הבא בסל (כל שינוי בסל עובר כאן, גם מכרטיס מוצר)
  const autoNote = $("auto-note");
  if (autoNote.textContent && autoNote.dataset.count !== String(basket.items().length)) autoNote.textContent = "";
  const items = basket.items();
  const list = $("basket");
  const scroll = list.scrollTop;
  list.replaceChildren();

  for (const { barcode, qty } of items) {
    const p = byBarcode.get(barcode);
    const li = el("li", { class: "card" });
    const controls = el("div", { class: "qty-controls" });
    controls.append(
      el("button", { type: "button", class: "btn-qty", "data-action": "inc", "data-barcode": barcode,
        "aria-label": `הגדל כמות של ${p.name}`, disabled: qty >= basket.MAX_QTY }, "+"),
      el("span", { class: p.unit === "kg" ? "qty qty-kg" : "qty", "aria-label": `כמות: ${qtyText(barcode, qty)}` }, qtyText(barcode, qty)),
      el("button", { type: "button", class: "btn-qty", "data-action": "dec", "data-barcode": barcode,
        "aria-label": `הקטן כמות של ${p.name}`, disabled: qty <= basket.minQty(barcode) }, "−"),
      el("button", { type: "button", class: "btn-link", "data-action": "remove", "data-barcode": barcode,
        "aria-label": `הסר ${p.name} מהסל` }, "הסר")
    );
    li.append(productInfo(p, false), controls);
    list.append(li);
  }

  // במחשב הסל נגלל בעמודה שלו: נשארים באותו מקום
  list.scrollTop = scroll;

  const n = items.length;
  $("basket-count").textContent = n ? countText(n) : "הסל ריק";
  $("basket-empty").hidden = n > 0;
  $("skip-compare").hidden = n === 0;
  for (const id of ["btn-to-basket", "btn-promos-basket"]) {
    $(id).textContent = `הסל שלי (${n})`;
    $(id).setAttribute("aria-label", `הסל שלי, ${n ? countText(n) : "ריק"}`);
  }

  navCount("basket", n, `הסל שלי, ${n ? countText(n) : "ריק"}`);

  // "השווה" ו"נקה סל" רק בדף "הסל שלי"
  document.querySelectorAll(".js-compare").forEach((btn) => {
    btn.disabled = n === 0;
    // בעמודת הסל "הסל ריק" כבר כתוב מעל הכפתור
    btn.replaceChildren(n ? `השווה (${countText(n)})` : "השווה", n ? "" : el("span", { class: "tip-narrow" }, " (סל ריק)"));
  });
  document.querySelectorAll(".js-clear").forEach((btn) => (btn.disabled = n === 0));
}

// מוצר שפורסם לו ריקול יוצא גם מסל שכבר נשמר, ובדף "הסל שלי" אומרים איזה
const removedRecalled = new Set();
function dropRecalled() {
  for (const { barcode } of basket.items()) {
    if (!recalls.has(barcode)) continue;
    basket.remove(barcode);
    removedRecalled.add(label(byBarcode.get(barcode)));
  }
  const box = $("basket-recall");
  box.hidden = !removedRecalled.size;
  box.textContent = removedRecalled.size ? `⚠ הוצאנו מהסל בגלל ריקול: ${[...removedRecalled].join(", ")}` : "";
}

function render() {
  dropRecalled();
  renderPromos();
  renderProducts();
  renderBasket();
}

// הסל השתנה מתוך הסל עצמו: הכרטיסים רק מסומנים מחדש. במחשב הם גלויים לידו, וציור מחדש היה מזיז את הדף
function refreshBasket() {
  renderPromos();
  document.querySelectorAll("#products .product-add").forEach((b) => markCard(b, byBarcode.get(b.dataset.barcode)));
  renderBasket();
}

// אחרי ציור מחדש מחזירים את הפוקוס לכפתור המתאים, כדי שאפשר יהיה להמשיך עם המקלדת.
// בלי גלילה: המסך נשאר איפה שהמשתמש היה
function focusButton(action, barcode) {
  const btn = document.querySelector(`[data-action="${action}"][data-barcode="${barcode}"]`);
  if (btn && !btn.disabled) btn.focus({ preventScroll: true });
  return Boolean(btn && !btn.disabled);
}

// "הצג עוד" בקטגוריה: פותח את שאר המוצרים במקום, והפוקוס עובר לראשון שנפתח
function showMore(btn) {
  const group = btn.closest(".category-group");
  const first = group.querySelectorAll(".product-card").length;
  expandedCats.add(btn.dataset.category);
  renderProducts();
  const cards = [...$("products").querySelectorAll(".category-group")]
    .find((g) => g.querySelector(".products")?.getAttribute("aria-label") === btn.dataset.category)
    ?.querySelectorAll(".product-add");
  cards?.[first]?.focus({ preventScroll: true });
}

function handleClick(event) {
  const btn = event.target.closest("button[data-action]");
  if (!btn) return;
  if (btn.dataset.action === "more") return showMore(btn);
  const { action, barcode } = btn.dataset;
  const name = byBarcode.get(barcode)?.name;

  if ((action === "add" || action === "deal") && recalls.has(barcode)) {
    announce(`${name}: פורסם ריקול, אי אפשר להוסיף לסל`);
    return;
  }

  const removeIndex = action === "remove"
    ? [...document.querySelectorAll('#basket [data-action="remove"]')].indexOf(btn) : 0;

  if (action === "add" || action === "deal") {
    // לחיצה מוסיפה, לחיצה נוספת מסירה. המשתמש נשאר בגריד (או במסך המבצעים), על אותו כרטיס
    const had = basket.has(barcode);
    let added = false;
    if (had) basket.remove(barcode);
    else {
      basket.add(barcode);
      // ממסך המבצעים נכנסת כל הכמות שהמבצע דורש
      const deal = action === "deal" && findDeal(barcode);
      for (let i = deal ? dealQty(deal) : 1; i > 1; i--) basket.changeQty(barcode, 1);
      trackAdd(barcode);
      added = true;
    }
    if (action === "add") {
      markCard(btn, byBarcode.get(barcode));
      renderPromos();
      renderBasket();
    } else render();
    // במחשב המוצר החדש נכנס לסוף הסל: גוללים אליו
    if (added) $("basket").scrollTop = $("basket").scrollHeight;
    const units = had ? 0 : basket.items().find((it) => it.barcode === barcode).qty;
    announce(`${name} ${had ? "הוסר מהסל" : "נוסף לסל"}${units > 1 ? `, ${units} יחידות` : ""}. בסל ${countText(basket.items().length)}`);
    focusButton(action, barcode);
  } else if (action === "inc" || action === "dec") {
    basket.changeQty(barcode, action === "inc" ? 1 : -1);
    refreshBasket();
    const qty = basket.items().find((it) => it.barcode === barcode).qty;
    announce(`כמות של ${name}: ${qtyText(barcode, qty)}`);
    if (!focusButton(action, barcode)) focusButton(action === "inc" ? "dec" : "inc", barcode);
  } else if (action === "remove") {
    basket.remove(barcode);
    refreshBasket();
    announce(`${name} הוסר מהסל. בסל ${countText(basket.items().length)}`);
    // הפוקוס עובר ל"הסר" של המוצר הבא בסל, ואם אין, לכותרת הדף
    const removes = [...document.querySelectorAll('#basket [data-action="remove"]')];
    (removes[0] ? removes[Math.min(removeIndex, removes.length - 1)] : $("basket-title")).focus({ preventScroll: true });
  }
}

// מציג מסך אחד ומסתיר את השאר.
// כל מעבר מסך נרשם בהיסטוריה של הדפדפן, כדי שכפתור "חזרה" של הטלפון יחזור למסך הקודם
// ולא יצא מהאתר. nav: "push" מסך חדש, "replace" במקום הנוכחי, "none" (כשחוזרים בהיסטוריה).
function showScreen(id, nav = "push") {
  if (id !== "screen-build" && !$("screen-build").hidden) saveBuildPlace();
  if (id !== "screen-results" && !$("screen-results").hidden) resultsScrollY = window.scrollY;
  if (id !== "screen-list" && !$("screen-list").hidden) listScrollY = $("list-main").hidden ? null : window.scrollY;
  document.querySelectorAll(".screen").forEach((s) => (s.hidden = s.id !== id));
  // ההודעה על הסל האוטומטי לא נשארת אחרי מעבר מסך
  if (id !== "screen-build") $("auto-note").textContent = "";
  window.scrollTo(0, 0);
  // רק בעמוד רשימת הקניות המסך לא נכבה
  if (id === "screen-list") keepAwake();
  else releaseAwake();
  const depth = history.state?.depth ?? 0;
  // fromSubs: מתחת לרשומה הזו יש מסך חלופות (לשימוש אחרי החלפת עיר)
  const fromSubs = history.state?.screen === "screen-subs";
  if (nav === "push" && history.state?.screen !== id) history.pushState({ screen: id, depth: depth + 1, fromSubs }, "");
  else if (nav === "replace") history.replaceState({ screen: id, depth }, "");
  updateNav();
  updateScrollUi();
}

// ---- ניווט תחתון בטלפון (מיילסטון 38) ----

// התוצאות שייכות ל"הסל שלי": הכפתור מסומן, אבל הוא לא הדף הנוכחי, ולחיצה עליו מחזירה לסל (חוץ מאחרי גלילה ארוכה, כשהוא "למעלה")
const NAV_SCREENS = { "screen-build": ["build", "page"], "screen-promos": ["promos", "page"], "screen-basket": ["basket", "page"], "screen-results": ["basket", "true"], "screen-list": ["list", "page"] };

function updateNav() {
  const [tab, current] = NAV_SCREENS[document.querySelector(".screen:not([hidden])")?.id] ?? [];
  document.querySelectorAll("#bottom-nav [data-nav]").forEach((btn) => {
    if (btn.dataset.nav === tab) btn.setAttribute("aria-current", current);
    else btn.removeAttribute("aria-current");
  });
}

// המספר על הכפתור. label: מה שקורא מסך מקריא
function navCount(tab, n, label) {
  const badge = $(`nav-${tab}-count`);
  badge.textContent = n === 0 ? "" : n > 999 ? "999+" : String(n);
  badge.hidden = n === 0;
  const btn = badge.parentElement;
  btn.dataset.label = label;
  if (!btn.classList.contains("nav-deep")) btn.setAttribute("aria-label", label);
}

// כפתור בסרגל שמשמש עכשיו "למעלה". התווית הרגילה שמורה ב-data-label
function setNavDeep(btn, deep) {
  if (btn.classList.contains("nav-deep") === deep) return;
  btn.classList.toggle("nav-deep", deep);
  if (deep) btn.setAttribute("aria-label", "למעלה, לראש הדף");
  else if (btn.dataset.label) btn.setAttribute("aria-label", btn.dataset.label);
  else btn.removeAttribute("aria-label");
}

// המוצרים, המחירים והמבצעים מוכנים. עד אז הניווט פותח רק את בניית הסל ואת הרשימה
let siteReady = false;

function setupNav() {
  const go = {
    build: goBuild,
    promos: () => goPromos(),
    basket: goBasket,
    list: () => {
      if (shoppingList.get()) {
        // חוזרים לאותו מקום ברשימה, כמו ב"חזרה" של הדפדפן
        const y = listScrollY;
        goList();
        if (y != null) window.scrollTo(0, y);
      } else showInfo("עוד אין רשימת קניות", 'הוסיפו מוצרים לסל ולחצו "השווה". ליד הרשת שבחרתם לחצו "לרשימת הקניות", והרשימה תופיע כאן.');
    },
  };
  $("bottom-nav").addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-nav]");
    if (!btn) return;
    // לחיצה על המסך הנוכחי: חזרה לראש הדף. אחרי "סיימתי לקנות" אין רשימה, ומסך הסיכום נשאר
    if (btn.classList.contains("nav-deep") || (btn.getAttribute("aria-current") === "page" && (btn.dataset.nav !== "list" || shoppingList.get()))) {
      window.scrollTo(0, 0);
      document.querySelector(".screen:not([hidden]) h1")?.focus({ preventScroll: true });
      return;
    }
    if (!siteReady && ["promos", "basket"].includes(btn.dataset.nav)) {
      showInfo("המוצרים עוד לא נטענו", "נסו שוב בעוד רגע. אם זה לא עוזר, רעננו את הדף.");
      return;
    }
    go[btn.dataset.nav]();
  });
  updateNav();
}

// "הסל שלי" ממסך המבצעים במחשב: אחרי החזרה לבניית הסל הפוקוס על הסל
let toBasket = false;

// מעבר לדף "הסל שלי", עם רישום בהיסטוריה: "חזרה" של הטלפון מחזיר לגריד
function goBasket() {
  // במסך הרחב הסל הוא חלק מבניית הסל
  if (wide.matches) {
    toBasket = true;
    goBuild();
    return;
  }
  showScreen("screen-basket");
  render();
  $("basket-title").focus();
}

// חזרה לבניית הסל: אחורה בהיסטוריה עד המסך הראשון, כדי שהיסטוריה לא תתארך
function goBuild() {
  const depth = history.state?.depth ?? 0;
  // הדפדפן שומר רק כ-50 מסכים. כשהראשון כבר נמחק, בניית הסל נפתחת במקום הנוכחי
  if (depth > 0 && depth < history.length) history.go(-depth);
  else {
    history.replaceState({ screen: "screen-build", depth: 0 }, "");
    if (depth > 0) render();
    showScreen("screen-build", "replace");
    returnToBuild();
  }
}

// כפתור "חזרה" (או "קדימה") של הדפדפן. מסך שאין לו נתונים (למשל אחרי רענון): בניית הסל
function handlePopState(event) {
  const screen = event.state?.screen ?? "screen-build";
  // המוצרים עוד לא נטענו (או שהטעינה נכשלה): רק הרשימה ובניית הסל זמינות
  if (!siteReady && !(screen === "screen-list" && shoppingList.get())) {
    showScreen("screen-build", "none");
    $("build-title").focus({ preventScroll: true });
    return;
  }
  // העיר הוחלפה מאז ההשוואה (במסך המבצעים): התוצאות והחלופות של העיר הקודמת לא תקפות
  const cityChanged = lastCity !== null && lastCity !== $("city").value;
  // תוצאות מעל מסך חלופות: חוזרים אליו והוא משווה מחדש, כדי שלא יצטברו מסכי חלופות ב"אחורה"
  if (cityChanged && screen === "screen-results" && event.state?.fromSubs) {
    history.back();
  } else if (screen === "screen-subs" && subsPairs.length && !cityChanged) {
    showScreen("screen-subs", "none");
    // החיפוש של המסך הזה הופסק בגלל השוואה חדשה
    if (compareOpen) {
      $("subs-loader").hidden = true;
      $("subs-status").textContent = "";
    }
    renderSubs(subsPairs);
    $("subs-title").focus();
  } else if ((screen === "screen-results" || screen === "screen-subs") && (lastItems.length || compareOpen) && (screen === "screen-results" || cityChanged)) {
    // חזרה מהמבצעים אחרי שהסל השתנה: משווים מחדש, כדי שהסכום לא יהיה של הסל הקודם
    // הסל התרוקן: אין מה להשוות, חוזרים לבניית הסל
    if (!basket.items().length) {
      showScreen("screen-build", "none");
      render();
      returnToBuild();
    } else if (cityChanged || compareOpen || JSON.stringify(basket.items()) !== JSON.stringify(lastItems)) {
      // compare() מציג את מסך התוצאות: ממסך החלופות מחליפים את הרשומה בהיסטוריה, בלי להוסיף אחת
      showScreen("screen-results", "replace");
      compare();
    }
    else showResults("none");
  } else if (screen === "screen-list" && shoppingList.get()) {
    showScreen("screen-list", "none");
    renderList();
    $("list-title").focus({ preventScroll: listScrollY != null });
    // חזרה מהמבצעים: הרשימה חוזרת לאותו מקום, גם בסל מפוצל ארוך
    if (listScrollY != null) window.scrollTo(0, listScrollY);
    listScrollY = null;
  } else if (screen === "screen-promos") {
    showScreen("screen-promos", "none");
    $("promos-city").value = $("city").value;
    if (promoState.city !== $("city").value) loadPromos();
    else renderPromos();
    $("promos-title").focus();
  } else if (screen === "screen-basket" && !wide.matches) {
    showScreen("screen-basket", "none");
    render();
    $("basket-title").focus();
  } else {
    showScreen("screen-build", "none");
    render();
    returnToBuild();
  }
}

// התווית של הזול בין הסלים החלקיים אומרת מול מי משווים: רק רשתות שחסר בהן אותו מספר מוצרים (הכי מעט).
// "הזול מבין החלקיים" הטעה, כי רשתות שחסר בהן יותר יכולות להיות זולות יותר
function partialBestText(result) {
  const n = result.missing.length;
  return n === 1 ? "הזול כשחסר מוצר אחד" : `הזול כשחסרים ${n} מוצרים`;
}

// סל מלא עם חלופות שאושרו
function substitutedText(result) {
  const s = result.substituted.length;
  return s === 1 ? "סל מלא · חלופה אחת אושרה" : `סל מלא · ${s} חלופות אושרו`;
}

// האם המוצר לא זמין ברשת: הרשת הפסיקה למכור אותו, ולא סתם אין אותו
function isUnavailable(chain, barcode) {
  return lastUnavailable.has(`${chain.chain_id}:${codeIn(chain, byBarcode.get(barcode))}`);
}

// "חסר" או "לא זמין" לכל מוצר שאין לו מחיר ברשת
function missingWord(chain, barcode) {
  return isUnavailable(chain, barcode) ? "לא זמין ברשת" : "חסר ברשת";
}

function productNames(barcodes) {
  return barcodes.map((b) => byBarcode.get(b).name).join(", ");
}

// מחירים של רשת שלא התעדכנו יותר מיומיים נחשבים ישנים
const STALE_MS = 2 * 24 * 60 * 60 * 1000;

// התאריך של העדכון האחרון בכל רשת, מהשורות של הסל: chain_id -> loaded_at
function updatedByChain(rows) {
  const latest = new Map();
  for (const r of rows) {
    if (r.loaded_at && !(latest.get(r.chain_id) >= r.loaded_at)) latest.set(r.chain_id, r.loaded_at);
  }
  return latest;
}

// מסך התוצאות: הודעה למעלה אם יש בסל מוצר עם ריקול פעיל
function renderRecallNotice() {
  const box = $("recall-notice");
  if (!box) return;
  box.replaceChildren();
  const items = basket.items().map(({ barcode }) => byBarcode.get(barcode)).filter((p) => p && recalls.has(p.barcode));
  box.hidden = !items.length;
  if (!items.length) return;
  box.append(el("h2", {}, items.length === 1 ? "⚠ מוצר בסל שלך בריקול" : "⚠ מוצרים בסל שלך בריקול"));
  for (const p of items) {
    const note = recallNote(p);
    note.prepend(el("strong", {}, `${label(p)}. `));
    box.append(note);
  }
}

// סניף אונליין: המשלוח לא בסכום. שורה כהה צמודה למחיר, כדי שלא יחשבו שזה כל מה שמשלמים (סבתא)
function deliveryNote(onlineChains) {
  if (!onlineChains.length) return "";
  const text = onlineChains.length === 1 ? "לא כולל דמי משלוח" : `לא כולל דמי משלוח: ${onlineChains.length} הזמנות, ${onlineChains.length} משלוחים`;
  return el("p", { class: "delivery-note" }, text);
}

// באונליין "לא כולל דמי משלוח" כתוב ליד המחיר, ולכן לא חוזרים עליו בשורת הסניף
const storeText = (chain) => (chain.online ? ["הזמנה באתר הרשת", deliveryArea(chain)].filter(Boolean).join(" · ") : chain.store_name);

// לקורא מסך, אחרי שם הרשת: " (לא כולל משלוח, משלוח להרצליה בלבד)". בסניף פיזי ריק
const onlineAside = (chain) => (chain.online ? ` (${["לא כולל משלוח", deliveryArea(chain)].filter(Boolean).join(", ")})` : "");

// רשת אונליין שלא מספקת לכל הערים שבאתר (cities ב-chains.json): "משלוח להרצליה בלבד". אחרת ריק
function deliveryArea(chain) {
  const all = new Set(allChains.filter((c) => !c.online).map((c) => c.city));
  if (!chain.online || !chain.cities || chain.cities.length >= all.size) return "";
  return `משלוח ל${chain.cities.join(" ול")} בלבד`;
}

// כמה רשתות רואים לפני "הצג עוד". נשאר פתוח עד ההשוואה הבאה
const ROWS_SHOWN = 5;
let allRows = false;
// המקום בתוצאות לפני המעבר למבצעים או לרשימה, כדי ש"חזרה" תחזור אליו
let resultsScrollY = 0;
// ה"פירוט" הפתוחים: נפתחים שוב בחזרה לתוצאות, אחרת הדף קצר יותר והמקום השמור לא נכון
const openDetails = new Set();

// הלוגו דקורטיבי: השם נשאר לידו. לוגו שלא נטען מוסתר
function resultLogo(chain) {
  if (!chain.logo) return "";
  const logo = el("img", { class: "chain-logo", src: chain.logo, alt: "", width: 96, height: 28 });
  logo.addEventListener("error", () => { logo.hidden = true; });
  return logo;
}

// "מבצעים": גלוי בכל סל, גם במפוצל (יוני, 16.12 ו-17.12.2026)
function promosButton(chain) {
  return el("button", { type: "button", class: "btn-to-list btn-to-promos", "data-chain": chain.chain_id, "aria-label": `מבצעים ${inName(chain.name)}` }, "מבצעים");
}

// "פירוט" פותח את body מתחת לכפתורים. לא details, כי הכפתור יושב בשורה עם הכפתורים האחרים
function moreButton(id, name, body) {
  body.id = id;
  body.hidden = !openDetails.has(id);
  const btn = el("button", { type: "button", class: "btn-details", "aria-expanded": String(!body.hidden), "aria-controls": id, "aria-label": `פירוט: ${name}` }, "פירוט");
  const toggle = () => {
    body.hidden = !body.hidden;
    btn.setAttribute("aria-expanded", String(!body.hidden));
    if (body.hidden) openDetails.delete(id);
    else openDetails.add(id);
  };
  btn.addEventListener("click", toggle);
  // פירוט של סל גדול ארוך כמה מסכים: סוגרים גם מהסוף, וחוזרים לראש אותה רשת (גרשון)
  const close = el("button", { type: "button", class: "btn-details btn-details-close", "aria-label": `סגירת הפירוט: ${name}` }, "סגירת הפירוט");
  close.addEventListener("click", () => {
    toggle();
    btn.focus({ preventScroll: true });
    btn.closest(".card, .hero").scrollIntoView({ block: "start" });
    // כרטיס גבוה מהמסך (הגדלה של 200%): הכפתור שבפוקוס עדיין נראה (סבתא)
    btn.scrollIntoView({ block: "nearest" });
  });
  body.append(close);
  return btn;
}

// החיסכון שנספר ב"קניתי כאן": ההפרש בין הזולה ליקרה, רק בין רשתות שהסל מלא בהן
function chainPurchase(r, saving) {
  return r.cheapest && saving > 0 ? { amount: saving, kind: "chain", chainId: r.chain.chain_id } : null;
}

// מה שבתוך "פירוט" של רשת: סניף, חסרים, חלופות, מוצרים במשקל, תאריך, והמחיר של כל מוצר
function chainDetails(r, updatedText) {
  const box = el("div", { class: "result-details" });
  box.append(el("p", { class: "chain-store" }, storeText(r.chain)));
  const gone = r.missing.filter((b) => isUnavailable(r.chain, b));
  const absent = r.missing.filter((b) => !isUnavailable(r.chain, b));
  if (absent.length) box.append(el("p", { class: "result-missing" }, `חסר ברשת: ${productNames(absent)}`));
  if (gone.length) box.append(el("p", { class: "result-missing" }, `לא זמין ברשת (הרשת הפסיקה למכור): ${productNames(gone)}`));
  for (const { barcode, item } of r.substituted) {
    box.append(el("p", { class: "result-missing" }, `⇄ חלופה: ${subLabel(item)} במקום ${label(byBarcode.get(barcode))}`));
  }
  if (r.promoSaving > 0) box.append(el("p", { class: "result-promo" }, `חסכת במבצעים ${formatPrice(r.promoSaving)}`));
  // מוצר במשקל: הכמות והמחיר לק"ג ברשת הזו
  for (const { barcode, qty, perKg, shelf } of r.weighted) {
    box.append(el("p", { class: "result-weighted" },
      `${byBarcode.get(barcode).name} ${qtyText(barcode, qty)} · ${formatPrice(perKg)} לק"ג${shelf ? ` במבצע (במקום ${formatPrice(shelf)})` : ""}`));
  }
  if (r.weighted.length) box.append(el("p", { class: "result-note" }, "מוצרים במשקל: מחיר משוער לפי ק\"ג"));
  if (updatedText) box.append(el("p", { class: "result-updated" }, updatedText));
  box.append(breakdownList(r));
  return box;
}

// "⇄ חלופה" או "⇄ 8 חלופות"
const subTag = (r) => el("span", { class: "tag tag-sub" }, r.substituted.length === 1 ? "⇄ חלופה" : `⇄ ${r.substituted.length} חלופות`);

// שורה קצרה לרשת: שם, מחיר, כפתורים, והשאר ב"פירוט"
function resultRow(r, { counted, saving, tag, stale, updatedText }) {
  const li = el("li", { class: tag ? "card result marked" : "card result" });
  const info = el("div", { class: "result-info" });
  info.append(el("h3", { class: "chain-name", tabindex: "-1" }, r.chain.name));
  if (tag) info.append(el("span", { class: r.complete ? "tag tag-cheapest" : "tag tag-cheapest-partial" }, `✓ ${tag}`));
  if (r.substituted.length) info.append(subTag(r));
  const n = r.missing.length;
  // התווית כבר אומרת כמה חסרים
  if (n === 1 || (n && !tag)) info.append(el("p", { class: "result-status" }, n === 1 ? `חסר: ${productNames(r.missing)}` : `חסרים ${n} מוצרים`));
  if (deliveryArea(r.chain)) info.append(el("p", { class: "result-status" }, deliveryArea(r.chain)));
  if (stale) info.append(el("p", { class: "result-updated stale" }, stale));
  const cost = el("div", { class: "result-cost" });
  cost.append(
    el("p", { class: "price" }, formatPrice(r.total)),
    // על כמה מוצרים הסכום, כדי שלא ישוו אותו לסל מלא (גרשון)
    el("p", { class: "result-status" }, n ? `על ${counted - n} מתוך ${counted}` : "סל מלא")
  );
  // צמוד למחיר, כדי שלא יחשבו שזה כל מה שמשלמים (סבתא)
  if (r.chain.online) cost.append(el("p", { class: "delivery-note" }, "לא כולל משלוח"));
  const purchase = chainPurchase(r, saving);
  const details = chainDetails(r, updatedText);
  const actions = el("div", { class: "result-actions" });
  actions.append(listButton(r.chain.name, () => chainSnapshot(r, purchase)), promosButton(r.chain), moreButton(`more-${r.chain.chain_id}`, r.chain.name, details));
  if (purchase) actions.append(boughtButton("קניתי כאן ✓", purchase));
  const logo = el("div", { class: "result-logo" });
  logo.append(resultLogo(r.chain));
  li.append(logo, info, cost, actions, details);
  return li;
}

// כרטיס "בקנייה אחת": הרשת הזולה עם סל מלא. כשיש סל מפוצל הוא לידו, ואחרת הוא "הזול ביותר"
function renderBest(r, { counted, saving, split, stale, updatedText }) {
  const box = $("best");
  box.replaceChildren();
  box.hidden = !r;
  if (!r) return;
  box.classList.toggle("main", !split);
  const title = el("div", { class: "hero-title" });
  title.append(resultLogo(r.chain), el("h2", {}, r.chain.name));
  if (r.substituted.length) title.append(subTag(r));
  box.append(
    el("span", { class: split ? "tag tag-one" : "tag tag-cheapest" }, split ? "✓ הכי זול בקנייה אחת" : "✓ הזול ביותר"),
    title,
    el("p", { class: "price" }, formatPrice(r.total)),
    deliveryNote(r.chain.online ? [r.chain] : []),
    el("p", { class: "chain-store" }, `${storeText(r.chain)} · ${r.substituted.length ? substitutedText(r) : splitCoverText(counted)}`)
  );
  const purchase = chainPurchase(r, saving);
  if (purchase) box.append(el("p", { class: "result-saving" }, `חיסכון של ${formatPrice(saving)} לעומת הרשת היקרה`));
  if (r.promoSaving > 0) box.append(el("p", { class: "result-promo" }, `חסכת במבצעים ${formatPrice(r.promoSaving)}`));
  if (stale) box.append(el("p", { class: "result-updated stale" }, stale));
  const details = chainDetails(r, updatedText);
  const actions = el("div", { class: "hero-actions" });
  actions.append(listButton(r.chain.name, () => chainSnapshot(r, purchase)), promosButton(r.chain));
  if (purchase) actions.append(boughtButton("קניתי כאן ✓", purchase));
  actions.append(moreButton("more-best", r.chain.name, details));
  box.append(actions, details);
}

function renderResults({ results, notFound }, counted, split) {
  const box = $("results");
  box.replaceChildren();
  renderRecallNotice();
  const updated = lastUpdates.size ? lastUpdates : updatedByChain(lastRows);
  const complete = results.filter((r) => r.complete);
  const saving = complete.length > 1
    ? Math.max(...complete.map((r) => r.total)) - Math.min(...complete.map((r) => r.total)) : 0;
  // רשת שאף מוצר מהסל לא נמצא בה (גם אחרי חלופות) לא מקבלת שורה של ₪0.00, רק משפט אחד בסוף
  const empty = results.filter((r) => counted === 0 || r.missing.length >= counted);
  const shown = results.filter((r) => !empty.includes(r));
  // תאריך העדכון: אם בכל הרשתות הוא אותו יום ולא ישן, שורה אחת מתחת לכותרת. אחרת בתוך "פירוט", ומחירים ישנים תמיד גלויים
  const fresh = (at) => at && Date.now() - new Date(at) <= STALE_MS;
  const days = new Set(shown.map((r) => updated.get(r.chain.chain_id)).map((at) => (fresh(at) ? formatDate(at) : "")));
  const oneDay = days.size === 1 && !days.has("") ? [...days][0] : null;
  $("results-updated").textContent = countText(lastItems.length) + (oneDay ? ` · המחירים עודכנו ב-${oneDay}` : "");
  const options = (r) => {
    const at = updated.get(r.chain.chain_id);
    return {
      counted, saving, split,
      stale: at && !fresh(at) ? `⚠ מחירים ישנים: עודכנו לאחרונה ב-${formatDate(at)}` : "",
      updatedText: at && fresh(at) && !oneDay ? `המחירים עודכנו ב-${formatDate(at)}` : "",
    };
  };

  const best = shown.find((r) => r.cheapest) ?? null;
  renderBest(best, best ? options(best) : {});
  const rest = shown.filter((r) => r !== best);
  const limit = allRows || rest.length <= ROWS_SHOWN + 1 ? rest.length : ROWS_SHOWN;
  const hiddenRows = [];
  const addRows = (title, note, rows) => {
    if (!rows.length) return;
    const ul = el("ul", { class: "list" });
    const head = [el("h2", {}, title), note ? el("p", { class: "note" }, note) : ""];
    for (const r of rows) {
      // עוד רשת באותו מחיר בדיוק מסומנת גם היא. "הזול כשחסר..." רק כשאין מעליה סל מלא
      const tag = r.cheapest ? (split ? "הזול ברשת אחת" : "הזול ביותר") : r.cheapestPartial && !best && !split ? partialBestText(r) : "";
      const li = resultRow(r, { ...options(r), tag });
      if (rest.indexOf(r) >= limit) hiddenRows.push(li);
      ul.append(li);
    }
    // כל הרשתות בקבוצה מוסתרות: גם הכותרת מחכה ל"הצג עוד"
    if (rest.indexOf(rows[0]) >= limit) hiddenRows.push(...head.filter(Boolean));
    box.append(...head, ul);
  };
  if (shown.length && !best && !split) box.append(el("p", { class: "no-full" }, "אין רשת עם כל המוצרים, וגם לא שתי רשתות שמשלימות את הסל"));
  addRows("סל מלא ברשתות נוספות", "", rest.filter((r) => r.complete));
  addRows("רשתות שחסרים בהן מוצרים", "המחיר הוא רק על מה שיש ברשת, ולכן לא משווים אותו למחיר של סל מלא", rest.filter((r) => !r.complete));
  if (hiddenRows.length) {
    for (const node of hiddenRows) node.hidden = true;
    const more = el("button", { type: "button", class: "btn-secondary btn-wide btn-more-chains" }, `הצג עוד ${rest.length - limit} רשתות`);
    more.addEventListener("click", () => {
      allRows = true;
      for (const node of hiddenRows) node.hidden = false;
      more.remove();
      hiddenRows.find((node) => node.matches("li")).querySelector("h3").focus();
    });
    box.append(more);
  }
  if (empty.length) {
    const names = empty.map((r) => `\u2068${r.chain.name}\u2069`).join(", ");
    box.append(el("p", { class: "result-empty note" },
      empty.length === 1 ? `${inName(empty[0].chain.name)} לא נמצא אף מוצר מהסל` : `ברשתות ${names} לא נמצא אף מוצר מהסל`));
  }
  renderNotFound(notFound);
}

function renderNotFound(notFound) {
  const box = $("not-found");
  box.replaceChildren();
  if (!notFound.length) {
    box.append(el("p", { class: "note" }, "אין מוצרים כאלה בסל הזה"));
    return;
  }
  box.append(el("p", { class: "note" }, "המוצרים האלה לא נכנסו לאף סכום:"));
  const ul = el("ul", { class: "not-found-list" });
  for (const b of notFound) {
    const p = byBarcode.get(b);
    ul.append(el("li", {}, label(p)));
  }
  box.append(ul);
}

// בסל מפוצל עם רשת אונליין אחת: אומרים של מי המשלוח. שתי רשתות אונליין: שני משלוחים
function splitDeliveryNote(split) {
  const online = split.parts.filter((p) => p.chain.online).map((p) => p.chain);
  if (online.length !== 1) return deliveryNote(online);
  return el("p", { class: "delivery-note" }, `לא כולל דמי משלוח של \u2068${online[0].name}\u2069`);
}

function splitCoverText(n) {
  if (lastNotFound.length) return `כולל את כל ${n} המוצרים שנמצאו`;
  return `סל מלא · ${countText(n)}`;
}

// החיסכון במבצעים בסל המפוצל: המחיר הרגיל של כל שורה נמצא בתוצאה של אותה רשת
function splitPromoSaving(split, results) {
  let saving = 0;
  for (const part of split.parts) {
    const lines = new Map(results.find((r) => r.chain === part.chain).lines.map((l) => [l.barcode, l]));
    for (const { barcode, amount } of part.lines) saving += (lines.get(barcode).regular ?? amount) - amount;
  }
  return saving;
}

// כרטיס "בשתי רשתות": הסל הזול ביותר בשתי רשתות. split: מ-splitBasket, null מסתיר את הכרטיס
// maxComplete: הסל היקר ביותר מבין הרשתות עם סל מלא (באגורות). ממנו נספר החיסכון במונה
// promoSaving: כמה נחסך במבצעים בשתי הרשתות יחד (באגורות)
function renderSplit(split, maxComplete = 0, promoSaving = 0) {
  const box = $("split");
  box.replaceChildren();
  box.hidden = !split;
  if (!split) return;
  const title = el("div", { class: "hero-title" });
  title.append(el("h2", {}, "בשתי רשתות"));
  box.append(
    el("span", { class: "tag tag-cheapest" }, "✓ הזול ביותר"),
    title,
    el("p", { class: "price" }, formatPrice(split.total)),
    splitDeliveryNote(split),
    el("p", { class: "result-saving" }, split.base ? `חוסכים ${formatPrice(split.saving)} לעומת קנייה ברשת אחת` : "משלים את כל הסל בשתי רשתות"),
    el("p", { class: "chain-store" }, splitCoverText(split.parts.reduce((n, p) => n + p.lines.length, 0)))
  );
  if (promoSaving > 0) box.append(el("p", { class: "result-promo" }, `חסכת במבצעים ${formatPrice(promoSaving)}`));
  // חיסכון אחד, מצטבר: לעומת הרשת היקרה = הזולה מול היקרה + הפיצול מול הזולה. זה גם הסכום שנספר ב"קניתי"
  const vsExpensive = maxComplete - split.total;
  const purchase = vsExpensive > 0 ? { amount: vsExpensive, kind: "split", chainId: null } : null;
  const details = el("div", { class: "result-details" });
  if (purchase) {
    details.append(el("p", { class: "result-note" }, split.base && vsExpensive > split.saving
      ? `"קניתי" מוסיף ל"החיסכון שלי" ${formatPrice(vsExpensive)}, ההפרש מהרשת היקרה: ${formatPrice(vsExpensive - split.saving)} ברשת הזולה (\u2068${split.base.name}\u2069), ועוד ${formatPrice(split.saving)} בזכות הפיצול`
      : `"קניתי" מוסיף ל"החיסכון שלי" ${formatPrice(vsExpensive)}`));
  }
  for (const part of split.parts) {
    const row = el("div", { class: "split-part" });
    const info = el("div", { class: "result-info" });
    info.append(el("h3", { class: "chain-name" }, part.chain.name), el("p", { class: "chain-store" }, countText(part.lines.length)));
    if (deliveryArea(part.chain)) info.append(el("p", { class: "chain-store" }, deliveryArea(part.chain)));
    const logo = el("div", { class: "result-logo" });
    logo.append(resultLogo(part.chain));
    const cost = el("div", { class: "result-cost" });
    cost.append(el("p", { class: "split-subtotal" }, formatPrice(part.total)));
    row.append(logo, info, cost, promosButton(part.chain));
    box.append(row);

    const ul = el("ul", { class: "breakdown-list" });
    for (const { barcode, qty, amount, promo } of part.lines) {
      const li = el("li");
      li.append(
        el("span", { class: "breakdown-name" }, `\u2068${byBarcode.get(barcode).name}\u2069 × ${qtyText(barcode, qty)}`),
        el("span", { class: "breakdown-price" }, formatPrice(amount))
      );
      const tags = promoTags(promo, null, null, byBarcode.get(barcode).unit === "kg");
      if (tags) li.append(tags);
      ul.append(li);
    }
    details.append(el("h3", {}, `מה קונים ${inName(part.chain.name)}`), el("p", { class: "chain-store" }, storeText(part.chain)), ul);
  }
  const actions = el("div", { class: "hero-actions" });
  actions.append(listButton("הסל המפוצל", () => splitSnapshot(split, purchase)));
  if (purchase) actions.append(boughtButton("קניתי בסל המפוצל ✓", purchase));
  actions.append(moreButton("more-split", "מה קונים בכל רשת", details));
  box.append(actions, details);
}

// תגיות המבצע של שורה: "מבצע!" עם התיאור מהקובץ, "קנו ..." למבצע כמות שעוד לא חל, ו"למועדון"
// הטקסט נבנה מהמספרים בקובץ, ולא מהתיאור החופשי של הרשת, כדי שיהיה אחיד בכל הרשתות
// kg: מוצר במשקל. "₪ 9.90 לק"ג" או "20% הנחה", ו"עד 2 ק"ג"
function dealText(p, kg = false) {
  const n = Number(p.min_qty) || 1;
  const nis = (v) => formatPrice(Math.round(Number(v) * 100));
  if (kg) {
    const text = p.kind === "percent" ? `${Math.round(Number(p.discount_rate))}% הנחה` : `${nis(p.bundle_price)} לק"ג`;
    return p.max_qty ? `${text}, עד ${Number(p.max_qty)} ק"ג` : text;
  }
  let text = p.kind === "bundle" ? `${n} ב-${nis(p.bundle_price)}`
    : p.kind === "percent" ? (n > 1 ? `ה-${n} ב-${Math.round(Number(p.discount_rate))}% הנחה` : `${Math.round(Number(p.discount_rate))}% הנחה`)
    : n > 1 ? `${nis(p.bundle_price)} ליחידה, בקנייה של ${n}` : `${nis(p.bundle_price)} ליחידה`;
  if (p.max_qty) text += `, עד ${Number(p.max_qty)} יחידות`;
  return text;
}

function promoTags(promo, hint, club, kg = false) {
  if (!promo && !hint && !club) return null;
  const box = el("span", { class: "breakdown-promo" });
  if (promo) box.append(el("span", { class: "tag tag-promo" }, "מבצע!"), ` ${dealText(promo, kg)}`);
  else if (hint) box.append(el("span", { class: "tag tag-promo" }, "מבצע!"), ` ${dealText(hint, kg)}. כדאי להוסיף לסל`);
  if (club) box.append(el("span", { class: "tag tag-club" }, "למועדון"), ` ${dealText(club, kg)}`);
  return box;
}

// מחיר מדווח ומאושר, רק כשהוא עדיין נמוך מהמחיר הרשמי. לא משנה את סכום הסל
function officialPrice(chain, product) {
  const code = codeIn(chain, product);
  const row = lastRows.find((x) => x.chain_id === chain.chain_id && x.item_code === code);
  const value = product.unit === "kg" ? row?.price_per_kg : row?.price;
  return value == null ? null : Number(value);
}

function reportedPrice(chain, barcode) {
  const price = lastReports.get(`${chain.chain_id}:${barcode}`);
  const product = byBarcode.get(barcode);
  const official = officialPrice(chain, product);
  if (price == null || official == null || price >= official) return "";
  const per = product.unit === "kg" ? ' לק"ג' : "";
  return `דווח: ${formatPrice(Math.round(price * 100))}${per} · מאושר ע״י מנהל`;
}

// פירוט המחירים ברשת: שורה לכל מוצר
function breakdownList(r) {
  const ul = el("ul", { class: "breakdown-list" });
  for (const { barcode, qty, amount, regular, sub, promo, hint, club } of r.lines) {
    const li = el("li", amount == null ? { class: "missing" } : {});
    // כמו בשורת החלופה: גם שם היצרן, כדי שיהיה ברור שמחליפים מותג ("קטשופ בקבוק לחיץ (אסם)")
    const subTitle = sub && subName(sub);
    const subBy = sub && subMaker(sub, subTitle);
    const name = sub ? `⇄ ${subBy && subTitle && !subTitle.includes(subBy) ? `${subTitle} (${subBy})` : subTitle}` : byBarcode.get(barcode).name;
    const price = el("span", { class: "breakdown-price" });
    if (amount == null) price.append(missingWord(r.chain, barcode));
    else if (promo) {
      // מחיר המדף מחוק, ולידו המחיר אחרי המבצע
      price.append(el("s", { class: "breakdown-regular" }, formatPrice(regular)), " ", formatPrice(amount));
    } else price.append(formatPrice(amount));
    li.append(el("span", { class: "breakdown-name" }, `\u2068${name}\u2069 × ${qtyText(barcode, qty)}`), price);
    const tags = promoTags(promo, hint, club, !sub && byBarcode.get(barcode).unit === "kg");
    if (tags) li.append(tags);
    const reported = !sub && amount != null && reportedPrice(r.chain, barcode);
    if (reported) li.append(el("span", { class: "breakdown-report" }, reported));
    ul.append(li);
  }
  return ul;
}

function formatDate(iso) {
  const d = new Date(iso);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

// חלופות שהמשתמש אישר, ושיש להן מחיר ברשת
function approvedSubstitutes() {
  const approved = new Map();
  for (const [k, s] of suggestions) {
    if (s.item && basket.decision(s.chain_id, s.barcode, s.item.item_code) === "approved") approved.set(k, s.item);
  }
  return approved;
}

function showResults(nav = "push") {
  showScreen("screen-results", nav);
  $("results-title").textContent = "הסל הזול שלכם";
  $("results-status").textContent = "";
  $("results-title").focus({ preventScroll: true });

  const comparison = compareBasket(lastItems, byBarcode, chains, lastRows, approvedSubstitutes(), lastPromos ?? new Map());
  const { results, notFound } = comparison;
  lastNotFound = notFound;
  const splitAny = splitBasket(lastItems, byBarcode, chains, lastRows, lastPromos ?? new Map(), approvedSubstitutes());
  // חיסכון קטן מהסף: לא מציגים סל מפוצל, והרשת הזולה נשארת "הזול ביותר". סל שאין לו רשת אחת שלמה (base ריק) מוצג תמיד
  const split = splitAny && (!splitAny.base || splitAny.saving >= splitMinSaving * 100) ? splitAny : null;
  renderResults(comparison, lastItems.length - notFound.length, split);
  $("price-note").textContent = lastPromos
    ? "כולל מבצעים לכל הלקוחות. מבצעי מועדון מסומנים ולא נכללים במחיר" + (results.some((r) => r.substituted.length) ? ". חלופה שאושרה מחושבת במחיר מדף, בלי מבצעים" : "")
    : "מחירי מדף, לא כולל מבצעים";
  const complete = results.filter((r) => r.complete);
  renderSplit(split, complete.length ? Math.max(...complete.map((r) => r.total)) : 0, split ? splitPromoSaving(split, results) : 0);
  $("not-found-section").hidden = false;
  const best = results.find((r) => r.cheapest);
  const lost = !notFound.length ? ""
    : notFound.length === 1 ? ". מוצר אחד לא נמצא באף רשת" : `. ${notFound.length} מוצרים לא נמצאו באף רשת`;
  // כמו במסך: הסל החלקי הזול מוזכר רק כשאין סל מלא
  const bestPartial = best || split ? null : results.find((r) => r.cheapestPartial);
  tips.setReady("screen-results", Boolean(split || best || bestPartial));
  const partialText = !bestPartial ? ""
    : `. ${partialBestText(bestPartial)}: ${bestPartial.chain.name}${onlineAside(bestPartial.chain)}, ${formatPrice(bestPartial.total)}`;
  // הודעה אחת: שתי הודעות ברצף, והשנייה מוחקת את הראשונה לפני שקורא המסך הספיק להקריא אותה
  if (split) {
    const parts = split.parts.map((p) => p.chain.name + onlineAside(p.chain)).join(" ו");
    const single = best ? `. הכי זול בקנייה אחת: ${best.chain.name}${onlineAside(best.chain)}, ${formatPrice(best.total)}` : ". אין רשת אחת עם סל מלא";
    announce(`הזול ביותר: סל מפוצל, ${parts}, ${formatPrice(split.total)}${single}${lost}`);
  } else if (best) announce(`הזול ביותר: ${best.chain.name}${onlineAside(best.chain)}, ${formatPrice(best.total)}${partialText}${lost}`);
  else if (bestPartial) announce(`אין רשת עם סל מלא${partialText}${lost}`);
  else if (notFound.length < lastItems.length) announce(`התוצאות מוכנות. אין רשת עם סל מלא${lost}`);
  else announce("אף מוצר בסל לא נמצא ברשתות");
  if (nav === "none") window.scrollTo(0, resultsScrollY);
}

function decisionText(value) {
  if (value === "approved") return "החלופה אושרה";
  if (value === "rejected") return "החלופה נדחתה";
  return "";
}

// מקובץ לפי רשת, בקבוצה שנפתחת. כרטיס לכל מוצר שחסר ברשת: עם חלופה, "✓ אשר" ו"דחה". בלי חלופה, "חסר ברשת" בלי כפתורים.
function renderSubs(pairs) {
  const list = $("subs");
  list.replaceChildren();
  // "אשר הכל" ו"דחה הכל": רק כשיש לפחות חלופה אחת
  const offered = pairs.filter(({ chain, barcode }) => suggestions.get(`${chain.chain_id}:${barcode}`)?.item);
  $("subs-bulk").hidden = !offered.length;
  tips.setReady("screen-subs", offered.length > 0);
  const all = (v) => offered.length > 0 && offered.every(({ chain, barcode }) => basket.decision(chain.chain_id, barcode, subCode(chain.chain_id, barcode)) === v);
  $("btn-approve-all").setAttribute("aria-pressed", String(all("approved")));
  $("btn-reject-all").setAttribute("aria-pressed", String(all("rejected")));
  const groups = new Map();
  for (const pair of pairs) {
    if (!groups.has(pair.chain.chain_id)) groups.set(pair.chain.chain_id, []);
    groups.get(pair.chain.chain_id).push(pair);
  }
  // בפעם הראשונה: מעט כרטיסים, הכל פתוח. הרבה, רק הרשת הראשונה שיש בה חלופה
  if (!openSubs) {
    const first = offered[0]?.chain.chain_id ?? pairs[0]?.chain.chain_id;
    openSubs = new Set(pairs.length <= 6 ? groups.keys() : [first]);
  }
  for (const [chainId, group] of groups) list.append(subGroup(chainId, group));
}

function subGroup(chainId, group) {
  const { chain } = group[0];
  const withSub = group.filter(({ barcode }) => subCode(chainId, barcode) != null);
  const decided = (v) => withSub.filter(({ barcode }) => basket.decision(chainId, barcode, subCode(chainId, barcode)) === v).length;
  const li = el("li", { class: "sub-group" });
  const details = el("details", { class: "card sub-chain" });
  details.open = openSubs.has(chainId);
  details.addEventListener("toggle", () => { if (details.open) openSubs.add(chainId); else openSubs.delete(chainId); });
  const summary = el("summary");
  const head = el("div", { class: "result-head" });
  if (chain.logo) {
    const logo = el("img", { class: "chain-logo", src: chain.logo, alt: "", width: 96, height: 28 });
    logo.addEventListener("error", () => { logo.hidden = true; });
    head.append(logo);
  }
  head.append(el("h2", { class: "chain-name" }, chain.name));
  const approved = decided("approved");
  const counts = [
    group.length === 1 ? "חסר מוצר אחד" : `חסרים ${group.length} מוצרים`,
    !withSub.length ? "אין חלופות" : withSub.length === 1 ? "חלופה אחת" : `${withSub.length} חלופות`,
  ];
  if (approved) counts.push(approved === 1 ? "אושרה אחת" : `אושרו ${approved}`);
  const rejected = decided("rejected");
  if (rejected) counts.push(rejected === 1 ? "נדחתה אחת" : `נדחו ${rejected}`);
  summary.append(head, el("p", { class: "sub-count" }, counts.join(" · ")));
  if (deliveryArea(chain)) summary.append(el("p", { class: "sub-count" }, deliveryArea(chain)));
  details.append(summary);

  if (withSub.length > 1) {
    const bulk = el("div", { class: "sub-actions" });
    for (const [value, text, cls] of [["approved", "✓ אשר את כולן", "btn-approve"], ["rejected", "דחה את כולן", "btn-reject"]]) {
      bulk.append(el("button", { type: "button", class: cls, "data-chain-all": value, "data-chain": chainId,
        "aria-pressed": String(decided(value) === withSub.length), "aria-label": `${text} ב${chain.name}` }, text));
    }
    details.append(bulk);
  }

  const cards = el("ul", { class: "list" });
  for (const { barcode } of group) cards.append(subCard(chain, barcode));
  details.append(cards);
  li.append(details);
  return li;
}

function subCard(chain, barcode) {
  const s = suggestions.get(`${chain.chain_id}:${barcode}`);
  const p = byBarcode.get(barcode);
  const li = el("li", { class: "sub" });
  li.append(el("h3", { class: "sub-missing" }, `${missingWord(chain, barcode)}: ${label(p)}`));

  if (!s?.item) {
    li.append(el("p", { class: "sub-none" }, isFormula(p) ? "לא מציעים חלופה לתחליף חלב לתינוקות" : s?.error ? "לא הצלחנו לבדוק חלופה כרגע" : "לא נמצאה חלופה מתאימה ברשת"));
    return li;
  }

  const value = basket.decision(chain.chain_id, barcode, s.item.item_code);
  li.append(el("p", { class: "sub-offer" }, `חלופה מוצעת: ${subLabel(s.item)}`));
  // חיתולים ודומיהם: ביקשתם מידה או שלב מסוימים, ובשם החלופה אין אותם. קל לאשר בטעות מידה לא נכונה
  const step = p.name.match(/(מידה|שלב)\s*(\d+\+?)/);
  if (step && !new RegExp(`(מידה|שלב|מס'?|מ['׳])\\s*${step[2].replace("+", "\\+")}(?![\\d+])`).test(subName(s.item))) {
    li.append(el("p", { class: "sub-warn" }, `⚠ ביקשתם ${step[1]} ${step[2]}, ובשם החלופה זה לא כתוב. כדאי לבדוק על האריזה לפני שקונים.`));
  }
  const letter = letterSize(p.name);
  const offered = letterSize(subName(s.item));
  if (letter && letter !== offered) {
    li.append(el("p", { class: "sub-warn" }, `⚠ ביקשתם מידה ${letter}, ובשם החלופה ${offered ? `כתוב ${offered}` : "זה לא כתוב"}. כדאי לבדוק על האריזה לפני שקונים.`));
  }
  if (lactoseGap(s.item, p)) {
    li.append(el("p", { class: "sub-warn" }, "⚠ ביקשתם מוצר נטול לקטוז, והחלופה דלת לקטוז בלבד. מי שרגיש ללקטוז: כדאי לבדוק על האריזה לפני שקונים."));
  }
  for (const line of subPriceLines(s.item, p)) li.append(el("p", { class: line.startsWith("⚠") ? "sub-warn" : "sub-price" }, line));
  if (glutenGap(s.item, p)) {
    li.append(el("p", { class: "sub-warn" }, "⚠ ביקשתם מוצר ללא גלוטן, ובשם החלופה זה לא כתוב. מי שרגיש לגלוטן: כדאי לבדוק על האריזה לפני שקונים."));
  }
  const reason = [s.reason && subReason(s.reason, s.item, p), traitGap(s.item, p)].filter(Boolean).join(". ");
  if (reason) li.append(el("p", { class: "sub-reason" }, reason));
  const buttons = el("div", { class: "sub-actions" });
  buttons.append(
    el("button", { type: "button", class: "btn-approve", "data-sub": "approved", "data-chain": chain.chain_id,
      "data-barcode": barcode, "aria-pressed": String(value === "approved"),
      "aria-label": `אשר ${subName(s.item)} במקום ${p.name} ב${chain.name}` }, "✓ אשר"),
    el("button", { type: "button", class: "btn-reject", "data-sub": "rejected", "data-chain": chain.chain_id,
      "data-barcode": barcode, "aria-pressed": String(value === "rejected"),
      "aria-label": `דחה את החלופה ל${p.name} ב${chain.name}` }, "דחה")
  );
  li.append(buttons);
  const state = decisionText(value);
  li.append(el("p", { class: value === "approved" ? "sub-state approved" : "sub-state" }, state));
  return li;
}

// מידה באותיות (M, L, XL, XXL), רק בשקיות אשפה ובביצים. ב"משקה אנרגיה XL" זה שם המותג
function letterSize(name) {
  if (!/שקיות|אשפה|ביצ/.test(name)) return null;
  const upper = name.toUpperCase().replace(/(?<!\d)([23])XL/g, (all, n) => "X".repeat(Number(n)) + "L");
  // אות שצמודה למספר ("75L") היא ליטרים, לא מידה
  return upper.match(/(?<![A-Z\d])(X{0,3}L|M|S)(?![A-Z])/)?.[1] ?? null;
}

let subsPairs = [];
// הרשתות הפתוחות במסך החלופות. null: עוד לא נקבע בהשוואה הזו
let openSubs = null;

// קוד החלופה שמוצעת עכשיו לרשת ולמוצר. ההחלטה (אשר/דחה) נשמרת עליו
const subCode = (chainId, barcode) => suggestions.get(`${chainId}:${barcode}`)?.item?.item_code ?? null;

// החלטה אחת לכל החלופות שהוצעו, או רק לאלה של רשת אחת (chainId)
function decideAll(value, chainId = null) {
  let n = 0;
  for (const { chain, barcode } of subsPairs) {
    if (chainId && chain.chain_id !== chainId) continue;
    if (!suggestions.get(`${chain.chain_id}:${barcode}`)?.item) continue;
    basket.decide(chain.chain_id, barcode, value, subCode(chain.chain_id, barcode));
    n++;
  }
  renderSubs(subsPairs);
  announce(value === "approved"
    ? (n === 1 ? "החלופה אושרה" : `כל ${n} החלופות אושרו`)
    : (n === 1 ? "החלופה נדחתה" : `כל ${n} החלופות נדחו`));
}

// גודל להצגה: { amount: 1500, base: "ml" } -> "1.5 ליטר"
// שם החלופה כפי שמופיע ברשת, עם הגודל והיצרן, כדי שיהיה ברור במה היא שונה מהמוצר שביקשת
// בלי אות בודדת שנחתכה בסוף השם, ובלי גודל שכבר כתוב בשם. בלי נתונים מהרשת: אומרים את זה
// קיצורים של שמות בקבלה ("תח.רחצה", "750מ", "6יח") למילים מלאות, כדי שיהיה ברור מה המוצר
const ABBREV = [
  [/(^|\s)תח\.\s?/g, "$1תחליב "],
  [/(^|\s)ש\.אשפה\+?/g, "$1שקיות אשפה "],
  // מילים בעברית ובאנגלית שהודבקו ("XXLשרוךXPO")
  [/([א-ת])(?=[A-Za-z]{2})/g, "$1 "],
  [/([A-Za-z]{2})(?=[א-ת])/g, "$1 "],
  // יחידות שנכתבו בגרש או בגרשיים אחרים (מ״ל, מ'ל, ק״ג, ג')
  [/(\d)\s?מ["״'׳`]{1,2}ל(?=\s|$)/g, '$1 מ"ל'],
  [/(\d)\s?ק["״'׳`]{1,2}ג(?=\s|$)/g, '$1 ק"ג'],
  [/(\d)\s?(?:ג["״'׳`]{1,2}ר?|גר["״׳`])(?=\s|$)/g, "$1 גרם"],
  [/(^|\s)דאו(?=\s)/g, "$1דאודורנט"],
  [/(\d)\s?(מל|מ"ל)(?=\s|$)/g, '$1 מ"ל'],
  [/(\d)\s?ל['׳]?(?=\s|$)/g, "$1 ליטר"],
  [/(\d)\s?(גר'?|ג)(?=\s|$)/g, "$1 גרם"],
  [/(\d)\s?(קג|ק"ג)(?=\s|$)/g, '$1 ק"ג'],
  [/(\d)\s?(יח'?|יח׳)(?=\s|$)/g, "$1 יחידות"],
  [/([א-ת])(\d)/g, "$1 $2"],
  // "10קפסולות": מספר שצמוד למילה שלמה. מילים קצרות ("2ב1", "30מ") נשארות
  [/(\d)(?=[א-ת]{4})/g, "$1 "],
  // מספרים צמודים: פסיק לפני "8 יחידות" ואחריו, כדי שיהיה ברור מה כל מספר ("פיתה פרו 21, 8 יחידות, 560 גרם")
  [/(\d) (\d+ יחידות)/g, "$1, $2"],
  [/(יחידות) (?=\d)/g, "$1, "],
  // שגיאות כתיב חוזרות בשמות של הרשתות
  [/(^|\s)בנוני(?=\s|$)/g, "$1בינוני"],
];
// כל המילים בשמות הקטלוג, כדי להבדיל בין מילה אמיתית בסוף שם קטוע לבין שארית
let wordsFor = null, words = new Set();
function catalogWords() {
  if (wordsFor !== byBarcode) {
    wordsFor = byBarcode;
    words = new Set([...byBarcode.values()].flatMap((p) => String(p.name || "").split(/[\s,()]+/)));
  }
  return words;
}

function prettyName(raw) {
  let name = String(raw || "").trim();
  // רשתות שחותכות את השם ב-20 תווים משאירות בסוף שארית של מילה ("בשמן זית וז"): מורידים אותה
  // לא אחרי מספר ("750 מל", "44 יח"), ולא יחידות מידה מוכרות
  if (!/[\d.]\s[א-ת]{1,2}$/.test(name) && !/\s(מל|קג|יח|גר|גרם|לי|ל)$/.test(name)) {
    name = name.replace(name.length >= 20 ? /\s[א-ת]{1,2}$/ : /\s[א-ת]$/, "");
    // שם שנחתך בדיוק ב-20 תווים: גם שארית של 3 אותיות ("פאולנר ביתר חיטה מעו"), אלא אם זו מילה מהקטלוג ("חלב", "לבן")
    const tail = name.length === 20 && name.match(/(?<![\d.])\s([א-ת]{3})$/);
    if (tail && !catalogWords().has(tail[1])) name = name.slice(0, -4);
    // שם קטוע שנשארה בסופו מילת קישור ("נוטלה ממרח קקאו עם")
    if (String(raw).trim().length >= 20) name = name.replace(/\s(עם|של|ללא|בטעם|ברוטב|בתוספת|או|על)$/, "");
  }
  for (const [re, to] of ABBREV) name = name.replace(re, to);
  return name.replace(/\s+/g, " ").trim();
}

// הגודל של מוצר ברשת. מוצר שיש בקטלוג: הגודל מהקטלוג, כי רשתות טועות לפעמים (225 גרם במקום 255)
function itemSize(item) {
  const size = chainSize(item);
  const known = parseSizeText(byBarcode.get(item.item_code)?.size);
  return known && (!size || size.base === known.base) ? known : size;
}

// שם החלופה: מוצר שיש בקטלוג מוצג בשם המלא שלו, כי שם הרשת קטוע או חסר מילים
function subName(item) {
  const known = byBarcode.get(item.item_code)?.name;
  if (known) return known;
  // "750מ" הוא מ"ל ו"1ק" הוא ק"ג רק כשזו גם הכמות של הרשת. בנייר כסף "30מ" הוא מטרים, וב"18-25 ק" זה לא משקל
  const size = itemSize(item);
  const raw = String(item.item_name || "").replace(/(\d+)\s?מ(?=\s|$)/g, (all, n) => (size?.base === "ml" && Number(n) === size.amount ? `${n} מ"ל` : all))
    .replace(/(\d+(?:\.\d+)?)\s?ק(?=\s|$)/g, (all, n) => (size?.base === "g" && Math.round(Number(n) * 1000) === size.amount ? `${n} ק"ג` : all));
  return prettyName(raw);
}

// כמות שכתובה בשם ("תה 100 יחידות", "סטיביה 150 טבליות"). גם מילה שנקטעה ("100 שקי")
function countInName(item) {
  const m = subName(item).match(/(?<![\d.])(\d+) (?:יחידות|יח|שקיות|שקיקים|שקי|שק|קפסולות|כמוסות|טבליות|גלילים|כביסות|מגבונים)(?=\s|$)/);
  return m ? Number(m[1]) : null;
}

// מספר השקיקים של תה או חליטה מהקטלוג ("25 שקיקים"), או null
function bagCount(item) {
  const m = String(byBarcode.get(item.item_code)?.size ?? "").match(/^(\d+) שקיקים$/);
  return m ? Number(m[1]) : null;
}

// מספר הקפסולות, מהשם ("10 קפסולות קפה") או מהקטלוג ("10 יחידות"). את המשקל אי אפשר להשוות ל"10 יחידות"
function capsuleCount(item) {
  if (!/קפסול/.test(subName(item))) return null;
  const known = String(byBarcode.get(item.item_code)?.size ?? "").match(/^(\d+) יחידות$/);
  return known ? Number(known[1]) : countInName(item);
}

// הגודל של החלופה. רשת שרשמה את מספר היחידות כגרם (100 יחידות, "100 גרם"): הגודל לא ידוע.
// תה בשקיקים מהקטלוג: מציגים את מספר השקיקים ולא את המשקל של הרשת. תה אחר: יותר מ-10 גרם לשקיק,
// או יותר מחצי קילו, הוא טעות של הרשת ("938" במקום 37.5 גרם)
function subSize(item) {
  if (bagCount(item) || capsuleCount(item)) return null;
  const size = itemSize(item);
  if (size?.base === "g" && /(^|\s)(תה|חליט[א-ת]*)(\s|$)/.test(subName(item)) && !/נקניק|פסטרמה/.test(subName(item)) && size.amount > (countInName(item) ?? 50) * 10) return null;
  return size && countInName(item) === size.amount ? null : size;
}

// היצרן של החלופה: מה שהרשת רשמה, ואם חסר, המותג מהקטלוג
function subMaker(item, name) {
  const listed = item.manufacturer && !/^(לא ידוע|-+|,|---)$/.test(item.manufacturer.trim()) ? item.manufacturer.trim() : "";
  return listed || catalogBrand(item, name);
}

function subLabel(item) {
  const name = subName(item);
  const size = subSize(item);
  const bags = bagCount(item);
  const sizeStr = size ? sizeText(size) : bags ? `${bags} שקיקים` : "";
  const maker = subMaker(item, name);
  // גודל שכבר כתוב בשם (גם ביחידה אחרת, "1000 מ\"ל" מול "1 ליטר") לא נכתב שוב
  const named = /\d\s?(מ"ל|ליטר|גרם|ק"ג)/.test(name);
  // הגודל נכתב בהמשך השם, בלי סוגריים, כמו כשהרשת כותבת אותו בשם ("לחם אחיד פרוס 750 גרם")
  // שם שנגמר במספר של הגודל ("פחית 500"): הגודל המלא בא במקום המספר, לא אחריו
  const bare = sizeStr && name.endsWith(` ${sizeStr.split(" ")[0]}`) ? name.slice(0, name.lastIndexOf(" ")) : name;
  // המספר של הגודל באמצע השם בלי יחידה ("750 MATTEO"): היחידה נכנסת אחריו, ולא כותבים את הגודל שוב
  const middle = /^[\d.]{2,} /.test(sizeStr) && name.includes(` ${sizeStr.split(" ")[0]} `) ? name.replace(` ${sizeStr.split(" ")[0]} `, ` ${sizeStr} `) : "";
  const full = sizeStr && !named && !name.includes(sizeStr) ? middle || `${bare} ${sizeStr}` : name;
  if (maker && !full.includes(maker)) return `${full} (${maker})`;
  // "לא מציינת גודל" רק כשאין בשם שום מספר
  return sizeStr || maker || capsuleCount(item) || unitCount(item) || /\d/.test(full) ? full : `${full} (הרשת לא מציינת גודל)`;
}

// מותגים ששמם שונה משם החברה ("ממרח נוטלה" של פררו): המותג כבר בשם, ולכן לא מוסיפים את החברה
const SUB_BRANDS = /דנונה|נוטלה|קינדר|טיק טק|מילקי|דניאלה|סימפוניה|קרמיסימו|אחלה|יטבתה|אקטימל|הגולן|אנרג'י|טעם הטבע|יופלה|אלטרנטיב|פיראוס|נפוליאון|מעדנות|השף הלבן|יולו|עמק|פיטנס|נסקפה|נסקוויק|מולר|גולדסטאר|מכבי|היי?ניקן|נשר|פפסי|סבן אפ|צ'יטוס|דוריטוס|תפוצ'יפס|מאסט|בזוקה|שוקולד פרה|לורפק|אג'קס|ספיד סטיק|ריינהולדס|פילגד|לינדור|טודיי|מיימונס|פארודונטקס|BLU|XL/;

// המותג מהקטלוג, כשהוא חסר בשם ("קטשופ בקבוק לחיץ" של אסם), כדי שיהיה ברור שמחליפים מותג.
// חברה ששמה לא מופיע באף מוצר בקטלוג ("יוניליוור") לא עוזרת לזהות, ולא מוצגת
function catalogBrand(item, name) {
  const maker = byBarcode.get(item.item_code)?.manufacturer;
  if (!maker || SUB_BRANDS.test(name)) return "";
  const parts = maker.split(/[\s,()-]+/);
  // "חטיף שוקולד אגוזי עלית" של שטראוס: מותג אחר מהקטלוג כבר כתוב בשם
  const makers = new Set([...byBarcode.values()].map((p) => p.manufacturer));
  if (name.split(" ").some((w) => makers.has(w)) || parts.some((w) => w.length > 1 && name.includes(w))) return "";
  return parts.length > 2 || !catalogWords().has(parts[0]) ? "" : maker;
}

// כמות ביחידות שהרשת רושמת ("20 יחידות"). 1 הוא ערך ברירת מחדל של הרשת, ולא אומר כלום על האריזה
function unitCount(item) {
  const q = Number(item.quantity);
  return q > 1 && /יח/.test(String(item.unit ?? "")) ? q : null;
}

// מבקשים נטול לקטוז, והחלופה רק דלת לקטוז: הבדל שחשוב לרגישים
function lactoseGap(item, product) {
  const free = /(נטול|ללא)[\s-]לקטוז/;
  return free.test(product.name) && /דלת?[\s-]לקטוז/.test(subName(item)) && !free.test(subName(item));
}

// מבקשים ללא גלוטן, ובשם החלופה אין מילה על גלוטן
function glutenGap(item, product) {
  return /(ללא|נטול)[\s-]גלוטן/.test(product.name) && !/גלוטן/.test(subName(item));
}

// תכונה חשובה שכתובה רק באחד משני השמות ("עם סטיביה", "דיאט"): מוסיפים אותה לנימוק, כדי שההחלפה לא תהיה שקטה.
// אומרים רק מה כתוב בשם, כי שם הרשת קטוע לפעמים
const TRAITS = [/סטיביה/, /דיאט|זירו|zero|(?:(?:ללא|בלי) (?:תוספת )?|ל\.\s?)סוכר/i, /(?<![א-ת])לייט(?![א-ת])/, /רכיבים טבעיים/, /אורגני(?:ת|ים|ות)?/, /נטולת? קפאין/, /כתית מע(?:ולה)?/];
// אחוז יחיד שכתוב בשם (שומן, קקאו). 100% ("100% בקר") הוא לא מידה להשוואה
const percentIn = (name) => {
  const all = [...name.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].map((m) => Number(m[1])).filter((n) => n < 100);
  return all.length === 1 ? all[0] : null;
};
function traitGap(item, product) {
  const name = subName(item);
  const parts = [];
  for (const re of TRAITS) {
    const wanted = product.name.match(re)?.[0];
    const offered = name.match(re)?.[0];
    // שם הקטלוג קצר לפעמים מהשם של הרשת: "לא כתוב" רק כשזה חסר בשניהם
    if (wanted && !offered && !re.test(String(item.item_name ?? ""))) parts.push(`לא כתוב "${wanted}"`);
    if (offered && !wanted) parts.push(`כתוב "${offered}"`);
  }
  const [asked, got] = [percentIn(product.name), percentIn(name)];
  if (asked != null && got != null && asked !== got) parts.push(`כתוב ${got}%, וביקשתם ${asked}%`);
  return parts.length ? `שימו לב: בשם החלופה ${parts.join(" ו")}` : "";
}

// הנימוק השמור אומר "אותו גודל" גם כשהגודל שונה (448 גרם במקום 640): במקרה כזה לא מציגים אותו כמו שהוא
function subReason(reason, item, product) {
  // תה: מספר שקיקים אחר מהמקורי, והנימוק טוען לאותה כמות או לאותו גודל
  const bags = bagCount(item);
  if (bags && bags !== Number(String(product.size ?? "").match(/^(\d+) שקיקים$/)?.[1]) && /גודל|כמות|משקל|שקיקים/.test(reason)) return "אותו סוג מוצר, בכמות שונה";
  const size = subSize(item);
  // הגודל לא ברור: נימוק שמזכיר משקל היה סותר את ההערה "כדאי לבדוק"
  if (sizeInName(subName(item), size)) return "אותו סוג מוצר";
  // אין גודל ברשת וגם לא בשם: נימוק כמו "באותו גודל בדיוק" לא מבוסס
  const unknown = !size && !unitCount(item) && !byBarcode.get(item.item_code)?.size && !/\d/.test(subName(item));
  if (unknown && /גודל|כמות|משקל|נפח|\d/.test(reason)) return "אותו סוג מוצר";
  const original = parseSizeText(product.size);
  const differs = size && original && size.base === original.base && Math.abs(size.amount - original.amount) > original.amount * 0.05;
  if (differs && /אות(ו|ה) (גודל|כמות|משקל|נפח)|(גודל|משקל|נפח|כמות)( \S+)? זהה/.test(reason)) return "אותו סוג מוצר, בגודל שונה";
  // "כמות קרובה" כשמספר היחידות זהה: כותבים "אותה כמות"
  const wanted = Number(String(product.size ?? "").match(/^(\d+)\s*יח/)?.[1]);
  const offered = unitCount(item);
  if (wanted && wanted === offered) reason = reason.replace(/כמות קרובה( של \d+ \S+)?/, "אותה כמות");
  // "נטול/דל לקטוז" מטשטש הבדל שחשוב לרגישים: כותבים מה החלופה באמת
  if (/נטול\/דל לקטוז/.test(reason)) {
    const sub = subName(item);
    const free = /(נטול|ללא)[\s-]לקטוז/.test(sub);
    reason = reason.replace("נטול/דל לקטוז", free ? "נטול לקטוז" : /דלת?[\s-]לקטוז/.test(sub) ? "דל לקטוז" : "נטול/דל לקטוז");
  }
  // נימוקים ארוכים בלי פסיק ("באותו גודל מותג וסוג קרוב")
  reason = reason.replace(/(גודל|כמות|משקל|נפח) (מותג|סוג|יצרן)/g, "$1, $2");
  // החלופה היא תמיד ברקוד אחר, ולכן לא "אותו מוצר" (גם בנימוקים שכבר שמורים במסד)
  return reason.replace(/אותו מוצר/g, "אותו סוג מוצר").replace(/(^|\s)(ו?)אתו(?=\s|$)/g, "$1$2אותו");
}

function sizeText({ amount, base }) {
  if (amount >= 1000) return `${+(amount / 1000).toFixed(2)} ${base === "g" ? 'ק"ג' : "ליטר"}`;
  return `${+amount.toFixed(1)} ${base === "g" ? "גרם" : 'מ"ל'}`;
}

// המחיר של החלופה, הגודל שלה, ומחיר ל-100 גרם או 100 מ"ל מול המוצר המקורי ברשת הזולה ביותר שיש בה אותו.
// גודל שלא מזוהה: רק המחיר, בלי השוואה.
function subPriceLines(item, product) {
  const parts = [`מחיר: ${formatPrice(Math.round(Number(item.price) * 100))}`];
  const size = subSize(item);
  const original = parseSizeText(product.size);
  // מארז ("3 * 65 גרם"): כותבים גם את הסכום, כדי שיהיה אפשר להשוות
  const wanted = original && /[*×]/.test(product.size) ? `${product.size}, ${sizeText(original)} בסך הכל` : product.size;
  // הרשת רשמה את הכמות כגרם: מציגים אותה ככמות
  const count = capsuleCount(item) ?? unitCount(item) ?? (size || !itemSize(item) ? null : countInName(item));
  const bags = bagCount(item);
  if (bags) parts.push(`כמות: ${bags} שקיקים (המקורי: ${product.size})`);
  else if (count) parts.push(`כמות: ${count} יחידות (המקורי: ${product.size})`);
  // השם והכמות של הרשת סותרים: אי אפשר לדעת מה נכון, ולכן בלי מחיר ל-100 גרם
  const named = sizeInName(subName(item), size);
  if (named) {
    parts.push(`⚠ בשם כתוב ${sizeText(named)}, והרשת רושמת ${sizeText(size)} (המקורי: ${wanted}). כדאי לבדוק את הגודל על האריזה.`);
    return parts;
  }
  if (size) parts.push(`גודל: ${sizeText(size)} (המקורי: ${wanted})`);
  if (!size || !original || size.base !== original.base) return parts;

  // רווח שלא נשבר: "ל-100" ו"גרם" נשארים באותה שורה בטלפון
  const per = size.base === "g" ? "ל-100\u00a0גרם" : 'ל-100\u00a0מ"ל';
  parts.push(`מחיר ${per}: ${formatPrice(unitPrice(item.price, size))}`);
  const codes = new Set(allCodes(product));
  const prices = lastRows.filter((r) => codes.has(r.item_code) && r.price != null).map((r) => Number(r.price));
  if (prices.length) parts.push(`המוצר שביקשת, ברשת הזולה שיש בה אותו, ${per}: ${formatPrice(unitPrice(Math.min(...prices), original))}`);
  return parts;
}

function handleDecision(event) {
  const all = event.target.closest("button[data-chain-all]");
  if (all) {
    const { chainAll, chain } = all.dataset;
    decideAll(chainAll, chain);
    document.querySelector(`[data-chain-all="${chainAll}"][data-chain="${chain}"]`)?.focus();
    return;
  }
  const btn = event.target.closest("button[data-sub]");
  if (!btn) return;
  const { sub, chain, barcode } = btn.dataset;
  basket.decide(chain, barcode, sub, subCode(chain, barcode));
  renderSubs(subsPairs);
  document.querySelector(`[data-sub="${sub}"][data-chain="${chain}"][data-barcode="${barcode}"]`)?.focus();
  announce(decisionText(sub));
}

// השוואה שהתחילה ולא הסתיימה (עברו למסך אחר, או שהטעינה נכשלה): חזרה לתוצאות משווה מחדש
let compareOpen = false;

async function compare() {
  const items = basket.items();
  if (!items.length) return;
  lastSaved = null;
  compareId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const run = compareId;
  compareOpen = true;
  const city = $("city").value;
  showScreen("screen-results");
  $("results").replaceChildren();
  $("results-updated").textContent = "";
  $("not-found-section").hidden = true;
  $("split").hidden = true;
  $("best").hidden = true;
  allRows = false;
  openDetails.clear();
  // עוד לא ידוע אם הבא הוא מסך החלופות או התוצאות: כותרת ניטרלית (גרשון)
  $("results-title").textContent = "משווים מחירים";
  tips.setReady("screen-results", false);
  $("results-status").textContent = "מחשבים את עלות הסל...";
  // בזמן הטעינה עוד לא ידוע אם יש מבצעים: בלי הערה, כדי שלא תסתור את התוצאה
  $("price-note").textContent = "";
  $("results-title").focus();
  $("results-loader").hidden = false;
  // העגלה מוצגת לפחות שנייה, כדי שלא תהבהב כשהמחירים מגיעים מהר
  const minShow = new Promise((r) => setTimeout(r, 1000));

  try {
    // התאמות המוצרים נטענות ברקע מתחילת הדף. אם נכשלו, ההשוואה כמו קודם
    await matchesReady;
    const codes = [...new Set(items.flatMap(({ barcode }) => allCodes(byBarcode.get(barcode))))];
    const ids = chains.map((c) => c.chain_id);
    // דיווחים מאושרים: אם נכשל, ההשוואה ממשיכה בלעדיהם
    // מבצעים: אם נכשל, ההשוואה ממשיכה במחירי מדף
    const [rows, updates, reports, promos] = await Promise.all([
      fetchPrices(codes, ids),
      fetchChainUpdates(ids),
      community.fetchApprovedReports(ids).catch(() => new Map()),
      fetchPromos(codes, ids).catch(() => null),
      minShow,
    ]);
    // בינתיים עברו למסך אחר או התחילו השוואה חדשה: לא מחזירים אותם לכאן
    if (run !== compareId) return;
    if ($("screen-results").hidden) {
      $("results-loader").hidden = true;
      return;
    }
    compareOpen = false;
    lastReports = reports;
    lastPromos = promos;
    // מוצר שהרשת הפסיקה למכור לא נכנס לחישוב, ומוצג "לא זמין"
    dropReturnedMatches(rows);
    ({ fresh: lastRows, unavailable: lastUnavailable } = splitUnavailable(rows, updates));
    lastUpdates = updates;
    lastItems = items;
    lastCity = city;
  } catch {
    if (run !== compareId) return;
    $("results-loader").hidden = true;
    $("results-status").textContent = "לא הצלחנו לטעון את המחירים. בדקו את החיבור ונסו שוב.";
    return;
  }

  $("results-loader").hidden = true;

  // מוצר שחסר ברשת אחת לפחות (ולא בכולן) מוביל למסך החלופות. אחרת ישר לתוצאות.
  const { results } = compareBasket(lastItems, byBarcode, chains, lastRows);
  subsPairs = results.flatMap((r) => r.missing.map((barcode) => ({ chain: r.chain, barcode })));
  suggestions = new Map();
  openSubs = null;
  if (!subsPairs.length) {
    showResults("replace");
    return;
  }

  // מסך הטעינה של התוצאות מוחלף במסך החלופות, כדי ש"חזרה" ממנו תגיע לבניית הסל
  showScreen("screen-subs", "replace");
  $("subs").replaceChildren();
  $("subs-bulk").hidden = true;
  tips.setReady("screen-subs", false);
  // אפשר להמשיך לתוצאות גם בזמן החיפוש: בסל גדול החיפוש יכול לקחת עד דקה
  $("btn-to-results").disabled = false;
  // כותרת ניטרלית עד שהחיפוש מסתיים, כדי שלא תסתור את התוצאה
  $("subs-subtitle").textContent = "חלק מהמוצרים חסרים ברשת. מחפשים להם חלופות";
  $("subs-status").textContent = "מחפשים חלופות ברשתות... בסל גדול זה יכול לקחת קצת זמן. אפשר גם להמשיך לתוצאות בלי לחכות.";
  $("subs-loader").hidden = false;
  $("subs-title").focus();
  // למוצרים במשקל אין חלופות בגרסה הזו: הם לא נשלחים לבדיקה, והכרטיס שלהם "חסר ברשת"
  const ask = subsPairs.filter(({ barcode }) => byBarcode.get(barcode).unit !== "kg");
  try {
    const found = ask.length ? await findSubstitutes(ask.map(({ chain, barcode }) => ({ chain_id: chain.chain_id, barcode })), lastUpdates) : new Map();
    if (run !== compareId) return;
    suggestions = found;
    // גם חלופה לא יכולה להיות מוצר בריקול
    const recalledCodes = new Set([...recalls.keys()].flatMap((b) => (byBarcode.has(b) ? allCodes(byBarcode.get(b)) : [b])));
    for (const s of suggestions.values()) if (s.item && recalledCodes.has(s.item.item_code)) s.item = null;
    $("subs-status").textContent = "";
  } catch (err) {
    if (run !== compareId) return;
    $("subs-status").textContent = err.rateLimited
      ? "היו הרבה השוואות בזמן קצר. אפשר להמשיך לתוצאות עם סל חלקי, ולנסות חלופות שוב בעוד כמה דקות."
      : "לא הצלחנו לבדוק חלופות כרגע. אפשר להמשיך לתוצאות עם סל חלקי.";
  }
  $("subs-loader").hidden = true;
  renderSubs(subsPairs);
  $("btn-to-results").disabled = false;
  const offered = [...suggestions.values()].filter((s) => s.item).length;
  // אין אף חלופה: לא מבקשים לאשר או לדחות
  $("subs-subtitle").textContent = offered
    ? "חלק מהמוצרים חסרים ברשת. אשרו או דחו כל חלופה"
    : "חלק מהמוצרים חסרים ברשת, ולא נמצאה להם חלופה. אפשר להמשיך לתוצאות עם סל חלקי";
  announce(offered ? `${offered === 1 ? "נמצאה חלופה אחת" : `נמצאו ${offered} חלופות`}. אשרו או דחו כל חלופה` : "לא נמצאו חלופות");
}

// התאמה של סוכן התאמת המוצרים: המוצר בסניף עם קוד אחר. נשמרת על המוצר ב-match_codes (chain_id -> item_code)
function applyMatches(list) {
  for (const m of list) {
    const p = byBarcode.get(m.barcode);
    if (!p || p.unit === "kg") continue;
    p.match_codes = { ...(p.match_codes || {}), [m.chain_id]: m.item_code };
  }
}

// הברקוד המקורי חזר לסניף: הוא קודם להתאמה
function dropReturnedMatches(rows) {
  const has = new Set(rows.map((r) => `${r.chain_id}:${r.item_code}`));
  for (const p of byBarcode.values()) {
    if (!p.match_codes) continue;
    for (const chainId of Object.keys(p.match_codes)) {
      if (has.has(`${chainId}:${p.barcode}`)) delete p.match_codes[chainId];
    }
  }
}

async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function refreshAutoBasket() {
  autoBarcodes = await loadAutoBasket();
  // טקסט קצר, כדי שייכנס בשורה אחת ליד "נקה סל". העיר נשמעת בקורא המסך
  $("btn-auto").textContent = `סל אוטומטי (${autoBarcodes.length})`;
  $("btn-auto").setAttribute("aria-label", `סל אוטומטי ל${$("city").value}: ${countText(autoBarcodes.length)}`);
  $("btn-auto").hidden = autoBarcodes.length === 0;
}

async function loadAutoBasket() {
  try {
    const list = (await fetchAutoBasket($("city").value)).filter((b) => byBarcode.has(b));
    if (list.length) return list;
  } catch {
    // ממשיכים לקובץ הגיבוי
  }
  try {
    const backup = await loadJson("data/auto-basket.json?v=1");
    return (backup.barcodes ?? []).filter((b) => byBarcode.has(b));
  } catch {
    return [];
  }
}

// "איפה קונים?": עיר (רק סניפים פיזיים) או "אונליין" (רק רשתות האונליין). כך מי שמשווה סניפים לא רואה אונליין, ולהפך.
// $("city").value הוא המקום שנבחר, גם בסל האוטומטי ובפופולריים ב-Supabase
const ONLINE = "אונליין";
const placeOf = (chain) => (chain.online ? ONLINE : chain.city);

// כמה סניפים של אותה רשת באותה עיר (למשל פרשמרקט בתל אביב): מוסיפים את שם הסניף הקצר (short_name) לשם, כדי שיהיה ברור מי מהם בשורה
function nameBranches(chains) {
  const count = new Map();
  for (const c of chains) count.set(`${placeOf(c)}|${c.name}`, (count.get(`${placeOf(c)}|${c.name}`) || 0) + 1);
  for (const c of chains) if (c.short_name && count.get(`${placeOf(c)}|${c.name}`) > 1) c.name = `${c.name} ${c.short_name}`;
}
// הבחירה נשמרת בדפדפן. אם אין שמירה, או שהמקום כבר לא קיים: העיר הראשונה ב-chains.json
const CITY_KEY = "cartwise-city";
function setupCity() {
  // הערים לפי הסדר ב-chains.json, ו"אונליין" תמיד אחרון
  const cities = [...new Set(allChains.filter((c) => !c.online).map(placeOf))];
  if (allChains.some((c) => c.online)) cities.push(ONLINE);
  let saved = null;
  try {
    saved = localStorage.getItem(CITY_KEY);
  } catch {
    // localStorage לא זמין: העיר לא נשמרת
  }
  const select = $("city");
  select.replaceChildren(...cities.map((city) => el("option", { value: city }, city)));
  select.value = cities.includes(saved) ? saved : cities[0];
  const apply = () => {
    chains = allChains.filter((c) => placeOf(c) === select.value);
  };
  apply();
  select.addEventListener("change", () => {
    apply();
    try {
      localStorage.setItem(CITY_KEY, select.value);
    } catch {
      // לא נשמר, אבל הבחירה עובדת עד רענון הדף
    }
    announce(select.value === ONLINE ? `קונים אונליין. ההשוואה תהיה מול ${chains.length} רשתות אונליין` : `העיר: ${select.value}. ההשוואה תהיה מול ${chains.length} סניפים`);
  });
}

// ---- התחברות (רק לתורמים. ההשוואה פתוחה לכולם) ----

// פעולות שדורשות התחברות. אחרי החזרה מ-Google הפעולה שהתחילה ממשיכה
const ACTIONS = {
  report: () => openReport(takeReportPick()),
  requests: () => openRequests(sessionStorage.getItem(DRAFT_KEY) || ""),
  saving: () => sendPendingSaving(),
};
const DRAFT_KEY = "cartwise-request-draft";

let dialogOpener = null;

function openDialog(id) {
  dialogOpener = document.activeElement;
  $(id).showModal();
}

function closeDialog(id) {
  $(id).close();
}

function showInfo(title, text) {
  $("info-title").textContent = title;
  $("info-text").textContent = text;
  openDialog("info-dialog");
}

// מפעיל פעולה של תורם: מחובר, מיד. לא מחובר, חלון הכניסה
let pendingAction = null;
function requireLogin(action) {
  if (auth.getUser()) {
    ACTIONS[action]();
    return;
  }
  pendingAction = action;
  openDialog("login-dialog");
}

function renderProfile(user) {
  // חברי קהילה כבר מכירים את האתר: בלי בועות הסבר
  tips.setMember(Boolean(user));
  $("profile").hidden = !user;
  if (!user) {
    closeProfileMenu(false);
    return;
  }
  $("profile-name").textContent = user.name;
  $("profile-email").textContent = user.email;
  $("profile-initial").textContent = (user.name || "?").trim().charAt(0);
  const img = $("profile-img");
  if (user.avatar) {
    img.src = user.avatar;
    img.hidden = false;
    $("profile-initial").hidden = true;
  } else {
    img.hidden = true;
    $("profile-initial").hidden = false;
  }
  $("profile-btn").setAttribute("aria-label", `תפריט החשבון של ${user.name}`);
}

function openProfileMenu() {
  loadSavings();
  $("profile-menu").hidden = false;
  $("profile-btn").setAttribute("aria-expanded", "true");
  $("profile-menu").querySelector(".profile-item").focus();
}

function closeProfileMenu(focus = true) {
  if ($("profile-menu").hidden) return;
  $("profile-menu").hidden = true;
  $("profile-btn").setAttribute("aria-expanded", "false");
  $("profile-status").textContent = "";
  resetDelete();
  if (focus) $("profile-btn").focus();
}

let deleteTimer = null;
function resetDelete() {
  clearTimeout(deleteTimer);
  deleteTimer = null;
  $("btn-delete-account").textContent = "מחיקת חשבון";
  $("btn-delete-account").classList.remove("confirming");
}

async function handleDeleteAccount() {
  const btn = $("btn-delete-account");
  // אישור בתוך הדף (לחיצה שנייה), כמו "נקה סל"
  if (!deleteTimer) {
    btn.textContent = "כל המידע שלך יימחק. לחץ שוב לאישור";
    btn.classList.add("confirming");
    announce("כל המידע שלך יימחק, ואי אפשר לבטל. לחץ שוב כדי למחוק את החשבון");
    deleteTimer = setTimeout(resetDelete, 6000);
    return;
  }
  resetDelete();
  btn.disabled = true;
  $("profile-status").textContent = "מוחק...";
  try {
    await auth.deleteAccount();
    announce("החשבון נמחק");
    showInfo("החשבון נמחק", "החשבון וכל המידע שלו נמחקו. אפשר להמשיך להשוות סלים בלי התחברות.");
  } catch {
    $("profile-status").textContent = "המחיקה לא הצליחה. נסו שוב.";
  } finally {
    btn.disabled = false;
  }
}

// ---- מונה חיסכון אישי ----

// הקנייה ממתינה כאן בזמן המעבר ל-Google, ונספרת אחרי החזרה
const SAVING_KEY = "cartwise-pending-saving";

function shekelText(value) {
  return formatPrice(Math.round(value * 100));
}

// כפתור "קניתי" בכרטיס התוצאה. purchase.amount באגורות.
// בכל השוואה נספרת קנייה אחת: אחרי הספירה שני הכפתורים (רשת וסל מפוצל) נסגרים
// אחרי הספירה מופיע "ביטול", שמוריד את הקנייה מהמונה ופותח את הכפתורים מחדש
function boughtButton(text, purchase) {
  const wrap = el("div", { class: "bought" });
  const row = el("div", { class: "bought-row" });
  const btn = el("button", { type: "button", class: "btn-bought", "data-label": text }, lastSaved === purchase.kind ? "נספר במונה ✓" : text);
  btn.disabled = Boolean(lastSaved);
  const undoBtn = el("button", { type: "button", class: "btn-undo", "aria-label": "ביטול: הורדת הקנייה מהמונה" }, "ביטול");
  undoBtn.hidden = lastSaved !== purchase.kind;
  const status = el("p", { class: "bought-status", "aria-live": "polite" });
  btn.addEventListener("click", () => buy({ ...purchase, amount: purchase.amount / 100, city: $("city").value, compareId }, btn, undoBtn, status));
  undoBtn.addEventListener("click", () => undoBought(btn, undoBtn, status));
  row.append(btn, undoBtn);
  wrap.append(row, status);
  return wrap;
}

// מחזיר את כפתורי "קניתי" במסך התוצאות למצב לפני ספירה
function resetBought() {
  lastSaved = null;
  document.querySelectorAll(".btn-bought").forEach((b) => {
    b.disabled = false;
    b.textContent = b.dataset.label;
  });
  document.querySelectorAll(".btn-undo").forEach((b) => (b.hidden = true));
}

async function undoBought(btn, undoBtn, status) {
  undoBtn.disabled = true;
  status.textContent = "מבטלים...";
  try {
    const res = await community.undoLastSaving();
    if (res !== "ok" && res !== "none") throw new Error(res);
    resetBought();
    markListCounted(compareId, false);
    status.textContent = "בוטל. הקנייה הוסרה מהמונה";
    btn.focus();
  } catch {
    status.textContent = "לא הצלחנו לבטל. נסו שוב.";
  }
  undoBtn.disabled = false;
}

async function buy(purchase, btn, undoBtn, status) {
  if (!auth.getUser()) {
    try {
      sessionStorage.setItem(SAVING_KEY, JSON.stringify(purchase));
    } catch {
      // בלי sessionStorage הקנייה לא תיספר אחרי הכניסה
    }
    requireLogin("saving");
    return;
  }
  btn.disabled = true;
  status.textContent = "סופרים...";
  const result = await savePurchase(purchase);
  status.textContent = result.text;
  if (result.ok) {
    lastSaved = purchase.kind;
    markListCounted(purchase.compareId, true);
    lastCountedId = purchase.compareId;
    document.querySelectorAll(".btn-bought").forEach((b) => (b.disabled = true));
    btn.textContent = "נספר במונה ✓";
    undoBtn.hidden = false;
  } else if (!result.limit) {
    btn.disabled = false;
  }
}

// amount בשקלים. מחזיר { ok, limit, text }
async function savePurchase(purchase) {
  const failed = { ok: false, text: "לא הצלחנו לספור את הקנייה. נסו שוב." };
  try {
    const res = await community.recordSaving(purchase);
    if (res === "limit") return { ok: false, limit: true, text: "אפשר לספור עד 3 קניות ביום. נסו שוב מחר." };
    if (res !== "ok") return failed;
    const total = await community.mySavings().then((s) => s.total).catch(() => null);
    return {
      ok: true,
      text: `נוסף למונה: ${shekelText(purchase.amount)}.` + (total === null ? "" : ` חסכתם עד היום ${shekelText(total)}`),
    };
  } catch {
    return failed;
  }
}

// אחרי החזרה מ-Google: הקנייה שנלחצה לפני הכניסה נספרת, והתוצאה בחלון הודעה
async function sendPendingSaving() {
  let purchase = null;
  try {
    purchase = JSON.parse(sessionStorage.getItem(SAVING_KEY));
    sessionStorage.removeItem(SAVING_KEY);
  } catch {
    purchase = null;
  }
  if (!(purchase?.amount > 0)) return;
  const result = await savePurchase(purchase);
  if (result.ok) {
    markListCounted(purchase.compareId, true);
    lastCountedId = purchase.compareId || "";
  }
  showInfo(result.ok ? "החיסכון נספר" : "החיסכון לא נספר", result.text);
}

// המונה בראש תפריט הפרופיל. נטען בכל פתיחה של התפריט
async function loadSavings() {
  const total = $("savings-total");
  const meta = $("savings-meta");
  total.textContent = "החיסכון שלי";
  meta.textContent = "טוען...";
  $("btn-undo-saving").hidden = true;
  try {
    const s = await community.mySavings();
    $("btn-undo-saving").hidden = !s.purchases;
    total.textContent = `החיסכון שלי: ${shekelText(s.total)}`;
    meta.textContent = s.purchases
      ? `${s.purchases === 1 ? "קנייה אחת" : `${s.purchases} קניות`} · ${shekelText(s.month)} החודש`
      : "עוד לא ספרנו חיסכון. אחרי השוואה, לחצו \"קניתי כאן\"";
  } catch {
    meta.textContent = "לא הצלחנו לטעון את המונה";
  }
}

// ביטול מהתפריט: גם לקנייה שנספרה אחרי החזרה מ-Google, כשמסך התוצאות כבר לא פתוח
async function undoFromMenu() {
  const btn = $("btn-undo-saving");
  btn.disabled = true;
  try {
    const res = await community.undoLastSaving();
    if (res !== "ok" && res !== "none") throw new Error(res);
    markListCounted(lastCountedId, false);
    resetBought();
    await loadSavings();
    $("profile-status").textContent = "הקנייה האחרונה הוסרה מהמונה";
  } catch {
    $("profile-status").textContent = "לא הצלחנו לבטל. נסו שוב.";
  }
  btn.disabled = false;
}

// ---- רשימת קניות (מיילסטון 28) ----

// סדר הקטגוריות ברשימה, כמו המחלקות בסופר. קטגוריה שלא ברשימה: בסוף.
// אחרי "בשר, עוף, דגים" באים השמות הקודמים שלה (עד 18.12.2026), בשביל רשימות שנשמרו קודם
const LIST_CATEGORIES = ["ירקות ופירות", "לחם", "עוגות, עוגיות וביסקוויטים", "ביצים, חלב ומוצריו", "נקניקים ופסטרמות", "בשר, עוף, דגים", "בשר עוף ודגים", "בשר", "עוף", "דגים", "מזון יבש", "פסטות", "תבלינים ואפייה", "ממתקים ושוקולד", "קפה ותה", "שתייה", "תינוקות", "טואלטיקה וניקיון", "חד פעמי ונייר", "גלידות"];
const FREE_CATEGORY = "נוספו ידנית";
const DONE_OPEN_MAX = 5;
// השורה שמחכה לאישור "להוציא מהרשימה?" (אחרי מינוס בכמות המינימלית)
let pendingRemove = null;
// שורות שסומנו עכשיו: נשארות במקום עם קו חוצה כשנייה וחצי, ורק אז יורדות ל"נקנו",
// כדי שהלחיצה הבאה לא תיפול על השורה שעלתה למקומן
const SETTLE_MS = 1500;
const settling = new Set();
let settleTimer = null;

function clearSettling() {
  clearTimeout(settleTimer);
  settleTimer = null;
  settling.clear();
}

function scheduleSettle() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    const active = document.activeElement?.closest?.("#list-body") ? document.activeElement : null;
    const keyboard = Boolean(active?.matches(":focus-visible"));
    settling.clear();
    if ($("screen-list").hidden || !shoppingList.get()) return;
    renderList();
    // הפוקוס נשאר על אותה שורה גם אחרי שירדה ל"נקנו" (גם בקורא מסך).
    // "נקנו" נפתח רק למקלדת. שורה שבתוך "נקנו" סגור: הפוקוס לכותרת
    if (!active?.dataset.id) return;
    const node = document.querySelector(`#screen-list [data-act="${active.dataset.act || "toggle"}"][data-id="${active.dataset.id}"]`)
      ?? document.querySelector(`#screen-list [data-act="toggle"][data-id="${active.dataset.id}"]`);
    const closed = node?.closest("details:not([open])");
    if (closed && keyboard) closed.setAttribute("open", "");
    if (node && (!closed || keyboard)) node.focus({ preventScroll: true });
    else $("list-title").focus({ preventScroll: true });
  }, SETTLE_MS);
}

function categoryRank(category) {
  const i = LIST_CATEGORIES.indexOf(category);
  return i < 0 ? LIST_CATEGORIES.length : i;
}

// הרשימה זוכרת אם "קניתי כאן" נלחץ על אותה השוואה, כדי ש"סיימתי לקנות" לא יספור שוב
function markListCounted(id, value) {
  const list = shoppingList.get();
  if (list && id && list.compareId === id) shoppingList.setCounted(value);
}

function chainInfo(chain) {
  return { chain_id: chain.chain_id, name: chain.name, store: chain.store_name, logo: chain.logo || null };
}

// מבצעים של השורה ברשת, בלי מבצעי מועדון (הם לא נכנסים למחיר)
function listPromos(chain, product) {
  if (!lastPromos) return [];
  return (lastPromos.get(`${chain.chain_id}:${codeIn(chain, product)}`) || [])
    .filter((p) => !p.club_only)
    .map(({ kind, min_qty, bundle_price, discount_rate, max_qty }) => ({ kind, min_qty, bundle_price, discount_rate, max_qty }));
}

// שורה ברשימה: צילום של המוצר והמחיר שלו ברשת, כמו בכרטיס התוצאה
function snapshotLine(chain, group, { barcode, qty, sub }) {
  const p = byBarcode.get(barcode);
  const line = {
    barcode, name: p.name, size: p.unit === "kg" ? "" : p.size, image: p.image, category: p.category, qty,
    kg: p.unit === "kg", recall: recalls.has(barcode), done: false, group,
  };
  if (sub) {
    return { ...line, name: subLabel(sub), size: "", image: byBarcode.get(sub.item_code)?.image ?? null,
      subFor: p.name, subPrice: Math.round(Number(sub.price) * 100), shelf: null, promos: [] };
  }
  const shelf = officialPrice(chain, p);
  return { ...line, shelf: shelf == null ? null : Math.round(shelf * 100), promos: listPromos(chain, p) };
}

function numberLines(lines) {
  return lines.map((l, i) => ({ ...l, id: `l${i}` }));
}

function baseSnapshot(kind, purchase) {
  return {
    created: new Date().toISOString(), city: $("city").value, kind, compareId,
    purchase, counted: Boolean(lastSaved), free: [],
  };
}

// רשימה מכרטיס של רשת אחת. מוצר שחסר ברשת (ואין לו חלופה שאושרה) עובר ל"חסר כאן"
function notFoundMissing() {
  return lastNotFound.filter((b) => byBarcode.has(b)).map((b) => ({ name: byBarcode.get(b).name, note: "לא נמצא באף רשת" }));
}

function chainSnapshot(r, purchase) {
  const lines = r.lines.filter((l) => l.amount != null).map((l) => snapshotLine(r.chain, 0, l));
  const missing = [...r.lines.filter((l) => l.amount == null).map(({ barcode }) => ({ name: byBarcode.get(barcode).name })), ...notFoundMissing()];
  return { ...baseSnapshot("chain", purchase), groups: [chainInfo(r.chain)], lines: numberLines(lines), missing };
}

function splitSnapshot(split, purchase) {
  const lines = split.parts.flatMap((part, i) => part.lines.map((l) => snapshotLine(part.chain, i, { ...l, sub: null })));
  return { ...baseSnapshot("split", purchase), groups: split.parts.map((p) => chainInfo(p.chain)), lines: numberLines(lines), missing: notFoundMissing() };
}

// כפתור "לרשימת הקניות" בכרטיס. כשיש רשימה פתוחה: אישור בתוך הדף, בלי confirm()
function listButton(name, makeSnapshot) {
  const wrap = el("div", { class: "to-list" });
  const btn = el("button", { type: "button", class: "btn-to-list btn-add-list", "aria-label": `לרשימת הקניות מ${name}` }, "לרשימת הקניות");
  const ask = el("div", { class: "inline-confirm", role: "group", "aria-label": "החלפת הרשימה הפתוחה", hidden: true });
  const yes = el("button", { type: "button", class: "btn-confirm-yes" }, "כן, להחליף");
  const no = el("button", { type: "button", class: "btn-secondary" }, "ביטול");
  ask.append(el("p", {}, "יש לכם רשימה פתוחה. להחליף אותה?"), el("div", { class: "inline-confirm-row" }, null));
  ask.lastChild.append(yes, no);
  const open = () => {
    pendingRemove = null;
    clearSettling();
    shoppingList.create(makeSnapshot());
    updateListButton();
    goList();
  };
  btn.addEventListener("click", () => {
    if (!shoppingList.get()) return open();
    ask.hidden = false;
    yes.focus();
  });
  yes.addEventListener("click", open);
  no.addEventListener("click", () => {
    ask.hidden = true;
    btn.focus();
  });
  wrap.append(btn, ask);
  return wrap;
}

function goList() {
  listScrollY = null;
  showScreen("screen-list");
  renderList();
  $("list-title").focus();
}

// כפתור "הרשימה שלי" בראש האתר, רק כשיש רשימה שמורה. המספר: כמה נשאר לסמן
function updateListButton() {
  const btn = $("btn-my-list");
  if (!btn) return;
  const list = shoppingList.get();
  btn.hidden = !list;
  if (!list) {
    navCount("list", 0, "הרשימה שלי, אין רשימה");
    return;
  }
  const { open } = shoppingList.totals();
  navCount("list", open, `הרשימה שלי, נשארו ${countText(open)}`);
  btn.textContent = `הרשימה שלי (${open})`;
  btn.setAttribute("aria-label", `הרשימה שלי, נשארו ${countText(open)}`);
}

function listQtyText(line) {
  return line.kg ? `${line.qty} ק"ג` : String(line.qty);
}

function listWhere(list) {
  if (list.kind === "split") return `סל מפוצל: ${list.groups.map((g) => g.name).join(" + ")}`;
  const g = list.groups[0];
  return g ? `${g.name}, ${g.store}` : "";
}

function listRow(line, free) {
  const amount = free ? null : shoppingList.lineAmount(line);
  const li = el("li", { class: line.done ? "list-row done" : "list-row", "data-id": line.id });
  li.append(el("button", {
    type: "button", class: "list-check", role: "checkbox", "aria-checked": String(line.done),
    "data-act": "toggle", "data-id": line.id, "aria-label": line.name,
  }, line.done ? "✓" : ""));
  if (free) li.append(el("span", { class: "list-img list-img-free", "aria-hidden": "true" }, "✎"));
  else if (line.image) {
    const img = el("img", { class: "list-img", src: line.image, alt: "", width: 48, height: 48, loading: "lazy" });
    img.addEventListener("error", () => { img.style.visibility = "hidden"; });
    li.append(img);
  } else li.append(el("span", { class: "list-img", "aria-hidden": "true" }));

  const info = el("div", { class: "list-info" });
  info.append(el("span", { class: "list-name" }, line.size && !line.kg ? `⁨${line.name}⁩ ·\u00a0${String(line.size).replace(/ /g, "\u00a0")}` : line.name));
  const tags = el("span", { class: "list-tags" });
  if (line.subFor) tags.append(el("span", { class: "tag tag-sub" }, `⇄ חלופה במקום ${line.subFor}`));
  if (line.recall || recalls.has(line.barcode)) tags.append(el("span", { class: "tag tag-missing" }, "ריקול"));
  if (!free && shoppingList.linePromo(line)) tags.append(el("span", { class: "tag tag-promo" }, "מבצע"));
  if (tags.childNodes.length) info.append(tags);
  // "מצאתי זול יותר" (מיילסטון 30): בפינה השמאלית העליונה של השורה. רק למוצר מהקטלוג, לא לחלופה ולא לפריט חופשי
  let reportBtn = null;
  if (!free && !line.subFor && byBarcode.has(line.barcode)) {
    li.classList.add("has-report");
    reportBtn = el("button", { type: "button", class: "list-report", "data-act": "report", "data-id": line.id,
      "aria-label": `עדכן מחיר: ${line.name}` }, "עדכן מחיר");
  }

  const side = el("div", { class: "list-side" });
  if (pendingRemove === line.id) {
    const box = el("div", { class: "inline-confirm list-remove", role: "group", "aria-label": `הוצאת ${line.name}` });
    box.append(el("span", {}, "להוציא מהרשימה?"),
      el("button", { type: "button", class: "btn-confirm-yes", "data-act": "remove-yes", "data-id": line.id }, "הוצא"),
      el("button", { type: "button", class: "btn-secondary", "data-act": "remove-no", "data-id": line.id }, "השאר"));
    side.append(box);
  } else if (free) {
    side.append(el("span", { class: "list-price list-noprice" }, "אין מחיר"),
      el("button", { type: "button", class: "btn-qty list-delete", "data-act": "delete", "data-id": line.id, "aria-label": `מחיקת ${line.name}` }, "✕"));
  } else if (line.done) {
    // שורה שנקנתה: הכמות בלי כפתורים
    side.append(el("span", { class: "qty" }, line.kg ? listQtyText(line) : `× ${line.qty}`),
      el("span", { class: "list-price" }, amount == null ? "אין מחיר" : formatPrice(amount)));
  } else {
    const qty = el("div", { class: "qty-controls list-qty" });
    qty.append(
      el("button", { type: "button", class: "btn-qty", "data-act": "inc", "data-id": line.id,
        "aria-label": `הגדל כמות של ${line.name}`, disabled: line.qty >= shoppingList.MAX_QTY }, "+"),
      el("span", { class: line.kg ? "qty qty-kg" : "qty", "aria-label": `כמות: ${listQtyText(line)}` }, listQtyText(line)),
      el("button", { type: "button", class: "btn-qty", "data-act": "dec", "data-id": line.id,
        "aria-label": `הקטן כמות של ${line.name}` }, "−"));
    const price = el("span", { class: "list-price" }, amount == null ? "אין מחיר" : formatPrice(amount));
    if (line.kg && amount != null) price.append(el("small", {}, "משוער"));
    side.append(qty, price);
  }
  // הכפתור אחרי השם, כדי שקורא מסך יקריא קודם את המוצר. על המסך הוא בפינה (position: absolute)
  li.append(...[info, reportBtn, side].filter(Boolean));
  return li;
}

// שורות של קבוצה אחת לפי קטגוריה. free: הפריטים החופשיים, בקטגוריה "נוספו ידנית" בסוף
function categoryBlocks(lines, free, heading = "h2") {
  const frag = document.createDocumentFragment();
  const sorted = lines.map((l, i) => ({ l, i })).sort((a, b) => categoryRank(a.l.category) - categoryRank(b.l.category) || a.i - b.i);
  let current = null;
  let ul = null;
  const add = (category, row) => {
    if (category !== current) {
      current = category;
      frag.append(el(heading, { class: "list-category" }, category));
      ul = el("ul", { class: "list-rows" });
      frag.append(ul);
    }
    ul.append(row);
  };
  for (const { l } of sorted) add(l.category, listRow(l, false));
  for (const f of free) add(FREE_CATEGORY, listRow(f, true));
  return frag;
}

// כפתור "מבצעים" ליד לוגו הרשת ברשימת הקניות (מיילסטון 34): פותח את מסך המבצעים של הרשת
function listPromosButton(g) {
  return el("button", { type: "button", class: "btn-list-promos", "data-promos-chain": g.chain_id, "aria-label": `המבצעים ${inName(g.name)}` }, "מבצעים");
}

function chainLogo(g) {
  const logo = el("img", { class: "chain-logo", src: g.logo, alt: "", width: 96, height: 28 });
  logo.addEventListener("error", () => { logo.hidden = true; });
  return logo;
}

function groupHead(list, g, i) {
  const head = el("div", { class: "result-head list-group-head" });
  if (g.logo) head.append(chainLogo(g));
  head.append(el("h2", { class: "chain-name" }, g.name), listPromosButton(g), el("span", { class: "split-subtotal" }, formatPrice(shoppingList.groupTotal(i))));
  const wrap = el("div", { class: "list-group" });
  wrap.append(head, el("p", { class: "chain-store" }, g.store));
  return wrap;
}

function renderList() {
  // הרשימה השתנתה: מה שהועתק קודם כבר לא מעודכן
  $("list-share-status").textContent = "";
  const list = shoppingList.get();
  $("list-main").hidden = !list;
  $("list-summary").hidden = Boolean(list);
  updateListButton();
  if (!list) {
    const box = $("list-summary");
    box.replaceChildren(el("p", { class: "note" }, "אין רשימה פתוחה. אפשר ליצור אחת ממסך התוצאות."),
      el("button", { type: "button", class: "btn-secondary btn-wide", id: "btn-list-empty-back" }, "לבניית הסל"));
    $("btn-list-empty-back").addEventListener("click", goBuild);
    return;
  }
  // רשת אחת: הלוגו, השם והסניף, וכפתור "מבצעים". סל מפוצל: הכפתור בכותרת של כל רשת
  const where = $("list-where");
  const g0 = list.groups[0];
  if (list.kind !== "split" && g0) {
    where.replaceChildren(...(g0.logo ? [chainLogo(g0)] : []), el("span", { class: "list-where-text" }, listWhere(list)), listPromosButton(g0));
    where.classList.add("list-where-chain");
  } else {
    where.textContent = listWhere(list);
    where.classList.remove("list-where-chain");
  }
  const old = Date.now() - new Date(list.created) > shoppingList.OLD_MS;
  $("list-old").hidden = !old;
  if (old) $("list-old").textContent = `הרשימה נוצרה ב-${formatDate(list.created)}. המחירים אולי השתנו`;

  const t = shoppingList.totals();
  $("list-left").textContent = formatPrice(t.left);
  $("list-progress").textContent = `מתוך ${formatPrice(t.total)} · נקנו ${t.done} מתוך ${t.count}`;

  // גוף הרשימה: מה שעוד לא נקנה. בסל מפוצל: קבוצה לכל רשת
  const body = $("list-body");
  body.replaceChildren();
  const openFree = list.free.filter((f) => !f.done || settling.has(f.id));
  list.groups.forEach((g, i) => {
    const lines = list.lines.filter((l) => l.group === i && (!l.done || settling.has(l.id)));
    const free = i === 0 ? openFree : [];
    if (list.kind === "split") body.append(groupHead(list, g, i));
    if (lines.length || free.length) body.append(categoryBlocks(lines, free, list.kind === "split" ? "h3" : "h2"));
  });
  $("list-empty").hidden = t.count > 0;
  const allDone = t.count > 0 && t.open === 0;
  $("list-all-done").hidden = !allDone;
  $("btn-list-finish").classList.toggle("ready", allDone);

  // "נקנו": בתחתית. מקופל כשיש יותר מ-5
  const doneBox = $("list-done");
  doneBox.replaceChildren();
  const doneLines = list.lines.filter((l) => l.done && !settling.has(l.id));
  const doneFree = list.free.filter((f) => f.done && !settling.has(f.id));
  const doneCount = doneLines.length + doneFree.length;
  if (doneCount) {
    const details = el("details", { class: "list-section list-done", open: doneCount <= DONE_OPEN_MAX });
    details.append(el("summary", {}, `נקנו (${doneCount})`));
    const ul = el("ul", { class: "list-rows" });
    doneLines.forEach((l) => ul.append(listRow(l, false)));
    doneFree.forEach((f) => ul.append(listRow(f, true)));
    details.append(ul);
    doneBox.append(details);
  }

  // "חסר כאן": רק ברשת חלקית. בלי מחיר ובלי סימון
  const missBox = $("list-missing");
  missBox.replaceChildren();
  if (list.missing.length) {
    const sec = el("section", { class: "list-section list-missing", "aria-labelledby": "list-missing-title" });
    sec.append(el("h2", { id: "list-missing-title" }, `חסר כאן (${list.missing.length})`));
    const ul = el("ul", { class: "list-missing-rows" });
    for (const m of list.missing) {
      const li = el("li");
      li.append(el("span", { class: "list-name" }, m.name), el("span", { class: "list-missing-note" }, m.note || "לא נמצא ברשת הזו"));
      ul.append(li);
    }
    sec.append(ul);
    missBox.append(sec);
  }
}

// אחרי ציור מחדש: הפוקוס חוזר לאותה שורה, גם אם היא עברה ל"נקנו"
function focusListItem(id, act) {
  const node = document.querySelector(`#screen-list [data-act="${act}"][data-id="${id}"]`)
    ?? document.querySelector(`#screen-list [data-act="toggle"][data-id="${id}"]`);
  if (node) {
    node.closest("details")?.setAttribute("open", "");
    node.focus({ preventScroll: true });
  }
}

function findListItem(id) {
  const list = shoppingList.get();
  return list?.lines.find((l) => l.id === id) ?? list?.free.find((f) => f.id === id) ?? null;
}

// לחיצה בעמוד: כל השורה מסמנת, חוץ מכפתורי הכמות והמחיקה
function handleListClick(event) {
  const promosBtn = event.target.closest("[data-promos-chain]");
  if (promosBtn) {
    listScrollY = window.scrollY;
    // רשת ממקום אחר: קודם עוברים אליו, כדי שהרשת תהיה במסך המבצעים.
    // לפי הרשת ולא לפי העיר של הרשימה: ברשימה ישנה רשת אונליין נשמרה תחת עיר
    const listChain = allChains.find((c) => c.chain_id === promosBtn.dataset.promosChain);
    const city = listChain ? placeOf(listChain) : shoppingList.get()?.city;
    if (city && city !== $("city").value && [...$("city").options].some((o) => o.value === city)) {
      $("city").value = city;
      $("city").dispatchEvent(new Event("change"));
    }
    goPromos(promosBtn.dataset.promosChain);
    return;
  }
  const actBtn = event.target.closest("[data-act]");
  const row = event.target.closest(".list-row");
  if (!actBtn && !row) return;
  // רווח בין כפתורי הכמות, או הטקסט של "להוציא מהרשימה?": לא מסמן
  if (!actBtn && event.target.closest("a, input, summary, .list-qty, .inline-confirm")) return;
  const act = actBtn ? actBtn.dataset.act : "toggle";
  const id = actBtn ? actBtn.dataset.id : row.dataset.id;
  const item = findListItem(id);
  if (!item) return;
  if (act === "report") {
    const chainId = shoppingList.get()?.groups[item.group]?.chain_id;
    if (chainId) startReport({ barcode: item.barcode, chainId });
    return;
  }
  if (act === "toggle") {
    if (pendingRemove === id) pendingRemove = null;
    shoppingList.toggle(id);
    if (item.done) {
      settling.add(id);
      scheduleSettle();
    } else settling.delete(id);
    renderList();
    focusListItem(id, "toggle");
    announce(`${item.name}: ${item.done ? "נקנה" : "הוחזר לרשימה"}. נשאר לקנות ${formatPrice(shoppingList.totals().left)}`);
  } else if (act === "inc" || act === "dec") {
    const qty = shoppingList.changeQty(id, act === "inc" ? 1 : -1);
    if (qty === 0) {
      pendingRemove = id;
      renderList();
      focusListItem(id, "remove-no");
      announce(`להוציא את ${item.name} מהרשימה?`);
      return;
    }
    renderList();
    focusListItem(id, act);
    announce(`${item.name}: ${listQtyText(item)}. נשאר לקנות ${formatPrice(shoppingList.totals().left)}`);
  } else if (act === "remove-yes" || act === "delete") {
    pendingRemove = null;
    shoppingList.remove(id);
    renderList();
    $("list-title").focus({ preventScroll: true });
    announce(`${item.name} הוצא מהרשימה`);
  } else if (act === "remove-no") {
    pendingRemove = null;
    renderList();
    focusListItem(id, "dec");
  }
}

function addFreeItem(event) {
  event.preventDefault();
  const input = $("list-add-name");
  const item = shoppingList.addFree(input.value);
  if (!item) {
    $("list-add-status").textContent = input.value.trim() ? "אי אפשר להוסיף עוד פריטים" : "כתבו שם של פריט";
    input.focus();
    return;
  }
  input.value = "";
  $("list-add-status").textContent = `נוסף: ${item.name}`;
  renderList();
  input.focus();
}

// טקסט לשיתוף, באותו סדר של העמוד (רשת, קטגוריה), עם ⬜ ו-✅
function shareText(list) {
  const out = [`🛒 רשימת קניות, ${listWhere(list)}`];
  list.groups.forEach((g, i) => {
    if (list.kind === "split") out.push("", `— ${g.name}, ${g.store} —`);
    const lines = list.lines.filter((l) => l.group === i)
      .map((l, k) => ({ l, k })).sort((a, b) => categoryRank(a.l.category) - categoryRank(b.l.category) || a.k - b.k).map(({ l }) => l);
    let current = null;
    for (const l of lines) {
      if (l.category !== current) {
        current = l.category;
        out.push(current);
      }
      const qty = l.kg ? ` ${l.qty} ק"ג` : l.qty > 1 ? ` × ${l.qty}` : "";
      out.push(`${l.done ? "✅" : "⬜"} ${l.name}${qty}`);
    }
    if (i === 0 && list.free.length) {
      out.push(FREE_CATEGORY);
      for (const f of list.free) out.push(`${f.done ? "✅" : "⬜"} ${f.name}`);
    }
  });
  out.push("", `סה"כ: ${formatPrice(shoppingList.totals().total)}`);
  return out.join("\n");
}

function copyFallback(text) {
  const area = el("textarea", { class: "visually-hidden", readonly: true });
  area.value = text;
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

// בטלפון: חלון השיתוף של המכשיר. במחשב, או כשאין: העתקה ללוח, בלי לפתוח את וואטסאפ (יוני, 17.12.2026)
async function shareList() {
  const list = shoppingList.get();
  if (!list) return;
  const text = shareText(list);
  const status = $("list-share-status");
  status.textContent = "";
  if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ text });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = copyFallback(text);
    $("btn-list-share").focus({ preventScroll: true });
  }
  status.classList.toggle("failed", !ok);
  status.textContent = ok ? "✓ הרשימה הועתקה ומוכנה להדבקה בוואטסאפ או בהודעה" : "לא הצלחנו להעתיק את הרשימה. נסו שוב";
}

// "סיימתי לקנות": מסך סיכום. הרשימה נמחקת, הסל נשאר.
// מהרשת הזולה או מהסל המפוצל, ואם "קניתי כאן" לא נלחץ על אותה השוואה: החיסכון נספר במונה
function finishList() {
  const list = shoppingList.get();
  if (!list) return;
  const t = shoppingList.totals();
  const unchecked = [...list.lines, ...list.free].filter((x) => !x.done).map((x) => x.name);
  pendingRemove = null;
  clearSettling();
  // החיסכון נספר רק אם סומן לפחות חצי מהמוצרים שיש להם מחיר
  const priced = list.lines.filter((l) => shoppingList.lineAmount(l) != null);
  const enough = priced.length > 0 && priced.filter((l) => l.done).length * 2 >= priced.length;
  shoppingList.clear();
  updateListButton();
  releaseAwake();

  const box = $("list-summary");
  box.replaceChildren();
  box.append(
    el("h2", { id: "list-summary-title", class: "list-summary-title", tabindex: "-1" }, "סיימתם לקנות 🎉"),
    el("p", { class: "list-summary-text" }, `קניתם ${t.done} מתוך ${countText(t.count)}, ${formatPrice(t.paid)}`)
  );
  if (list.purchase?.amount > 0 && !list.counted) {
    box.append(enough ? listSaving(list)
      : el("p", { class: "bought-note list-saving" }, "החיסכון לא נספר במונה: סומנו פחות מחצי מהמוצרים ברשימה. אם קניתם הכל, אפשר לספור במסך התוצאות בכפתור \"קניתי כאן\""));
  }
  const close = el("button", { type: "button", class: "btn-primary", id: "btn-list-close" }, "סגירה");
  close.addEventListener("click", goBuild);
  box.append(el("p", { class: "note" }, "הסל שלכם נשאר שמור לפעם הבאה"), close);
  // "לא סומנו": אחרי הכפתור, ומקופל כשיש יותר מ-5, כדי ש"סגירה" לא ייעלם בגלילה
  if (unchecked.length) {
    const details = el("details", { class: "list-section list-done", open: unchecked.length <= DONE_OPEN_MAX });
    const ul = el("ul", { class: "list-unchecked" });
    unchecked.forEach((name) => ul.append(el("li", {}, name)));
    details.append(el("summary", {}, `לא סומנו (${unchecked.length})`), ul);
    box.append(details);
  }
  $("list-main").hidden = true;
  box.hidden = false;
  window.scrollTo(0, 0);
  $("list-summary-title").focus();
}

// החיסכון של הרשימה במונה: אותם כללים של "קניתי כאן" (מחובר, עד 3 ביום, אפשר לבטל)
function listSaving(list) {
  const purchase = { amount: list.purchase.amount / 100, kind: list.purchase.kind, chainId: list.purchase.chainId, city: list.city, compareId: list.compareId };
  const wrap = el("div", { class: "bought list-saving" });
  const status = el("p", { class: "bought-status", "aria-live": "polite" });
  const undo = el("button", { type: "button", class: "btn-undo", "aria-label": "ביטול: הורדת הקנייה מהמונה", hidden: true }, "ביטול");
  const counted = (ok) => {
    if (!ok || purchase.compareId !== compareId) return;
    lastSaved = purchase.kind;
    document.querySelectorAll(".btn-bought").forEach((b) => (b.disabled = true));
  };
  undo.addEventListener("click", async () => {
    undo.disabled = true;
    status.textContent = "מבטלים...";
    try {
      const res = await community.undoLastSaving();
      if (res !== "ok" && res !== "none") throw new Error(res);
      if (purchase.compareId === compareId) resetBought();
      undo.hidden = true;
      status.textContent = "בוטל. הקנייה הוסרה מהמונה";
    } catch {
      status.textContent = "לא הצלחנו לבטל. נסו שוב.";
    }
    undo.disabled = false;
  });
  if (!auth.getUser()) {
    const login = el("button", { type: "button", class: "btn-bought" }, "התחברו וספרו את החיסכון");
    login.addEventListener("click", () => {
      try {
        sessionStorage.setItem(SAVING_KEY, JSON.stringify(purchase));
      } catch {
        // בלי sessionStorage הקנייה לא תיספר אחרי הכניסה
      }
      requireLogin("saving");
    });
    wrap.append(el("p", { class: "bought-note" }, `חסכתם ${shekelText(purchase.amount)} לעומת הרשת היקרה. כדי לספור את זה ב"החיסכון שלי" צריך להתחבר`), login, status);
    return wrap;
  }
  // ספירה שנכשלה (לא בגלל המגבלה היומית): כפתור "נסו שוב", כי הרשימה כבר נמחקה
  const retry = el("button", { type: "button", class: "btn-bought", hidden: true }, "נסו שוב לספור");
  const count = () => {
    retry.hidden = true;
    status.textContent = "סופרים את החיסכון...";
    savePurchase(purchase).then((result) => {
      status.textContent = result.text;
      undo.hidden = !result.ok;
      retry.hidden = result.ok || Boolean(result.limit);
      if (result.ok) lastCountedId = purchase.compareId;
      counted(result.ok);
    });
  };
  retry.addEventListener("click", count);
  count();
  wrap.append(status, undo, retry);
  return wrap;
}

// מסך שלא נכבה בזמן הקניות. דפדפן שלא תומך או מסרב: בלי הודעה
let wakeLock = null;
let awakeWanted = false;
// בקשה שעוד ממתינה: לא שולחים עוד אחת, כדי שלא תישאר נעילה בלי הפניה
let awakeRequesting = false;
async function keepAwake() {
  awakeWanted = true;
  if (wakeLock || awakeRequesting || !("wakeLock" in navigator) || !shoppingList.get()) return;
  awakeRequesting = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (!awakeWanted) {
      lock.release().catch(() => {});
      return;
    }
    wakeLock = lock;
    lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; });
  } catch {
    wakeLock = null;
  } finally {
    awakeRequesting = false;
  }
}

function releaseAwake() {
  awakeWanted = false;
  const lock = wakeLock;
  wakeLock = null;
  lock?.release().catch(() => {});
}

function setupList() {
  shoppingList.load();
  updateListButton();
  $("btn-my-list").addEventListener("click", () => {
    if ($("screen-list").hidden || $("list-main").hidden) goList();
    else $("list-title").focus();
  });
  $("btn-list-back").addEventListener("click", () => {
    if ((history.state?.depth ?? 0) > 0) history.back();
    else goBuild();
  });
  $("btn-list-share").addEventListener("click", shareList);
  $("btn-list-finish").addEventListener("click", finishList);
  $("screen-list").addEventListener("click", handleListClick);
  $("list-add").addEventListener("submit", addFreeItem);
  // הדפדפן משחרר את הבקשה כשעוברים לאפליקציה אחרת: בחזרה מבקשים שוב
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !$("screen-list").hidden && shoppingList.get()) keepAwake();
  });
}

// ---- קהילה: "מצאתי זול יותר", בקשות מוצרים והצבעה ----

const STATUS_TEXT = { pending: "ממתין לאישור", approved: "מאושר", rejected: "לא אושר", added: "נוסף לקטלוג 🎉", expired: "פג תוקף" };

function chainById(id) {
  return allChains.find((c) => c.chain_id === id);
}

function shekels(value) {
  return formatPrice(Math.round(Number(value) * 100));
}

function setStatus(id, text, kind = "") {
  $(id).textContent = text;
  $(id).className = `form-status ${kind}`.trim();
}

// "12,90" או "12.9" -> 12.9. לא תקין: null
function parsePrice(text) {
  const clean = text.trim().replace(/[₪\s]/g, "").replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(clean)) return null;
  const value = Number(clean);
  return value > 0 ? value : null;
}

// --- טופס הדיווח ---

function reportProduct() {
  return byBarcode.get($("report-product").value);
}

function reportChain() {
  return allChains.find((c) => c.chain_id === $("report-chain").value);
}

// דיווח מתוך שורה ברשימת הקניות (מיילסטון 30): המוצר והסניף נעולים.
// נשמרים ב-sessionStorage, כדי שאחרי החזרה מ-Google החלון ייפתח עם אותה שורה
const REPORT_PICK_KEY = "cartwise-report-pick";
let reportPick = null;

function startReport(pick = null) {
  try {
    if (pick) sessionStorage.setItem(REPORT_PICK_KEY, JSON.stringify(pick));
    else sessionStorage.removeItem(REPORT_PICK_KEY);
  } catch {
    // sessionStorage לא זמין: אחרי Google ייפתח החלון הרגיל
  }
  pendingPick = pick;
  requireLogin("report");
}

let pendingPick = null;
function takeReportPick() {
  let pick = pendingPick;
  pendingPick = null;
  try {
    pick ??= JSON.parse(sessionStorage.getItem(REPORT_PICK_KEY));
    sessionStorage.removeItem(REPORT_PICK_KEY);
  } catch {
    // אין בחירה שמורה
  }
  const ok = pick && byBarcode.has(pick.barcode) && allChains.some((c) => c.chain_id === pick.chainId);
  return ok ? { barcode: pick.barcode, chainId: pick.chainId } : null;
}

let officialRequest = 0;
async function updateOfficial() {
  const product = reportProduct();
  const chain = reportChain();
  if (!product || !chain) return;
  $("report-price-label").textContent = product.unit === "kg" ? 'המחיר שמצאתם לק"ג (₪)' : "המחיר שמצאתם (₪)";
  $("report-official").textContent = "בודקים את המחיר הרשמי...";
  const ticket = ++officialRequest;
  try {
    const rows = await fetchPrices([codeIn(chain, product)], [chain.chain_id]);
    if (ticket !== officialRequest) return;
    const row = rows[0];
    const value = product.unit === "kg" ? row?.price_per_kg : row?.price;
    $("report-official").textContent = value == null
      ? "אין לנו מחיר רשמי למוצר הזה ברשת הזו, ולכן אי אפשר לדווח עליו."
      : `המחיר הרשמי כאן: ${shekels(value)}${product.unit === "kg" ? ' לק"ג' : ""}`;
  } catch {
    if (ticket === officialRequest) $("report-official").textContent = "";
  }
}

function openReport(pick = null) {
  reportPick = pick;
  const select = $("report-product");
  select.replaceChildren();
  const locked = Boolean(pick);
  ["report-product", "report-chain", "report-product-label", "report-chain-label"].forEach((id) => { $(id).hidden = locked; });
  $("report-fixed").hidden = !locked;
  if (locked) {
    const product = byBarcode.get(pick.barcode);
    const chain = chainById(pick.chainId);
    select.append(el("option", { value: product.barcode }, label(product)));
    $("report-chain").replaceChildren(el("option", { value: chain.chain_id }, `${chain.name}, ${chain.store_name}`));
    $("report-fixed").replaceChildren(
      el("strong", {}, label(product)),
      el("span", {}, `${chain.name}, ${chain.store_name}`));
    $("report-price").value = "";
    setStatus("report-status", "");
    updateOfficial();
    openDialog("report-dialog");
    $("report-price").focus();
    return;
  }
  const inBasket = basket.items().map((i) => i.barcode).filter((b) => byBarcode.has(b));
  const group = (title, list) => {
    if (!list.length) return;
    const g = el("optgroup", { label: title });
    list.forEach((p) => g.append(el("option", { value: p.barcode }, label(p))));
    select.append(g);
  };
  const byName = (a, b) => a.name.localeCompare(b.name, "he");
  group("מהסל שלי", inBasket.map((b) => byBarcode.get(b)).sort(byName));
  group("כל המוצרים", products.filter((p) => !inBasket.includes(p.barcode)).sort(byName));

  $("report-chain").replaceChildren(...chains.map((c) => el("option", { value: c.chain_id }, `${c.name}, ${c.store_name}`)));
  $("report-price").value = "";
  setStatus("report-status", "");
  updateOfficial();
  openDialog("report-dialog");
}

async function sendReport(event) {
  event.preventDefault();
  const product = reportProduct();
  const chain = reportChain();
  const price = parsePrice($("report-price").value);
  if (!product || !chain) return;
  if (price == null) {
    setStatus("report-status", "כתבו מחיר במספרים, למשל 12.90", "error");
    $("report-price").focus();
    return;
  }
  const btn = $("btn-report-send");
  btn.disabled = true;
  setStatus("report-status", "שולחים...");
  try {
    const result = await community.submitReport({
      barcode: product.barcode,
      chainId: chain.chain_id,
      itemCode: codeIn(chain, product),
      perKg: product.unit === "kg",
      price,
    });
    const messages = {
      ok: ["תודה! הדיווח יופיע באתר אחרי אישור.", "ok"],
      updated: ["עדכנו את הדיווח שלכם מהיום על המוצר הזה. הוא יופיע אחרי אישור.", "ok"],
      limit: ["הגעתם ל-5 דיווחים היום. אפשר לדווח שוב מחר.", "error"],
      not_cheaper: ["המחיר הזה לא נמוך מהמחיר הרשמי, אז אין מה לדווח.", "error"],
      no_price: ["אין לנו מחיר רשמי למוצר הזה ברשת הזו, ולכן אי אפשר לדווח עליו.", "error"],
    };
    const [text, kind] = messages[result] || ["השליחה לא הצליחה. נסו שוב.", "error"];
    setStatus("report-status", text, kind);
    announce(text);
    if (kind === "ok") $("report-price").value = "";
  } catch (err) {
    if (err.signedOut) {
      closeDialog("report-dialog");
      startReport(reportPick);
    } else {
      setStatus("report-status", "השליחה לא הצליחה. בדקו את החיבור ונסו שוב.", "error");
    }
  } finally {
    btn.disabled = false;
  }
}

// --- בקשות מוצרים והצבעה ---

let requestList = [];

function votesText(n) {
  return Number(n) === 1 ? "קול אחד" : `${n} קולות`;
}

function votesLeftText(used) {
  const left = Math.max(0, 5 - used);
  return left === 1 ? "(נשאר לכם קול אחד)" : `(נשארו לכם ${left} קולות)`;
}

function voteButton(r) {
  return el("button", {
    type: "button",
    class: r.my_vote ? "btn-vote voted" : "btn-vote",
    "data-request": r.id,
    "aria-pressed": String(r.my_vote),
    "aria-label": r.my_vote ? `ביטול הקול על ${r.name}` : `הצבעה על ${r.name}`,
  }, r.my_vote ? "✓ הצבעתי" : "הצבעה");
}

function requestItem(r) {
  const li = el("li", { class: "request-item" });
  const info = el("div", { class: "request-info" });
  info.append(el("span", { class: "request-name" }, r.name), el("span", { class: "request-votes" }, votesText(r.votes)));
  li.append(info, voteButton(r));
  return li;
}

function renderRequests() {
  $("requests-list").replaceChildren(...requestList.map(requestItem));
  renderSimilar();
}

async function loadRequests() {
  $("requests-list-status").textContent = "טוענים...";
  try {
    const [list, used] = await Promise.all([
      community.listRequests(),
      auth.getUser() ? community.myActiveVotes() : Promise.resolve(null),
    ]);
    requestList = list;
    $("votes-left").textContent = used == null ? "" : votesLeftText(used);
    $("requests-list-status").textContent = list.length ? "" : "עוד אין בקשות שאושרו. היו הראשונים לבקש!";
    renderRequests();
  } catch {
    $("requests-list-status").textContent = "לא הצלחנו לטעון את הבקשות. נסו שוב.";
  }
}

// בקשה דומה שכבר אושרה, או מוצר שכבר בקטלוג: מציעים אותם לפני בקשה חדשה
function renderSimilar() {
  const box = $("request-similar");
  box.replaceChildren();
  const query = normalize($("request-name").value);
  if (query.length < 2) {
    box.hidden = true;
    return;
  }
  const words = query.split(" ").filter((w) => w.length >= 3);
  const similar = requestList.filter((r) => {
    const name = normalize(r.name);
    return name.includes(query) || query.includes(name) || words.some((w) => name.includes(w));
  }).slice(0, 3);
  const inCatalog = products.filter((p) => matches(p, query)).slice(0, 2);
  if (!similar.length && !inCatalog.length) {
    box.hidden = true;
    return;
  }
  for (const p of inCatalog) box.append(el("p", {}, `כבר בקטלוג: ${label(p)}`));
  if (similar.length) {
    box.append(el("p", {}, "אולי התכוונתם לבקשה שכבר קיימת? אפשר להצביע עליה:"));
    box.append(el("ul", { class: "requests-list" }));
    box.lastChild.append(...similar.map(requestItem));
  }
  box.hidden = false;
}

function openRequests(prefill = "") {
  sessionStorage.removeItem(DRAFT_KEY);
  $("request-name").value = prefill;
  setStatus("request-status", "");
  $("votes-left").textContent = "";
  requestList = [];
  renderRequests();
  openDialog("requests-dialog");
  loadRequests();
}

// לא מחובר: שומרים את מה שהוקלד, סוגרים את החלון, וממשיכים אחרי הכניסה
function loginForRequests() {
  sessionStorage.setItem(DRAFT_KEY, $("request-name").value);
  closeDialog("requests-dialog");
  requireLogin("requests");
}

async function sendRequest(event) {
  event.preventDefault();
  if (!auth.getUser()) {
    loginForRequests();
    return;
  }
  const name = $("request-name").value.trim();
  if (name.length < 2) {
    setStatus("request-status", "כתבו שם של מוצר, לפחות 2 אותיות.", "error");
    $("request-name").focus();
    return;
  }
  const btn = $("btn-request-send");
  btn.disabled = true;
  setStatus("request-status", "שולחים...");
  try {
    const result = await community.submitRequest(name);
    const messages = {
      ok: ["תודה! הבקשה תופיע ברשימה אחרי אישור, ואחרים יוכלו להצביע עליה. הקול שלכם כבר עליה.", "ok"],
      ok_no_vote: ["תודה! הבקשה תופיע אחרי אישור. לא נשאר לכם קול פנוי להצביע עליה.", "ok"],
      limit: ["הגעתם ל-5 בקשות היום. אפשר לבקש שוב מחר.", "error"],
      invalid: ["כתבו שם של מוצר, בין 2 ל-60 תווים.", "error"],
    };
    const [text, kind] = messages[result] || ["השליחה לא הצליחה. נסו שוב.", "error"];
    setStatus("request-status", text, kind);
    announce(text);
    if (kind === "ok") {
      $("request-name").value = "";
      loadRequests();
    }
  } catch (err) {
    if (err.signedOut) loginForRequests();
    else setStatus("request-status", "השליחה לא הצליחה. בדקו את החיבור ונסו שוב.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function toggleVote(btn, statusId, reload) {
  if (!auth.getUser()) {
    loginForRequests();
    return;
  }
  const id = Number(btn.dataset.request);
  const voted = btn.getAttribute("aria-pressed") === "true";
  btn.disabled = true;
  try {
    if (voted) await community.unvote(id);
    else await community.vote(id);
    announce(voted ? "הקול בוטל" : "הצבעתם. תודה!");
    await reload();
  } catch (err) {
    const text = err.voteLimit
      ? "נגמרו 5 הקולות שלכם. בטלו קול על בקשה אחרת כדי להצביע."
      : "לא הצלחנו לשמור את ההצבעה. נסו שוב.";
    setStatus(statusId, text, "error");
    announce(text);
    btn.disabled = false;
  }
}

// --- הדיווחים והבקשות שלי (מתפריט הפרופיל) ---

// דיווח מאושר שעבר את התוקף (בהגדרות הדשבורד, ברירת מחדל 3 ימים) מגיע מ-my_reports() עם הסטטוס expired
function reportStatus(r) {
  return STATUS_TEXT[r.status] || r.status;
}

function mineItem(title, status, reason) {
  const li = el("li", { class: "mine-item" });
  const info = el("div", { class: "request-info" });
  info.append(el("span", { class: "mine-name" }, title), el("span", { class: `mine-state state-${status === STATUS_TEXT.rejected ? "rejected" : "other"}` }, status));
  if (reason) info.append(el("span", { class: "mine-reason" }, `הסיבה: ${reason}`));
  li.append(info);
  return li;
}

async function openMyReports() {
  closeProfileMenu(false);
  $("mine-title").textContent = "הדיווחים שלי";
  $("mine-list").replaceChildren();
  $("mine-status").textContent = "טוענים...";
  openDialog("mine-dialog");
  try {
    const rows = await community.myReports();
    for (const r of rows) {
      const product = byBarcode.get(r.barcode);
      const chain = chainById(r.chain_id);
      const title = `${product ? product.name : r.barcode} · ${chain ? chain.name : r.chain_id} · ${shekels(r.price)}`;
      $("mine-list").append(mineItem(title, reportStatus(r), r.status === "rejected" ? r.reject_reason : ""));
    }
    $("mine-status").textContent = rows.length ? "" : "עוד לא דיווחתם. אפשר לדווח ממסך התוצאות, בכפתור \"דווחו\".";
  } catch (err) {
    if (err.signedOut) closeDialog("mine-dialog");
    else $("mine-status").textContent = "לא הצלחנו לטעון. נסו שוב.";
  }
}

async function openMyRequests() {
  closeProfileMenu(false);
  $("mine-title").textContent = "הבקשות והקולות שלי";
  if (!$("mine-dialog").open) {
    $("mine-list").replaceChildren();
    $("mine-status").textContent = "טוענים...";
    openDialog("mine-dialog");
  }
  try {
    const [mine, list, used] = await Promise.all([community.myRequests(), community.listRequests(), community.myActiveVotes()]);
    const ul = $("mine-list");
    ul.replaceChildren();
    $("mine-status").textContent = `${used} מתוך 5 קולות בשימוש`;
    if (mine.length) {
      ul.append(el("li", { class: "mine-heading" }, "הבקשות שלי"));
      for (const r of mine) ul.append(mineItem(r.name, STATUS_TEXT[r.status] || r.status, r.status === "rejected" ? r.reject_reason : ""));
    }
    const voted = list.filter((r) => r.my_vote);
    if (voted.length) {
      ul.append(el("li", { class: "mine-heading" }, "הצבעתי על"));
      voted.forEach((r) => ul.append(requestItem(r)));
    }
    if (!mine.length && !voted.length) {
      ul.append(el("li", { class: "mine-empty" }, "עוד אין בקשות או קולות. חסר לכם מוצר? בקשו אותו בבניית הסל."));
    }
  } catch (err) {
    if (err.signedOut) closeDialog("mine-dialog");
    else $("mine-status").textContent = "לא הצלחנו לטעון. נסו שוב.";
  }
}

function setupCommunity() {
  $("report-product").addEventListener("change", updateOfficial);
  $("report-chain").addEventListener("change", updateOfficial);
  $("report-form").addEventListener("submit", sendReport);
  $("btn-report-close").addEventListener("click", () => closeDialog("report-dialog"));

  $("btn-requests").addEventListener("click", () => openRequests());
  $("btn-request-missing").addEventListener("click", () => openRequests($("search").value.trim()));
  $("request-form").addEventListener("submit", sendRequest);
  $("request-name").addEventListener("input", renderSimilar);
  $("btn-requests-close").addEventListener("click", () => closeDialog("requests-dialog"));
  $("requests-dialog").addEventListener("click", (e) => {
    const btn = e.target.closest(".btn-vote");
    if (btn) toggleVote(btn, "request-status", loadRequests);
  });

  $("btn-my-reports").addEventListener("click", () => openMyReports());
  $("btn-my-requests").addEventListener("click", () => openMyRequests());
  $("btn-mine-close").addEventListener("click", () => closeDialog("mine-dialog"));
  $("mine-dialog").addEventListener("click", (e) => {
    const btn = e.target.closest(".btn-vote");
    if (btn) toggleVote(btn, "mine-status", openMyRequests);
  });
}

async function setupAuth() {
  auth.onChange(renderProfile);

  $("btn-report").addEventListener("click", () => startReport());
  $("btn-google").addEventListener("click", () => {
    $("btn-google").disabled = true;
    auth.signIn(pendingAction);
  });
  $("btn-login-close").addEventListener("click", () => closeDialog("login-dialog"));
  $("btn-info-close").addEventListener("click", () => closeDialog("info-dialog"));
  $("btn-all-categories").addEventListener("click", openCategories);
  $("btn-categories-close").addEventListener("click", () => closeDialog("categories-dialog"));
  $("btn-categories-x").addEventListener("click", () => closeDialog("categories-dialog"));
  // לחיצה מחוץ לחלון (על הרקע הכהה) סוגרת אותו
  $("categories-dialog").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    // לחיצה מהמקלדת מגיעה בלי קואורדינטות, ולא סוגרת
    if (outside && e.target === e.currentTarget) closeDialog("categories-dialog");
  });
  ["login-dialog", "info-dialog", "report-dialog", "requests-dialog", "mine-dialog", "categories-dialog"].forEach((id) => {
    $(id).addEventListener("close", () => {
      if (id === "login-dialog") pendingAction = null;
      if (dialogOpener && document.contains(dialogOpener) && !dialogOpener.closest("[hidden]")) dialogOpener.focus();
      dialogOpener = null;
    });
  });

  $("profile-btn").addEventListener("click", () => {
    if ($("profile-menu").hidden) openProfileMenu();
    else closeProfileMenu();
  });
  $("profile").addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeProfileMenu();
  });
  document.addEventListener("click", (e) => {
    if (!$("profile").contains(e.target)) closeProfileMenu(false);
  });
  $("btn-signout").addEventListener("click", async () => {
    await auth.signOut();
    announce("התנתקת");
    $("build-title").focus({ preventScroll: true });
  });
  $("btn-delete-account").addEventListener("click", handleDeleteAccount);
  $("btn-undo-saving").addEventListener("click", undoFromMenu);
  setupCommunity();

  const { error, pending } = await auth.init();
  renderProfile(auth.getUser());
  if (error) showInfo("הכניסה לא הצליחה", "לא הצלחנו להתחבר עם Google. נסו שוב.");
  else if (auth.getUser() && pending === null) announce(`מחובר בתור ${auth.getUser().name}`);
  // הפעולה שהתחילה לפני הכניסה ממשיכה אחרי שהמוצרים נטענו (init)
  return { pending: error ? null : pending };
}

async function init() {
  // ההתחברות לא מעכבת את טעינת האתר. אם היא נכשלת, האתר עובד כרגיל בלי חשבון
  // רשימת הקניות לא תלויה במוצרים ובמחירים: עובדת גם בלי אינטרנט
  tips.setup(["screen-build", "screen-list"]);
  setupList();
  setupNav();
  // האתר קובע את הגלילה בעצמו בכל מעבר מסך. בלי זה הדפדפן מחזיר גלילה ישנה אחרי "חזרה"
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  history.replaceState({ screen: "screen-build", depth: 0 }, "");
  window.addEventListener("popstate", handlePopState);
  setupColumns();
  setupScrollUi();
  const authReady = setupAuth().catch(() => ({}));
  // החיבור השמור כבר נקרא מהדפדפן: חבר קהילה לא רואה את הבועה אפילו לרגע
  tips.setMember(Boolean(auth.getUser()));
  try {
    [products, allChains] = await Promise.all([
      loadJson("data/products.json?v=167"),
      loadJson("data/chains.json?v=21"),
    ]);
  } catch {
    $("products-status").textContent = "לא הצלחנו לטעון את רשימת המוצרים. נסו לרענן את הדף.";
    return;
  }

  nameBranches(allChains);
  byBarcode = new Map(products.map((p) => [p.barcode, p]));
  matchesReady = fetchMatches().then(applyMatches).catch(() => {});
  // ריקולים לא מעכבים את האתר. אם לא נטענו, האתר עובד כרגיל בלי סימון
  fetchRecalls().then((r) => {
    recalls = r;
    if (recalls.size) {
      render();
      renderRecallNotice();
    }
  }).catch(() => {});
  setupCity();
  // "סל אוטומטי": נבנה ב-Supabase אחרי כל עדכון מחירים. אם לא נטען, קובץ גיבוי. אם גם הוא לא, הכפתור לא מופיע
  await refreshAutoBasket();
  setupPromos();
  // סל אוטומטי ומבצעים נפרדים לכל עיר: החלפת עיר טוענת את אלה של העיר החדשה.
  // המבצעים נטענים רק כשפותחים את המסך שלהם
  $("city").addEventListener("change", async () => {
    $("auto-note").textContent = "";
    $("promos-city").value = $("city").value;
    if (!$("screen-promos").hidden) loadPromos();
    else promoState = { city: null, loading: false, error: false, deals: [] };
    await refreshAutoBasket();
  });
  basket.load(new Set(byBarcode.keys()), new Set(products.filter((p) => p.unit === "kg").map((p) => p.barcode)));
  renderCategories();
  render();

  // החיפוש תמיד על כל המוצרים: הקלדה מבטלת את סימון הקטגוריה
  $("search").addEventListener("input", () => {
    if (activeCategory) {
      activeCategory = null;
      activeSub = null;
      renderCategories();
    }
    $("search-clear").hidden = !$("search").value;
    renderProducts();
    scrollToResults();
  });
  // ה-X של הדפדפן לא מופיע בכל טלפון, ולכן כפתור משלנו
  $("search-clear").addEventListener("click", () => {
    $("search").value = "";
    $("search-clear").hidden = true;
    renderProducts();
    scrollToResults();
    $("search").focus({ preventScroll: true });
  });
  $("products").addEventListener("click", handleClick);
  for (const id of ["results", "split", "best"]) {
    $(id).addEventListener("click", (event) => {
      const btn = event.target.closest(".btn-to-promos");
      if (btn) goPromos(btn.dataset.chain);
    });
  }
  $("basket").addEventListener("click", handleClick);
  document.querySelectorAll(".js-compare").forEach((btn) => btn.addEventListener("click", compare));
  $("btn-to-basket").addEventListener("click", goBasket);
  $("btn-basket-back").addEventListener("click", goBuild);
  $("subs").addEventListener("click", handleDecision);
  $("btn-approve-all").addEventListener("click", () => decideAll("approved"));
  $("btn-reject-all").addEventListener("click", () => decideAll("rejected"));
  $("btn-to-results").addEventListener("click", () => showResults());
  $("btn-subs-back").addEventListener("click", goBuild);
  // אישור בתוך הדף (לחיצה שנייה), כי confirm() חסום בחלק מהדפדפנים המובנים באפליקציות
  // כל כפתור "נקה סל" מחזיק אישור משלו
  document.querySelectorAll(".js-clear").forEach((btn) => {
    let clearTimer = null;
    const resetClear = () => {
      clearTimeout(clearTimer);
      clearTimer = null;
      btn.textContent = "נקה סל";
      btn.classList.remove("confirming");
    };
    btn.addEventListener("click", () => {
      if (!clearTimer) {
        // טקסט קצר, כדי שהכפתור יישאר באותו מקום ובאותו רוחב ללחיצה השנייה ולא ידחוס את "השווה".
        // ההוראה המלאה ("לחצו שוב") בקורא המסך
        btn.textContent = "בטוח?";
        btn.classList.add("confirming");
        announce("לחצו שוב על הכפתור כדי לנקות את הסל");
        // 10 שניות ללחיצה השנייה. כשהזמן נגמר, אומרים שהסל לא נוקה
        clearTimer = setTimeout(() => {
          resetClear();
          // ההודעה גם על הכפתור עצמו, ל-3 שניות, ולא רק בקורא מסך
          btn.textContent = "לא נוקה";
          announce("הסל לא נוקה. כדי לנקות, לחצו שוב פעמיים");
          setTimeout(() => { if (!clearTimer) btn.textContent = "נקה סל"; }, 3000);
        }, 10000);
        return;
      }
      resetClear();
      basket.clear();
      $("auto-note").textContent = "";
      refreshBasket();
      announce("הסל רוקן");
      // לכותרת של המסך, ולא לחיפוש: בטלפון פוקוס בחיפוש פותח את המקלדת בלי שביקשו (סבתא)
      (btn.closest("#screen-basket, #build-basket") ? $("basket-title") : $("build-title")).focus({ preventScroll: true });
    });
  });
  // מוסיף לסל את מוצרי הסל האוטומטי שעוד לא בו. מה שכבר בסל נשאר כמו שהוא
  $("btn-auto").addEventListener("click", () => {
    const missing = autoBarcodes.filter((b) => !basket.has(b) && !recalls.has(b));
    const before = basket.items().length;
    missing.forEach((b) => basket.add(b));
    render();
    const total = basket.items().length;
    // סל שלא היה ריק (למשל מעיר קודמת): אומרים גם על המסך שהמוצרים נוספו לסל הקיים, ואיך מתחילים מחדש
    const note = $("auto-note");
    note.dataset.count = String(total);
    note.textContent = !missing.length
      ? "כל המוצרים של הסל האוטומטי כבר בסל."
      : before > 0
        ? `נוספו ${countText(missing.length)} לסל הקיים, ועכשיו יש בו ${countText(total)}. כדי להתחיל מחדש, נקו את הסל ולחצו שוב.`
        : "";
    announce(note.textContent || `נוספו ${countText(missing.length)} מהסל האוטומטי. בסל ${countText(total)}`);
  });
  $("btn-back").addEventListener("click", goBuild);
  siteReady = true;

  const { pending } = await authReady;
  if (pending && ACTIONS[pending] && auth.getUser()) ACTIONS[pending]();
}

init();
