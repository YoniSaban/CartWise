// 16.12.2026: אחרי איחוד הסוכנים ההתקנה הזו כבר בוצעה. את הסעיף בדוח ואת הסדר מעדכנים עם n8n/merge/install.cjs, ולא מריצים את הקובץ הזה שוב.
// מכניס את בודק ההתאמות (13.12.2026) ל-n8n/daily-prices.json. אפשר להריץ שוב: הצמתים והסעיף הישנים מוחלפים.
// הרצה מתיקיית הפרויקט: node n8n/match-check/install.cjs [קובץ]   (בלי קובץ: n8n/daily-prices.json. עם קובץ: למשל ייצוא מהשרת בענן)
// הזרימה, לפני "סוכנים: נתוני הדוח" (אחרי שומר הפרטיות, בשני הענפים שלו):
//   סטטוס עובד → קטלוג (products.json ו-chains.json) → שמירה (match_check_save, הבדיקה כולה ב-SQL) → סטטוס סיים → נתוני הדוח
// שגיאה בצמתים האלה לא עוצרת את דוח הבוקר. אין כאן סוד: ה-Credential נלקח מצומת קיים.
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'daily-prices.json');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
// ייצוא מהשרת הוא מערך עם Workflow אחד
const wf = Array.isArray(raw) ? raw[0] : raw;
const node = (name) => wf.nodes.find((n) => n.name === name);

const REPORT_DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const FROM = ['סוכנים: פרטיות, לרוץ?', 'סטטוס: פרטיות סיים'];
const N = {
  working: 'סטטוס: בודק התאמות עובד',
  catalog: 'סוכנים: בודק התאמות, קטלוג',
  save: 'סוכנים: בודק התאמות, בדיקה',
  done: 'סטטוס: בודק התאמות סיים',
};

const tpl = { supa: node('סוכנים: פרטיות, שמירה'), status: node('סטטוס: פרטיות עובד'), data: node(REPORT_DATA), report: node(REPORT) };
for (const [n, v] of Object.entries(tpl)) if (!v) throw new Error('חסר צומת: ' + n);

// ניקוי מהרצה קודמת: החיבורים שהובילו לצמתים שלנו חוזרים לנתוני הדוח
const ours = new Set(Object.values(N));
for (const [from, c] of Object.entries(wf.connections)) {
  if (ours.has(from)) continue;
  for (const out of c.main || []) for (const t of out || []) if (ours.has(t.node)) t.node = REPORT_DATA;
}
wf.nodes = wf.nodes.filter((n) => !ours.has(n.name));
for (const n of ours) delete wf.connections[n];

const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
const [x0, y0] = [tpl.data.position[0] - 4 * 240, tpl.data.position[1] + 600];
const at = (i) => [x0 + i * 240, y0];
const SOFT = 'continueRegularOutput';

const status = (name, body, i) => {
  const n = clone(tpl.status);
  Object.assign(n, { id: uuid(), name, position: at(i) });
  n.parameters.jsonBody = body;
  return n;
};

const catalogJs = `// בודק ההתאמות: הקטלוג ורשימת הסניפים. הבדיקה עצמה ב-SQL (match_check_save)
const BASE = 'https://yonisaban.github.io/CartWise/';
const get = (url) => this.helpers.httpRequest({ url, json: true, timeout: 60000 });
try {
  const [products, chains] = await Promise.all([
    get(BASE + 'data/products.json?t=' + Date.now()),
    get(BASE + 'data/chains.json?t=' + Date.now()),
  ]);
  return [{ json: { p: {
    products: products.map((p) => ({ barcode: p.barcode, name: p.name, size: p.size || '', manufacturer: p.manufacturer || '', unit: p.unit || '' })),
    chains: chains.map((c) => ({ chain_id: c.chain_id, name: c.name })),
  } } }];
} catch (e) {
  return [{ json: { p: { error: 'הקטלוג לא נטען: ' + String(e.message || e).slice(0, 200) } } }];
}`;

const save = clone(tpl.supa);
Object.assign(save, { id: uuid(), name: N.save, position: at(2), onError: SOFT });
save.parameters.url = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/match_check_save';
save.parameters.jsonBody = `={{ JSON.stringify({ p: $('${N.catalog}').first().json.p || { error: 'הקטלוג לא נטען' } }) }}`;
save.parameters.options = { timeout: 120000 };

const nodes = [
  status(N.working, "={{ JSON.stringify({ p_agent: 'match_check', p_state: 'working', p_task: 'בודק גדלים, מחירים והתאמות בכל הסניפים', p_progress: 0 }) }}", 0),
  { parameters: { jsCode: catalogJs }, id: uuid(), name: N.catalog, type: 'n8n-nodes-base.code', typeVersion: 2, position: at(1), onError: SOFT },
  save,
  status(N.done, `={{ JSON.stringify($json.run_id && !$json.error ? { p_agent: 'match_check', p_state: 'done', p_progress: 1, p_message: ($json.new ? $json.new + ' ממצאים חדשים' + ($json.high ? ', ' + $json.high + ' קריטיים' : '') : 'אין ממצא חדש') + ' · ' + $json.open + ' פתוחים' } : { p_agent: 'match_check', p_state: 'failed', p_progress: 1, p_message: String($json.error?.message ?? $json.error ?? 'הבדיקה ב-Supabase נכשלה').slice(0, 300) }) }}`, 3),
];
wf.nodes.push(...nodes);

const link = (from, to, output = 0) => {
  const c = (wf.connections[from] ||= { main: [] });
  while (c.main.length <= output) c.main.push([]);
  c.main[output] = [{ node: to, type: 'main', index: 0 }];
};
// שומר הפרטיות (בשני הענפים) עובר לבודק ההתאמות במקום ישר לנתוני הדוח
for (const from of FROM) {
  const c = wf.connections[from];
  if (!c) throw new Error('אין חיבורים מ: ' + from);
  let n = 0;
  for (const out of c.main) for (const t of out || []) if (t.node === REPORT_DATA) { t.node = N.working; n++; }
  if (!n) throw new Error('לא נמצא חיבור לנתוני הדוח מ: ' + from);
}
link(N.working, N.catalog);
link(N.catalog, N.save);
link(N.save, N.done);
link(N.done, REPORT_DATA);

// ---------- הסעיף בדוח הבוקר ----------
const report = tpl.report;
let js = report.parameters.jsCode;
const START = '// ---- בודק ההתאמות ----\n';
const END = '// ---- סוף בודק ההתאמות ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

// השורה הישנה (גם בשם הקודם) נמחקת ונכתבת מחדש
js = js.split('\n').filter((l) => !l.startsWith("  { key: 'match_check',")).join('\n');
{
  const line = "  { key: 'product_match', name: 'התאמת מוצרים', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'match_check', name: 'Mr. OCD, בודק ההתאמות', active: true },\n");
}
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + read('report-section.js') + END + "\nlet html = '<div dir=\"rtl\"");
if (!js.includes("agent.key === 'match_check') {")) {
  must("  } else if (agent.key === 'privacy') {\n");
  js = js.replace("  } else if (agent.key === 'privacy') {\n", "  } else if (agent.key === 'match_check') {\n    body += matchCheckSection(mine);\n  } else if (agent.key === 'privacy') {\n");
}
// בכותרת המייל: שורה לפני שורת שומר הפרטיות (השורה הישנה של הבודק נמחקת קודם, והפסיק חוזר לשורה שלפניה)
{
  const MC = "e.agent === 'match_check'";
  js = js.replace(/\n {6}\+ \(events\.some\(\(e\) => e\.agent === 'match_check'[^\n]*?\),(\n)/, ',$1');
  js = js.split('\n').filter((l) => !(l.startsWith('      + (events.some((e) => ') && l.includes(MC))).join('\n');
  const s = "      + (events.some((e) => e.agent === 'privacy' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ מידע פרטי חשוף' : '')";
  must(s);
  js = js.replace(s, "      + (events.some((e) => " + MC + " && e.kind === 'action' && e.detail?.kind === 'maker') ? ' ⚠ התאמה עם יצרן אחר' : '')\n" + s);
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(raw, null, 2) + '\n');
console.log('בודק ההתאמות הותקן ב-' + path.basename(FILE) + ': ' + nodes.length + ' צמתים, והסעיף בדוח הבוקר.');
