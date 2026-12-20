// שינוי קטגוריה של הצעת קטלוג (מיילסטון 33): תפריט עם הקטגוריות הקיימות, ו"קטגוריה חדשה" כשהיא עוד לא קיימת.
// נשמר מיד ב-admin_suggestion_category. באתר, קטגוריה חדשה מופיעה כשמוצר ראשון איתה עולה.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { toast, errorText } from "./actions.js?v=7";
import { h } from "./ui.js?v=1";
import { isViewer } from "./role.js?v=1";

// תתי-הקטגוריות מגיעות מהקובץ של האתר החי, כמו הקטלוג, כדי שתהיה רשימה אחת. בהרצה מקומית: מהתיקייה.
const SUBCATS_URL = location.hostname === "localhost" ? "/js/subcats.js" : "https://cartwise.co.il/js/subcats.js";
let subcats = null;
const loadSubcats = () => (subcats ??= import(`${SUBCATS_URL}?t=${Date.now()}`).catch(() => { subcats = null; return null; }));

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

// item: ההצעה. subcategory ריק = אוטומטי, לפי שם המוצר. הבורר מוסתר בקטגוריה בלי חלוקה.
// lockCategory: נועל את בורר הקטגוריה בזמן שמירה, כדי ששתי שמירות לא יגיעו לשרת בסדר הפוך
// refresh: אחרי שינוי שם או קטגוריה, כדי שהשם ליד "אוטומטי" יתעדכן
function subcategoryPicker(item, lockCategory) {
  const select = h("select", { class: "adm-select", "aria-label": "תת-קטגוריה", disabled: isViewer() });
  const msg = h("span", { class: "adm-muted", role: "status" });
  const root = h("label", { class: "adm-catpick" }, h("span", { class: "adm-catpick__label" }, "תת-קטגוריה: "), select, " ", msg);
  root.classList.add("adm-catpick--empty");

  async function refresh() {
    const mod = await loadSubcats();
    const names = mod?.subcategoryNames?.(item.category) ?? [];
    select.hidden = !mod;
    if (!mod) msg.textContent = "לא נטענה. רענן את הדף.";
    root.classList.toggle("adm-catpick--empty", Boolean(mod) && !names.length);
    if (!names.length) return;
    select.replaceChildren(
      h("option", { value: NONE }, `אוטומטי (${mod.autoSubcategory(item)})`),
      ...names.map((n) => h("option", { value: n }, n)),
    );
    select.value = names.includes(item.subcategory) ? item.subcategory : NONE;
  }

  select.addEventListener("change", async () => {
    const next = select.value || null;
    select.disabled = true;
    lockCategory(true);
    msg.textContent = "שומר…";
    try {
      await rpc("admin_suggestion_subcategory", { p_id: item.id, p_subcategory: next });
      item.subcategory = next;
      msg.textContent = "נשמר";
    } catch (e) {
      msg.textContent = "";
      toast(`תת-הקטגוריה לא נשמרה: ${errorText(e)}`, { error: true });
    } finally {
      select.disabled = false;
      lockCategory(false);
      refresh();
    }
  });

  refresh();
  // שינוי קטגוריה מוחק את הבחירה גם ב-Supabase (admin_suggestion_category)
  root.categoryChanged = (c) => {
    if ((item.category || null) !== (c || null)) item.subcategory = null;
    item.category = c || null;
    msg.textContent = "";
    refresh();
  };
  root.refresh = refresh;
  root.setLocked = (on) => { select.disabled = on || isViewer(); };
  return root;
}

export function categoryPicker({ item, onChange = () => {} }) {
  const { id } = item;
  let value = item.category || NONE;
  const sub = subcategoryPicker(item, (on) => { select.disabled = on || isViewer(); });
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
    sub.setLocked(true);
    msg.textContent = "שומר…";
    try {
      await rpc("admin_suggestion_category", { p_id: id, p_category: next || null });
      value = next;
      addCategories([next]);
      fill();
      sub.categoryChanged(next);
      msg.textContent = next ? "נשמר" : "הקטגוריה הוסרה";
      onChange(next);
    } catch (e) {
      value = previous;
      select.value = previous;
      msg.textContent = "";
      toast(`הקטגוריה לא נשמרה: ${errorText(e)}`, { error: true });
    } finally {
      select.disabled = false;
      sub.setLocked(false);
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

  const label = h("label", { class: "adm-catpick" }, h("span", { class: "adm-catpick__label" }, "קטגוריה: "), select, " ", msg);
  const root = h("span", { class: "adm-catpicks" }, label, sub);
  root.refreshSub = sub.refresh;
  root.setLocked = (on) => {
    select.disabled = on || isViewer();
    sub.setLocked(on);
  };
  root.setCategory = (c) => {
    value = c || NONE;
    sub.categoryChanged(c);
    addCategories([value]);
    fill();
  };
  return root;
}
