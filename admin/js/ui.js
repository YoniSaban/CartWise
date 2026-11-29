// עזרים לבניית המסכים: יצירת אלמנטים בלי innerHTML (כל טקסט נכנס כ-textContent), ועיצוב מספרים ותאריכים.

// h("div", { class: "x", href: "#a" }, "טקסט", child) ← אלמנט
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// אייקון קו מה-sprite שב-index.html
export function icon(name, cls = "adm-icon adm-icon--sm") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

const TZ = "Asia/Jerusalem";

export function dayIL(d) {
  return new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
}

// "היום 10:02", "אתמול 09:15", או "27.11 09:15"
export function whenIL(d) {
  if (!d) return "עוד לא עודכן";
  const t = new Date(d);
  const time = t.toLocaleTimeString("he-IL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const today = dayIL(Date.now());
  const yesterday = dayIL(Date.now() - 86400000);
  if (dayIL(t) === today) return `היום ${time}`;
  if (dayIL(t) === yesterday) return `אתמול ${time}`;
  const date = t.toLocaleDateString("he-IL", { timeZone: TZ, day: "numeric", month: "numeric" });
  return `${date} ${time}`;
}

export function timeNow() {
  return new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

export function money(v) {
  return `₪${Number(v || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function moneyRound(v) {
  return `₪${Math.round(Number(v || 0)).toLocaleString("he-IL")}`;
}

export function num(v) {
  return Number(v || 0).toLocaleString("he-IL");
}

// תגית סטטוס: מילה וסימן, לא רק צבע
export function statusTag(kind, text) {
  return h("span", { class: `adm-tag adm-tag--${kind}` }, text);
}

// הודעת "אין חיבור לנתונים" במקום מסך ריק
export function errorBox(message = "אין חיבור לנתונים. נסה לרענן.") {
  return h("p", { class: "adm-error", role: "alert" }, message);
}

export function loadingBox() {
  return h("p", { class: "adm-muted", "aria-busy": "true" }, "טוען…");
}
