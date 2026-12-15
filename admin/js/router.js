// מעבר בין מסכים לפי #. מסך שנבנה טוען את הקובץ שלו (load), והשאר ריקים עד המיילסטון שלהם. כל מסך עם כתובת משלו (#home, #prices, #approvals/community וכו'),
// כך שהקישור בדוח הבוקר וכפתור "חזרה" של הדפדפן עובדים.

export const SCREENS = {
  home: { title: "מה קורה היום", nav: "בית", milestone: 22, load: () => import("./home.js?v=20") },
  prices: { title: "מחירים וסניפים", nav: "מחירים וסניפים", milestone: 22, load: () => import("./prices.js?v=12") },
  approvals: { title: "אישורים", nav: "אישורים", milestone: 23, load: () => import("./approvals.js?v=30") },
  baskets: { title: "סלים אוטומטיים", nav: "סלים אוטומטיים", milestone: 24, load: () => import("./baskets.js?v=5") },
  agents: { title: "חדר בקרה", nav: "חדר בקרה", milestone: 25, load: () => import("./control-room.js?v=16") },
  usage: { title: "משתמשים וחיסכון", nav: "משתמשים וחיסכון", milestone: 24, load: () => import("./usage.js?v=5") },
  settings: { title: "הגדרות", nav: "הגדרות", milestone: 26, load: () => import("./settings.js?v=10") },
};

export const DEFAULT_SCREEN = "home";

// "#approvals/community" ← { screen: "approvals", sub: "community" }. כתובת לא מוכרת ← המסך הראשי
export function parseHash(hash = location.hash) {
  const [screen, ...rest] = hash.replace(/^#\/?/, "").split("/");
  if (!Object.hasOwn(SCREENS, screen)) return { screen: DEFAULT_SCREEN, sub: "", known: false };
  return { screen, sub: rest.join("/"), known: true };
}

// onRoute נקרא בכל שינוי כתובת, ופעם אחת בהתחלה
export function startRouter(onRoute) {
  const handle = () => {
    const route = parseHash();
    if (!route.known) {
      // מחליף את הכתובת בלי להוסיף שלב להיסטוריה
      history.replaceState(null, "", `#${route.screen}`);
    }
    onRoute(route);
  };
  window.addEventListener("hashchange", handle);
  handle();
}
