// בועות הסבר בארבעת השלבים (16.12.2026): טקסט קבוע, בלי AI. הבועה פתוחה עד "הבנתי", והדפדפן זוכר לכל מסך בנפרד.
// אחרי "הבנתי" נשאר כפתור "? הסבר", שפותח אותה שוב. הבועה בתוך הדף, ולא מכסה תוכן.
const STORAGE_KEY = "cartwise-tips";

const TIPS = {
  "screen-build": {
    title: "ברוכים הבאים! כך מתחילים",
    text: 'לחצו על ה-+ ליד כל מוצר שאתם רוצים לקנות. רוצים לקצר? לחצו על "סל אוטומטי". כשהסל מוכן, לחצו למטה על "הסל שלי", ואז על "השווה".',
    wide: 'לחצו על ה-+ ליד כל מוצר שאתם רוצים לקנות, והוא יופיע בסל שבצד. רוצים לקצר? לחצו על "סל אוטומטי". כשהסל מוכן, לחצו בסל על "השווה".',
  },
  "screen-subs": {
    title: "יש מוצרים שחסרים בחלק מהרשתות",
    text: 'מצאנו להם מוצרים דומים. מתאים לכם? לחצו "אשר". לא מתאים? לחצו "דחה". בסוף לחצו למטה על "המשך לתוצאות".',
  },
  "screen-results": {
    title: "כאן רואים איפה הכי זול",
    text: 'חפשו את הסימן ✓ עם המילה "הזול". "חלקי" אומר שחסרים ברשת מוצרים מהסל. בחרתם איפה לקנות? לחצו שם על "לרשימת הקניות". לא רואים את הכפתור? פתחו קודם "פירוט מחירים ופעולות".',
  },
  "screen-list": {
    title: "הרשימה שלכם לסופר",
    text: 'לקחתם מוצר מהמדף? לחצו עליו והוא יסומן. רוצים לשלוח את הרשימה למישהו? לחצו "שתף". בסוף לחצו למטה על "סיימתי לקנות".',
  },
};

// מסך -> { btn, box, title, ready, open }
const views = new Map();
// חבר קהילה (מחובר לחשבון): בלי בועות ובלי "? הסבר"
let member = false;

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function remember(screen) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...load(), [screen]: true }));
  } catch {
    // localStorage לא זמין (גלישה פרטית): הבועה נסגרת, ותופיע שוב בביקור הבא
  }
}

function make(tag, props) {
  return Object.assign(document.createElement(tag), props);
}

function paint(v) {
  v.box.hidden = member || !v.ready || !v.open;
  v.btn.hidden = member || !v.ready || v.open;
}

// ready: מסכים שהבועה שלהם מופיעה מיד. בשאר קוראים ל-setReady כשיש מה להסביר
export function setup(ready) {
  const seen = load();
  for (const [screen, tip] of Object.entries(TIPS)) {
    const subtitle = document.querySelector(`#${screen} .subtitle`);
    const row = make("div", { className: "tip-row" });
    const btn = make("button", { type: "button", className: "tip-open", textContent: "? הסבר" });
    btn.setAttribute("aria-label", "הסבר על המסך הזה");
    const box = make("section", { className: "tip" });
    const title = make("h2", { id: `tip-${screen}`, textContent: tip.title, tabIndex: -1 });
    box.setAttribute("aria-labelledby", title.id);
    const logo = make("img", { src: "assets/logo-icon.png", alt: "", width: 44, height: 44 });
    const close = make("button", { type: "button", className: "btn-primary tip-close", textContent: "הבנתי" });
    box.append(logo, title, make("p", { textContent: tip.text, className: tip.wide ? "tip-narrow" : "" }));
    // נוסח נפרד למסך הרחב, שבו הסל פתוח בצד (מיילסטון 36)
    if (tip.wide) box.append(make("p", { textContent: tip.wide, className: "tip-wide" }));
    box.append(close);
    subtitle.before(row);
    row.append(subtitle, btn);
    row.after(box);

    const view = { btn, box, title, ready: ready.includes(screen), open: seen[screen] !== true };
    views.set(screen, view);
    close.addEventListener("click", () => {
      view.open = false;
      remember(screen);
      paint(view);
      btn.focus({ preventScroll: true });
    });
    btn.addEventListener("click", () => {
      view.open = true;
      paint(view);
      title.focus({ preventScroll: true });
    });
    paint(view);
  }
}

export function setReady(screen, ready) {
  const view = views.get(screen);
  if (!view) return;
  view.ready = ready;
  paint(view);
}

// התחבר או התנתק: הבועות נעלמות או חוזרות, לפי מה שכבר נסגר ב"הבנתי"
export function setMember(value) {
  if (member === value) return;
  member = value;
  views.forEach(paint);
}
