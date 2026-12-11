// שינוי קטגוריה של הצעת קטלוג (מיילסטון 33): תפריט עם הקטגוריות הקיימות, ו"קטגוריה חדשה" כשהיא עוד לא קיימת.
// נשמר מיד ב-admin_suggestion_category. באתר, קטגוריה חדשה מופיעה כשמוצר ראשון איתה עולה.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=5";
import { toast, errorText } from "./actions.js?v=3";
import { h } from "./ui.js?v=1";

const NEW = "__new__";
const NONE = "";
// קטגוריות חדשות שנוספו בדשבורד, כדי שיופיעו גם בכרטיסים אחרים באותה פגישה
const extra = new Set();

export function categoryPicker({ id, current, onChange = () => {} }) {
  let value = current || NONE;
  const select = h("select", { class: "adm-select", "aria-label": "קטגוריה" });
  const msg = h("span", { class: "adm-muted", role: "status" });

  function fill(options) {
    select.replaceChildren();
    const all = [...new Set([...options, ...extra, ...(value ? [value] : [])])].sort((a, b) => a.localeCompare(b, "he"));
    select.append(h("option", { value: NONE }, "ללא קטגוריה"));
    for (const c of all) select.append(h("option", { value: c }, c));
    select.append(h("option", { value: NEW }, "＋ קטגוריה חדשה…"));
    select.value = value;
  }

  fill([]);
  loadCatalog().then((cat) => fill(cat.categories)).catch(() => {});

  async function save(next, previous) {
    select.disabled = true;
    msg.textContent = "שומר…";
    try {
      await rpc("admin_suggestion_category", { p_id: id, p_category: next || null });
      value = next;
      msg.textContent = next ? "נשמר" : "הקטגוריה הוסרה";
      onChange(next);
    } catch (e) {
      value = previous;
      select.value = previous;
      msg.textContent = "";
      toast(`הקטגוריה לא נשמרה: ${errorText(e)}`, { error: true });
    } finally {
      select.disabled = false;
    }
  }

  select.addEventListener("change", () => {
    const previous = value;
    if (select.value === NEW) {
      const name = (window.prompt("שם הקטגוריה החדשה (עד 30 תווים):", "") || "").replace(/\s+/g, " ").trim();
      if (!name || name.length > 30 || /[<>"\\]/.test(name)) {
        select.value = previous;
        if (name) toast("שם קטגוריה לא תקין. עד 30 תווים, בלי סימנים מיוחדים.", { error: true });
        return;
      }
      extra.add(name);
      value = name;
      fill([...select.options].map((o) => o.value).filter((v) => v && v !== NEW));
      select.value = name;
      save(name, previous);
      return;
    }
    save(select.value, previous);
  });

  return h("label", { class: "adm-catpick" }, h("span", { class: "adm-catpick__label" }, "קטגוריה: "), select, " ", msg);
}
