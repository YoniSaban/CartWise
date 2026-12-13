// מסך חדר הבקרה (מיילסטון 25, הגרפיקאי ממיילסטון 27, שומר הפרטיות ממיילסטון 32, בודק ההתאמות וגרשון 13.12.2026, שומר התקינות 14.12.2026): 13 הסוכנים, כל אחד עם טבעת, סטטוס במילה ו"הבא:", ופאנל פרטים בלחיצה.
// הנתונים מ-admin_agents(). n8n כותב את הסטטוס של 8 הסוכנים שרצים בו, ו-.agency/cloud.py את סבתא, גרשון וסוקר הקוד.
// כתובות: #agents, #agents/<סוכן> (הפאנל פתוח). agentViews() משמש גם את פס ההתראות במסך הבית.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=6";
import { h, whenIL, num, timeNow, dayIL } from "./ui.js?v=1";
import { promoCheck } from "./promo-check.js?v=9";

const TZ = "Asia/Jerusalem";
// סוכן שמסומן "עובד" יותר מזה כנראה נעצר באמצע (צומת ב-n8n שנשבר, או שהשרת של n8n הופעל מחדש)
const STALE_MS = 2 * 60 * 60 * 1000;
const PHONE = window.matchMedia("(max-width: 767px)");

export const AGENTS = [
  { id: "health", name: "האינסטלטור", desc: "שומר התקינות והעלויות. רץ ב-n8n כל בוקר בבדיקה של 06:30, לפני דוח הבוקר. בודק שהאתר, הדשבורד, Supabase ו-Vercel עונים, שכל הסניפים התעדכנו, שהסוכנים רצו, ואת העלויות (OpenAI לפי הערכה, נפח Supabase). רק מדווח.", plan: "early" },
  { id: "community", name: "מנהל קהילה", desc: "רץ ב-n8n כל בוקר ב-09:30. ממליץ על דיווחי מחיר ובקשות מוצרים.", plan: "daily", approvals: "#approvals/community" },
  { id: "promos", name: "מבצעים", desc: "רץ ב-n8n אחרי עדכון המחירים של כל סניף, ובבדיקה ידנית מהדשבורד. שומר את המבצעים על מוצרי הקטלוג.", plan: "promos" },
  { id: "product_match", name: "התאמת מוצרים", desc: "רץ ב-n8n כל בוקר ב-09:30. מוצא את אותו מוצר בברקוד אחר בסניף שבו הוא חסר.", plan: "daily", approvals: "#approvals/catalog/matches" },
  { id: "match_check", name: "Mr. OCD", desc: "בודק ההתאמות. רץ ב-n8n כל בוקר בבדיקה של 06:30. בודק בכל הסניפים גודל שונה מהקטלוג, מחיר חריג, התאמה עם יצרן אחר וכפילויות בקטלוג. רק מדווח.", plan: "early" },
  { id: "catalog", name: "הרחבת קטלוג", desc: "רץ ב-n8n ביום ראשון ב-09:30. מציע מוצרים חדשים לקטלוג, עד המקסימום שבהגדרות.", plan: "sunday", approvals: "#approvals/catalog/suggestions" },
  { id: "graphic", name: "הגרפיקאי", desc: "רץ ב-n8n כל בוקר ב-09:30. מכין קובץ פרומפטים ל-ChatGPT למוצרים שאושרו ומחכים לתמונה, ומצרף אותו לדוח הבוקר.", plan: "daily", approvals: "#approvals/catalog/to_add" },
  { id: "quality", name: "סבתא", desc: "בודקת את האתר החי בשיחה עם Claude, אחרי כל דחיפה שמשנה את האתר.", plan: "push" },
  { id: "ux", name: "גרשון", desc: "סוקר ה-UX/UI. בודק את האתר החי בשיחה עם Claude בימים ראשון עד חמישי ב-08:00: עקביות מול מערכת העיצוב, היררכיה, שימושיות ו-RTL, והמלצות לקראת עוד מוצרים, רשתות וערים. רק מדווח.", plan: "ux" },
  { id: "recalls", name: "ריקולים", desc: "רץ ב-n8n כל בוקר ב-09:30. קורא כתבות ריקול ומסמן מוצרים מהקטלוג.", plan: "daily", approvals: "#approvals/recalls" },
  { id: "review", name: "סוקר הקוד", desc: "סוקר את השינויים בשיחה עם Claude, לפני כל דחיפה של קוד.", plan: "code" },
  { id: "privacy", name: "שומר הפרטיות", desc: "רץ ב-n8n פעם בשבוע, ביום ראשון בבוקר. בודק את כל הריפו הציבורי (מיילים, טלפונים, מפתחות) ואת ההרשאות ב-Supabase. אותם כללים רצים גם בסוקר הקוד, לפני כל דחיפה.", plan: "weekly" },
  { id: "expansion", name: "התרחבות", desc: "רץ ב-n8n ב-1 לחודש ב-09:30. ממליץ על ערים ורשתות להוספה.", plan: "monthly" },
];

const SEVERITY = {
  quality: { high: "חמור", medium: "בינוני", low: "קל" },
  ux: { high: "חמור", medium: "בינוני", low: "קל" },
  review: { high: "קריטי", medium: "חשוב", low: "שיפור" },
  privacy: { high: "קריטי", medium: "חשוב", low: "שיפור" },
  match_check: { high: "קריטי", medium: "חשוב", low: "שיפור" },
  health: { high: "בעיה", medium: "אזהרה", low: "שיפור" },
};
const MATCH_KIND = { size: "גודל", price: "מחיר חריג", maker: "יצרן אחר בהתאמה", duplicate: "כפילות בקטלוג" };
const PRIVACY_SRC = { repo: "קובץ בריפו", commit: "commit", supabase: "Supabase" };
const SEVERITY_CLS = { high: "error", medium: "warning", low: "muted" };

// ---------- זמן בשעון ישראל ----------
function ilParts(t) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "numeric", hour12: false })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return { y: +p.year, m: +p.month, d: +p.day, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), mins: (+p.hour % 24) * 60 + +p.minute };
}

const shortDay = (y, m, d) => `${d}.${m}`;

// "הבא:" לפי לוח הזמנים הקבוע
function nextRun(agent, s, now) {
  const n = ilParts(now);
  const ranToday = s && s.state !== "working" && dayIL(s.updated_at) === dayIL(now);
  const morning = n.mins < 9 * 60 + 30;
  switch (agent.plan) {
    case "daily":
      if (ranToday) return "מחר 09:30";
      return morning ? "היום 09:30" : "היום, בבדיקה הבאה של n8n";
    case "promos":
      return "אחרי העדכון הבא של סניף";
    // בודק ההתאמות ושומר התקינות: כל בוקר בבדיקה של 06:30, לפני דוח הבוקר
    case "early":
      if (ranToday) return "מחר 06:30";
      return n.mins < 6 * 60 + 30 ? "היום 06:30" : "היום, בבדיקה הבאה של n8n";
    case "sunday": {
      if (n.wd === 0 && !ranToday) return morning ? "היום 09:30" : "היום, בבדיקה הבאה של n8n";
      const add = n.wd === 0 ? 7 : 7 - n.wd;
      const t = new Date(Date.UTC(n.y, n.m - 1, n.d + add));
      return `ביום ראשון ${shortDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())} בבוקר`;
    }
    case "monthly": {
      if (n.d === 1 && !ranToday) return "היום 09:30";
      const m = n.m === 12 ? 1 : n.m + 1;
      return `ב-1.${m} בבוקר`;
    }
    // שומר הפרטיות: ביום ראשון בבדיקה של 06:30. אם הריפו לא נבדק, n8n מנסה שוב בבדיקה הבאה (כל שעתיים)
    case "weekly": {
      if (s && (s.state === "failed" || /לא נבדק/.test(s.message || "")) && n.wd !== 6) return "בבדיקה הבאה של n8n";
      if (n.wd === 0 && !ranToday) return n.mins < 6 * 60 + 30 ? "היום 06:30" : "היום, בבדיקה הבאה של n8n";
      const add = n.wd === 0 ? 7 : 7 - n.wd;
      const t = new Date(Date.UTC(n.y, n.m - 1, n.d + add));
      return `ביום ראשון ${shortDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())} ב-06:30`;
    }
    case "push":
      return "אחרי דחיפה לאתר";
    // גרשון: משימה קבועה של Claude במחשב, בימים ראשון עד חמישי ב-08:00
    case "ux": {
      const workday = n.wd <= 4;
      if (workday && !ranToday) return n.mins < 8 * 60 ? "היום 08:00" : "היום, כש-Claude פתוח במחשב";
      if (n.wd <= 3 || n.wd === 6) return "מחר 08:00";
      const t = new Date(Date.UTC(n.y, n.m - 1, n.d + (7 - n.wd)));
      return `ביום ראשון ${shortDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())} ב-08:00`;
    }
    default:
      return "לפני דחיפת קוד";
  }
}

// ---------- המצב לתצוגה ----------
// state: done | working | failed | idle | never. ring: 0..1
export function agentViews(d, cat) {
  const now = d.now || new Date().toISOString();
  const nowMs = new Date(now).getTime();
  const label = (id) => (cat ? cat.chainLabel(id) : id);
  return AGENTS.map((agent) => {
    const s = d.status?.[agent.id] || null;
    const v = { agent, s, state: "never", tag: "עוד לא רץ", ring: 0, message: "", next: nextRun(agent, s, now) };
    if (!s) return v;

    v.state = s.state;
    v.message = s.message || "";
    if (s.state === "working") {
      if (nowMs - new Date(s.updated_at).getTime() > STALE_MS) {
        v.state = "failed";
        v.tag = "✕ נכשל: לא דיווח סיום";
        v.message = `סומן "עובד" מ-${whenIL(s.updated_at)} ולא דיווח סיום. כנראה נעצר באמצע (n8n נעצר באמצע).`;
        v.ring = 1;
      } else {
        v.tag = `● עובד${s.task ? `: ${s.task}` : ""}`;
        v.ring = Math.max(0.08, Number(s.progress) || 0);
      }
    } else if (s.state === "done") {
      v.tag = `✓ סיים ${whenIL(s.updated_at)}`;
      v.ring = 1;
    } else if (s.state === "failed") {
      v.tag = "✕ נכשל";
      v.ring = 1;
    } else {
      v.tag = "ממתין";
    }

    // מבצעים: נכשל אם היום יש סניף שהריצה שלו נכשלה, גם אם סניף אחר הצליח אחריו. הטבעת: כמה סניפים רצו היום
    if (agent.id === "promos") {
      const today = d.promos_today || [];
      const total = cat ? cat.chains.length : 9;
      const failed = today.filter((r) => !r.ok);
      if (v.state === "working") v.ring = Math.max(0.08, Math.min(1, today.length / total));
      else if (failed.length) {
        v.state = "failed";
        v.tag = `✕ נכשל ב${failed.map((r) => label(r.chain_id)).join(", ")}`;
        v.message = failed.map((r) => `${label(r.chain_id)}: ${r.error || "נכשל"} (${whenIL(r.at)})`).join(" · ");
        v.ring = Math.min(1, today.length / total) || 1;
      }
      v.sub = `${num(today.length)} מתוך ${num(total)} סניפים היום`;
    }
    return v;
  });
}

// ---------- הטבעת ----------
const SVG = "http://www.w3.org/2000/svg";
const C = 2 * Math.PI * 48;

function ring(v) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 104 104");
  svg.setAttribute("class", "adm-agent__ring");
  svg.setAttribute("aria-hidden", "true");
  const circle = (cls) => {
    const c = document.createElementNS(SVG, "circle");
    c.setAttribute("cx", "52");
    c.setAttribute("cy", "52");
    c.setAttribute("r", "48");
    c.setAttribute("class", cls);
    return c;
  };
  svg.append(circle("adm-agent__track"));
  if (v.ring > 0) {
    const arc = circle(`adm-agent__arc adm-agent__arc--${v.state}`);
    arc.setAttribute("stroke-dasharray", C.toFixed(1));
    arc.setAttribute("stroke-dashoffset", (C * (1 - v.ring)).toFixed(1));
    arc.setAttribute("transform", "rotate(-90 52 52)");
    svg.append(arc);
  }
  return svg;
}

const TAG_CLS = { done: "ok", working: "warning", failed: "error", idle: "muted", never: "muted" };

function avatar(v, open) {
  const a = v.agent;
  return h(
    "li",
    { class: "adm-agents__cell" },
    h(
      "button",
      {
        type: "button",
        class: `adm-agent${open ? " is-open" : ""}`,
        "data-agent": a.id,
        "aria-expanded": open ? "true" : "false",
        "aria-controls": "agent-drawer",
      },
      h("span", { class: "adm-agent__circle" }, ring(v), h("img", { class: "adm-agent__img", src: `assets/agents/${a.id}.webp`, alt: "", width: 84, height: 84 })),
      h("span", { class: "adm-agent__name" }, a.name),
      h("span", { class: `adm-tag adm-tag--${TAG_CLS[v.state]}` }, v.tag),
      h("span", { class: "adm-agent__next" }, v.sub || `הבא: ${v.next}`),
    ),
  );
}

// ---------- הפאנל ----------
function runLine(id, r, cat) {
  const label = (c) => cat.chainLabel(c);
  let text = "";
  let ok = r.ok !== false;
  let when = r.at;
  switch (id) {
    case "community":
      text = `בדק ${num(r.reports)} דיווחים ו-${num(r.requests)} בקשות`;
      when = null;
      break;
    case "promos":
      text = r.ok ? `${label(r.chain_id)} · ${num(r.promos)} מבצעים${r.new_promos ? ` (${num(r.new_promos)} חדשים)` : ""}` : `${label(r.chain_id)} · נכשל${r.error ? `: ${r.error}` : ""}`;
      break;
    case "product_match":
      text = ok ? (r.gemini_ok === false ? "רץ, בלי Gemini" : "רץ") : "נכשל";
      break;
    case "catalog":
      text = ok ? `הציע ${num(r.summary?.suggested ?? 0)} מוצרים` : "נכשל";
      break;
    case "graphic":
      text = r.waiting ? `${num(r.waiting)} מחכים לתמונה${r.attached ? " · הקובץ צורף לדוח" : ""}` : "אין מוצרים שמחכים לתמונה";
      break;
    case "recalls":
      text = ok ? (r.gemini_ok === false ? "רץ, בלי Gemini" : "רץ") : "החיפוש נכשל";
      break;
    case "expansion":
      text = r.gemini_ok === false ? "רץ, בלי Gemini" : "רץ";
      break;
    case "quality":
      text = `${num(r.findings)} ממצאים`;
      break;
    case "ux":
      text = `${num(r.issues)} בעיות · ${num(r.ideas)} המלצות`;
      break;
    case "review":
      text = `${num(r.findings)} ממצאים${r.blocked ? " · עצר את הדחיפה" : ""}`;
      break;
    case "health":
      text = r.ok ? (r.warnings ? `תקין · ${num(r.warnings)} אזהרות` : "הכל תקין") : `${num(r.problems)} בעיות${r.warnings ? ` · ${num(r.warnings)} אזהרות` : ""}`;
      text += ` · OpenAI כ-$${r.openai_usd ?? 0} · ${r.db_mb ?? "?"}MB`;
      break;
    case "match_check":
      text = r.ok ? `${num(r.products)} מוצרים · ${num(r.findings)} חדשים${r.high ? ` (${num(r.high)} קריטיים)` : ""} · ${num(r.open)} פתוחים` : `לא רץ${r.error ? `: ${r.error}` : ""}`;
      break;
    case "privacy":
      text = r.ok ? `${num(r.files)} קבצים · ${num(r.findings)} ממצאים חדשים${r.high ? ` (${num(r.high)} קריטיים)` : ""}` : "הריפו לא נבדק, רק Supabase";
      break;
    default:
      text = "רץ";
  }
  const date = when ? whenIL(when) : new Date(`${r.day}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" });
  return h(
    "li",
    { class: "adm-runs__item" },
    h("span", { class: `adm-dot adm-dot--${ok ? "ok" : "fail"}`, "aria-hidden": "true" }),
    h("span", { class: "adm-sr" }, ok ? "תקין: " : "בעיה: "),
    h("span", { class: "adm-runs__text" }, text),
    h("span", { class: "adm-runs__when" }, date),
  );
}

function findingsList(id, d) {
  const list = d.findings?.[id];
  if (!list) return null;
  let items;
  if (id === "privacy") {
    items = list.map((f) => privacyItem(f));
  } else if (id === "match_check") {
    items = list.map((f) => markItem(f, "admin_match_check_mark", [["fixed", "תוקן"], ["ignored", "מתעלמים"]], MATCH_KIND[f.kind] || f.kind));
  } else if (id === "expansion") {
    items = list.map((f) => h("li", { class: "adm-findings__item" }, h("span", { class: "adm-tag adm-tag--info" }, f.kind === "city" ? "עיר" : "רשת"), ` ${f.rank}. ${f.name}`));
  } else {
    items = list.map((f) =>
      h(
        "li",
        { class: "adm-findings__item" },
        h("span", { class: `adm-tag adm-tag--${SEVERITY_CLS[f.severity] || "muted"}` }, SEVERITY[id][f.severity] || f.severity),
        " ",
        f.where ? h("span", { class: "adm-findings__where", dir: "auto" }, f.where) : null,
        f.where ? " · " : null,
        f.text,
      ),
    );
  }
  const open = id === "match_check" ? Number(d.findings?.match_check_open ?? list.length) : list.length;
  const title = id === "expansion" ? "המלצות שממתינות להחלטה" : open > list.length ? `ממצאים פתוחים (${num(list.length)} מתוך ${num(open)})` : "ממצאים פתוחים";
  return h(
    "section",
    { class: "adm-drawer__section", "aria-labelledby": `drawer-findings-${id}` },
    h("h3", { class: "adm-drawer__h", id: `drawer-findings-${id}` }, title),
    items.length ? h("ul", { class: "adm-findings" }, items) : h("p", { class: "adm-muted" }, id === "expansion" ? "אין המלצות פתוחות." : "אין ממצאים פתוחים."),
  );
}

// ממצא של בודק ההתאמות, עם כפתורי סימון ("תוקן", "מתעלמים")
function markItem(f, fn, marks, label) {
  const li = h(
    "li",
    { class: "adm-findings__item" },
    h("span", { class: `adm-tag adm-tag--${SEVERITY_CLS[f.severity] || "muted"}` }, SEVERITY.match_check[f.severity] || f.severity),
    " ",
    h("span", { class: "adm-findings__where" }, label),
    f.where ? " · " : null,
    f.where ? h("span", { class: "adm-findings__where" }, f.where) : null,
    f.barcode ? h("span", { class: "adm-muted", dir: "ltr" }, ` ${f.barcode}`) : null,
    " · ",
    f.text,
    f.fix ? h("span", { class: "adm-findings__fix" }, ` מה לעשות: ${f.fix}`) : null,
  );
  const msg = h("p", { class: "adm-muted", role: "status" });
  const row = h(
    "div",
    { class: "adm-findings__actions" },
    marks.map(([status, text]) => {
      const b = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm" }, text);
      b.addEventListener("click", async () => {
        row.querySelectorAll("button").forEach((x) => (x.disabled = true));
        try {
          await rpc(fn, { p_id: f.id, p_status: status });
          row.replaceChildren(h("span", { class: "adm-tag adm-tag--ok" }, `✓ סומן: ${text}`));
        } catch (e) {
          row.querySelectorAll("button").forEach((x) => (x.disabled = false));
          msg.textContent = "הסימון לא נשמר. נסה שוב.";
          msg.className = "adm-error";
        }
      });
      return b;
    }),
  );
  li.append(row, msg);
  return li;
}

// ממצא של שומר הפרטיות, עם כפתורי סימון. "מוכר" רק לממצא של Supabase (נכנס לרשימה המוכרת, והבדיקה לא תתריע עליו שוב)
function privacyItem(f) {
  const li = h(
    "li",
    { class: "adm-findings__item" },
    h("span", { class: `adm-tag adm-tag--${SEVERITY_CLS[f.severity] || "muted"}` }, SEVERITY.privacy[f.severity] || f.severity),
    " ",
    h("span", { class: "adm-findings__where" }, PRIVACY_SRC[f.source] || f.source),
    f.where ? " · " : null,
    f.where ? h("span", { class: "adm-findings__where", dir: "auto" }, f.where) : null,
    " · ",
    f.text,
    f.fix ? h("span", { class: "adm-findings__fix" }, ` התיקון: ${f.fix}`) : null,
  );
  const msg = h("p", { class: "adm-muted", role: "status" });
  const marks = [["fixed", "תוקן"], ["ignored", "מתעלמים"], ...(f.source === "supabase" ? [["known", "מוכר, בכוונה"]] : [])];
  const row = h(
    "div",
    { class: "adm-findings__actions" },
    marks.map(([status, label]) => {
      const b = h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm" }, label);
      b.addEventListener("click", async () => {
        row.querySelectorAll("button").forEach((x) => (x.disabled = true));
        try {
          await rpc("admin_security_mark", { p_id: f.id, p_status: status });
          row.replaceChildren(h("span", { class: "adm-tag adm-tag--ok" }, `✓ סומן: ${label}`));
        } catch (e) {
          row.querySelectorAll("button").forEach((x) => (x.disabled = false));
          msg.textContent = "הסימון לא נשמר. נסה שוב.";
          msg.className = "adm-error";
        }
      });
      return b;
    }),
  );
  li.append(row, msg);
  return li;
}

function drawer(v, d, cat) {
  const a = v.agent;
  const runs = d.runs?.[a.id] || [];
  return h(
    "aside",
    { id: "agent-drawer", class: "adm-drawer", role: "dialog", "aria-modal": "false", "aria-labelledby": "drawer-title" },
    h(
      "div",
      { class: "adm-drawer__head" },
      h("img", { class: "adm-drawer__img", src: `assets/agents/${a.id}.webp`, alt: "", width: 56, height: 56 }),
      h("div", {}, h("h2", { class: "adm-drawer__title", id: "drawer-title", tabindex: "-1" }, a.name), h("p", { class: "adm-drawer__desc" }, a.desc)),
    ),
    h("p", { class: "adm-drawer__status" }, h("span", { class: `adm-tag adm-tag--${TAG_CLS[v.state]}` }, v.tag), h("span", { class: "adm-muted" }, `הבא: ${v.next}`)),
    v.message && v.state === "failed" ? h("p", { class: "adm-error adm-drawer__error", role: "alert" }, v.message) : null,
    v.message && v.state !== "failed" ? h("p", { class: "adm-drawer__msg" }, v.message) : null,
    h(
      "section",
      { class: "adm-drawer__section", "aria-labelledby": "drawer-runs" },
      h("h3", { class: "adm-drawer__h", id: "drawer-runs" }, a.id === "community" ? "5 הימים האחרונים" : "5 הריצות האחרונות"),
      runs.length ? h("ul", { class: "adm-runs" }, runs.map((r) => runLine(a.id, r, cat))) : h("p", { class: "adm-muted" }, "עוד אין ריצות."),
    ),
    findingsList(a.id, d),
    a.id === "promos"
      ? h("section", { class: "adm-drawer__section", "aria-labelledby": "drawer-promo" }, h("h3", { class: "adm-drawer__h", id: "drawer-promo" }, "בדיקה ידנית"), promoCheck())
      : null,
    h(
      "div",
      { class: "adm-drawer__actions" },
      a.approvals ? h("a", { class: "cw-btn cw-btn--primary cw-btn--sm", href: a.approvals }, "לאישורים") : null,
      h("button", { type: "button", class: "cw-btn cw-btn--secondary cw-btn--sm", "data-close": "" }, "סגור"),
    ),
  );
}

// ---------- המסך ----------
export async function render(target, { setSub, sub = "" }) {
  const [cat, d] = await Promise.all([loadCatalog(), rpc("admin_agents")]);
  const views = agentViews(d, cat);
  const working = views.filter((v) => v.state === "working").length;
  const failed = views.filter((v) => v.state === "failed").length;
  setSub(`${views.length} סוכנים · ${working ? `${working} עובדים עכשיו` : "אף אחד לא עובד עכשיו"}${failed ? ` · ${failed} נכשלו` : ""} · נטען ב-${timeNow()}`);

  const wrap = h("div", { class: "adm-room" });
  const stage = h("ul", { class: "adm-agents", "aria-label": "הסוכנים" });
  wrap.append(stage);
  let openId = views.some((v) => v.agent.id === sub) ? sub : "";
  let opener = null;

  const paint = () => {
    stage.replaceChildren(...views.map((v) => avatar(v, v.agent.id === openId)));
    wrap.querySelector(".adm-drawer")?.remove();
    wrap.classList.toggle("has-drawer", !!openId);
    if (openId) wrap.append(drawer(views.find((v) => v.agent.id === openId), d, cat));
    // בטלפון הפאנל מכסה את כל המסך: מה שמאחוריו לא נגיש למקלדת ולקורא מסך עד שנסגר
    const full = !!openId && PHONE.matches;
    wrap.querySelector(".adm-drawer")?.setAttribute("aria-modal", String(full));
    for (const el of [stage, ...document.querySelectorAll(".adm-topbar, .adm-bottomnav, .adm-sidenav, .adm-head")]) el.inert = full;
  };

  // פתיחה וסגירה בלי לטעון את המסך מחדש: הכתובת מתעדכנת עם pushState (לא מפעיל hashchange)
  const open = (id, btn) => {
    opener = btn || null;
    openId = id;
    history.pushState(null, "", `#agents/${id}`);
    paint();
    wrap.querySelector("#drawer-title")?.focus();
  };
  const close = () => {
    const id = openId;
    openId = "";
    history.pushState(null, "", "#agents");
    paint();
    (stage.querySelector(`[data-agent="${id}"]`) || opener)?.focus();
  };

  wrap.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-agent]");
    if (btn) {
      if (btn.dataset.agent === openId) close();
      else open(btn.dataset.agent, btn);
      return;
    }
    if (e.target.closest("[data-close]")) close();
  });
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openId) {
      e.preventDefault();
      close();
    }
  });

  // יציאה מהמסך (למשל "חזרה" בדפדפן) כשהפאנל פתוח בטלפון: הניווט חוזר להיות נגיש
  window.addEventListener(
    "hashchange",
    () => document.querySelectorAll(".adm-topbar, .adm-bottomnav, .adm-sidenav, .adm-head").forEach((el) => (el.inert = false)),
    { once: true },
  );

  paint();
  target.append(wrap);
}
