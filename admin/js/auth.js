// כניסה עם Google דרך Supabase Auth, בלי ספרייה, כמו ב-js/auth.js של האתר.
// הטוקן נשמר ב-localStorage תחת מפתח נפרד מזה של האתר. זה הטוקן של המנהל עצמו, לא סוד.
// יציאה אוטומטית: אחרי 7 ימים בלי שימוש בדשבורד, הטוקן נמחק וחוזרים למסך הכניסה.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js?v=1";

const SESSION_KEY = "cartwise-admin-session";
const LAST_USED_KEY = "cartwise-admin-last-used";
// המסך שהמנהל ביקש לפני הכניסה (למשל קישור מדוח הבוקר), כדי לחזור אליו אחרי Google
const RETURN_KEY = "cartwise-admin-return";
const IDLE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
// מחדשים את הטוקן כשנשארו פחות מ-5 דקות
const REFRESH_MARGIN = 5 * 60;

let session = null;

function now() {
  return Math.floor(Date.now() / 1000);
}

function save(next) {
  session = next;
  if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  else {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(LAST_USED_KEY);
  }
}

// רושם שימוש בדשבורד (כניסה, מעבר מסך, קריאה לנתונים)
export function touch() {
  if (session) localStorage.setItem(LAST_USED_KEY, String(Date.now()));
}

function idleTooLong() {
  const last = Number(localStorage.getItem(LAST_USED_KEY));
  return !last || Date.now() - last > IDLE_LIMIT_MS;
}

function headers(token) {
  const h = { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

// הכתובת שאליה Google מחזיר: הדף הנוכחי, בלי חיפוש ובלי #
function returnUrl() {
  return location.origin + location.pathname;
}

// אחרי החזרה מ-Google הטוקנים בכתובת, אחרי #. קוראים ומנקים מיד
function readHash() {
  if (!location.hash.includes("access_token") && !location.hash.includes("error")) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const back = sessionStorage.getItem(RETURN_KEY) || "";
  sessionStorage.removeItem(RETURN_KEY);
  const target = /^#[a-z]+(\/[a-z-]+)*$/.test(back) ? back : "#home";
  history.replaceState(null, "", location.pathname + location.search + target);
  if (params.get("error")) return { error: params.get("error_description") || params.get("error") };
  const expiresIn = Number(params.get("expires_in")) || 3600;
  return {
    access_token: params.get("access_token"),
    refresh_token: params.get("refresh_token"),
    expires_at: Number(params.get("expires_at")) || now() + expiresIn,
  };
}

async function fetchUser(token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: headers(token) });
  if (!res.ok) throw new Error(`user ${res.status}`);
  const u = await res.json();
  const meta = u.user_metadata || {};
  const full = meta.full_name || meta.name || "";
  return {
    email: u.email,
    // השם הפרטי מחשבון Google, לתחתית התפריט
    firstName: full.split(" ")[0] || u.email,
  };
}

async function refresh() {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) {
    const err = new Error(`refresh ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  save({
    ...session,
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || now() + (data.expires_in || 3600),
  });
}

// טוקן בתוקף, או null כשלא מחובר. מחדש לפי הצורך
export async function getToken() {
  if (!session) return null;
  if (session.expires_at - now() < REFRESH_MARGIN) {
    try {
      await refresh();
    } catch (e) {
      // מנתקים רק כשהשרת דחה את החידוש. בתקלת רשת החיבור נשמר, והקריאה תיכשל עם הודעה
      if (e.status === 400 || e.status === 401) {
        save(null);
        return null;
      }
      throw e;
    }
  }
  return session.access_token;
}

export function getUser() {
  return session?.user || null;
}

// מחזיר { error } אם החזרה מ-Google נכשלה, { expired } אם עברו 7 ימים בלי שימוש, אחרת {}
export async function init() {
  const fromHash = readHash();
  if (fromHash?.error) return { error: fromHash.error };
  if (fromHash) {
    try {
      const user = await fetchUser(fromHash.access_token);
      save({ ...fromHash, user });
      touch();
    } catch {
      save(null);
      return { error: "הכניסה לא הצליחה" };
    }
    return {};
  }

  try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY));
  } catch {
    session = null;
  }
  if (!session?.refresh_token || !session.user) {
    save(null);
    return {};
  }
  if (idleTooLong()) {
    await signOut();
    return { expired: true };
  }
  try {
    if (!(await getToken())) return {};
  } catch {
    return { offline: true };
  }
  touch();
  return {};
}

export function signIn() {
  if (location.hash && !location.hash.includes("access_token")) sessionStorage.setItem(RETURN_KEY, location.hash);
  const url = new URL(`${SUPABASE_URL}/auth/v1/authorize`);
  url.searchParams.set("provider", "google");
  url.searchParams.set("redirect_to", returnUrl());
  // מאפשר לבחור חשבון Google אחר אחרי התנתקות
  url.searchParams.set("prompt", "select_account");
  location.assign(url.toString());
}

export async function signOut() {
  const token = session?.access_token;
  save(null);
  if (token) {
    // גם אם השרת לא עונה, בדפדפן המנהל כבר מנותק
    await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: "POST", headers: headers(token) }).catch(() => {});
  }
}
