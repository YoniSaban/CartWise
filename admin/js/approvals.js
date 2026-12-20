// מסך האישורים: לשוניות קהילה, קטלוג וריקולים, צ'יפים בתוך לשונית, וכרטיס אישור לכל פריט.
// הנתונים מ-admin_queue(kind). הפעולות ב-actions.js. אחרי פעולה הכרטיס נעלם, והמספרים מתעדכנים.
// כתובות: #approvals/community/reports, #approvals/community/requests, #approvals/catalog/suggestions,
//          #approvals/catalog/matches, #approvals/catalog/to_add (מיילסטון 24), #approvals/catalog/barcodes, #approvals/recalls
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { h, icon, whenIL, money, num, timeNow, errorBox } from "./ui.js?v=1";
import { decisionButtons, setPendingBadge, toast, errorText, isStale, reloadScreen, returnMatches } from "./actions.js?v=7";
import { buildToAdd } from "./toadd.js?v=28";
import { buildBulkSuggestions } from "./bulk.js?v=10";
import { buildBarcodes, loadProducts } from "./barcodes.js?v=5";
import { isViewer } from "./role.js?v=1";

const GROUPS = {
  community: { title: "קהילה", kinds: [["reports", "דיווחים"], ["requests", "בקשות מוצרים"]] },
  catalog: { title: "קטלוג", kinds: [["suggestions", "הצעות"], ["matches", "התאמות"], ["to_add", "להוספה"], ["barcodes", "ברקודים כפולים"]] },
  recalls: { title: "ריקולים", kinds: [["recalls", "ריקולים"]] },
};

// סוג ברשימה ← סוג הפריט ב-actions.js
const ITEM_KIND = { reports: "report", requests: "request", suggestions: "suggestion", matches: "match", recalls: "recall" };

// הסדר שבו נבחרת לשונית כשנכנסים ל"אישורים" בלי כתובת מדויקת: הדחוף קודם
const FIRST = [["recalls", "recalls"], ["community", "reports"], ["community", "requests"], ["catalog", "matches"], ["catalog", "suggestions"]];

const ADVICE = { approve: "לאשר", reject: "לדחות", check: "לבדוק", merge: "לאחד", same: "אותו מוצר", unsure: "לא בטוח", different: "מוצר אחר" };
const MATCH_TYPE = { barcode: "ברקוד זהה", gemini: "לפי Gemini", rules: "לפי כללים" };

function shortDate(d) {
  return new Date(d).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "2-digit" });
}

// "להוספה" ו"ברקודים כפולים" לא נספרים בתג של הלשונית: הם לא אישור שמחכה
const NOT_PENDING = new Set(["to_add", "barcodes"]);
function groupCount(p, group) {
  return GROUPS[group].kinds.reduce((s, [k]) => s + (NOT_PENDING.has(k) ? 0 : Number(p[k] || 0)), 0);
}

// ---------- כרטיס אישור ----------
function card({ image, title, lines = [], extra = null, advice = null, actions }) {
  return h(
    "li",
    { class: "adm-acard" },
    h("div", { class: "adm-acard__img" }, image ? h("img", { src: image, alt: "", width: 64, height: 64, loading: "lazy" }) : icon("basket", "adm-icon")),
    h(
      "div",
      { class: "adm-acard__body" },
      h("p", { class: "adm-acard__title" }, title),
      lines.filter(Boolean).map((l) => h("p", { class: "adm-acard__line" }, l)),
      extra,
      advice ? h("p", { class: "adm-acard__advice" }, advice) : null,
    ),
    h("div", { class: "adm-acard__actions" }, actions),
  );
}

function adviceLine(advice, reason, label = "המלצת הסוכן") {
  if (!advice && !reason) return null;
  return [h("b", {}, advice ? `${label}: ${ADVICE[advice] || advice}` : `${label}:`), reason ? ` ${reason}` : ""];
}

function reportCard(cat, r, onDone) {
  const p = cat.product(r.chain_id, r.barcode);
  const title = p ? `${p.name}${p.size ? ` ${p.size}` : ""}` : `ברקוד ${r.barcode}`;
  const official = Number(r.official_price);
  const pct = official > 0 ? Math.round(((Number(r.price) - official) / official) * 100) : null;
  const price = h(
    "p",
    { class: "adm-price" },
    h("span", { class: "adm-price__new" }, money(r.price)),
    official > 0 ? h("s", { class: "adm-price__old" }, h("span", { class: "adm-sr" }, "המחיר הרשמי: "), money(official)) : h("span", { class: "adm-muted" }, "אין מחיר רשמי"),
    pct !== null ? h("span", { class: `adm-tag adm-tag--${pct < -40 ? "warning" : "info"}` }, h("bdi", { dir: "ltr" }, `${pct > 0 ? "+" : ""}${pct}%`)) : null,
    r.suspicious ? h("span", { class: "adm-tag adm-tag--warning" }, "⚠ חשוד") : null,
  );
  const reporter = r.reporter_total > 0 ? `המדווח: ${num(r.reporter_approved)} מתוך ${num(r.reporter_total)} דיווחים קודמים אושרו` : "הדיווח הראשון של המדווח";
  return card({
    image: cat.image(p),
    title,
    lines: [`${cat.chainLabel(r.chain_id)} · נשלח ${whenIL(r.created_at)}`, reporter],
    extra: price,
    advice: adviceLine(r.advice, r.reason),
    actions: decisionButtons({ kind: "report", id: r.id, label: title, onDone, size: "lg" }),
  });
}

function requestCard(r, targets, onDone) {
  return card({
    title: r.name,
    lines: [`${num(r.votes)} קולות · נשלחה ${whenIL(r.created_at)}`, r.duplicate_name ? `אולי כפולה של: ${r.duplicate_name}` : null],
    advice: adviceLine(r.advice, r.reason),
    actions: decisionButtons({ kind: "request", id: r.id, label: r.name, onDone, targets, defaultTarget: r.duplicate_of, size: "lg" }),
  });
}

// איך אותו קוד של הרשת נקרא בשאר הרשתות: השם, היצרן והגודל, ובכמה רשתות. עוזר להכריע בלי לחפש.
function othersLine(ctx) {
  if (!ctx || !ctx.names || !ctx.names.length) return null;
  const rows = ctx.names.map((n) =>
    h("li", {}, [n.name, n.manufacturer && n.manufacturer !== "לא ידוע" ? n.manufacturer : null, n.size].filter(Boolean).join(" · "), ` (${num(n.chains)} רשתות)`));
  return h("span", {}, h("b", {}, `הקוד הזה בכל הרשתות (${num(ctx.chains)}): `), h("ul", { class: "adm-others" }, rows));
}

function matchCard(cat, m, onDone) {
  const p = cat.product(null, m.barcode);
  const size = [m.quantity, m.unit].filter((v) => v != null && v !== "").join(" ");
  return card({
    image: cat.image(p),
    title: m.ref_name || (p ? p.name : m.barcode),
    lines: [
      // היצרן מהקטלוג (products.json) קודם, כי הסוכן לא תמיד שומר אותו
      h("span", {}, h("b", {}, "בקטלוג: "), [m.ref_name, p?.manufacturer || m.ref_manufacturer].filter(Boolean).join(" · "), " · ברקוד ", h("bdi", { dir: "ltr" }, m.barcode)),
      h("span", {}, h("b", {}, `נמצא ב${cat.chainLabel(m.chain_id)}: `), [m.item_name, m.manufacturer, size].filter(Boolean).join(" · "), " · ברקוד ", h("bdi", { dir: "ltr" }, m.item_code)),
      othersLine(m.context),
      m.has_active ? h("span", { class: "adm-warn" }, "⚠ כבר יש התאמה פעילה למוצר הזה בסניף. אפשר רק לדחות.") : null,
    ],
    advice: adviceLine(m.verdict, m.reason),
    actions: decisionButtons({ kind: "match", id: m.id, label: m.ref_name || m.barcode, onDone, size: "lg" }),
  });
}

function recallCard(cat, x, onDone) {
  const p = cat.product(null, x.barcode);
  const title = x.product_name || (p ? p.name : `ברקוד ${x.barcode}`);
  return card({
    image: cat.image(p),
    title,
    lines: [
      h("a", { class: "cw-link", href: x.url, target: "_blank", rel: "noopener noreferrer" }, x.title),
      [x.source, x.published_at ? shortDate(x.published_at) : null, MATCH_TYPE[x.match_type] || x.match_type, x.in_catalog ? "בקטלוג" : "הצעה לקטלוג"].filter(Boolean).join(" · "),
    ],
    advice: adviceLine(null, x.reason, "סיכום"),
    actions: decisionButtons({ kind: "recall", id: x.id, label: title, onDone, size: "lg" }),
  });
}

// ---------- בריקול עכשיו באתר ----------
// ריקול שאושר (גם אוטומטית) לא ממתין לאישור, ולכן מוצג כאן עד שהוא יורד. "הסרה מהאתר" פותח "הסרה" ו"ביטול", ואחרי ההסרה יש "בטל".
function activeRecallCard(cat, x) {
  const p = cat.product(null, x.barcode);
  const title = x.product_name || (p ? p.name : `ברקוד ${x.barcode}`);
  const remove = h("button", { type: "button", class: "cw-btn cw-btn--reject", "aria-label": `הסרה מהאתר: ${title}` }, "הסרה מהאתר");
  const confirm = h("button", { type: "button", class: "cw-btn cw-btn--reject", "aria-label": `הסרה: ${title}` }, "הסרה");
  const cancel = h("button", { type: "button", class: "cw-btn cw-btn--secondary", "aria-label": `ביטול ההסרה: ${title}` }, "ביטול");
  const row = h("div", { class: "adm-decide__row" }, confirm, cancel);
  row.hidden = true;
  // "הסרה מהאתר" יושב בדיוק במקום ובגודל של "הסרה": אותה שורה, עם מקום ריק במקום "ביטול"
  const first = h("div", { class: "adm-decide__row" }, remove,
    h("span", { class: "cw-btn adm-decide__spacer", "aria-hidden": "true" }));
  const ask = (on) => {
    first.hidden = on;
    row.hidden = !on;
    (on ? cancel : remove).focus();
  };
  remove.addEventListener("click", () => ask(true));
  cancel.addEventListener("click", () => ask(false));
  confirm.addEventListener("click", async () => {
    confirm.disabled = cancel.disabled = true;
    try {
      const res = await rpc("admin_recall_end", { p_id: x.id });
      toast(x.others > 0 ? "הוסר. למוצר יש עוד כתבה, ולכן הוא עדיין מסומן באתר." : "הוסר. הריקול לא מוצג באתר.", { undoLogId: res?.log_id });
      reloadScreen();
    } catch (e) {
      confirm.disabled = cancel.disabled = false;
      toast(errorText(e), { error: true });
      if (isStale(e)) reloadScreen();
    }
  });
  return card({
    image: cat.image(p),
    title,
    lines: [
      h("a", { class: "cw-link", href: x.url, target: "_blank", rel: "noopener noreferrer" }, x.title),
      [x.source, x.published_at ? shortDate(x.published_at) : null, x.status === "auto" ? "אושר אוטומטית" : "אושר על ידך"].filter(Boolean).join(" · "),
      p ? null : "לא בקטלוג, ולכן לא מופיע באתר",
      x.others > 0 ? `למוצר יש עוד ${num(x.others)} כתבות פעילות` : null,
    ],
    actions: isViewer() ? null : h("div", {}, first, row),
  });
}

function activeRecalls(cat, items, failed) {
  const heading = h("h2", { id: "sec-active-recalls", class: "adm-section__title" }, "בריקול עכשיו באתר", items.length ? h("span", { class: "adm-count adm-count--inline" }, num(items.length)) : null);
  const body = failed
    ? errorBox()
    : items.length
      ? h("ul", { class: "adm-acards" }, items.map((x) => activeRecallCard(cat, x)))
      : h("p", { class: "cw-notice" }, "אין כרגע מוצר שמסומן בריקול.");
  return h("section", { class: "adm-section", "aria-labelledby": "sec-active-recalls" }, heading, body);
}

// ---------- המסך ----------
export async function render(target, { setSub, sub = "" }) {
  const cat = await loadCatalog();
  let [group, kind] = sub.split("/");
  let data;

  if (!Object.hasOwn(GROUPS, group || "")) {
    // בלי כתובת מדויקת: הלשונית הראשונה שיש בה ממתינים
    data = await rpc("admin_queue", { p_kind: "recalls" });
    [group, kind] = FIRST.find(([, k]) => Number(data.pending[k]) > 0) || ["community", "reports"];
    // רק אם עדיין במסך האישורים (לא עברו למסך אחר בזמן הטעינה)
    if (location.hash.startsWith("#approvals")) history.replaceState(null, "", `#approvals/${group}${group === "recalls" ? "" : `/${kind}`}`);
    if (kind !== "recalls") data = await rpc("admin_queue", { p_kind: kind });
  } else {
    if (!GROUPS[group].kinds.some(([k]) => k === kind)) kind = GROUPS[group].kinds[0][0];
    data = await rpc("admin_queue", { p_kind: kind === "to_add" ? "suggestions" : kind === "barcodes" ? "matches" : kind });
  }

  // התאמות: מוסיפים לכל כרטיס איך הקוד נקרא ברשתות האחרות. כשל כאן לא שובר את המסך.
  if (kind === "matches" && data.items?.length) {
    try {
      const ctx = await rpc("admin_match_context", { p_ids: data.items.map((m) => m.id) });
      for (const m of data.items) m.context = ctx[m.id];
    } catch {
      /* בלי הקשר: הכרטיס נשאר כמו קודם */
    }
  }

  const pending = { ...data.pending };
  // בלשונית קטלוג: גם מספר הממתינים להוספה, לצ'יפ
  let toAdd = null;
  if (group === "catalog") {
    // כשל כאן לא שובר את "הצעות" ו"התאמות": רק "להוספה" מציג שגיאה
    try {
      toAdd = await rpc("admin_to_add");
    } catch {
      toAdd = { items: [], failed: true };
    }
    pending.to_add = toAdd.items.length;
  }
  // "ברקודים כפולים": הקישורים הפעילים, ו-products.json בשביל הקודים הקבועים בקטלוג
  // נטען רק בצ'יפ עצמו (עד 5000 שורות ועוד products.json). בשאר הצ'יפים אין מספר בסוגריים
  let links = null;
  if (kind === "barcodes") {
    try {
      const [items, products] = await Promise.all([rpc("admin_barcode_links"), loadProducts()]);
      links = { items, products, failed: false };
    } catch {
      links = { items: [], products: [], failed: true };
    }
    pending.barcodes = links.items.length;
  }
  // כשל כאן (למשל לפני שה-SQL הורץ) לא שובר את הממתינים
  let active = null;
  if (group === "recalls") {
    try {
      active = { items: await rpc("admin_recalls_active"), failed: false };
    } catch {
      active = { items: [], failed: true };
    }
  }
  const root = h("div", { class: "adm-approvals" });

  // לשוניות
  const tabCounts = {};
  const tabs = h(
    "nav",
    { class: "adm-tabs", "aria-label": "סוגי אישורים" },
    Object.entries(GROUPS).map(([g, def]) => {
      const n = groupCount(pending, g);
      const count = h("span", { class: "adm-tabs__count" }, num(n));
      count.hidden = !n;
      tabCounts[g] = count;
      return h("a", { class: "adm-tabs__item", href: `#approvals/${g}`, "aria-current": g === group ? "page" : null }, def.title, count);
    }),
  );

  // צ'יפים
  const chipCounts = {};
  const chips =
    GROUPS[group].kinds.length > 1
      ? h(
          "nav",
          { class: "adm-chips", "aria-label": GROUPS[group].title },
          GROUPS[group].kinds.map(([k, title]) => {
            const count = h("span", { class: "adm-chips__count" }, `(${num(pending[k])})`);
            // "ברקודים כפולים" נספר רק כשהוא פתוח
            if (pending[k] == null) count.hidden = true;
            chipCounts[k] = count;
            return h("a", { class: "adm-chips__item", href: `#approvals/${group}/${k}`, "aria-current": k === kind ? "page" : null }, title, count);
          }),
        )
      : null;

  const list = h("ul", { class: "adm-acards" });
  const empty = () => h("p", { class: "cw-notice" }, "אין משהו שמחכה לך כאן. הכול מטופל.");

  const updateCounts = () => {
    for (const g of Object.keys(GROUPS)) {
      const n = groupCount(pending, g);
      tabCounts[g].textContent = num(n);
      tabCounts[g].hidden = !n;
    }
    for (const [k, el] of Object.entries(chipCounts)) if (pending[k] != null) el.textContent = `(${num(pending[k])})`;
    setPendingBadge(pending.total);
    setSub(`${num(pending.total)} ממתינים בסך הכול · נטען ב-${timeNow()}`);
  };

  // אחרי פעולה: הכרטיס נעלם, והפוקוס עובר לכרטיס הבא (או לכותרת)
  const done = (li) => () => {
    const next = li.nextElementSibling || li.previousElementSibling;
    li.remove();
    pending[kind] = Math.max(0, Number(pending[kind]) - 1);
    pending.total = Math.max(0, Number(pending.total) - 1);
    updateCounts();
    if (!list.children.length) {
      list.replaceWith(empty());
      document.getElementById("screen-title")?.focus({ preventScroll: true });
    } else next?.querySelector("button")?.focus();
  };

  // "לא בטוח": כמה התאמות בצד, ומתי תחזור האחרונה. כך שום התאמה לא נעלמת בלי סימן
  const aside = h("p", { class: "adm-muted adm-section__sub adm-aside", hidden: true });
  let asideCount = kind === "matches" ? Number(data.snoozed) || 0 : 0;
  const drawAside = (until) => {
    aside.hidden = !asideCount;
    if (!asideCount) return;
    const back = isViewer() ? null : h("button", { type: "button", class: "cw-link" }, asideCount === 1 ? "החזר אותה עכשיו" : "החזר אותן עכשיו");
    back?.addEventListener("click", async () => {
      back.disabled = true;
      if (!(await returnMatches())) back.disabled = false;
    });
    const text = asideCount === 1 ? "התאמה אחת בצד (\"לא בטוח\"). היא תחזור לבד" : `${num(asideCount)} התאמות בצד ("לא בטוח"). הן יחזרו לבד`;
    aside.replaceChildren(`${text} עד ${shortDate(until)}. `, ...(back ? [back] : []));
  };
  drawAside(data.snoozed_until);
  const addAside = (until) => {
    asideCount += 1;
    drawAside(until);
  };

  const add = (build) => {
    let li = null;
    li = build((res, status) => {
      if (status === "snoozed") addAside(res.snoozed_until);
      done(li)();
    });
    list.append(li);
  };

  for (const item of kind === "to_add" || kind === "suggestions" || kind === "barcodes" ? [] : data.items) {
    if (kind === "reports") add((onDone) => reportCard(cat, item, onDone));
    else if (kind === "requests") add((onDone) => requestCard(item, data.targets || [], onDone));
    else if (kind === "matches") add((onDone) => matchCard(cat, item, onDone));
    else if (kind === "recalls") add((onDone) => recallCard(cat, item, onDone));
  }

  const note = kind === "suggestions" && !isViewer() ? h("p", { class: "adm-muted adm-section__sub" }, "מבטלים את הסימון ממה שלא מתאים ולוחצים אישור. מה שאושר עובר ל\"להוספה\", ושם נוצרת לו תמונה.") : null;

  const onBarcodes = (n) => {
    pending.barcodes = n;
    updateCounts();
  };
  const body = kind === "barcodes" ? (links.failed ? errorBox() : buildBarcodes(cat, links.items, links.products, { onCount: onBarcodes }))
    : kind === "to_add" ? (toAdd.failed ? errorBox() : buildToAdd(toAdd.items)) : data.items.length ? (kind === "suggestions" ? buildBulkSuggestions(data.items) : list) : empty();
  root.append(tabs, ...(chips ? [chips] : []), ...(note ? [note] : []), aside, body);
  if (active) root.append(activeRecalls(cat, active.items, active.failed));
  target.append(root);
  updateCounts();
  return { pending: pending.total, kind: ITEM_KIND[kind] };
}
