// מכניס את הסעיף של גרשון (סוקר ה-UX/UI, 13.12.2026) לדוח הבוקר ב-n8n/daily-prices.json. אפשר להריץ שוב: הסעיף הישן מוחלף.
// הרצה מתיקיית הפרויקט: node n8n/ux/install.cjs
// אין צמתים חדשים: גרשון רץ בשיחה עם Claude. הדוח קורא את הממצאים מ-agent_morning_report() (supabase/ux-review.sql).
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'daily-prices.json');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const report = wf.nodes.find((n) => n.name === 'סוכנים: דוח הבוקר');
if (!report) throw new Error('חסר צומת: סוכנים: דוח הבוקר');

let js = report.parameters.jsCode;
const START = '// ---- גרשון, סוקר UX/UI ----\n';
const END = '// ---- סוף גרשון ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

// הסוכן ברשימה, אחרי סבתא
if (!js.includes("{ key: 'ux'")) {
  const line = "  { key: 'quality', name: 'בודקת איכות (סבתא)', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'ux', name: 'סוקר UX/UI (גרשון)', active: true },\n");
}
// הקוד של הסעיף, לפני בניית ה-HTML
must("let html = '<div dir=\"rtl\"");
js = js.replace("let html = '<div dir=\"rtl\"", START + fs.readFileSync(path.join(__dirname, 'report-section.js'), 'utf8') + END + "\nlet html = '<div dir=\"rtl\"");
// גרשון רץ לפי בקשה: בלי ריצה חדשה ובלי פריט פתוח, אין סעיף
if (!js.includes("agent.key === 'ux' && !mine.length")) {
  const skip = "  if (agent.key === 'privacy' && !mine.length) continue;\n";
  must(skip);
  js = js.replace(skip, skip + "  // גרשון רץ לפי בקשה: בלי ריצה חדשה ובלי פריט פתוח, אין סעיף\n  if (agent.key === 'ux' && !mine.length) continue;\n");
}
// הענף בלולאה
if (!js.includes("agent.key === 'ux') {")) {
  must('  } else if (mine.length) {\n');
  js = js.replace('  } else if (mine.length) {\n', "  } else if (agent.key === 'ux') {\n    body += uxSection(mine);\n  } else if (mine.length) {\n");
}
report.parameters.jsCode = js;

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log('הסעיף של גרשון נוסף לדוח הבוקר.');
