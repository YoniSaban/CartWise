// מסך משתמשים וחיסכון: ארבעה כרטיסי מצב, גרף חיסכון לפי שבוע (12 שבועות), ופופולריים השבוע לפי עיר.
// רק מספרים מצטברים מ-admin_usage(). אין במסך אף שם, מייל או רשימת משתמשים.
// כתובת: #usage או #usage/<עיר> (העיר של הפופולריים)
import { rpc } from "./api.js?v=2";
import { loadCatalog, onlineLast } from "./catalog.js?v=7";
import { h, icon, moneyRound, num, timeNow } from "./ui.js?v=1";

function stat({ iconName, title, value, note, variant }) {
  return h(
    "div",
    { class: `adm-stat adm-stat--static${variant ? ` adm-stat--${variant}` : ""}` },
    h("span", { class: "adm-stat__title" }, icon(iconName), title),
    h("span", { class: "adm-stat__value" }, value),
    note ? h("span", { class: "adm-stat__note" }, note) : null,
  );
}

// "2026-11-29" ← "29.11"
function weekLabel(iso) {
  const [, m, d] = String(iso).split("-").map(Number);
  return `${d}.${m}`;
}

// גרף עמודות: הסכום מעל כל עמודה, השבוע הנוכחי (האחרון) בירוק כהה
function chart(weeks) {
  const max = Math.max(1, ...weeks.map((w) => Number(w.amount)));
  return h(
    "figure",
    { class: "adm-chart" },
    h("figcaption", { class: "adm-sr" }, "חיסכון לפי שבוע, 12 השבועות האחרונים"),
    h(
      "ol",
      { class: "adm-chart__bars" },
      weeks.map((w, i) => {
        const amount = Number(w.amount);
        const last = i === weeks.length - 1;
        const bar = h("span", { class: `adm-chart__bar${last ? " is-current" : ""}` });
        bar.style.blockSize = `${amount > 0 ? Math.max(3, Math.round((amount / max) * 100)) : 0}%`;
        return h(
          "li",
          { class: "adm-chart__col" },
          h("span", { class: "adm-chart__value" }, moneyRound(amount)),
          h("span", { class: "adm-chart__track" }, bar),
          h("span", { class: "adm-chart__label" }, h("span", { class: "adm-sr" }, "שבוע שמתחיל ב-"), weekLabel(w.week), last ? h("span", { class: "adm-sr" }, " (השבוע)") : null),
        );
      }),
    ),
  );
}

export async function render(target, { setSub, sub = "" }) {
  const [cat, d] = await Promise.all([loadCatalog(), rpc("admin_usage")]);
  setSub(`רק מספרים מצטברים · נטען ב-${timeNow()}`);

  const weeks = d.weeks || [];
  const weekSaved = Number(weeks.at(-1)?.amount || 0);
  const stats = h(
    "div",
    { class: "adm-stats" },
    stat({ iconName: "coin", title: "חיסכון כולל", value: moneyRound(d.savings_total), note: `${num(d.savings_count)} קניות · השבוע ${moneyRound(weekSaved)}`, variant: "savings" }),
    stat({ iconName: "users", title: "משתמשים רשומים", value: num(d.users_total) }),
    stat({ iconName: "users", title: "חדשים ב-7 ימים", value: num(d.users_new_week) }),
    stat({ iconName: "check", title: "דיווחים · בקשות · קולות", value: `${num(d.reports_week)} · ${num(d.requests_week)} · ${num(d.votes_week)}`, note: "ב-7 הימים האחרונים" }),
  );

  const popular = onlineLast(d.popular || []);
  let wanted = "";
  try {
    wanted = decodeURIComponent(sub);
  } catch {
    wanted = "";
  }
  const city = popular.find((c) => c.city === wanted)?.city || popular[0]?.city;
  const current = popular.find((c) => c.city === city);
  const chips = popular.length
    ? h(
        "nav",
        { class: "adm-chips", "aria-label": "עיר או אונליין" },
        popular.map((c) => h("a", { class: "adm-chips__item", href: `#usage/${encodeURIComponent(c.city)}`, "aria-current": c.city === city ? "page" : null }, c.city)),
      )
    : null;
  const list = current?.items.length
    ? h(
        "ol",
        { class: "adm-poplist" },
        current.items.map((p) => {
          const prod = cat.product(null, p.barcode);
          const img = cat.image(prod);
          return h(
            "li",
            { class: "adm-poplist__item" },
            h("div", { class: "adm-poplist__img" }, img ? h("img", { src: img, alt: "", width: 40, height: 40, loading: "lazy" }) : icon("basket", "adm-icon adm-icon--sm")),
            h("span", { class: "adm-poplist__name" }, prod ? `${prod.name}${prod.size ? ` ${prod.size}` : ""}` : h("span", {}, "ברקוד ", h("bdi", { dir: "ltr" }, p.barcode))),
            h("span", { class: "adm-poplist__adds" }, `${num(p.adds)} הוספות`),
          );
        }),
      )
    : h("p", { class: "cw-notice" }, "אין כאן הוספות לסל ב-7 הימים האחרונים.");

  target.append(
    stats,
    h(
      "section",
      { class: "adm-section adm-panel adm-block", "aria-labelledby": "usage-chart-title" },
      h("h2", { class: "adm-section__title", id: "usage-chart-title" }, "חיסכון לפי שבוע"),
      h("p", { class: "adm-section__sub adm-muted" }, "12 השבועות האחרונים. שבוע מתחיל ביום ראשון."),
      chart(weeks),
    ),
    h(
      "section",
      { class: "adm-section adm-panel adm-block", "aria-labelledby": "usage-pop-title" },
      h("h2", { class: "adm-section__title", id: "usage-pop-title" }, "פופולריים השבוע"),
      h("p", { class: "adm-section__sub adm-muted" }, "המוצרים שנוספו הכי הרבה לסל ב-7 הימים האחרונים."),
      chips,
      list,
    ),
  );
}
