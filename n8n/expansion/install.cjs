// מכניס את סוכן ההתרחבות (מיילסטון 20) ל-n8n/daily-prices.json. אפשר להריץ שוב: הצמתים הישנים מוחלפים.
// הרצה מתיקיית הפרויקט: node n8n/expansion/install.cjs   ואחר כך: python n8n/build-import.py
// הזרימה: שמירת ריקולים → הגיע הזמן? → לרוץ?
//   כן: סניפים → קבצים דחוסים → הורדה → שם קובץ → פריסה → קריאת XML → ניקוד → צריך Gemini? → Gemini (וגיבוי) → תשובה → שמירה → נתוני הדוח
//   לא: ישר לנתוני הדוח
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'daily-prices.json');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const node = (name) => wf.nodes.find((n) => n.name === name);

const AFTER = 'סוכנים: שמירת ריקולים';
const REPORT_DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const N = {
  due: 'סוכנים: התרחבות, הגיע הזמן?',
  go: 'סוכנים: התרחבות, לרוץ?',
  collect: 'סוכנים: התרחבות, סניפים',
  gz: 'סוכנים: התרחבות, קבצים דחוסים',
  download: 'סוכנים: התרחבות, הורדה',
  fname: 'סוכנים: התרחבות, שם קובץ',
  unzip: 'סוכנים: התרחבות, פריסה',
  extract: 'סוכנים: התרחבות, קריאת XML',
  score: 'סוכנים: התרחבות, ניקוד',
  need: 'סוכנים: התרחבות, צריך Gemini?',
  gemini: 'סוכנים: התרחבות, Gemini',
  backup: 'סוכנים: התרחבות, Gemini גיבוי',
  answer: 'סוכנים: התרחבות, תשובה',
  save: 'סוכנים: שמירת התרחבות',
};

// הצמתים הקיימים שמהם מעתיקים הגדרות (Supabase, Gemini, פריסה)
const tpl = {
  supa: node(AFTER),
  gem: node('סוכנים: קטלוג, Gemini'),
  backup: node('סוכנים: קטלוג, Gemini גיבוי'),
  iff: node('סוכנים: קטלוג, צריך Gemini?'),
  unzip: node('וולט: פריסת gz'),
  extract: node('וולט: קריאת XML'),
  data: node(REPORT_DATA),
  report: node(REPORT),
};
for (const [n, v] of Object.entries(tpl)) if (!v) throw new Error('חסר צומת: ' + n);

// ניקוי: צמתי התרחבות מהרצה קודמת, וחיבורים אליהם
const ours = new Set(Object.values(N));
wf.nodes = wf.nodes.filter((n) => !ours.has(n.name));
for (const n of ours) delete wf.connections[n];

const clone = (o) => JSON.parse(JSON.stringify(o));
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
const [x0, y0] = [960, 5400];
const at = (i, dy = 0) => [x0 + i * 240, y0 + dy];
// שגיאה בסוכן לא עוצרת את דוח הבוקר
const SOFT = 'continueRegularOutput';

const code = (name, js, i) => ({
  parameters: { jsCode: js }, id: uuid(), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: at(i), onError: SOFT,
});
const supa = (name, rpc, body, i) => {
  const n = clone(tpl.supa);
  Object.assign(n, { id: uuid(), name, position: at(i), onError: SOFT });
  n.parameters.url = `https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/${rpc}`;
  n.parameters.jsonBody = body;
  return n;
};
const iff = (name, expr, id, i) => {
  const n = clone(tpl.iff);
  Object.assign(n, { id: uuid(), name, position: at(i) });
  n.parameters.conditions.conditions[0].id = id;
  n.parameters.conditions.conditions[0].leftValue = expr;
  return n;
};

const cities = JSON.stringify(JSON.parse(read('cities.json')));
const scoreJs = read('score.js');
if (!scoreJs.includes('/*CITIES_JSON*/ { cities: {} }')) throw new Error('חסר CITIES_JSON ב-score.js');

const nodes = [];
nodes.push(supa(N.due, 'expansion_due', '{}', 0));
nodes.push(iff(N.go, '={{ !!$json.due }}', 'expansionDue', 1));
nodes.push(code(N.collect, read('collect.js'), 2));
nodes.push(code(N.gz, [
  '// הקבצים הדחוסים (שופרסל, וולט): פריט לכל קובץ. אין אף אחד: פריט ריק, כדי שהזרימה תמשיך לניקוד',
  `const gz = $('${N.collect}').first().json.gz || [];`,
  'return (gz.length ? gz : [{ chain: null, url: null }]).map((g) => ({ json: g }));',
].join('\n'), 3));
nodes.push({
  parameters: {
    url: '={{ $json.url }}',
    options: { timeout: 60000, response: { response: { responseFormat: 'file' } } },
  },
  id: uuid(), name: N.download, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: at(4),
  retryOnFail: true, maxTries: 2, onError: SOFT,
});
nodes.push(code(N.fname, [
  '// שם קובץ עם סיומת gz, כדי שהפריסה תזהה אותו (כמו בענפי המחירים)',
  'return $input.all().map((item) => {',
  '  if (item.binary?.data) Object.assign(item.binary.data, { fileName: \'stores.xml.gz\', fileExtension: \'gz\', mimeType: \'application/gzip\' });',
  '  return item;',
  '});',
].join('\n'), 5));
const unzip = clone(tpl.unzip);
Object.assign(unzip, { id: uuid(), name: N.unzip, position: at(6), onError: SOFT });
nodes.push(unzip);
const extract = clone(tpl.extract);
Object.assign(extract, { id: uuid(), name: N.extract, position: at(7), onError: SOFT });
nodes.push(extract);
nodes.push(code(N.score, scoreJs.replace('/*CITIES_JSON*/ { cities: {} }', cities), 8));
nodes.push(iff(N.need, '={{ !!$json.gemini }}', 'needGeminiExpansion', 9));
const gem = clone(tpl.gem);
Object.assign(gem, { id: uuid(), name: N.gemini, position: at(10, -160) });
nodes.push(gem);
const backup = clone(tpl.backup);
Object.assign(backup, { id: uuid(), name: N.backup, position: at(10, -340) });
backup.parameters.jsonBody = `={{ JSON.stringify($('${N.score}').first().json.gemini) }}`;
nodes.push(backup);
nodes.push(code(N.answer, read('answer.js'), 11));
nodes.push(supa(N.save, 'expansion_save', '={{ JSON.stringify({ p: $json.payload }) }}', 12));
wf.nodes.push(...nodes);

const link = (from, to, output = 0) => {
  const c = (wf.connections[from] ||= { main: [] });
  while (c.main.length <= output) c.main.push([]);
  c.main[output] = [{ node: to, type: 'main', index: 0 }];
};
link(AFTER, N.due);
link(N.due, N.go);
link(N.go, N.collect, 0);
link(N.go, REPORT_DATA, 1);
link(N.collect, N.gz);
link(N.gz, N.download);
link(N.download, N.fname);
link(N.fname, N.unzip);
link(N.unzip, N.extract);
link(N.extract, N.score);
link(N.score, N.need);
link(N.need, N.gemini, 0);
link(N.need, N.answer, 1);
link(N.gemini, N.answer, 0);
link(N.gemini, N.backup, 1);
link(N.backup, N.answer);
link(N.answer, N.save);
link(N.save, REPORT_DATA);
// "נתוני הדוח" מקבל משני הענפים, ורץ פעם אחת (executeOnce)
if (!tpl.data.executeOnce) throw new Error('נתוני הדוח צריך executeOnce');

// דוח הבוקר: הסוכן ברשימה, הקוד של הסעיף, דילוג בימים בלי ריצה, והענף בלולאה
const report = tpl.report;
let js = report.parameters.jsCode;
const START = '// ---- סוכן ההתרחבות (מיילסטון 20) ----\n';
const END = '// ---- סוף סוכן ההתרחבות ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };
if (!js.includes("{ key: 'expansion'")) {
  const line = "  { key: 'review', name: 'סוקר קוד', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'expansion', name: 'התרחבות', active: true },\n");
}
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + read('report-section.js') + END + "\nlet html = '<div dir=\"rtl\"");
if (!js.includes("agent.key === 'expansion' && !data.expansion_run")) {
  const loop = 'for (const agent of AGENTS) {\n  const mine = events.filter((e) => e.agent === agent.key);\n';
  must(loop);
  js = js.replace(loop, loop + "  // ההתרחבות רצה פעם בחודש: בשאר הימים אין סעיף\n  if (agent.key === 'expansion' && !data.expansion_run) continue;\n");
}
if (!js.includes("agent.key === 'expansion') {")) {
  must('  } else if (mine.length) {\n');
  js = js.replace('  } else if (mine.length) {\n', "  } else if (agent.key === 'expansion') {\n    body += expansionSection();\n  } else if (mine.length) {\n");
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log(`נוספו ${nodes.length} צמתי התרחבות. ${wf.nodes.length} צמתים בקובץ.`);
