// אישור הצעות קטלוג במנות (מיילסטון 35): הכל מסומן מראש, מבטלים את מה שלא מתאים, ולחיצה אחת מאשרת את המסומנים
// ודוחה את השאר (מבין המוצגים). סינון לפי קטגוריה, ושינוי קטגוריה לכל המוצגים. הנתונים מ-admin_queue('suggestions').
import { rpc } from "./api.js?v=2";
import { categoryPicker } from "./category-picker.js?v=1";
import { loadCatalog } from "./catalog.js?v=5";
import { toast, errorText, reloadScreen } from "./actions.js?v=3";
import { h, money, num } from "./ui.js?v=1";

const ALL = "__all__";
const NONE = "__none__";

export function buildBulkSuggestions(items) {
  let filter = ALL;
  const rows = items.map((s) => {
    const title = `${s.name}${s.size ? ` ${s.size}` : ""}`;
    const box = h("input", { type: "checkbox", class: "adm-bulk__check", "aria-label": `לאשר: ${title}`, checked: true });
    const row = { item: s, box, li: null };
    const price = s.price_min == null ? null : Number(s.price_min) === Number(s.price_max) ? money(s.price_min) : `${money(s.price_min)} עד ${money(s.price_max)}`;
    const picker = categoryPicker({ id: s.id, current: s.category, onChange: (c) => { s.category = c || null; fillFilter(); } });
    row.li = h(
      "li",
      { class: "adm-bulk__row" },
      h("label", { class: "adm-bulk__name" }, box, h("span", {}, h("b", {}, title), h("span", { class: "adm-muted" }, ` · ${[s.manufacturer, s.branches != null ? `${num(s.branches)} סניפים` : null, price].filter(Boolean).join(" · ")}`))),
      picker,
    );
    box.addEventListener("change", update);
    return row;
  });

  const filterSel = h("select", { class: "adm-select", "aria-label": "סינון לפי קטגוריה" });
  const bulkSel = h("select", { class: "adm-select", "aria-label": "שינוי קטגוריה לכל המוצגים" });
  const allBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm" }, "סמן את כולם");
  const noneBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm" }, "בטל את כולם");
  const submit = h("button", { type: "button", class: "cw-btn cw-btn--confirm" }, "");
  const status = h("p", { class: "adm-muted", role: "status" });
  const ul = h("ul", { class: "adm-bulk" }, rows.map((r) => r.li));
  let categories = [];

  const shown = () => rows.filter((r) => filter === ALL || (r.item.category || NONE) === filter);

  function options() {
    return [...new Set([...categories, ...rows.map((r) => r.item.category).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "he"));
  }

  function fillFilter() {
    const count = (c) => rows.filter((r) => (r.item.category || NONE) === c).length;
    filterSel.replaceChildren(h("option", { value: ALL }, `כל הקטגוריות (${rows.length})`));
    for (const c of options()) if (count(c)) filterSel.append(h("option", { value: c }, `${c} (${count(c)})`));
    if (count(NONE)) filterSel.append(h("option", { value: NONE }, `ללא קטגוריה (${count(NONE)})`));
    if (![...filterSel.options].some((o) => o.value === filter)) filter = ALL;
    filterSel.value = filter;
    bulkSel.replaceChildren(h("option", { value: "" }, "שנה קטגוריה למוצגים…"));
    for (const c of options()) bulkSel.append(h("option", { value: c }, c));
    update();
  }

  function update() {
    const list = shown();
    for (const r of rows) r.li.hidden = !list.includes(r);
    const yes = list.filter((r) => r.box.checked).length;
    const no = list.length - yes;
    submit.textContent = no ? `אשר ${num(yes)} ודחה ${num(no)}` : `אשר ${num(yes)} מוצרים`;
    submit.disabled = !list.length;
  }

  filterSel.addEventListener("change", () => { filter = filterSel.value; update(); });
  allBtn.addEventListener("click", () => { for (const r of shown()) r.box.checked = true; update(); });
  noneBtn.addEventListener("click", () => { for (const r of shown()) r.box.checked = false; update(); });

  bulkSel.addEventListener("change", async () => {
    const category = bulkSel.value;
    const list = shown();
    bulkSel.value = "";
    if (!category || !window.confirm(`להעביר ${list.length} מוצרים לקטגוריה "${category}"?`)) return;
    bulkSel.disabled = true;
    let failed = 0;
    for (const [i, r] of list.entries()) {
      status.textContent = `מעדכן קטגוריה… ${i + 1} מתוך ${list.length}`;
      try {
        await rpc("admin_suggestion_category", { p_id: r.item.id, p_category: category });
        r.item.category = category;
        // מעדכנים במקום, בלי לבנות את המסך מחדש, כדי שהסימונים שבוטלו יישארו
        const sel = r.li.querySelector("select");
        if (![...sel.options].some((o) => o.value === category)) sel.append(h("option", { value: category }, category));
        sel.value = category;
      } catch {
        failed++;
      }
    }
    bulkSel.disabled = false;
    status.textContent = "";
    if (failed) toast(`${failed} מוצרים לא עודכנו. נסה שוב.`, { error: true });
    fillFilter();
  });

  submit.addEventListener("click", async () => {
    const list = shown();
    const approve = list.filter((r) => r.box.checked).map((r) => r.item.id);
    const reject = list.filter((r) => !r.box.checked).map((r) => r.item.id);
    const question = reject.length
      ? `לאשר ${approve.length} מוצרים ולדחות ${reject.length}? מוצר שנדחה לא יוצע שוב.`
      : `לאשר ${approve.length} מוצרים?`;
    if (!window.confirm(question)) return;
    submit.disabled = true;
    status.textContent = "שומר…";
    try {
      const res = await rpc("admin_suggestions_decide", { p_approve: approve, p_reject: reject });
      toast(`אושרו ${res.approved}, נדחו ${res.rejected}.${res.skipped ? ` ${res.skipped} כבר טופלו.` : ""}`);
      reloadScreen();
    } catch (e) {
      status.textContent = "";
      submit.disabled = false;
      toast(errorText(e), { error: true });
    }
  });

  fillFilter();
  loadCatalog().then((cat) => { categories = cat.categories || []; fillFilter(); }).catch(() => {});

  return h(
    "div",
    {},
    h("div", { class: "adm-bulk__bar" }, filterSel, bulkSel, allBtn, noneBtn, submit),
    status,
    ul,
  );
}
