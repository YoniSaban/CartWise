// מסך ההגדרות. מיילסטון 26: טבלת הספים (admin_settings_get / admin_settings_set), עם "שמור" ו"איפוס".
// מיילסטון 23: יומן הפעולות בתחתית, עם "בטל" למה שאפשר (עד 7 ימים). הנתונים מ-admin_log_list().
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { h, whenIL, money, num, timeNow } from "./ui.js?v=1";
import { undoAction, KIND_WORD, toast, reloadScreen } from "./actions.js?v=5";
import { isViewer } from "./role.js?v=1";

const TABLE_KIND = {
  price_reports: "report",
  product_requests: "request",
  catalog_suggestions: "suggestion",
  product_matches: "match",
  product_recalls: "recall",
};

const ACTION = { approve: "אישור", reject: "דחייה", merge: "איחוד", undo: "ביטול", setting: "שינוי סף", promo_check: "בדיקת מבצעים", upload: "העלאת תמונה" };
const STATUS = { pending: "ממתין", approved: "מאושר", rejected: "נדחה", merged: "אוחד", added: "נוסף לקטלוג", auto: "אוטומטי", ended: "הסתיים", sent: "נשלחה" };

// ---------- הספים ----------

function unitText(s, v) {
  if (s.key === "branch_late_hour") return `${String(v).padStart(2, "0")}:00`;
  if (s.key === "price_change_pct") return `${v}%`;
  if (s.unit === "₪") return `₪${v}`;
  return `${v} ${s.unit}`;
}

function rangeText(s) {
  return `ערך שלם בין ${unitText(s, s.min)} ל-${unitText(s, s.max)}`;
}

// שגיאה בשדה, או "" אם תקין
function check(s, raw) {
  const text = String(raw).trim();
  if (text === "") return "צריך למלא ערך.";
  const v = Number(text);
  if (!Number.isInteger(v) || v < s.min || v > s.max) return `${rangeText(s)}.`;
  return "";
}

function settingsTable(items) {
  const saved = new Map(items.map((s) => [s.key, Number(s.value)]));
  const save = h("button", { type: "button", class: "cw-btn cw-btn--primary", disabled: true }, "שמור");
  const rows = [];

  const refreshSave = () => {
    const dirty = rows.some((r) => r.input.value.trim() !== String(saved.get(r.s.key)));
    const valid = rows.every((r) => !check(r.s, r.input.value));
    save.disabled = !(dirty && valid);
  };

  const tbody = h(
    "tbody",
    {},
    items.map((s, i) => {
      const errId = `set-err-${s.key}`;
      const hintId = `set-hint-${s.key}`;
      const input = h("input", {
        type: "number", inputmode: "numeric", class: "adm-input", id: `set-${s.key}`,
        min: s.min, max: s.max, step: 1, value: Number(s.value), "aria-describedby": `${hintId} ${errId}`, disabled: isViewer(),
      });
      const err = h("span", { id: errId, class: "adm-field-error", "aria-live": "polite" });
      const hint = h("span", { id: hintId, class: "adm-muted adm-field-hint" }, rangeText(s));
      const reset = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm", "aria-label": `איפוס: ${s.label}` }, "איפוס");
      const tr = h(
        "tr",
        { class: Number(s.value) !== Number(s.default) ? "is-changed" : null },
        h("td", { "data-label": "מס'" }, i + 1),
        h("td", { "data-label": "סף", class: "adm-set__label" }, h("label", { for: `set-${s.key}` }, s.label)),
        h("td", { "data-label": "ערך" }, h("div", { class: "adm-set__field" }, input, hint, err)),
        h("td", { "data-label": "ברירת מחדל" }, unitText(s, Number(s.default))),
        h("td", { "data-label": "איפוס" }, isViewer() ? null : reset),
      );
      const row = { s, input, err, reset, tr };
      rows.push(row);

      reset.disabled = Number(s.value) === Number(s.default);
      input.addEventListener("input", () => {
        const msg = check(s, input.value);
        err.textContent = msg;
        input.classList.toggle("is-invalid", !!msg);
        input.setAttribute("aria-invalid", msg ? "true" : "false");
        refreshSave();
      });
      reset.addEventListener("click", async () => {
        reset.disabled = true;
        try {
          await rpc("admin_settings_set", { p_key: s.key, p_value: null });
          toast(`${s.label}: חזר לברירת המחדל (${unitText(s, Number(s.default))}).`);
          reloadScreen();
        } catch (e) {
          toast(serverError(e, s), { error: true });
          reset.disabled = false;
        }
      });
      return tr;
    }),
  );

  save.addEventListener("click", async () => {
    const changed = rows.filter((r) => r.input.value.trim() !== String(saved.get(r.s.key)));
    save.disabled = true;
    save.setAttribute("aria-busy", "true");
    let ok = 0;
    for (const r of changed) {
      try {
        await rpc("admin_settings_set", { p_key: r.s.key, p_value: Number(r.input.value) });
        saved.set(r.s.key, Number(r.input.value));
        ok += 1;
      } catch (e) {
        r.err.textContent = serverError(e, r.s);
        r.input.classList.add("is-invalid");
        r.input.setAttribute("aria-invalid", "true");
      }
    }
    save.removeAttribute("aria-busy");
    if (ok === changed.length) {
      toast(ok === 1 ? "הסף נשמר. הוא משפיע מההתראה הבאה." : `${ok} ספים נשמרו. הם משפיעים מההתראה הבאה.`);
      reloadScreen();
    } else {
      toast("חלק מהספים לא נשמרו. ראה את ההסבר ליד השדה.", { error: true });
      refreshSave();
    }
  });

  return h(
    "div",
    {},
    h(
      "div",
      { class: "adm-panel" },
      h(
        "table",
        { class: "adm-table adm-table--settings" },
        h("caption", { class: "adm-sr" }, "הספים"),
        h("thead", {}, h("tr", {}, ["מס'", "סף", "ערך", "ברירת מחדל", ""].map((t, i) => h("th", { scope: "col" }, i === 4 ? h("span", { class: "adm-sr" }, "איפוס") : t)))),
        tbody,
      ),
    ),
    isViewer() ? null : h("div", { class: "adm-set__actions" }, save),
  );
}

function serverError(e, s) {
  if (e?.code === "42501") return "אין לך הרשאה לשנות ספים.";
  if (e?.message === "out_of_range") return `${rangeText(s)}.`;
  return "השמירה לא הצליחה. בדוק את החיבור ונסה שוב.";
}

// ---------- יומן הפעולות ----------

function itemText(cat, row) {
  const label = row.label || {};
  if (row.ref_table === "admin_settings") return `סף: ${label.name || ""}`;
  if (row.ref_table === "admin_requests") return label.name || "מבצעים: בדיקה ידנית";
  const kind = TABLE_KIND[row.ref_table];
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
  if (row.action === "setting") return `${row.old_status ?? ""} ← ${row.new_status ?? ""}`;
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
  if (!rows.length) return h("p", { class: "cw-notice" }, "עוד אין פעולות ביומן. כל אישור, דחייה, איחוד, ביטול, שינוי סף ובדיקת מבצעים יירשמו כאן.");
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
          if (r.can_undo && !isViewer()) {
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
  const [cat, rows, settings] = await Promise.all([loadCatalog(), rpc("admin_log_list"), rpc("admin_settings_get")]);
  const changed = (settings || []).filter((s) => Number(s.value) !== Number(s.default)).length;
  setSub(`${changed ? `${num(changed)} ספים שונו מברירת המחדל` : "כל הספים בברירת המחדל"} · נטען ב-${timeNow()}`);
  target.append(
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-thresholds" },
      h("h2", { id: "sec-thresholds", class: "adm-section__title" }, "ספים"),
      h("p", { class: "adm-muted adm-section__sub" }, "הספים קובעים מתי מופיעה התראה בדשבורד ובמייל. שינוי משפיע מההתראה הבאה, בלי שינוי קוד."),
      settingsTable(settings || []),
    ),
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "sec-log" },
      h("h2", { id: "sec-log", class: "adm-section__title" }, "יומן פעולות"),
      h("p", { class: "adm-muted adm-section__sub" }, `50 הפעולות האחרונות.${isViewer() ? "" : " אפשר לבטל אישור, דחייה או איחוד עד 7 ימים, כל עוד הפריט לא השתנה מאז."}`),
      logTable(cat, rows),
    ),
  );
}
