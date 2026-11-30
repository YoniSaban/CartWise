// קריאה לפונקציות admin_* ב-Supabase עם הטוקן של המנהל. בלי גישה ישירה לטבלאות.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js?v=1";
import { getToken, touch } from "./auth.js?v=1";

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// name: שם הפונקציה (למשל admin_me). args: אובייקט הפרמטרים
export async function rpc(name, args = {}) {
  const token = await getToken();
  if (!token) throw new ApiError("not_signed_in", 401);
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new ApiError(data?.message || `rpc ${res.status}`, res.status, data?.code);
  }
  touch();
  return data;
}

// ---------- Storage: הדלי הפרטי catalog-images (רק מנהל, לפי המדיניות ב-admin-catalog.sql) ----------
const BUCKET = "catalog-images";

async function storageFetch(path, init = {}) {
  const token = await getToken();
  if (!token) throw new ApiError("not_signed_in", 401);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/${path}`, {
    ...init,
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(data?.message || data?.error || `storage ${res.status}`, res.status, data?.statusCode);
  touch();
  return data;
}

// מעלה (או מחליף) את התמונה של מוצר. השם תמיד <ברקוד>.jpg
export function uploadImage(barcode, file) {
  if (!/^[0-9]{4,14}$/.test(barcode)) throw new ApiError("bad_barcode", 400);
  return storageFetch(`object/${BUCKET}/${barcode}.jpg`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "60" },
    body: file,
  });
}

// קישור חתום לזמן קצר (10 דקות) לתצוגה בדפדפן
export async function signedImageUrl(barcode) {
  const data = await storageFetch(`object/sign/${BUCKET}/${barcode}.jpg`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 600 }),
  });
  return data?.signedURL ? `${SUPABASE_URL}/storage/v1${data.signedURL}` : null;
}
