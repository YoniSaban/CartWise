// שינוי קטגוריה של הצעת קטלוג (מיילסטון 33): תפריט עם הקטגוריות הקיימות, ו"קטגוריה חדשה" כשהיא עוד לא קיימת.
// נשמר מיד ב-admin_suggestion_category. באתר, קטגוריה חדשה מופיעה כשמוצר ראשון איתה עולה.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { toast, errorText } from "./actions.js?v=5";
import { h } from "./ui.js?v=1";
import { isViewer } from "./role.js?v=1";

const NEW = "__new__";
const NONE = "";
// רשימה אחת לכל הבוררים: קטגוריות האתר, אלה שכבר ניתנו להצעות, וחדשות שנוספו עכשיו. שינוי ברשימה מעדכן את כולם.
const known = new Set();
const listeners = new Set();
let loaded = null;

export const allCategories = () => [...known].sort((a, b) => a.localeCompare(b, "he"));

export function addCategories(list) {
  const before = known.size;
  for (const c of list || []) if (c) known.add(c);
  if (known.size !== before) for (const fn of listeners) fn();
}

// el: הרשמה שנמחקת לבד אחרי שהאלמנט ירד מהמסך
export function onCategories(el, fn) {
  let shown = false;
  const run = () => {
    if (el.isConnected) shown = true;
    else if (shown) return listeners.delete(run);
    fn();
  };
  listeners.add(run);
}

export function loadCategories() {
  loaded ??= Promise.all([
    loadCatalog().then((cat) => addCategories(cat.categories)),
    rpc("admin_categories").then(addCategories),
  ]).catch(() => { loaded = null; });
  return loaded;
}

export function categoryPicker({ id, current, onChange = () => {} }) {
  let value = current || NONE;
  const select = h("select", { class: "adm-select", "aria-label": "קטגוריה", disabled: isViewer() });
  const msg = h("span", { class: "adm-muted", role: "status" });

  function fill() {
    select.replaceChildren();
    select.append(h("option", { value: NONE }, "ללא קטגוריה"));
    for (const c of allCategories()) select.append(h("option", { value: c }, c));
    select.append(h("option", { value: NEW }, "＋ קטגוריה חדשה…"));
    select.value = value;
  }

  addCategories([value]);
  onCategories(select, fill);
  fill();
  loadCategories();

  async function save(next, previous) {
    select.disabled = true;
    msg.textContent = "שומר…";
    try {
      await rpc("admin_suggestion_category", { p_id: id, p_category: next || null });
      value = next;
      addCategories([next]);
      fill();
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
      select.value = previous;
      save(name, previous);
      return;
    }
    save(select.value, previous);
  });

  const root = h("label", { class: "adm-catpick" }, h("span", { class: "adm-catpick__label" }, "קטגוריה: "), select, " ", msg);
  root.setCategory = (c) => {
    value = c || NONE;
    addCategories([value]);
    fill();
  };
  return root;
}
