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
