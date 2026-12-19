// "מבצעים: בדיקה ידנית" (מיילסטון 26): כפתור ותגית סטטוס, במסך המחירים ובפאנל של סוכן המבצעים בחדר הבקרה.
// הכפתור רושם בקשה (admin_promo_check). n8n (בשרת בענן) אוסף אותה כל 5 דקות, בין 06:00 ל-21:00,
// ומריץ את המבצעים של כל הסניפים בלי לעדכן מחירים. הסטטוס מ-admin_promo_status(), ומתרענן כל 30 שניות כל עוד הבקשה פתוחה.
import { rpc } from "./api.js?v=2";
import { loadCatalog } from "./catalog.js?v=7";
import { h, whenIL } from "./ui.js?v=1";
import { toast } from "./actions.js?v=6";
import { isViewer } from "./role.js?v=1";

const POLL_MS = 30000;
const OPEN = new Set(["sent", "running"]);

// 06:00 עד 20:55 שעון ישראל: הבדיקה האחרונה של n8n היא ב-20:55
function inHours() {
  const [hh, mm] = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  const m = (hh % 24) * 60 + mm;
  return m >= 6 * 60 && m < 20 * 60 + 55;
}

const STATE = {
  sent: { kind: "muted", text: "נשלחה" },
  running: { kind: "info", text: "● רצה" },
  done: { kind: "ok", text: "✓ הסתיימה" },
  failed: { kind: "error", text: "✕ נכשלה" },
  cancelled: { kind: "warning", text: "בוטלה" },
};

function detailText(r, cat) {
  const d = r.detail || {};
  const names = (ids) => cat.sortIds(ids || []).map((id) => cat.chainLabel(id)).join(", ");
  const parts = [];
  if (r.status === "done") parts.push(`${Number(d.promos || 0).toLocaleString("he-IL")} מבצעים נשמרו ב-${(d.ok || []).length} סניפים`);
  else if (r.result) parts.push(r.result);
  if ((d.failed || []).length) parts.push(`נכשלו: ${names(d.failed)}`);
  if ((d.missing || []).length && r.status !== "cancelled") parts.push(`לא סיימו: ${names(d.missing)}`);
  return parts.join(" · ");
}

function statusLine(r, cat) {
  if (!r) return h("span", { class: "adm-muted" }, "עוד לא נשלחה בקשה");
  const st = STATE[r.status] || STATE.sent;
  let note = "";
  if (r.status === "sent") note = `נשלחה ${whenIL(r.created_at)}. n8n יאסוף אותה תוך 5 דקות (06:00 עד 21:00)`;
  else if (r.status === "running") note = `n8n התחיל ${whenIL(r.picked_at)}. בודק את כל הסניפים`;
  else note = `${whenIL(r.finished_at || r.created_at)} · ${detailText(r, cat)}`;
  return h("span", { class: "adm-promo__status" }, h("span", { class: `adm-tag adm-tag--${st.kind}` }, st.text), h("span", { class: "adm-muted" }, note));
}

// מחזיר אלמנט עם הכפתור והסטטוס. מתעדכן לבד, ומפסיק כשהאלמנט יוצא מהמסך.
export function promoCheck() {
  const btn = h("button", { type: "button", class: "cw-btn cw-btn--primary" }, "מבצעים: בדיקה ידנית");
  btn.hidden = isViewer();
  const status = h("p", { class: "adm-promo__line", role: "status", "aria-live": "polite" }, h("span", { class: "adm-muted" }, "טוען…"));
  const box = h("div", { class: "adm-promo" }, btn, status);
  let timer = null;
  let cat = null;

  const show = (data) => {
    const r = data?.request || null;
    status.replaceChildren(statusLine(r, cat));
    const open = !!r && OPEN.has(r.status);
    btn.disabled = open;
    btn.title = open ? "יש כבר בקשה פתוחה" : "";
    clearTimeout(timer);
    if (open) timer = setTimeout(refresh, POLL_MS);
  };

  async function refresh() {
    if (timer && !box.isConnected) return;
    try {
      cat = cat || (await loadCatalog());
      show(await rpc("admin_promo_status"));
    } catch {
      status.replaceChildren(h("span", { class: "adm-error" }, "לא הצלחנו לטעון את הסטטוס של הבקשה. ננסה שוב בעוד חצי דקה."));
      btn.disabled = false;
      clearTimeout(timer);
      timer = setTimeout(refresh, POLL_MS);
    }
  }

  btn.addEventListener("click", async () => {
    // n8n אוסף בקשות רק בין 06:00 ל-21:00. מחוץ לשעות הבקשה הייתה מתבטלת אחרי שעתיים
    if (!inHours()) {
      toast("n8n עובד רק בין 06:00 ל-21:00. שלח את הבקשה בשעות האלה.", { error: true });
      return;
    }
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    try {
      show(await rpc("admin_promo_check"));
      toast("הבקשה נשלחה. n8n יריץ את המבצעים תוך 5 דקות.");
    } catch (e) {
      toast(e?.message === "already_open" ? "יש כבר בקשה פתוחה. מחכים שתסתיים." : "הבקשה לא נשלחה. בדוק את החיבור ונסה שוב.", { error: true });
      refresh();
    }
    btn.removeAttribute("aria-busy");
  });

  refresh();
  return box;
}
