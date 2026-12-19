// מסך מחירים וסניפים: "מבצעים: בדיקה ידנית", טבלת הסניפים, ושינויי המחיר מעל הסף בעדכון האחרון של כל סניף.
// הנתונים מ-admin_branches(), עם הברקודים של הקטלוג לכל סניף (catalog.js). הסף מההגדרות (מיילסטון 26), ברירת מחדל 10%.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { h, whenIL, money, num, statusTag, timeNow } from "./ui.js?v=1";
import { promoCheck } from "./promo-check.js?v=12";

export const STATUS = {
  updated: { kind: "ok", text: "✓ עודכן" },
  waiting: { kind: "muted", text: "ממתין" },
  failed: { kind: "error", text: "✕ נכשל" },
  late: { kind: "warning", text: "⚠ באיחור" },
};

function cell(label, ...content) {
  return h("td", { "data-label": label }, ...content);
}

function branchesTable(cat, branches) {
  const byId = new Map(branches.map((b) => [b.chain_id, b]));
  const rows = cat.chains.map((c, i) => {
    const b = byId.get(c.chain_id) || {};
    const st = STATUS[b.status] || STATUS.waiting;
    const logo = cat.logo(c.chain_id);
    return h(
      "tr",
      { class: b.status === "failed" ? "is-problem" : null },
      cell("מס'", i + 1),
      cell("עיר / אונליין", c.place),
      cell("רשת", h("span", { class: "adm-chain" }, logo ? h("img", { src: logo, alt: "", width: 24, height: 24 }) : null, c.name)),
      cell("סניף", c.store_name),
      cell("עדכון אחרון", whenIL(b.last_loaded)),
      cell(
        "סטטוס",
        statusTag(st.kind, st.text),
        b.status === "failed" && b.error ? h("span", { class: "adm-cell-note" }, b.error) : null,
      ),
      cell("מוצרים שנמצאו", b.last_loaded ? `${num(b.found)} מתוך ${num(b.catalog)}` : "—"),
    );
  });
  return h(
    "table",
    { class: "adm-table" },
    h("caption", { class: "adm-sr" }, "הסניפים ומצב העדכון שלהם"),
    h("thead", {}, h("tr", {}, ...["מס'", "עיר / אונליין", "רשת", "סניף", "עדכון אחרון", "סטטוס", "מוצרים שנמצאו"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, rows),
  );
}

function changesTable(cat, changes, pct) {
  if (!changes.length) return h("p", { class: "cw-notice" }, `אין שינויי מחיר מעל ${pct}% בעדכון האחרון.`);
  const rows = changes.map((x, i) => {
    const p = cat.product(x.chain_id, x.item_code);
    const name = p ? `${p.name}${p.size ? ` ${p.size}` : ""}` : x.item_name || x.item_code;
    const up = Number(x.pct) > 0;
    return h(
      "tr",
      {},
      cell("מס'", i + 1),
      cell("מוצר", name, x.per_kg ? h("span", { class: "adm-muted" }, " (לק\"ג)") : null),
      cell("סניף", cat.chainLabel(x.chain_id)),
      cell("מחיר קודם", money(x.before)),
      cell("מחיר חדש", money(x.after)),
      cell(
        "שינוי",
        h("span", { class: up ? "adm-up" : "adm-down", dir: "ltr" }, `${up ? "▲ +" : "▼ "}${Number(x.pct).toFixed(1)}%`),
        h("span", { class: "adm-sr" }, up ? " עלייה" : " ירידה"),
      ),
    );
  });
  return h(
    "table",
    { class: "adm-table" },
    h("caption", { class: "adm-sr" }, `שינויי מחיר מעל ${pct}%`),
    h("thead", {}, h("tr", {}, ...["מס'", "מוצר", "סניף", "מחיר קודם", "מחיר חדש", "שינוי"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, rows),
  );
}

export async function render(body, { setSub }) {
  const cat = await loadCatalog();
  const data = await rpc("admin_branches", { p_codes: cat.codes });
  const branches = data.branches || [];
  const changes = data.changes || [];
  const pct = Number(data.pct ?? 10);
  const updated = branches.filter((b) => b.status === "updated").length;
  setSub(`${updated} מתוך ${cat.chains.length} עודכנו היום · נטען ב-${timeNow()}`);

  body.replaceChildren(
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-promo" },
      h("h2", { id: "sec-promo", class: "adm-sr" }, "בדיקת מבצעים"),
      promoCheck(),
    ),
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-branches" },
      h("h2", { id: "sec-branches", class: "adm-section__title" }, "הסניפים"),
      h("div", { class: "adm-panel" }, branchesTable(cat, branches)),
    ),
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-changes" },
      h("h2", { id: "sec-changes", class: "adm-section__title" }, `שינויי מחיר מעל ${pct}%${changes.length ? ` (${changes.length})` : ""}`),
      h("p", { class: "adm-muted adm-section__sub" }, "במוצרי הקטלוג, בעדכון האחרון של כל סניף. אותו חישוב כמו במייל ההתראה. את הסף משנים בהגדרות."),
      changes.length ? h("div", { class: "adm-panel" }, changesTable(cat, changes, pct)) : changesTable(cat, changes, pct),
    ),
  );
}
