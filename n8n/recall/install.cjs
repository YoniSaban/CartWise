// מכניס את סוכן הריקולים (מיילסטון 18) ל-n8n/daily-prices.json. אפשר להריץ שוב: הצמתים הישנים מוחלפים.
// הרצה מתיקיית הפרויקט: node n8n/recall/install.cjs   ואחר כך: python n8n/build-import.py
// הזרימה: שמירת הצעות (קטלוג) → ריקול: כתבות → מה חדש → התאמה → צריך Gemini? → Gemini (וגיבוי) → תשובה → שמירת ריקולים → נתוני הדוח
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'daily-prices.json');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const node = (name) => wf.nodes.find((n) => n.name === name);

const AFTER = 'סוכנים: שמירת הצעות';
const REPORT_DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const N = {
  collect: 'סוכנים: ריקול, כתבות',
  input: 'סוכנים: ריקול, מה חדש',
  match: 'סוכנים: ריקול, התאמה',
  need: 'סוכנים: ריקול, צריך Gemini?',
  gemini: 'סוכנים: ריקול, Gemini',
  backup: 'סוכנים: ריקול, Gemini גיבוי',
  answer: 'סוכנים: ריקול, תשובת Gemini',
  save: 'סוכנים: שמירת ריקולים',
};

// הצמתים הקיימים שמהם מעתיקים הגדרות (Supabase, Gemini)
const supaTpl = node(AFTER);
const gemTpl = node('סוכנים: קטלוג, Gemini');
const backupTpl = node('סוכנים: קטלוג, Gemini גיבוי');
const ifTpl = node('סוכנים: קטלוג, צריך Gemini?');
for (const [n, v] of Object.entries({ AFTER: supaTpl, gemTpl, backupTpl, ifTpl, REPORT_DATA: node(REPORT_DATA), REPORT: node(REPORT) })) {
  if (!v) throw new Error('חסר צומת: ' + n);
}

// ניקוי: צמתי ריקול מהרצה קודמת
const ours = new Set(Object.values(N));
wf.nodes = wf.nodes.filter((n) => !ours.has(n.name));
for (const n of ours) delete wf.connections[n];

const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
const [x0, y0] = [960, 5000];
const at = (i, dy = 0) => [x0 + i * 240, y0 + dy];

const code = (name, file, i) => ({
  parameters: { jsCode: read(file) }, id: uuid(), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: at(i),
  // שגיאה בסוכן לא עוצרת את דוח הבוקר
  onError: 'continueRegularOutput',
});
const supa = (name, rpc, body, i) => {
  const n = clone(supaTpl);
  Object.assign(n, { id: uuid(), name, position: at(i) });
  n.parameters.url = `https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/${rpc}`;
  n.parameters.jsonBody = body;
  return n;
};

const nodes = [];
nodes.push(code(N.collect, 'collect.js', 0));
nodes.push(supa(N.input, 'recall_input', `={{ JSON.stringify({ p_urls: $('${N.collect}').first().json.urls || [] }) }}`, 1));
nodes.push(code(N.match, 'match.js', 2));
const need = clone(ifTpl);
Object.assign(need, { id: uuid(), name: N.need, position: at(3) });
need.parameters.conditions.conditions[0].id = 'needGeminiRecall';
nodes.push(need);
const gem = clone(gemTpl);
Object.assign(gem, { id: uuid(), name: N.gemini, position: at(4, -160) });
nodes.push(gem);
const backup = clone(backupTpl);
Object.assign(backup, { id: uuid(), name: N.backup, position: at(4, -340) });
backup.parameters.jsonBody = `={{ JSON.stringify($('${N.match}').first().json.gemini) }}`;
nodes.push(backup);
nodes.push(code(N.answer, 'answer.js', 5));
nodes.push(supa(N.save, 'recall_save', '={{ JSON.stringify({ p: $json.payload }) }}', 6));
wf.nodes.push(...nodes);

const link = (from, to, output = 0) => {
  const c = (wf.connections[from] ||= { main: [] });
  while (c.main.length <= output) c.main.push([]);
  c.main[output] = [{ node: to, type: 'main', index: 0 }];
};
link(AFTER, N.collect);
link(N.collect, N.input);
link(N.input, N.match);
link(N.match, N.need);
link(N.need, N.gemini, 0);
link(N.need, N.answer, 1);
link(N.gemini, N.answer, 0);
link(N.gemini, N.backup, 1);
link(N.backup, N.answer);
link(N.answer, N.save);
link(N.save, REPORT_DATA);

// דוח הבוקר: הסוכן ברשימה, הקוד של הסעיף, והענף בלולאה
const report = node(REPORT);
let js = report.parameters.jsCode;
const START = '// ---- סוכן הריקולים (מיילסטון 18) ----\n';
const END = '// ---- סוף סוכן הריקולים ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };
if (!js.includes("{ key: 'recall'")) {
  must("  { key: 'quality', name: 'בודקת איכות (סבתא)', active: true },\n");
  js = js.replace("  { key: 'quality', name: 'בודקת איכות (סבתא)', active: true },\n",
    "  { key: 'quality', name: 'בודקת איכות (סבתא)', active: true },\n  { key: 'recall', name: 'ריקולים', active: true },\n");
}
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + read('report-section.js') + END + "\nlet html = '<div dir=\"rtl\"");
if (!js.includes("agent.key === 'recall'")) {
  must('  } else if (mine.length) {\n');
  js = js.replace('  } else if (mine.length) {\n', "  } else if (agent.key === 'recall') {\n    body += recallSection(mine);\n  } else if (mine.length) {\n");
}
if (!js.includes('ריקול חדש באתר')) {
  const subj = "      + (events.some((e) => e.agent === 'quality' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ בעיה חמורה באתר' : ''),";
  must(subj);
  js = js.replace(subj, subj.slice(0, -1) + "\n      + (events.some((e) => e.agent === 'recall' && e.kind === 'info' && e.ref_table === 'product_recalls') ? ' ⚠ ריקול חדש באתר' : ''),");
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log(`נוספו ${nodes.length} צמתי ריקול. ${wf.nodes.length} צמתים בקובץ.`);
