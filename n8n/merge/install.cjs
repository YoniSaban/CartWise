// איחוד הסוכנים (16.12.2026, spec/plans/agents-merge.md): 13 סוכנים הופכים ל-10. אפשר להריץ שוב: אותה תוצאה.
// הרצה מתיקיית הפרויקט: node n8n/merge/install.cjs [קובץ]   (בלי קובץ: n8n/daily-prices.json. עם קובץ: ייצוא מהשרת בענן)
// מריצים אחרון. אחרי הרצה של n8n/privacy/install.cjs מריצים גם את הקובץ הזה, כי הוא קובע את הסדר ואת הסעיפים.
// הסדר: התאמה → בודק ההתאמות → קטלוג → ריקולים → התרחבות → פרטיות → שומר התקינות → נתוני הדוח
// כל שלב ממשיך לכתוב לסטטוס, לריצות ולממצאים שלו (match_check, graphic, privacy). רק הדוח והדשבורד מציגים סוכן אחד.
const fs = require('fs');
const path = require('path');

const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'daily-prices.json');
const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const wf = Array.isArray(raw) ? raw[0] : raw;
const node = (name) => {
  const n = wf.nodes.find((x) => x.name === name);
  if (!n) throw new Error('חסר צומת: ' + name);
  return n;
};

// ---------- הסדר ----------
const link = (from, to, output = 0) => {
  node(from);
  node(to);
  const c = (wf.connections[from] ||= { main: [] });
  while (c.main.length <= output) c.main.push([]);
  c.main[output] = [{ node: to, type: 'main', index: 0 }];
};
link('סטטוס: התאמה סיים', 'סטטוס: בודק התאמות עובד');
link('סטטוס: בודק התאמות סיים', 'סטטוס: קטלוג עובד');
link('סוכנים: פרטיות, לרוץ?', 'סטטוס: שומר התקינות עובד', 1);
link('סטטוס: פרטיות סיים', 'סטטוס: שומר התקינות עובד');
link('סטטוס: שומר התקינות סיים', 'סוכנים: נתוני הדוח');

// ---------- סטטוסים ----------
// סוכן ההתאמה: כשהמועמדים לא נטענו הסטטוס "נכשל" (קודם נכתב "סיים")
node('סטטוס: התאמה סיים').parameters.jsonBody = "={{ JSON.stringify((() => { const e = $json.error ? ($json.error.message || $json.error.description || $json.error) : $('סוכנים: התאמת מוצרים').first().json.failed; return { p_agent: 'product_match', p_state: e ? 'failed' : 'done', p_progress: 1, p_message: e ? String(e).slice(0, 300) : null }; })()) }}";
{
  const n = node('סטטוס: קטלוג סיים');
  n.parameters.jsonBody = n.parameters.jsonBody.replace('לא היה צריך לרוץ היום (רץ ביום ראשון)', 'כבר רץ היום');
}

// ---------- דוח הבוקר ----------
const report = node('סוכנים: דוח הבוקר');
let js = report.parameters.jsCode;
const swap = (a, b) => {
  if (js.includes(b)) return;
  if (js.split(a).length !== 2) throw new Error('לא נמצא פעם אחת בדוח: ' + a.slice(0, 80));
  js = js.replace(a, () => b);
};
// הסעיפים מהקבצים בריפו
for (const [start, end, dir] of [
  ['// ---- שומר הפרטיות (מיילסטון 32) ----\n', '// ---- סוף שומר הפרטיות ----\n', 'privacy'],
  ['// ---- בודק ההתאמות ----\n', '// ---- סוף בודק ההתאמות ----\n', 'match-check'],
  ['// ---- שומר התקינות ----\n', '// ---- סוף שומר התקינות ----\n', 'health'],
]) {
  const i = js.indexOf(start);
  const j = js.indexOf(end);
  if (i < 0 || j < i) throw new Error('לא נמצא סעיף בדוח: ' + dir);
  js = js.slice(0, i) + start + fs.readFileSync(path.join(__dirname, '..', dir, 'report-section.js'), 'utf8').replace(/\r\n/g, '\n') + js.slice(j);
}
// הרשימה: part = כותרת המשנה של השלב, under = השלב השני, באותו סעיף של הסוכן שמעליו
{
  const i = js.indexOf('const AGENTS = [\n');
  const j = js.indexOf('\n];', i);
  if (i < 0 || j < 0) throw new Error('לא נמצאה רשימת הסוכנים');
  const line = (key, name, extra = '') => `  { key: '${key}', name: '${name}', active: true${extra} },`;
  js = js.slice(0, i) + ['const AGENTS = [',
    line('health', 'האינסטלטור', ", part: 'תקינות ועלויות'"),
    line('privacy', 'האינסטלטור', ", part: 'פרטיות והרשאות', under: true"),
    line('community', 'מנהל קהילה'),
    line('promos', 'מבצעים'),
    line('product_match', 'Mr. OCD, התאמות', ", part: 'התאמות חדשות'"),
    line('match_check', 'Mr. OCD, התאמות', ", part: 'בדיקת ההתאמות, הגדלים והמחירים', under: true"),
    line('catalog', 'קטלוג ותמונות', ", part: 'הצעות למוצרים חדשים'"),
    line('graphic', 'קטלוג ותמונות', ", part: 'תמונות למוצרים שאושרו', under: true"),
    line('quality', 'סבתא, נגישות'),
    line('ux', 'גרשון, UX/UI'),
    line('recall', 'ריקולים'),
    line('review', 'סוקר קוד'),
    line('expansion', 'התרחבות'),
  ].join('\n') + js.slice(j);
}
js = js.replace("  // שומר הפרטיות רץ פעם בשבוע: בשאר הימים, בלי ממצא פתוח, אין סעיף\n  if (agent.key === 'privacy' && !mine.length) continue;\n", '');
swap('  html += `<h3 style="margin-top:24px">${esc(agent.name)}</h3>`;\n',
  '  if (!agent.under) html += `<h3 style="margin-top:24px">${esc(agent.name)}</h3>`;\n'
  + '  if (agent.part) html += `<h4 style="margin:12px 0 4px;color:#344054;border-bottom:1px solid #EAECF0">${esc(agent.part)}</h4>`;\n');
swap('ההצעות של השבוע יגיעו מחר', 'ההצעות יגיעו מחר');
swap('<p>השבוע הוצעו ', '<p>היום הוצעו ');
// גרשון בודק עכשיו גם שהאתר עובד: בעיה חמורה שלו מופיעה בכותרת המייל, כמו של סבתא
swap("(events.some((e) => e.agent === 'quality' && e.kind === 'action' && e.detail?.severity === 'high')",
  "(events.some((e) => (e.agent === 'quality' || (e.agent === 'ux' && e.detail?.kind !== 'idea')) && e.kind === 'action' && e.detail?.severity === 'high')");
report.parameters.jsCode = js;
new (Object.getPrototypeOf(async function () {}).constructor)(js); // בדיקת תחביר

fs.writeFileSync(FILE, JSON.stringify(raw, null, 2) + '\n');
console.log('איחוד הסוכנים הותקן ב-' + path.basename(FILE) + ': ' + wf.nodes.length + ' צמתים.');
