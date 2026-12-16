// 16.12.2026: אחרי איחוד הסוכנים ההתקנה הזו כבר בוצעה. את הסעיף בדוח ואת הסדר מעדכנים עם n8n/merge/install.cjs, ולא מריצים את הקובץ הזה שוב.
// מכניס את שומר התקינות והעלויות (14.12.2026) ל-n8n/daily-prices.json. אפשר להריץ שוב: הצמתים והסעיף הישנים מוחלפים.
// הרצה מתיקיית הפרויקט: node n8n/health/install.cjs [קובץ]   (בלי קובץ: n8n/daily-prices.json. עם קובץ: למשל ייצוא מהשרת בענן)
// הזרימה, אחרי בודק ההתאמות ולפני "סוכנים: נתוני הדוח":
//   סטטוס עובד → בדיקת שירותים (האתר, הדשבורד, Supabase, Vercel ורשימת הסניפים) → שמירה (health_save, שאר הבדיקות ב-SQL) → סטטוס סיים → נתוני הדוח
// שגיאה בצמתים האלה לא עוצרת את דוח הבוקר. אין כאן סוד: ה-Credential נלקח מצומת קיים.
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'daily-prices.json');
const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const wf = Array.isArray(raw) ? raw[0] : raw;
const node = (name) => wf.nodes.find((n) => n.name === name);

const REPORT_DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const FROM = 'סטטוס: בודק התאמות סיים';
const N = {
  working: 'סטטוס: שומר התקינות עובד',
  http: 'סוכנים: שומר התקינות, שירותים',
  save: 'סוכנים: שומר התקינות, בדיקה',
  done: 'סטטוס: שומר התקינות סיים',
};

const tpl = { supa: node('סוכנים: פרטיות, שמירה'), status: node('סטטוס: פרטיות עובד'), from: node(FROM), report: node(REPORT) };
for (const [n, v] of Object.entries(tpl)) if (!v) throw new Error('חסר צומת: ' + n + ' (קודם מתקינים את בודק ההתאמות)');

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
const [x0, y0] = [tpl.from.position[0] + 240, tpl.from.position[1]];
const at = (i) => [x0 + i * 240, y0];
const SOFT = 'continueRegularOutput';

const status = (name, body, i) => {
  const n = clone(tpl.status);
  Object.assign(n, { id: uuid(), name, position: at(i) });
  n.parameters.jsonBody = body;
  return n;
};

// כל שירות שעונה בפחות מ-15 שניות עם סטטוס מתחת ל-500 נחשב חי (Supabase בלי מפתח עונה 401, Vercel ב-GET עונה 405)
const httpJs = `// שומר התקינות: האם השירותים עונים, ורשימת הסניפים מהאתר
const SITES = [
  { name: 'האתר', url: 'https://cartwise.co.il/' },
  { name: 'הדשבורד', url: 'https://admin.cartwise.co.il/' },
  { name: 'Supabase', url: 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/' },
  { name: 'פונקציית החלופות (Vercel)', url: 'https://cartwise-pied.vercel.app/api/substitutes' },
];
const http = await Promise.all(SITES.map(async (s) => {
  const t = Date.now();
  try {
    const r = await this.helpers.httpRequest({ url: s.url, timeout: 15000, json: false, returnFullResponse: true, ignoreHttpStatusErrors: true });
    return { name: s.name, ok: r.statusCode < 500, status: r.statusCode, ms: Date.now() - t };
  } catch (e) {
    return { name: s.name, ok: false, ms: Date.now() - t, error: String(e.message || e).slice(0, 150) };
  }
}));
let chains = [];
try {
  const list = await this.helpers.httpRequest({ url: 'https://yonisaban.github.io/CartWise/data/chains.json?t=' + Date.now(), json: true, timeout: 30000 });
  chains = list.map((c) => ({ chain_id: c.chain_id, name: c.name }));
} catch (e) {
  http.push({ name: 'רשימת הסניפים', ok: false, error: 'chains.json לא נטען: ' + String(e.message || e).slice(0, 120) });
}
return [{ json: { p: { http, chains } } }];`;

const save = clone(tpl.supa);
Object.assign(save, { id: uuid(), name: N.save, position: at(2), onError: SOFT });
save.parameters.url = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/health_save';
save.parameters.jsonBody = `={{ JSON.stringify({ p: $('${N.http}').first().json.p || { http: [], chains: [] } }) }}`;
save.parameters.options = { timeout: 60000 };

const nodes = [
  status(N.working, "={{ JSON.stringify({ p_agent: 'health', p_state: 'working', p_task: 'בודק שירותים, סניפים, סוכנים ועלויות', p_progress: 0 }) }}", 0),
  { parameters: { jsCode: httpJs }, id: uuid(), name: N.http, type: 'n8n-nodes-base.code', typeVersion: 2, position: at(1), onError: SOFT },
  save,
  status(N.done, `={{ JSON.stringify($json.run_id && !$json.error ? { p_agent: 'health', p_state: 'done', p_progress: 1, p_message: $json.problems ? $json.problems + ' בעיות' : ($json.warnings ? $json.warnings + ' אזהרות' : 'הכל תקין') } : { p_agent: 'health', p_state: 'failed', p_progress: 1, p_message: String($json.error?.message ?? $json.error ?? 'הבדיקה ב-Supabase נכשלה').slice(0, 300) }) }}`, 3),
];
wf.nodes.push(...nodes);

const link = (from, to) => { wf.connections[from] = { main: [[{ node: to, type: 'main', index: 0 }]] }; };
const c = wf.connections[FROM];
if (!c || !(c.main?.[0] || []).some((t) => t.node === REPORT_DATA)) throw new Error('בודק ההתאמות לא מחובר לנתוני הדוח');
link(FROM, N.working);
link(N.working, N.http);
link(N.http, N.save);
link(N.save, N.done);
link(N.done, REPORT_DATA);

// ---------- הסעיף בראש דוח הבוקר ----------
const report = tpl.report;
let js = report.parameters.jsCode;
const START = '// ---- שומר התקינות ----\n';
const END = '// ---- סוף שומר התקינות ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

// השורה הישנה (גם בשם הקודם) נמחקת ונכתבת מחדש
js = js.split('\n').filter((l) => !l.startsWith("  { key: 'health',")).join('\n');
must('const AGENTS = [\n');
js = js.replace('const AGENTS = [\n', "const AGENTS = [\n  { key: 'health', name: 'האינסטלטור, שומר התקינות והעלויות', active: true },\n");
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + fs.readFileSync(path.join(__dirname, 'report-section.js'), 'utf8') + END + "\nlet html = '<div dir=\"rtl\"");
if (!js.includes("agent.key === 'health') {")) {
  must("  } else if (agent.key === 'privacy') {\n");
  js = js.replace("  } else if (agent.key === 'privacy') {\n", "  } else if (agent.key === 'health') {\n    body += healthSection(mine);\n  } else if (agent.key === 'privacy') {\n");
}
// בכותרת המייל: "⚠ תקלה במערכת" כשיש בעיה, או כשהשומר לא רץ
{
  const HG = "e.agent === 'health'";
  js = js.split('\n').filter((l) => !(l.startsWith('      + (') && l.includes('תקלה במערכת'))).join('\n');
  const s = "      + (events.some((e) => e.agent === 'privacy' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ מידע פרטי חשוף' : '')";
  must(s);
  js = js.replace(s, "      + ((events.some((e) => " + HG + " && e.detail?.problems > 0) || !events.some((e) => " + HG + ")) ? ' ⚠ תקלה במערכת' : '')\n" + s);
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(raw, null, 2) + '\n');
console.log('שומר התקינות הותקן ב-' + path.basename(FILE) + ': ' + nodes.length + ' צמתים, והסעיף בראש דוח הבוקר.');
