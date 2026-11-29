// מחבר את הדשבורד: כניסה, בדיקת מנהל ב-Supabase (admin_me), המבנה הקבוע והניווט.
import * as auth from "./auth.js?v=1";
import { rpc } from "./api.js?v=1";
import { SCREENS, startRouter } from "./router.js?v=1";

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

// ---------- המסכים (ריקים עד המיילסטון שלהם) ----------
let current = null;

function renderScreen(route, { focus = true } = {}) {
  const screen = SCREENS[route.screen];
  current = route;
  document.title = `${screen.nav} · סל חכם ניהול`;
  $("screen-title").textContent = screen.title;
  $("screen-sub").textContent = `${dateToday()} · נטען ב-${timeNow()}`;

  const body = $("screen-body");
  body.replaceChildren();
  const box = document.createElement("p");
  box.className = "cw-notice adm-empty";
  box.textContent = `המסך ייבנה במיילסטון ${screen.milestone}.`;
  body.append(box);

  // הפריט הפעיל בתפריט הצד, בסרגל התחתון וב"עוד"
  document.querySelectorAll("[data-screen]").forEach((el) => {
    if (el.dataset.screen === route.screen) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
  const more = $("btn-more");
  more.classList.toggle("is-active", more.dataset.screenGroup.split(" ").includes(route.screen));
  closeMore();

  auth.touch();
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

// ---------- התחלה ----------
async function start() {
  bind();
  const result = await auth.init();
  if (result.error) return showLogin(`הכניסה לא הצליחה: ${result.error}`);
  if (result.offline) return showLogin("אין חיבור לרשת. בדוק את החיבור ורענן את הדף.");
  if (result.expired) return showLogin("עברו 7 ימים מהשימוש האחרון, לכן נותקת. התחבר שוב.");

  const user = auth.getUser();
  if (!user) return showLogin();

  // הבדיקה האמיתית נעשית ב-Supabase: רק מייל שרשום ב-admins עובר
  try {
    await rpc("admin_me");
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
