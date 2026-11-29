// סוכן ההתרחבות (מיילסטון 20), שלב 1: קובצי הסניפים (Stores) של כל הרשתות.
// רץ רק כשהגיע הזמן (פעם בחודש, expansion_due). קבצים ציבוריים בלבד, מאותם אתרים שמהם מגיעים המחירים. בלי חיפוש ובלי scraping.
// Cerberus (url.publishedprices.co.il): שם משתמש ציבורי של הרשת וסיסמה ריקה, כמו בענפי המחירים. אין כאן סוד.
// קרפור: קובץ XML ישיר. שופרסל ווולט: הקובץ דחוס (gz), ולכן רק הכתובת יוצאת מכאן, והצמתים הבאים מורידים ופורסים.
// סניף "פעיל": יש לו קובץ מחירים מ-3 הימים האחרונים (כשרשימת הקבצים זמינה). כך סניף שנסגר לא נספר.
const BASE = 'https://yonisaban.github.io/CartWise/';
const CERBERUS = 'https://url.publishedprices.co.il';
const FRESH_DAYS = 3;
const CHAINS = [
  { id: 'shufersal', name: 'שופרסל', code: '7290027600007', type: 'shufersal' },
  { id: 'wolt', name: 'וולט מרקט', code: '7290058249350', type: 'wolt' },
  { id: 'carrefour', name: 'קרפור', code: '7290055700007', type: 'carrefour' },
  { id: 'tiv_taam', name: 'טיב טעם', code: '7290873255550', user: 'TivTaam' },
  { id: 'rami_levi', name: 'רמי לוי', code: '7290058140886', user: 'RamiLevi' },
  { id: 'ampm', name: 'AM:PM', code: '7290492000005', user: 'doralon' },
  { id: 'stop_market', name: 'סטופ מרקט', code: '7290639000004', user: 'Stop_Market' },
  { id: 'yohananof', name: 'יוחננוף', code: '7290803800003', user: 'yohananof' },
  { id: 'osher_ad', name: 'אושר עד', code: '7290103152017', user: 'osherad' },
  { id: 'freshmarket', name: 'פרשמרקט', code: '7290876100000', user: 'freshmarket' },
  { id: 'keshet', name: 'קשת טעמים', code: '7290785400000', user: 'Keshet' },
  { id: 'politzer', name: 'פוליצר', code: '7291059100008', user: 'politzer' },
  { id: 'salach', name: 'סאלח דבאח', code: '7290526500006', user: 'SalachD' },
  { id: 'super_yuda', name: 'סופר יודה', code: '', user: 'SuperYuda' },
  { id: 'hazi_hinam', name: 'חצי חינם', code: '', user: 'HaziHinam' },
  { id: 'super_dosh', name: 'סופר דוש', code: '', user: 'SuperDosh' },
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

const due = $input.first().json || {};
const http = (o) => this.helpers.httpRequest({ timeout: 60000, ...o, headers: { 'User-Agent': UA, ...(o.headers || {}) } });
// XML: UTF-16 (רוב הרשתות) או UTF-8
const text = (buf) => {
  const b = Buffer.from(buf);
  return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8');
};
const stores = (xml) => [...String(xml).matchAll(/<Store>([\s\S]*?)<\/Store>/gi)].map((m) => {
  const g = (t) => ((m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`, 'i')) || [])[1] || '').trim();
  return { id: String(Number(g('StoreID')) || g('StoreID')), name: g('StoreName'), city: g('City'), address: g('Address') };
});
// שם קובץ מחירים: Price[Full]{רשת}-{תת רשת}-{סניף}-{תאריך YYYYMMDD}...
const since = Number(new Date(Date.now() - FRESH_DAYS * 86400000).toISOString().slice(0, 10).replace(/-/g, ''));
const activeFrom = (names) => {
  const ids = new Set();
  let fresh = false;
  for (const n of names) {
    const m = String(n).match(/^price(?:full)?\d{13}-\d+-(\d+)-(\d{8})/i);
    if (m && Number(m[2]) >= since) { ids.add(String(Number(m[1]))); fresh = true; }
  }
  return { ids, fresh };
};

async function cerberus(c) {
  const jar = {};
  const keep = (res) => {
    for (const s of [].concat(res.headers?.['set-cookie'] || [])) {
      const kv = s.split(';')[0];
      const i = kv.indexOf('=');
      if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  const cookie = () => Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const token = (html) => (String(html).match(/name="csrftoken" content="([^"]+)"/) || [])[1];

  let res = await http({ url: CERBERUS + '/login', returnFullResponse: true, json: false });
  keep(res);
  res = await http({
    url: CERBERUS + '/login/user', method: 'POST', returnFullResponse: true, ignoreHttpStatusErrors: true, disableFollowRedirect: true,
    headers: { ...form, Cookie: cookie() },
    body: new URLSearchParams({ r: '', username: c.user, password: '', csrftoken: token(res.body) || '' }).toString(),
  });
  keep(res);
  if (String(res.headers?.location || '').includes('login')) throw new Error('הכניסה נכשלה');
  const page = await http({ url: CERBERUS + '/file', headers: { Cookie: cookie() }, json: false });
  const t = token(page);
  if (!t) throw new Error('הכניסה נכשלה');
  const raw = await http({
    url: CERBERUS + '/file/json/dir', method: 'POST', headers: { ...form, Cookie: cookie() }, json: false,
    body: new URLSearchParams({ sSearch: '', iDisplayLength: '100000', csrftoken: t }).toString(),
  });
  let dir;
  try { dir = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { throw new Error('הכניסה נכשלה'); }
  const names = (dir?.aaData || []).map((f) => f.fname).filter(Boolean);
  if (!names.length) throw new Error('התיקייה ריקה');
  const last = names.filter((n) => /^stores\d{13}/i.test(n)).sort((a, b) => a.slice(-19).localeCompare(b.slice(-19))).pop();
  if (!last) throw new Error('אין קובץ סניפים');
  const xml = text(await http({ url: CERBERUS + '/file/d/' + last, headers: { Cookie: cookie() }, encoding: 'arraybuffer', json: false }));
  return { list: stores(xml), ...activeFrom(names), file: last };
}

async function carrefour() {
  const html = String(await http({ url: 'https://prices.carrefour.co.il/', json: false }));
  const day = (html.match(/const path = '([^']+)'/) || [])[1];
  const raw = (html.match(/const files = (\[[\s\S]*?\]);/) || [])[1];
  if (!day || !raw) throw new Error('לא נמצאה רשימת הקבצים');
  const names = JSON.parse(raw).map((f) => f.name);
  const last = names.filter((n) => /^stores\d{13}/i.test(n)).sort().pop();
  if (!last) throw new Error('אין קובץ סניפים');
  const xml = text(await http({ url: `https://prices.carrefour.co.il/${day}/${last}`, encoding: 'arraybuffer', json: false }));
  return { list: stores(xml), ...activeFrom(names), file: last };
}

async function gzUrl(c) {
  if (c.type === 'shufersal') {
    const html = String(await http({ url: 'https://prices.shufersal.co.il/FileObject/UpdateCategory?catID=5&storeId=0', json: false }));
    const u = (html.match(/https:\/\/[^"]*\/Stores7290027600007[^"]*/) || [])[0];
    if (!u) throw new Error('אין קובץ סניפים');
    return u.replace(/&amp;/g, '&');
  }
  const B = 'https://wm-gateway.wolt.com/isr-prices/public/v1/';
  const index = String(await http({ url: B + 'index.html', json: false }));
  const day = (index.match(/href="(\d{4}-\d{2}-\d{2}\.html)"/) || [])[1];
  if (!day) throw new Error('לא נמצא דף תאריך');
  const page = String(await http({ url: B + day, json: false }));
  const link = [...page.matchAll(/href="([^"]*Stores7290058249350[^"]*)"/g)].map((x) => x[1]).sort().pop();
  if (!link) throw new Error('אין קובץ סניפים');
  return B + link;
}

// הרשתות והערים שכבר באתר: מהקובץ החי, כדי שהדירוג יישאר נכון גם אחרי שמוסיפים עיר או רשת
const site = await http({ url: BASE + 'data/chains.json?t=' + Date.now(), json: true });
const siteCodes = new Set(site.map((s) => s.chain_code));
const siteCities = [...new Set(site.map((s) => s.city))];

const chains = [];
const gz = [];
for (const c of CHAINS) {
  const row = { id: c.id, name: c.name, code: c.code, in_site: siteCodes.has(c.code), ok: false, error: null, stores: [], active: null, fresh: null };
  try {
    if (c.user) {
      const r = await cerberus(c);
      Object.assign(row, { ok: true, stores: r.list, active: r.ids.size ? [...r.ids] : null, fresh: r.fresh });
    } else if (c.type === 'carrefour') {
      const r = await carrefour();
      Object.assign(row, { ok: true, stores: r.list, active: r.ids.size ? [...r.ids] : null, fresh: r.fresh });
    } else {
      // שופרסל ווולט: הסניפים יגיעו מהקובץ הדחוס. כבר באתר, ולכן קובצי המחירים שלהן ידועים כטריים
      gz.push({ chain: c.id, url: await gzUrl(c) });
      Object.assign(row, { ok: true, fresh: true, gz: true });
    }
  } catch (e) {
    row.error = String(e.message || e).slice(0, 150);
  }
  chains.push(row);
}

return [{
  json: {
    ran: true,
    rejected: due.rejected || [],
    site_cities: siteCities,
    chains,
    gz,
  },
}];
