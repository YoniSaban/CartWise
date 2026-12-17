// התפקיד של המחובר: מנהל, או צופה (קריאה בלבד עד תאריך, supabase/dashboard-viewer.sql).
// כאן רק מסתירים כפתורים. החסימה האמיתית ב-Supabase: פונקציות שמשנות נתונים בודקות is_admin().
let viewer = false;

export function setViewer(on) {
  viewer = on;
}

export function isViewer() {
  return viewer;
}
