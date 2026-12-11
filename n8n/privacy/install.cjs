// מכניס את שומר הפרטיות (מיילסטון 32) ל-n8n/daily-prices.json. אפשר להריץ שוב: הצמתים והסעיף הישנים מוחלפים.
// הרצה מתיקיית הפרויקט: node n8n/privacy/install.cjs   ואחר כך: python n8n/build-import.py
// הזרימה, לפני "סוכנים: נתוני הדוח" (אחרי ההתרחבות, בשני הענפים שלה):
//   הגיע הזמן? → לרוץ?
//     כן: סטטוס עובד → סריקה → שמירה (security_save, גם בדיקת Supabase) → סטטוס סיים → נתוני הדוח
//     לא: ישר לנתוני הדוח
// הכללים: tools/privacy-rules.cjs, מועתקים לצומת הסריקה. אין כאן סוד: ה-Credential נלקח מצומת קיים.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FILE = path.join(__dirname, '..', 'daily-prices.json');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const node = (name) => wf.nodes.find((n) => n.name === name);

const REPORT_DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const FROM = ['סוכנים: התרחבות, לרוץ?', 'סטטוס: התרחבות סיים'];
const N = {
  due: 'סוכנים: פרטיות, הגיע הזמן?',
  go: 'סוכנים: פרטיות, לרוץ?',
  working: 'סטטוס: פרטיות עובד',
  scan: 'סוכנים: פרטיות, סריקה',
  save: 'סוכנים: פרטיות, שמירה',
  done: 'סטטוס: פרטיות סיים',
};

const tpl = { supa: node('סוכנים: התרחבות, הגיע הזמן?'), iff: node('סוכנים: התרחבות, לרוץ?'), status: node('סטטוס: התרחבות עובד'), data: node(REPORT_DATA), report: node(REPORT) };
for (const [n, v] of Object.entries(tpl)) if (!v) throw new Error('חסר צומת: ' + n);

// ניקוי מהרצה קודמת
const ours = new Set(Object.values(N));
wf.nodes = wf.nodes.filter((n) => !ours.has(n.name));
for (const n of ours) delete wf.connections[n];

const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
const [x0, y0] = [tpl.data.position[0] - 6 * 240, tpl.data.position[1] + 400];
const at = (i) => [x0 + i * 240, y0];
const SOFT = 'continueRegularOutput';

const supa = (name, rpc, body, i) => {
  const n = clone(tpl.supa);
  Object.assign(n, { id: uuid(), name, position: at(i), onError: SOFT });
  n.parameters.url = `https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/${rpc}`;
  n.parameters.jsonBody = body;
  return n;
};
const status = (name, body, i) => {
  const n = clone(tpl.status);
  Object.assign(n, { id: uuid(), name, position: at(i) });
  n.parameters.jsonBody = body;
  return n;
};

// הכללים: הקוד שבין START ל-END ב-tools/privacy-rules.cjs
const rulesSrc = fs.readFileSync(path.join(ROOT, 'tools', 'privacy-rules.cjs'), 'utf8');
const S = '// ---- START privacy rules ----';
const E = '// ---- END privacy rules ----';
if (!rulesSrc.includes(S) || !rulesSrc.includes(E)) throw new Error('חסרים הסימונים ב-privacy-rules.cjs');
const rules = rulesSrc.slice(rulesSrc.indexOf(S), rulesSrc.indexOf(E) + E.length);
const scanJs = read('scan.js');
if (!scanJs.includes('/*PRIVACY_RULES*/')) throw new Error('חסר PRIVACY_RULES ב-scan.js');

const go = clone(tpl.iff);
Object.assign(go, { id: uuid(), name: N.go, position: at(1) });
go.parameters.conditions.conditions[0].id = 'privacyDue';
go.parameters.conditions.conditions[0].leftValue = '={{ !!$json.due }}';

const nodes = [
  supa(N.due, 'security_due', '{}', 0),
  go,
  status(N.working, "={{ JSON.stringify({ p_agent: 'privacy', p_state: 'working', p_task: 'בודק את כל הריפו הציבורי ואת ההרשאות ב-Supabase', p_progress: 0 }) }}", 2),
  {
    parameters: { jsCode: scanJs.replace('/*PRIVACY_RULES*/', rules) },
    id: uuid(), name: N.scan, type: 'n8n-nodes-base.code', typeVersion: 2, position: at(3), onError: SOFT,
  },
  supa(N.save, 'security_save', `={{ JSON.stringify({ p: $('${N.scan}').first().json.p || { error: 'הסריקה נכשלה', findings: [] } }) }}`, 4),
  status(N.done, `={{ JSON.stringify($json.run_id ? { p_agent: 'privacy', p_state: 'done', p_progress: 1, p_message: ($('${N.scan}').first().json.p?.error ? 'הריפו לא נבדק, רק Supabase' : $json.new ? $json.new + ' ממצאים חדשים' + ($json.high ? ', ' + $json.high + ' קריטיים' : '') : 'לא נמצא שום דבר חדש') } : { p_agent: 'privacy', p_state: 'failed', p_progress: 1, p_message: 'השמירה ב-Supabase נכשלה' }) }}`, 5),
];
wf.nodes.push(...nodes);

const link = (from, to, output = 0) => {
  const c = (wf.connections[from] ||= { main: [] });
  while (c.main.length <= output) c.main.push([]);
  c.main[output] = [{ node: to, type: 'main', index: 0 }];
};
// ההתרחבות (בשני הענפים) עוברת לפרטיות במקום ישר לנתוני הדוח
for (const from of FROM) {
  const c = wf.connections[from];
  if (!c) throw new Error('אין חיבורים מ: ' + from);
  for (const out of c.main) for (const t of out || []) if (t.node === REPORT_DATA) t.node = N.due;
}
link(N.due, N.go);
link(N.go, N.working, 0);
link(N.go, REPORT_DATA, 1);
link(N.working, N.scan);
link(N.scan, N.save);
link(N.save, N.done);
link(N.done, REPORT_DATA);

// ---------- הסעיף בדוח הבוקר ----------
const report = tpl.report;
let js = report.parameters.jsCode;
const START = '// ---- שומר הפרטיות (מיילסטון 32) ----\n';
const END = '// ---- סוף שומר הפרטיות ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

if (!js.includes("{ key: 'privacy'")) {
  const line = "  { key: 'review', name: 'סוקר קוד', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'privacy', name: 'שומר הפרטיות', active: true },\n");
}
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + read('report-section.js') + END + "\nlet html = '<div dir=\"rtl\"");
// הסעיף רק כשיש מה לדווח
if (!js.includes("agent.key === 'privacy' && !mine.length")) {
  const s = "  if (agent.key === 'expansion' && !data.expansion_run) continue;\n";
  must(s);
  js = js.replace(s, s + "  // שומר הפרטיות רץ פעם בשבוע: בשאר הימים, בלי ממצא פתוח, אין סעיף\n  if (agent.key === 'privacy' && !mine.length) continue;\n");
}
if (!js.includes("agent.key === 'privacy') {")) {
  must("  } else if (agent.key === 'review') {\n");
  js = js.replace("  } else if (agent.key === 'review') {\n", "  } else if (agent.key === 'privacy') {\n    body += privacySection(mine);\n  } else if (agent.key === 'review') {\n");
}
// בכותרת המייל
if (!js.includes('מידע פרטי חשוף')) {
  const s = "      + (events.some((e) => e.agent === 'review' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ ממצא קריטי בקוד' : ''),";
  must(s);
  js = js.replace(s, s.slice(0, -1) + "\n      + (events.some((e) => e.agent === 'privacy' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ מידע פרטי חשוף' : ''),");
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log('שומר הפרטיות הותקן: ' + nodes.length + ' צמתים, והסעיף בדוח הבוקר.');
