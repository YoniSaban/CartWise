// מסך סלים אוטומטיים: כרטיס לכל עיר (מספר מוצרים, מתי עודכן, אדום מתחת למינימום),
// ולשוניות עיר עם רשת תמונות המוצרים. בלי עריכה: הסל נבנה לבד בטריגר אחרי כל עדכון מחירים.
// הנתונים מ-admin_auto_baskets(). כתובת: #baskets או #baskets/<עיר>
import { rpc } from "./api.js?v=2";
import { loadCatalog, onlineLast, ONLINE } from "./catalog.js?v=7";
import { h, icon, whenIL, num, timeNow } from "./ui.js?v=1";

export async function render(target, { setSub, sub = "" }) {
  const [cat, d] = await Promise.all([loadCatalog(), rpc("admin_auto_baskets")]);
  const cities = onlineLast(d.cities || []);
  setSub(`המינימום ${num(d.min)} מוצרים לכל עיר ולאונליין · נטען ב-${timeNow()}`);

  if (!cities.length) {
    target.append(h("p", { class: "cw-notice" }, "עוד אין סלים אוטומטיים."));
    return;
  }

  let wanted = "";
  try {
    wanted = decodeURIComponent(sub);
  } catch {
    wanted = "";
  }
  const city = cities.find((c) => c.city === wanted)?.city || cities[0].city;

  const cards = h(
    "div",
    { class: "adm-stats adm-baskets" },
    cities.map((c) => {
      const small = c.items < d.min;
      return h(
        "a",
        { class: `adm-stat${small ? " adm-stat--problem" : ""}`, href: `#baskets/${encodeURIComponent(c.city)}`, "aria-current": c.city === city ? "true" : null },
        h("span", { class: "adm-stat__title" }, icon("basket"), c.city),
        h("span", { class: "adm-stat__value" }, num(c.items), h("span", { class: "adm-sr" }, " מוצרים")),
        h("span", { class: "adm-stat__note" }, `מוצרים · ${num(c.branches)} ${c.city === ONLINE ? "רשתות" : "סניפים"} · עודכן ${whenIL(c.built_at)}`),
        small ? h("span", { class: "adm-tag adm-tag--error" }, "⚠ מתחת למינימום") : null,
      );
    }),
  );

  const tabs = h(
    "nav",
    { class: "adm-tabs", "aria-label": "ערים ואונליין" },
    cities.map((c) => h("a", { class: "adm-tabs__item", href: `#baskets/${encodeURIComponent(c.city)}`, "aria-current": c.city === city ? "page" : null }, c.city)),
  );

  const current = cities.find((c) => c.city === city);
  const grid = current.products.length
    ? h(
        "ol",
        { class: "adm-pgrid" },
        current.products.map((p) => {
          const prod = cat.product(null, p.barcode);
          const name = prod ? `${prod.name}${prod.size ? ` ${prod.size}` : ""}` : p.name || p.barcode;
          const img = cat.image(prod);
          return h(
            "li",
            { class: "adm-pgrid__item" },
            h("div", { class: "adm-pgrid__img" }, img ? h("img", { src: img, alt: "", width: 96, height: 96, loading: "lazy" }) : icon("basket", "adm-icon")),
            h("p", { class: "adm-pgrid__name" }, name),
            h("p", { class: "adm-pgrid__note" }, `ב-${num(p.chains_found)} מתוך ${num(p.chains_total)} ${city === ONLINE ? "רשתות" : "סניפים"}`),
          );
        }),
      )
    : h("p", { class: "cw-notice" }, "הסל הזה ריק.");

  target.append(
    cards,
    h(
      "section",
      { class: "adm-section", "aria-labelledby": "basket-list-title" },
      h("h2", { class: "adm-section__title", id: "basket-list-title" }, `המוצרים בסל של ${city}`),
      tabs,
      grid,
    ),
  );
}
