// "ברקודים כפולים" (אישורים ← קטלוג ← ברקודים כפולים): אותו מוצר עם ברקוד אחר ברשת אחרת.
// שני מקורות: התאמות פעילות של סוכן התאמת המוצרים (admin_barcode_links, אפשר לבטל קישור),
// וקודים קבועים בקטלוג (chain_codes ב-products.json, בעיקר פירות וירקות במשקל, לקריאה בלבד).
import { rpc } from "./api.js?v=2";
import { toast, errorText, isStale, reloadScreen } from "./actions.js?v=6";
import { h, icon, num } from "./ui.js?v=1";
import { isViewer } from "./role.js?v=1";

// products.json של האתר החי (כמו ב-catalog.js), בשביל chain_codes
export async function loadProducts() {
  const res = await fetch(`https://cartwise.co.il/data/products.json?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`products.json ${res.status}`);
  return res.json();
}

const HOW = { auto: "אוטומטי (הסוכן)", approved: "אושר ידנית", fixed: "קבוע בקטלוג" };

function shortDate(d) {
  return d ? new Date(d).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "2-digit" }) : "—";
}

function cell(label, ...content) {
  return h("td", { "data-label": label }, ...content);
}

const ltr = (code) => h("bdi", { dir: "ltr" }, code);

// מחפשים בשם בקטלוג, בשם ברשת ובכל הברקודים
const norm = (s) => String(s || "").toLowerCase().replace(/["'״׳`.,]/g, "").replace(/\s+/g, " ").trim();

// הקבוצות: מוצר בקטלוג ← הקישורים שלו
function groupLinks(cat, links, products) {
  const groups = new Map();
  const groupFor = (barcode, refName) => {
    if (!groups.has(barcode)) {
      const p = cat.product(null, barcode);
      groups.set(barcode, { barcode, product: p, name: p?.name || refName || barcode, rows: [] });
    }
    return groups.get(barcode);
  };
  for (const m of links) {
    groupFor(m.barcode, m.ref_name).rows.push({
      id: m.id, chain_id: m.chain_id, code: m.item_code, name: m.item_name,
      how: m.status, when: m.decided_at || m.created_at, reason: m.reason,
    });
  }
  for (const p of products) {
    if (!p.chain_codes) continue;
    const g = groupFor(p.barcode, p.name);
    for (const [chainId, code] of Object.entries(p.chain_codes)) {
      if (code && String(code) !== p.barcode) g.rows.push({ id: null, chain_id: chainId, code: String(code), name: null, how: "fixed", when: null });
    }
  }
  const list = [...groups.values()];
  for (const g of list) {
    const order = new Map(cat.sortIds(g.rows.map((r) => r.chain_id)).map((id, i) => [id, i]));
    g.rows.sort((a, b) => (order.get(a.chain_id) ?? 99) - (order.get(b.chain_id) ?? 99));
    g.search = norm([g.name, g.barcode, g.product?.manufacturer, ...g.rows.flatMap((r) => [r.code, r.name])].join(" "));
  }
  // קודם הקישורים של הסוכן (שאפשר לבטל), ובתוכם לפי שם
  return list.sort((a, b) => (a.rows.some((r) => r.id) ? 0 : 1) - (b.rows.some((r) => r.id) ? 0 : 1) || a.name.localeCompare(b.name, "he"));
}

// "ביטול קישור" ← "כן, לבטל" ו"השאר". אחרי הביטול יש "בטל" בהודעה
function unlinkButton(row, label, onDone) {
  const wrap = h("div", { class: "adm-decide__row" });
  const start = h("button", { type: "button", class: "cw-btn cw-btn--reject cw-btn--sm", "aria-label": `ביטול קישור: ${label}` }, "ביטול קישור");
  const yes = h("button", { type: "button", class: "cw-btn cw-btn--reject cw-btn--sm", "aria-label": `כן, לבטל את הקישור: ${label}` }, "כן, לבטל");
  const no = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm", "aria-label": `השאר את הקישור: ${label}` }, "השאר");
  const ask = (on) => {
    wrap.replaceChildren(...(on ? [yes, no] : [start]));
    (on ? no : start).focus();
  };
  start.addEventListener("click", () => ask(true));
  no.addEventListener("click", () => ask(false));
  yes.addEventListener("click", async () => {
    yes.disabled = no.disabled = true;
    try {
      const res = await rpc("admin_match_unlink", { p_id: row.id });
      toast("הקישור בוטל. המחיר מהרשת הזאת כבר לא ייכנס להשוואה של המוצר.", { undoLogId: res?.log_id });
      onDone();
    } catch (e) {
      yes.disabled = no.disabled = false;
      toast(errorText(e), { error: true });
      if (isStale(e)) reloadScreen();
    }
  });
  wrap.append(start);
  return wrap;
}

function groupCard(cat, g, onUnlink) {
  const p = g.product;
  const img = cat.image(p);
  const tbody = h("tbody");
  const renumber = () => [...tbody.children].forEach((tr, i) => { tr.firstChild.textContent = i + 1; });
  // שורה ראשונה: הברקוד של הקטלוג עצמו, כדי שיראו את שני הברקודים זה מול זה
  tbody.append(h("tr", { class: "adm-bcard__main" },
    cell("מס'", ""),
    cell("רשת", "שאר הרשתות"),
    cell("ברקוד ברשת", ltr(g.barcode)),
    cell("השם ברשת", p?.name || g.name),
    cell("איך קושר", "הברקוד בקטלוג"),
    cell("מתי", "—"),
    cell("פעולה", h("span", { class: "adm-muted" }, "—"))));
  for (const r of g.rows) {
    const chain = cat.chain(r.chain_id);
    // קוד קבוע בקטלוג תקף לכל הסניפים של הרשת, ולכן בלי עיר
    const chainName = !chain ? r.chain_id : r.how === "fixed" ? chain.name : cat.chainLabel(r.chain_id);
    const tr = h("tr", {});
    tr.append(
      cell("מס'", ""),
      cell("רשת", chainName),
      cell("ברקוד ברשת", ltr(r.code)),
      cell("השם ברשת", r.name || "—"),
      cell("איך קושר", HOW[r.how] || r.how),
      cell("מתי", shortDate(r.when)),
      cell("פעולה", r.id && !isViewer() ? unlinkButton(r, `${g.name}, ${chainName}`, () => {
        const card = tr.closest("li");
        // הפוקוס עובר לשורה הבאה (או הקודמת) של אותו מוצר, ולא נופל ל-body
        const near = tr.nextElementSibling || tr.previousElementSibling;
        tr.remove();
        renumber();
        onUnlink(card, near?.querySelector("button"));
      }) : h("span", { class: "adm-muted" }, "—")),
    );
    tbody.append(tr);
  }
  renumber();
  const li = h(
    "li",
    { class: "adm-bcard" },
    h(
      "div",
      { class: "adm-bcard__head" },
      h("div", { class: "adm-acard__img" }, img ? h("img", { src: img, alt: "", width: 48, height: 48, loading: "lazy" }) : icon("basket", "adm-icon")),
      h(
        "div",
        {},
        h("h3", { class: "adm-acard__title" }, g.name),
        h("p", { class: "adm-acard__line" }, [p?.manufacturer, p?.size, p ? null : "לא נמצא באתר"].filter(Boolean).join(" · ")),
      ),
    ),
    h(
      "table",
      { class: "adm-table adm-table--barcodes" },
      h("caption", { class: "adm-sr" }, `הברקודים של ${g.name} ברשתות`),
      h("thead", {}, h("tr", {}, ...["מס'", "רשת", "ברקוד ברשת", "השם ברשת", "איך קושר", "מתי", "פעולה"].map((t) => h("th", { scope: "col" }, t)))),
      tbody,
    ),
  );
  li.dataset.search = g.search;
  return li;
}

// links: מ-admin_barcode_links. products: products.json של האתר (בשביל chain_codes)
export function buildBarcodes(cat, links, products, { onCount } = {}) {
  const groups = groupLinks(cat, links, products);
  let total = groups.reduce((s, g) => s + g.rows.length, 0);
  let agentRows = links.length;

  const root = h("div", { class: "adm-barcodes" });
  const summary = h("p", { class: "adm-muted adm-section__sub", "aria-live": "polite" });
  const setSummary = (shown) => {
    const base = `${num(groups.length)} מוצרים עם ברקוד נוסף · ${num(total)} קישורים (${num(agentRows)} של סוכן ההתאמות${isViewer() ? "" : ", אפשר לבטל"})`;
    summary.textContent = shown == null || shown === groups.length ? base : `${base} · מוצגים ${num(shown)}`;
  };

  const input = h("input", { type: "search", id: "bc-search", class: "adm-input adm-barcodes__search", autocomplete: "off" });
  const field = h("div", { class: "adm-barcodes__field" }, h("label", { for: "bc-search" }, "חיפוש לפי שם או ברקוד"), input);

  if (!groups.length) {
    setSummary();
    root.append(h("p", { class: "cw-notice" }, "אין עדיין מוצרים עם ברקוד אחר ברשת אחרת."));
    return root;
  }

  const list = h("ul", { class: "adm-bcards" });
  const none = h("p", { class: "cw-notice", hidden: true }, "לא נמצא מוצר כזה.");
  const onUnlink = (card, next) => {
    total -= 1;
    agentRows -= 1;
    // כרטיס שנשאר בלי שורות נעלם
    if (!card.querySelector("tbody tr:not(.adm-bcard__main)")) {
      const visible = [...list.children].filter((c) => !c.hidden && c !== card);
      const after = visible.find((c) => card.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) || visible.at(-1);
      card.remove();
      groups.splice(groups.indexOf(groups.find((g) => g.card === card)), 1);
      next = after?.querySelector("button") || input;
    }
    (next || input).focus();
    onCount?.(agentRows);
    // מחשב מחדש את "מוצגים" ואת ההודעה כשאין תוצאות
    input.dispatchEvent(new Event("input"));
  };
  for (const g of groups) {
    g.card = groupCard(cat, g, onUnlink);
    list.append(g.card);
  }

  input.addEventListener("input", () => {
    const q = norm(input.value);
    let shown = 0;
    for (const card of list.children) {
      const hit = !q || q.split(" ").every((w) => card.dataset.search.includes(w));
      card.hidden = !hit;
      if (hit) shown += 1;
    }
    none.hidden = shown > 0;
    none.textContent = groups.length ? "לא נמצא מוצר כזה." : "אין יותר מוצרים עם ברקוד אחר ברשת אחרת.";
    setSummary(shown);
  });

  setSummary();
  root.append(summary, field, list, none);
  return root;
}
