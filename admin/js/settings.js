// מסך ההגדרות. במיילסטון 23: יומן הפעולות בתחתית, עם "בטל" למה שאפשר (עד 7 ימים).
// טבלת הספים נוספת במיילסטון 26. הנתונים מ-admin_log_list().
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=2";
import { h, whenIL, money, num, timeNow } from "./ui.js?v=1";
import { undoAction, KIND_WORD } from "./actions.js?v=3";

const TABLE_KIND = {
  price_reports: "report",
  product_requests: "request",
  catalog_suggestions: "suggestion",
  product_matches: "match",
  product_recalls: "recall",
};

const ACTION = { approve: "אישור", reject: "דחייה", merge: "איחוד", undo: "ביטול" };
const STATUS = { pending: "ממתין", approved: "מאושר", rejected: "נדחה", merged: "אוחד", added: "נוסף לקטלוג", auto: "אוטומטי", ended: "הסתיים" };

function itemText(cat, row) {
  const kind = TABLE_KIND[row.ref_table];
  const label = row.label || {};
  let name = label.name || "";
  if (kind === "report") {
    const p = cat.product(label.chain_id, label.barcode);
    name = `${p ? p.name : `ברקוד ${label.barcode}`} · ${cat.chainLabel(label.chain_id)}${label.price ? ` · ${money(label.price)}` : ""}`;
  } else if (kind === "match" && label.chain_id) {
    name = `${name} · ${cat.chainLabel(label.chain_id)}`;
  }
  return `${KIND_WORD[kind] || ""}: ${name || `מס' ${row.ref_id}`}`;
}

function actionText(row) {
  if (row.action === "undo") return `ביטול ${ACTION[row.undo_action] ? `ה${ACTION[row.undo_action]}` : ""}`.trim();
  return ACTION[row.action] || row.action;
}

function changeText(row) {
  const from = STATUS[row.old_status] || row.old_status || "";
  const to = STATUS[row.new_status] || row.new_status || "";
  let text = from && to ? `${from} ← ${to}` : to;
  if (row.action === "merge" && row.into_name) text += ` (לתוך: ${row.into_name})`;
  if (row.reason) text += ` · סיבה: ${row.reason}`;
  return text;
}

function cell(label, ...content) {
  return h("td", { "data-label": label }, ...content);
}

function logTable(cat, rows) {
  if (!rows.length) return h("p", { class: "cw-notice" }, "עוד אין פעולות ביומן. כל אישור, דחייה, איחוד וביטול יירשמו כאן.");
  return h(
    "div",
    { class: "adm-panel" },
    h(
      "table",
      { class: "adm-table adm-table--log" },
      h("thead", {}, h("tr", {}, ["מס'", "מתי", "פעולה", "פריט", "שינוי", ""].map((t, i) => h("th", { scope: "col" }, i === 5 ? h("span", { class: "adm-sr" }, "ביטול") : t)))),
      h(
        "tbody",
        {},
        rows.map((r, i) => {
          let undoCell = "";
          if (r.can_undo) {
            const b = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm", "aria-label": `בטל: ${actionText(r)} של ${itemText(cat, r)}` }, "בטל");
            b.addEventListener("click", () => undoAction(r.id, b));
            undoCell = b;
          } else if (r.undone_at) {
            undoCell = h("span", { class: "adm-tag adm-tag--muted" }, `בוטל ${whenIL(r.undone_at)}`);
          }
          return h(
            "tr",
            { class: r.undone_at ? "is-undone" : null },
            cell("מס'", i + 1),
            cell("מתי", whenIL(r.at)),
            cell("פעולה", actionText(r)),
            cell("פריט", itemText(cat, r)),
            cell("שינוי", changeText(r)),
            cell("ביטול", undoCell),
          );
        }),
      ),
    ),
  );
}

export async function render(target, { setSub }) {
  const [cat, rows] = await Promise.all([loadCatalog(), rpc("admin_log_list")]);
  setSub(`${num(rows.length)} פעולות אחרונות ביומן · נטען ב-${timeNow()}`);
  target.append(
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-thresholds" },
      h("h2", { id: "sec-thresholds", class: "adm-section__title" }, "ספים"),
      h("p", { class: "cw-notice" }, "שינוי הספים מהדשבורד ייבנה במיילסטון 26. עד אז הספים קבועים: סל אוטומטי 20 מוצרים, שינוי מחיר 10%, סניף באיחור מ-18:00."),
    ),
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-log" },
      h("h2", { id: "sec-log", class: "adm-section__title" }, "יומן פעולות"),
      h("p", { class: "adm-muted adm-section__sub" }, "50 הפעולות האחרונות. אפשר לבטל אישור, דחייה או איחוד עד 7 ימים, כל עוד הפריט לא השתנה מאז."),
      logTable(cat, rows),
    ),
  );
}
