// פעולות האישור, משותפות למסך הבית ולמסך האישורים: אשר, דחה (עם סיבה), איחוד בקשות,
// וההודעה הכהה בתחתית המסך עם "בטל" ל-10 שניות. כל פעולה עוברת דרך admin_decide / admin_merge / admin_undo.
import { rpc } from "./api.js?v=2";
import { h } from "./ui.js?v=1";
import { isViewer } from "./role.js?v=1";

// סוג הפריט בדשבורד ← הטבלה ב-Supabase
export const TABLE = {
  report: "price_reports",
  request: "product_requests",
  suggestion: "catalog_suggestions",
  match: "product_matches",
  recall: "product_recalls",
};

export const KIND_WORD = { report: "דיווח", request: "בקשה", suggestion: "הצעת קטלוג", match: "התאמה", recall: "ריקול" };

// סיבות דחייה קצרות. בדיווחים ובבקשות הסיבה מוצגת למשתמש באתר
const REASONS = {
  report: ["מחיר לא סביר", "כפול", "אחר"],
  request: ["כבר בקטלוג", "לא נמכר בסניפים שלנו", "כפול", "אחר"],
  other: ["לא מתאים", "כפול", "אחר"],
};

// בהתאמות: הסיבה שנשמרת ביומן בלחיצה על הכפתור "מוצר אחר"
const DIFFERENT = "מוצר אחר";
const UNSURE = "לא בטוח";
const SNOOZE_DAYS = 7;

const ERRORS = {
  already_handled: "הפריט כבר טופל. הרשימה רועננה.",
  match_active: "כבר יש התאמה פעילה למוצר הזה בסניף, ולכן אי אפשר לאשר עוד אחת.",
  bad_target: "אי אפשר לאחד לבקשה הזו: היא אוחדה, נדחתה או לא קיימת.",
  already_undone: "הפעולה כבר בוטלה.",
  too_old: "אפשר לבטל רק פעולות מ-7 הימים האחרונים.",
  changed_since: "הפריט השתנה מאז (למשל נוסף לקטלוג), ולכן אי אפשר לבטל.",
  not_found: "הפעולה לא נמצאה.",
  cannot_undo: "את הפעולה הזו אי אפשר לבטל.",
};

// שגיאות שאחריהן הרשימה כבר לא נכונה, ולכן מרעננים
const STALE = new Set(["already_handled", "bad_target", "already_undone", "changed_since", "not_found"]);

// שתי פעולות באותו רגע על פריטים קשורים (שני חלונות): deadlock (40P01) או התנגשות באינדקס ייחודי (23505).
// הנתונים נשארים תקינים, ולכן אומרים "כבר טופל" ומרעננים
const RACE = new Set(["40P01", "23505"]);

function errorKey(e) {
  return RACE.has(e?.code) ? "already_handled" : e?.message;
}

export function isStale(e) {
  return STALE.has(errorKey(e));
}

export function errorText(e) {
  if (e?.code === "42501") return "אין לך הרשאה לפעולה הזו.";
  return ERRORS[errorKey(e)] || "הפעולה לא הצליחה. בדוק את החיבור ונסה שוב.";
}

// בקשה למסך הנוכחי להיטען מחדש בשקט (app.js מאזין)
export function reloadScreen() {
  window.dispatchEvent(new CustomEvent("adm:reload"));
}

// התג הזהב ליד "אישורים" בתפריט
export function setPendingBadge(total) {
  document.querySelectorAll('[data-count="approvals"]').forEach((el) => {
    el.textContent = total > 99 ? "99+" : String(total);
    el.hidden = !total;
    el.setAttribute("aria-label", `${total} ממתינים`);
  });
}

// ---------- ההודעה בתחתית המסך ----------
let toastEl = null;
let toastTimer = null;

// התיבה נמצאת בעמוד תמיד (ריקה ושקופה כשאין הודעה), כדי שקורא מסך יקריא גם את ההודעה הראשונה
function toastBox() {
  if (toastEl) return toastEl;
  toastEl = h("div", { class: "adm-toast is-empty", role: "status", "aria-live": "polite" });
  document.body.append(toastEl);
  return toastEl;
}
toastBox();

export function hideToast() {
  clearTimeout(toastTimer);
  if (!toastEl) return;
  toastEl.classList.add("is-empty");
  toastEl.replaceChildren();
}

// אחרי 10 שניות ההודעה נעלמת, אבל לא כשהפוקוס עליה (למשל על "בטל"): אז רק אחרי שהוא יוצא ממנה
function scheduleHide(ms) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toastEl.contains(document.activeElement)) {
      toastEl.addEventListener("focusout", () => scheduleHide(3000), { once: true });
    } else {
      hideToast();
    }
  }, ms);
}

// message: המשפט. undoLogId או undo (פונקציה): אם יש, מוצג "בטל" ל-10 שניות
export function toast(message, { undoLogId = null, undo: onUndo = null, undoLabel = "בטל", error = false } = {}) {
  const box = toastBox();
  clearTimeout(toastTimer);
  const text = h("p", { class: "adm-toast__text" }, message);
  const close = h("button", { type: "button", class: "adm-toast__close", "aria-label": "סגור את ההודעה" }, "✕");
  close.addEventListener("click", hideToast);
  const parts = [text];
  if (undoLogId || onUndo) {
    const undo = h("button", { type: "button", class: "adm-toast__undo" }, undoLabel);
    undo.addEventListener("click", () => {
      if (undoLogId) return undoAction(undoLogId, undo);
      undo.disabled = true;
      onUndo();
    });
    parts.push(undo);
  }
  parts.push(close);
  box.classList.toggle("adm-toast--error", error);
  box.replaceChildren(...parts);
  box.classList.remove("is-empty");
  scheduleHide(10000);
}

export async function undoAction(logId, button) {
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  try {
    const res = await rpc("admin_undo", { p_log_id: logId });
    const skipped = res?.skipped_votes ? ` ${res.skipped_votes} קולות לא הוחזרו, כי למצביעים כבר אין מקום.` : "";
    toast(`בוטל. הפריט חזר למצב הקודם.${skipped}`);
    reloadScreen();
    return true;
  } catch (e) {
    toast(errorText(e), { error: true });
    if (isStale(e)) reloadScreen();
    if (button) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
    return false;
  }
}

// מחזיר לרשימה התאמה שבצד ("לא בטוח"). בלי id: את כולן
export async function returnMatches(id = null) {
  try {
    const res = await rpc("admin_match_snooze", { p_id: id, p_days: 0 });
    toast(id || res?.returned === 1 ? "ההתאמה חזרה לרשימה." : `${res?.returned ?? 0} התאמות חזרו לרשימה.`);
    reloadScreen();
    return true;
  } catch (e) {
    toast(errorText(e), { error: true });
    if (isStale(e)) reloadScreen();
    return false;
  }
}

// ---------- המשפט אחרי פעולה ----------
function shortDate(d) {
  return new Date(d).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" });
}

function successText(kind, status, res) {
  if (status === "snoozed") return `בצד. ההתאמה תחזור ב-${shortDate(res.snoozed_until)}, או קודם אם יגיע מידע חדש.`;
  if (status === "rejected") {
    return {
      report: "נדחה. הדיווח לא יוצג באתר.",
      request: "נדחתה. הבקשה לא תוצג באתר.",
      suggestion: "נדחה. המוצר לא ייכנס לקטלוג.",
      match: "נדחתה. ההתאמה לא תוצג באתר ולא תוצע שוב.",
      recall: "נדחה. הריקול לא יוצג באתר.",
    }[kind];
  }
  if (kind === "report") {
    const until = res?.decided_at ? shortDate(new Date(res.decided_at).getTime() + 3 * 86400000) : null;
    return until ? `אושר. הדיווח מוצג באתר עד ${until}.` : "אושר. הדיווח מוצג באתר 3 ימים.";
  }
  if (kind === "match") {
    const more = res?.siblings ? ` ${res.siblings} הצעות אחרות לאותו מוצר בסניף נדחו לבד.` : "";
    return `אושרה. המוצר יוצג באתר בסניף הזה.${more}`;
  }
  return {
    request: "אושרה. הבקשה פתוחה להצבעה באתר.",
    suggestion: "אושר. המוצר מחכה להוספה לקטלוג.",
    recall: "אושר. הריקול מוצג באתר.",
  }[kind];
}

// ---------- כפתורי ההחלטה ----------
// מחזיר אלמנט עם "✓ אשר", "דחה" (שפותח רשימת סיבות), ובבקשות גם "אחד" (כשיש targets).
// בהתאמות יש גם "מוצר אחר": דחייה בלחיצה אחת, בלי רשימת הסיבות. זוג שנדחה לא מוצע שוב.
// ו"לא בטוח": ההתאמה יורדת מהרשימה לשבוע בלי להידחות (admin_match_snooze, supabase/match-snooze.sql).
// onDone(result): אחרי הצלחה (למשל להעלים את הכרטיס). large: כפתורים גדולים (טלפון, כרטיס אישור).
export function decisionButtons({ kind, id, label = "", onDone, targets = null, defaultTarget = null, size = "sm" }) {
  if (isViewer()) return h("div", { hidden: true });
  const wrap = h("div", { class: "adm-decide" });
  const btnCls = size === "lg" ? "" : " cw-btn--sm";
  const approve = h("button", { type: "button", class: `cw-btn cw-btn--confirm${btnCls}` }, "✓ אשר");
  const reject = h("button", { type: "button", class: `cw-btn cw-btn--reject${btnCls}`, "aria-expanded": "false" }, "דחה");
  const different = kind === "match" ? h("button", { type: "button", class: `cw-btn cw-btn--secondary${btnCls}` }, DIFFERENT) : null;
  const unsure = kind === "match" ? h("button", { type: "button", class: `cw-btn cw-btn--secondary${btnCls}` }, UNSURE) : null;
  const row = h("div", { class: `adm-decide__row${kind === "match" ? " adm-decide__row--four" : ""}` }, approve, different, unsure, reject);
  if (label) {
    approve.setAttribute("aria-label", `אשר: ${label}`);
    reject.setAttribute("aria-label", `דחה: ${label}`);
    different?.setAttribute("aria-label", `${DIFFERENT}: ${label}`);
    unsure?.setAttribute("aria-label", `${UNSURE}: ${label}`);
  }

  let merge = null;
  if (targets) {
    merge = h("button", { type: "button", class: `cw-btn cw-btn--secondary${btnCls}`, "aria-expanded": "false" }, "אחד");
    if (label) merge.setAttribute("aria-label", `אחד עם בקשה אחרת: ${label}`);
    row.append(merge);
  }
  wrap.append(row);

  const panel = h("div", { class: "adm-reasons", hidden: true });
  wrap.append(panel);
  const allButtons = () => wrap.querySelectorAll("button, select, input");

  const busy = (on) => {
    allButtons().forEach((b) => {
      b.disabled = on;
    });
    wrap.setAttribute("aria-busy", on ? "true" : "false");
  };

  const closePanel = () => {
    panel.hidden = true;
    panel.replaceChildren();
    reject.setAttribute("aria-expanded", "false");
    merge?.setAttribute("aria-expanded", "false");
  };

  async function run(fn, status) {
    busy(true);
    try {
      const res = await fn();
      closePanel();
      const message = status === "merged" ? `אוחדה. ${res?.moved ?? 0} קולות עברו לבקשה השנייה.` : successText(kind, status, res);
      toast(message, status === "snoozed" ? { undo: () => returnMatches(id) } : { undoLogId: res?.log_id });
      onDone?.(res, status);
    } catch (e) {
      busy(false);
      toast(errorText(e), { error: true });
      if (isStale(e)) reloadScreen();
    }
  }

  const decide = (status, reason = null) =>
    run(() => rpc("admin_decide", { p_table: TABLE[kind], p_id: id, p_status: status, p_reason: reason }), status);

  approve.addEventListener("click", () => decide("approved"));
  different?.addEventListener("click", () => decide("rejected", DIFFERENT));
  unsure?.addEventListener("click", () => run(() => rpc("admin_match_snooze", { p_id: id, p_days: SNOOZE_DAYS }), "snoozed"));

  // דחייה: רשימת סיבות. "אחר" פותח שדה טקסט קצר (לא חובה)
  reject.addEventListener("click", () => {
    if (!panel.hidden && reject.getAttribute("aria-expanded") === "true") return closePanel();
    closePanel();
    reject.setAttribute("aria-expanded", "true");
    const reasons = REASONS[kind] || REASONS.other;
    const other = h("input", { type: "text", class: "adm-reasons__input", maxlength: 200, placeholder: "פרט בקצרה (לא חובה)", "aria-label": "סיבת הדחייה" });
    const otherBox = h(
      "div",
      { class: "adm-reasons__other", hidden: true },
      other,
      h("button", { type: "button", class: "cw-btn cw-btn--reject cw-btn--sm", "data-confirm": "" }, "דחה"),
    );
    otherBox.querySelector("[data-confirm]").addEventListener("click", () => decide("rejected", other.value.trim() || "אחר"));
    other.addEventListener("keydown", (e) => {
      if (e.key === "Enter") decide("rejected", other.value.trim() || "אחר");
    });
    const chips = reasons.map((r) => {
      const b = h("button", { type: "button", class: "adm-reasons__chip" }, r);
      b.addEventListener("click", () => {
        if (r === "אחר") {
          otherBox.hidden = false;
          other.focus();
        } else {
          decide("rejected", r);
        }
      });
      return b;
    });
    const cancel = h("button", { type: "button", class: "cw-link adm-reasons__cancel" }, "ביטול");
    cancel.addEventListener("click", () => {
      closePanel();
      reject.focus();
    });
    panel.replaceChildren(h("p", { class: "adm-reasons__title" }, "למה לדחות?"), h("div", { class: "adm-reasons__chips" }, chips), otherBox, cancel);
    panel.hidden = false;
    chips[0]?.focus();
  });

  // איחוד: בחירת הבקשה שאליה מאחדים. ברירת המחדל: הכפול שהסוכן מצא
  merge?.addEventListener("click", () => {
    if (!panel.hidden && merge.getAttribute("aria-expanded") === "true") return closePanel();
    closePanel();
    merge.setAttribute("aria-expanded", "true");
    const options = targets.filter((t) => t.id !== id);
    if (!options.length) {
      panel.replaceChildren(h("p", { class: "adm-reasons__title" }, "אין בקשה אחרת פתוחה לאחד אליה."));
      panel.hidden = false;
      return;
    }
    const select = h(
      "select",
      { class: "adm-reasons__select", "aria-label": "לאחד לתוך הבקשה" },
      options.map((t) =>
        h(
          "option",
          { value: t.id, selected: t.id === defaultTarget ? true : null },
          `${t.name} (${t.votes} קולות${t.status === "approved" ? ", מאושרת" : ", ממתינה"})`,
        ),
      ),
    );
    const go = h("button", { type: "button", class: "cw-btn cw-btn--primary cw-btn--sm" }, "אחד");
    go.addEventListener("click", () =>
      run(() => rpc("admin_merge", { p_request_id: id, p_into_id: Number(select.value) }), "merged"),
    );
    const cancel = h("button", { type: "button", class: "cw-link adm-reasons__cancel" }, "ביטול");
    cancel.addEventListener("click", () => {
      closePanel();
      merge.focus();
    });
    panel.replaceChildren(
      h("p", { class: "adm-reasons__title" }, "לאחד לתוך הבקשה (הקולות יעברו אליה):"),
      h("div", { class: "adm-reasons__other" }, select, go),
      cancel,
    );
    panel.hidden = false;
    select.focus();
  });

  return wrap;
}
