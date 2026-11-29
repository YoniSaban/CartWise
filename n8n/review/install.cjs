// מכניס את סעיף סוקר הקוד (מיילסטון 19) לדוח הבוקר ב-n8n/daily-prices.json. אפשר להריץ שוב: הסעיף הישן מוחלף.
// הרצה מתיקיית הפרויקט: node n8n/review/install.cjs   ואחר כך: python n8n/build-import.py
// אין צמתים חדשים: הסוקר רץ בשיחה עם Claude. הדוח קורא את הממצאים מ-agent_morning_report() (supabase/review.sql).
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'daily-prices.json');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const report = wf.nodes.find((n) => n.name === 'סוכנים: דוח הבוקר');
if (!report) throw new Error('חסר צומת: סוכנים: דוח הבוקר');

let js = report.parameters.jsCode;
const START = '// ---- סוקר הקוד (מיילסטון 19) ----\n';
const END = '// ---- סוף סוקר הקוד ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

// הסוכן ברשימה, אחרי הריקולים
if (!js.includes("{ key: 'review'")) {
  const line = "  { key: 'recall', name: 'ריקולים', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'review', name: 'סוקר קוד', active: true },\n");
}
// הקוד של הסעיף, לפני בניית ה-HTML
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + fs.readFileSync(path.join(__dirname, 'report-section.js'), 'utf8') + END + "\nlet html = '<div dir=\"rtl\"");
// הענף בלולאה
if (!js.includes("agent.key === 'review'")) {
  must('  } else if (mine.length) {\n');
  js = js.replace('  } else if (mine.length) {\n', "  } else if (agent.key === 'review') {\n    body += reviewSection(mine);\n  } else if (mine.length) {\n");
}
// נושא המייל
if (!js.includes('ממצא קריטי בקוד')) {
  const subj = "      + (events.some((e) => e.agent === 'recall' && e.kind === 'info' && e.ref_table === 'product_recalls') ? ' ⚠ ריקול חדש באתר' : ''),";
  must(subj);
  js = js.replace(subj, subj.slice(0, -1) + "\n      + (events.some((e) => e.agent === 'review' && e.kind === 'action' && e.detail?.severity === 'high') ? ' ⚠ ממצא קריטי בקוד' : ''),");
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log('סעיף סוקר הקוד נוסף לדוח הבוקר.');
