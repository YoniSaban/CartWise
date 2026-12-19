// מחבר את הדשבורד: כניסה, בדיקת מנהל ב-Supabase (admin_me), המבנה הקבוע והניווט.
import * as auth from "./auth.js?v=1";
import { rpc } from "./api.js?v=2";
import { SCREENS, startRouter } from "./router.js?v=49";
import { setViewer } from "./role.js?v=1";
import { hideToast } from "./actions.js?v=6";
import { errorBox, loadingBox } from "./ui.js?v=1";

const $ = (id) => document.getElementById(id);
const VIEWS = ["view-loading", "view-login", "view-denied", "view-app"];

function show(view) {
  VIEWS.forEach((v) => {
    $(v).hidden = v !== view;
  });
}

function showLogin(message = "") {
  $("login-error").textContent = message;
  $("login-error").hidden = !message;
  show("view-login");
}

function timeNow() {
  return new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

function dateToday() {
  return new Date().toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" });
}

// ---------- המסכים ----------
let current = null;
let renderId = 0;

// quiet: טעינה מחדש בלי "טוען…" (אחרי אישור או ביטול), התוכן הישן נשאר עד שהחדש מוכן
function renderScreen(route, { focus = true, quiet = false } = {}) {
  const screen = SCREENS[route.screen];
  current = route;
  const id = ++renderId;
  document.title = `${screen.nav} · סל חכם ניהול`;
  $("screen-title").textContent = screen.title;
  const setSub = (text) => {
    if (id === renderId) $("screen-sub").textContent = text;
  };
  setSub(`${dateToday()} · נטען ב-${timeNow()}`);

  const body = $("screen-body");
  if (screen.load) {
    if (!quiet) body.replaceChildren(loadingBox());
    body.setAttribute("aria-busy", "true");
    // מסך שעבר ממנו בזמן הטעינה לא מצייר מעל המסך החדש
    const target = document.createElement("div");
    screen
      .load()
      .then((m) => m.render(target, { setSub, sub: route.sub }))
      .then(() => {
        if (id !== renderId) return;
        body.replaceChildren(...target.childNodes);
        // טעינה בשקט החליפה את הכפתור שהיה בפוקוס: הפוקוס עובר לכותרת, כדי שמשתמש מקלדת לא יאבד את המקום
        if (quiet && (!document.activeElement || document.activeElement === document.body)) {
          $("screen-title").focus({ preventScroll: true });
        }
      })
      .catch((e) => {
        if (id !== renderId) return;
        if (e?.code === "42501") body.replaceChildren(errorBox("אין לך הרשאה לנתונים האלה."));
        else body.replaceChildren(errorBox());
      })
      .finally(() => {
        if (id === renderId) body.removeAttribute("aria-busy");
      });
  } else {
    const box = document.createElement("p");
    box.className = "cw-notice adm-empty";
    box.textContent = `המסך ייבנה במיילסטון ${screen.milestone}.`;
    body.replaceChildren(box);
  }

  // הפריט הפעיל בתפריט הצד, בסרגל התחתון וב"עוד"
  document.querySelectorAll("[data-screen]").forEach((el) => {
    if (el.dataset.screen === route.screen) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  const more = $("btn-more");
  more.classList.toggle("is-active", more.dataset.screenGroup.split(" ").includes(route.screen));
  closeMore();

  auth.touch();
  if (quiet) return;
  if (focus) $("screen-title").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// ---------- "עוד" בטלפון ----------
function closeMore() {
  $("more-menu").hidden = true;
  $("btn-more").setAttribute("aria-expanded", "false");
}

function toggleMore() {
  const open = $("more-menu").hidden;
  $("more-menu").hidden = !open;
  $("btn-more").setAttribute("aria-expanded", String(open));
  if (open) $("more-menu").querySelector("a, button")?.focus();
}

// ---------- אירועים ----------
async function logout() {
  await auth.signOut();
  showLogin();
}

function bind() {
  $("btn-login").addEventListener("click", () => auth.signIn());
  $("btn-denied-logout").addEventListener("click", logout);
  document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", logout));
  document.querySelectorAll("[data-refresh]").forEach((b) =>
    b.addEventListener("click", () => current && renderScreen(current, { focus: false })),
  );
  $("btn-more").addEventListener("click", toggleMore);
  // אחרי אישור, דחייה או ביטול: המסך נטען מחדש בשקט, וההודעה בתחתית נשארת
  window.addEventListener("adm:reload", () => current && renderScreen(current, { focus: false, quiet: true }));
  // מעבר למסך אחר בניווט מסתיר את ההודעה הקודמת
  window.addEventListener("hashchange", hideToast);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("more-menu").hidden) {
      closeMore();
      $("btn-more").focus();
    }
  });
  document.addEventListener("click", (e) => {
    if (!$("more-menu").hidden && !e.target.closest("#more-menu, #btn-more")) closeMore();
  });
}

// צופה: כפתורי הפעולה מוסתרים, ופס קבוע אומר עד מתי הגישה פתוחה
function showRole(me) {
  const viewer = me?.role === "viewer";
  setViewer(viewer);
  const until = viewer && me.expires_at ? new Date(me.expires_at).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" }) : "";
  $("viewer-banner").textContent = viewer ? `מצב צפייה: אפשר לראות את כל המסכים, בלי לשנות.${until ? ` הגישה פתוחה עד ${until}.` : ""}` : "";
  $("viewer-banner").hidden = !viewer;
}

// ---------- התחלה ----------
async function start() {
  bind();
  const result = await auth.init();
  if (result.error) return showLogin(`הכניסה לא הצליחה: ${result.error}`);
  if (result.offline) return showLogin("אין חיבור לרשת. בדוק את החיבור ורענן את הדף.");
  if (result.expired) return showLogin("עברו 7 ימים מהשימוש האחרון, לכן נותקת. התחבר שוב.");

  const user = auth.getUser();
  if (!user) return showLogin();

  // הבדיקה האמיתית נעשית ב-Supabase: רק מנהל (admins) או צופה בתוקף (dashboard_viewers) עובר
  try {
    showRole(await rpc("admin_me"));
  } catch (e) {
    if (e.code === "42501" || e.status === 403) {
      $("denied-email").textContent = user.email;
      return show("view-denied");
    }
    if (e.status === 401) {
      await auth.signOut();
      return showLogin("החיבור פג. התחבר שוב.");
    }
    return showLogin("לא הצלחנו לבדוק את ההרשאה. נסה שוב בעוד רגע.");
  }

  document.querySelectorAll("[data-username]").forEach((el) => {
    el.textContent = user.firstName;
  });
  show("view-app");
  let first = true;
  startRouter((route) => {
    renderScreen(route, { focus: !first });
    first = false;
  });
}

// הדשבורד לא נטען בתוך מסגרת של אתר אחר (גם ב-GitHub Pages, שאין בו את הכותרות של vercel.json)
if (window.top !== window.self) {
  document.body.replaceChildren();
} else {
  start();
}
