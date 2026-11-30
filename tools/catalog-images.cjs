// מיילסטון 24: התמונות של "ממתינים להוספה" מהדלי הפרטי catalog-images ב-Supabase.
// Claude מריץ את זה כשיוני כותב "תוסיף את המוצרים המאושרים".
//
//   node tools/catalog-images.cjs list                 ← הקבצים שבדלי
//   node tools/catalog-images.cjs download <ברקוד>...  ← מוריד ל-tmp-catalog-images/<ברקוד>.jpg
//   node tools/catalog-images.cjs delete <ברקוד>...    ← מוחק מהדלי (אחרי שהמוצר נוסף לאתר)
//
// המפתח הסודי נקרא רק ממשתנה הסביבה CARTWISE_SUPABASE_SECRET במחשב. הוא לא נכתב לשום קובץ ולא מודפס.
const fs = require("fs");
const path = require("path");

const SUPABASE_URL = "https://myfvbmcmpdxtxubdraaq.supabase.co";
const BUCKET = "catalog-images";
const OUT = path.join(__dirname, "..", "tmp-catalog-images");

// משתנה סביבה שהוגדר עם setx מגיע רק לתוכנות שנפתחו אחריו. לכן ב-Windows, אם הוא חסר, קוראים אותו
// ישר מהגדרות המשתמש (HKCU\Environment). הערך לא מודפס בשום מקרה.
function readKey() {
  if (process.env.CARTWISE_SUPABASE_SECRET) return process.env.CARTWISE_SUPABASE_SECRET.trim();
  if (process.platform !== "win32") return "";
  try {
    const out = require("child_process").execFileSync("reg", ["query", "HKCU\\Environment", "/v", "CARTWISE_SUPABASE_SECRET"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = out.match(/CARTWISE_SUPABASE_SECRET\s+REG_\w+\s+(\S+)/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

const key = readKey();
if (!key) {
  console.error("חסר משתנה הסביבה CARTWISE_SUPABASE_SECRET (המפתח הסודי של Supabase). צריך להגדיר אותו פעם אחת במחשב.");
  process.exit(1);
}

// מפתח ישן (service_role, JWT) צריך גם Authorization. מפתח חדש (sb_secret_...) עובר רק ב-apikey
const headers = key.startsWith("eyJ") ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };

function checkBarcodes(list) {
  if (!list.length) throw new Error("לא נתת ברקודים");
  for (const b of list) if (!/^[0-9]{4,14}$/.test(b)) throw new Error(`ברקוד לא תקין: ${b}`);
  return list;
}

async function list() {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefix: "", limit: 1000, sortBy: { column: "name", order: "asc" } }),
  });
  if (!res.ok) throw new Error(`list ${res.status}`);
  const files = await res.json();
  for (const f of files) console.log(`${f.name}\t${f.metadata?.size ?? "?"}\t${f.updated_at ?? ""}`);
  if (!files.length) console.log("הדלי ריק");
}

async function download(barcodes) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const b of checkBarcodes(barcodes)) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${b}.jpg`, { headers });
    if (!res.ok) {
      console.log(`${b}: אין תמונה בדלי (${res.status})`);
      continue;
    }
    const file = path.join(OUT, `${b}.jpg`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log(`${b}: ירד ל-${path.relative(process.cwd(), file)}`);
  }
}

async function remove(barcodes) {
  const prefixes = checkBarcodes(barcodes).map((b) => `${b}.jpg`);
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
    method: "DELETE",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes }),
  });
  if (!res.ok) throw new Error(`delete ${res.status}`);
  const done = await res.json();
  console.log(`נמחקו מהדלי: ${done.map((f) => f.name).join(", ") || "כלום"}`);
}

const [cmd, ...args] = process.argv.slice(2);
const run = { list: () => list(), download: () => download(args), delete: () => remove(args) }[cmd];
if (!run) {
  console.error("שימוש: list | download <ברקוד>... | delete <ברקוד>...");
  process.exit(1);
}
run().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
