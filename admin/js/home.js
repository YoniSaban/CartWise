// מסך הבית: פס התראות, כרטיסי מצב, "מחכה לך היום" ודוח הבוקר.
// הנתונים מ-admin_home(). אישור ודחייה ב"מחכה לך היום" דרך actions.js (מיילסטון 23).
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=6";
import { decisionButtons, setPendingBadge, reloadScreen } from "./actions.js?v=5";
import { h, icon, whenIL, money, moneyRound, num, timeNow, dayIL } from "./ui.js?v=1";
import { agentViews } from "./control-room.js?v=18";

const ADVICE = { approve: "לאשר", reject: "לדחות", check: "לבדוק", merge: "לאחד", same: "אותו מוצר", unsure: "לא בטוח", different: "מוצר אחר" };
const KIND = {
  recall: { text: "ריקול", cls: "error" },
  report: { text: "דיווח", cls: "info" },
  request: { text: "בקשה", cls: "info" },
  match: { text: "התאמה", cls: "warning" },
  suggestion: { text: "קטלוג", cls: "warning" },
};

// ---------- פס התראות ----------
function buildAlerts(cat, d, agents) {
  const list = [];
  const byId = new Map(d.branches.map((b) => [b.chain_id, b]));
  for (const id of cat.sortIds([...byId.keys()])) {
    const b = byId.get(id);
    if (b.status === "failed") {
      list.push({ type: "error", label: "עדכון נכשל:", text: `${cat.chainLabel(b.chain_id)}${b.error ? `. ${b.error}` : ""}`, href: "#prices", link: "למחירים וסניפים" });
    } else if (b.status === "late") {
      const last = b.last_loaded ? `עדכון אחרון ${whenIL(b.last_loaded)}` : "עוד לא עודכן";
      list.push({ type: "warning", label: "לא עודכן היום:", text: `${cat.chainLabel(b.chain_id)}. ${last}`, href: "#prices", link: "למחירים וסניפים" });
    }
  }
  for (const a of d.auto_baskets) {
    if (a.items < d.auto_basket_min) {
      list.push({ type: "error", label: "סל אוטומטי קטן:", text: `${a.city}: ${a.items} מוצרים (המינימום ${d.auto_basket_min})`, href: "#baskets", link: "לסלים האוטומטיים" });
    }
  }
  if (d.quality_high > 0) {
    list.push({ type: "error", label: "ממצא חמור של סבתא:", text: `${d.quality_high} פתוחים`, href: "#agents", link: "לחדר הבקרה" });
  }
  if (d.ux_high > 0) {
    list.push({ type: "error", label: "ממצא חמור של גרשון:", text: `${d.ux_high} פתוחים`, href: "#agents/ux", link: "לחדר הבקרה" });
  }
  if (d.review_high > 0) {
    list.push({ type: "error", label: "סוקר הקוד:", text: `${d.review_high} ממצאים חמורים פתוחים`, href: "#agents", link: "לחדר הבקרה" });
  }
  // סוכן שנכשל, מחדר הבקרה (מיילסטון 25). אם admin_agents לא ענה, הבית ממשיך בלי השורה הזו
  if (agents) {
    for (const v of agentViews(agents, cat)) {
      if (v.state !== "failed") continue;
      list.push({ type: "error", label: "סוכן נכשל:", text: `${v.agent.name}${v.message ? `. ${v.message}` : ""}`, href: `#agents/${v.agent.id}`, link: "לחדר הבקרה" });
    }
  }
  if (d.pending.recalls > 0) {
    list.push({ type: "warning", label: "ריקול חדש:", text: `${d.pending.recalls} ממתינים לאישור`, href: "#approvals/recalls", link: "לאישורים" });
  }
  if (!list.length) return null;
  return h(
    "div",
    { class: "adm-alerts", role: "alert" },
    list.map((a) =>
      h(
        "div",
        { class: `adm-alert adm-alert--${a.type}` },
        h("span", { class: "adm-alert__icon", "aria-hidden": "true" }, "⚠"),
        h("p", { class: "adm-alert__text" }, h("b", {}, a.label), " ", a.text),
        h("a", { class: "adm-alert__link", href: a.href }, a.link),
      ),
    ),
  );
}

// ---------- כרטיסי מצב ----------
function statCard({ href, iconName, title, value, note, variant }) {
  return h(
    "a",
    { class: `adm-stat${variant ? ` adm-stat--${variant}` : ""}`, href },
    h("span", { class: "adm-stat__title" }, icon(iconName), title),
    h("span", { class: "adm-stat__value" }, value),
    h("span", { class: "adm-stat__note" }, note),
  );
}

function buildCards(cat, d) {
  const total = cat.chains.length;
  const updated = d.branches.filter((b) => b.status === "updated").length;
  const failed = d.branches.filter((b) => b.status === "failed").length;
  const late = d.branches.filter((b) => b.status === "late").length;
  const waiting = d.branches.filter((b) => b.status === "waiting").length;
  const branchNote = [failed && `${failed} נכשלו`, late && `${late} באיחור`, waiting && `${waiting} ממתינים`].filter(Boolean).join(" · ") || "כל הסניפים עודכנו";

  const small = d.auto_baskets.some((a) => a.items < d.auto_basket_min);
  const basketValue = d.auto_baskets.map((a) => a.items).join(" · ") || "0";
  const basketNote = d.auto_baskets.map((a) => `${a.city} ${a.items}`).join(" · ") + ` (מינימום ${d.auto_basket_min})`;

  const p = d.pending;
  const parts = [
    p.recalls && `ריקולים ${p.recalls}`,
    p.reports && `דיווחים ${p.reports}`,
    p.requests && `בקשות ${p.requests}`,
    p.matches && `התאמות ${p.matches}`,
    p.suggestions && `קטלוג ${p.suggestions}`,
  ].filter(Boolean);

  const s = d.savings;
  const mb = d.members || { total: 0, new_week: 0, active_week: 0 };
  return h(
    "div",
    { class: "adm-stats" },
    statCard({ href: "#approvals", iconName: "basket", title: "מוצרים בקטלוג", value: num(cat.productCount), note: "באתר עכשיו" }),
    statCard({ href: "#prices", iconName: "store", title: "סניפים", value: `${updated}/${total}`, note: `עודכנו היום. ${branchNote}`, variant: failed || late ? "problem" : null }),
    statCard({ href: "#baskets", iconName: "basket", title: "סלים אוטומטיים", value: basketValue, note: basketNote, variant: small ? "problem" : null }),
    statCard({ href: "#approvals", iconName: "check", title: "ממתינים לאישור", value: num(p.total), note: parts.join(" · ") || "הכול מטופל" }),
    statCard({
      href: "#usage",
      iconName: "coin",
      title: "חיסכון כולל",
      value: Number(s.total) > 0 ? moneyRound(s.total) : "—",
      note: Number(s.total) > 0 ? `7 ימים אחרונים: ${moneyRound(s.week)}` : "עוד אין חיסכון רשום",
      variant: "savings",
    }),
    statCard({
      href: "#usage",
      iconName: "users",
      title: "חברי קהילה",
      value: num(mb.total),
      note: `התחברו השבוע: ${num(mb.active_week)} · חדשים: ${num(mb.new_week)}`,
    }),
  );
}

// ---------- מחכה לך היום ----------
function queueItem(cat, q) {
  const kind = KIND[q.kind];
  let name = q.name || "";
  let detail = q.detail || "";
  if (q.kind === "report") {
    const p = cat.product(q.chain_id, q.barcode);
    name = p ? p.name : q.barcode;
    detail = `${cat.chainLabel(q.chain_id)} · מדווח ${money(q.price)} מול ${money(q.official_price)}`;
  } else if (q.kind === "request") {
    detail = `${q.votes} קולות`;
  } else if (q.kind === "match") {
    detail = `${cat.chainLabel(q.chain_id)} · נמצא: ${q.detail || ""}`;
  } else if (q.kind === "suggestion") {
    name = `${q.name}${q.size ? ` ${q.size}` : ""}`;
    detail = `${q.source === "request" ? "מבקשה" : "פופולרי"} · ב-${q.branches ?? 0} סניפים`;
  } else if (q.kind === "recall") {
    detail = q.source ? `${q.source}: ${q.detail}` : q.detail;
  }
  const advice = q.advice ? `המלצה: ${ADVICE[q.advice] || q.advice}` : "";
  return h(
    "li",
    { class: "adm-queue__item" },
    h("span", { class: `adm-tag adm-tag--${kind.cls}` }, kind.text),
    h(
      "div",
      { class: "adm-queue__body" },
      h("p", { class: "adm-queue__name" }, name),
      h("p", { class: "adm-queue__detail" }, [detail, advice, q.reason].filter(Boolean).join(" · ")),
    ),
    // אחרי פעולה המסך נטען מחדש בשקט, כדי שהרשימה תתמלא שוב עד 8 והמספרים יתעדכנו
    decisionButtons({ kind: q.kind, id: q.id, label: name, onDone: reloadScreen }),
  );
}

function buildQueue(cat, d) {
  const items = d.queue || [];
  return h(
    "section",
    { class: "adm-panel adm-block", "aria-labelledby": "sec-queue" },
    h(
      "div",
      { class: "adm-block__head" },
      h("h2", { id: "sec-queue", class: "adm-section__title" }, "מחכה לך היום", d.pending.total ? h("span", { class: "adm-count adm-count--inline" }, num(d.pending.total)) : null),
      h("a", { class: "cw-link", href: "#approvals" }, "הצג הכול"),
    ),
    items.length
      ? h("ul", { class: "adm-queue" }, items.map((q) => queueItem(cat, q)))
      : h("p", { class: "cw-notice" }, "אין משהו שמחכה לך. הכול מטופל."),
  );
}

// ---------- דוח הבוקר ----------
const today = () => dayIL(Date.now());

function agentLines(d) {
  const a = d.agents;
  const notYet = { state: "none", text: "עוד לא רץ היום" };
  const lines = [];

  const cm = a.community;
  const waitingCommunity = d.pending.reports + d.pending.requests;
  lines.push({
    name: "מנהל קהילה",
    ...(cm.reports + cm.requests > 0
      ? { state: "ok", text: `בדק ${cm.reports} דיווחים ו-${cm.requests} בקשות` }
      : waitingCommunity > 0
        ? { state: "none", text: "לא נבדקו דיווחים היום" }
        : { state: "ok", text: "אין דיווחים ובקשות חדשים" }),
  });

  const pr = a.promos;
  lines.push({
    name: "מבצעים",
    ...(!pr || !pr.runs ? notYet : pr.failed ? { state: "fail", text: `נכשל ב-${pr.failed} סניפים. ${pr.promos} מבצעים בשאר` } : { state: "ok", text: `${num(pr.promos)} מבצעים ב-${pr.runs} סניפים (${pr.new_promos} חדשים)` }),
  });

  const pm = a.product_match;
  lines.push({ name: "Mr. OCD", ...(!pm ? notYet : pm.summary?.failed ? { state: "fail", text: "נכשל היום" } : { state: "ok", text: pm.gemini_ok === false ? "רץ היום, בלי Gemini" : "רץ היום" }) });

  const ct = a.catalog;
  lines.push({ name: "קטלוג ותמונות", ...(!ct ? notYet : ct.ok === false ? { state: "fail", text: "נכשל היום" } : { state: "ok", text: `הציע ${ct.summary?.suggested ?? 0} מוצרים` }) });

  const q = a.quality;
  lines.push({ name: "סבתא, נגישות", ...(!q ? { state: "none", text: "עוד לא רצה" } : { state: d.quality_high ? "fail" : "ok", text: `בדיקה אחרונה ${whenIL(q.run_at)} · ${q.findings} ממצאים` }) });

  const rc = a.recall;
  lines.push({ name: "ריקולים", ...(!rc ? notYet : rc.google_ok === false ? { state: "fail", text: "החיפוש נכשל היום" } : { state: "ok", text: `רץ היום${d.pending.recalls ? ` · ${d.pending.recalls} ממתינים` : ""}` }) });

  const rv = a.review;
  lines.push({ name: "סוקר קוד", ...(!rv ? { state: "none", text: "עוד לא רץ" } : { state: rv.blocked || d.review_high ? "fail" : "ok", text: `סקירה אחרונה ${whenIL(rv.run_at)} · ${rv.findings} ממצאים` }) });

  const ex = a.expansion;
  lines.push({ name: "התרחבות", ...(!ex ? { state: "none", text: "עוד לא רץ (פעם בחודש)" } : { state: "ok", text: ex.run_day === today() ? "רץ היום" : `ריצה אחרונה ${new Date(ex.run_day).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" })} (פעם בחודש)` }) });

  return lines;
}

const STATE_WORD = { ok: "תקין", fail: "בעיה", none: "לא רץ" };

function buildReport(d) {
  return h(
    "section",
    { class: "adm-panel adm-block", "aria-labelledby": "sec-report" },
    h("div", { class: "adm-block__head" }, h("h2", { id: "sec-report", class: "adm-section__title" }, "דוח הבוקר, 06:30"), h("a", { class: "cw-link", href: "#agents" }, "לחדר הבקרה")),
    h(
      "ul",
      { class: "adm-report" },
      agentLines(d).map((l) =>
        h(
          "li",
          { class: "adm-report__item" },
          h("span", { class: `adm-dot adm-dot--${l.state}`, "aria-hidden": "true" }),
          h("span", { class: "adm-sr" }, `${STATE_WORD[l.state]}: `),
          h("b", {}, l.name),
          h("span", { class: "adm-report__text" }, l.text),
        ),
      ),
    ),
  );
}

export async function render(body, { setSub }) {
  const cat = await loadCatalog();
  const [d, agents] = await Promise.all([
    rpc("admin_home", { p_chains: cat.chainIds }),
    rpc("admin_agents").catch(() => null),
  ]);
  setSub(`${new Date().toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" })} · נטען ב-${timeNow()}`);
  body.replaceChildren(
    ...[buildAlerts(cat, d, agents), buildCards(cat, d), h("div", { class: "adm-columns" }, buildQueue(cat, d), buildReport(d))].filter(Boolean),
  );
  setPendingBadge(d.pending.total);
  return { pending: d.pending.total };
}
