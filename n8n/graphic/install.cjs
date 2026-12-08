// מכניס את הגרפיקאי (מיילסטונים 27 ו-29) ל-n8n/daily-prices.json. אפשר להריץ שוב: מה שכבר קיים מוחלף ולא נוסף פעמיים.
// הרצה מתיקיית הפרויקט: node n8n/graphic/install.cjs   ואחר כך: python n8n/build-import.py
//
// השרשרת אחרי השינוי:
//   נתוני הדוח → סטטוס: גרפיקאי עובד → סוכנים: גרפיקאי, ייחוס → סוכנים: גרפיקאי, שמירת ייחוס → סוכנים: גרפיקאי
//   → דוח הבוקר → שליחת דוח הבוקר (עם הקבצים, אם יש מוצר חדש)
//   → סימון נשלח → סוכנים: גרפיקאי, שמירה → סטטוס: גרפיקאי סיים → נשלח היום
// תקלה בצמתי הגרפיקאי לא עוצרת את הדוח: דוח הבוקר קורא את הנתונים מ"נתוני הדוח" בשמו.
// אין כאן סוד: ה-Credential נלקח מצומת "סוכנים: נתוני הדוח".
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'daily-prices.json');
const wf = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const byName = (n) => wf.nodes.find((x) => x.name === n);
const need = (n) => { const x = byName(n); if (!x) throw new Error('חסר צומת: ' + n); return x; };
const conns = wf.connections;

const DATA = 'סוכנים: נתוני הדוח';
const REPORT = 'סוכנים: דוח הבוקר';
const SEND = 'סוכנים: שליחת דוח הבוקר';
const MARKED = 'סוכנים: סימון נשלח';
const SENT_TODAY = 'סוכנים: נשלח היום';
const S_WORK = 'סטטוס: גרפיקאי עובד';
const REFS = 'סוכנים: גרפיקאי, ייחוס';
const REFS_SAVE = 'סוכנים: גרפיקאי, שמירת ייחוס';
const AGENT = 'סוכנים: גרפיקאי';
const SAVE = 'סוכנים: גרפיקאי, שמירה';
const S_DONE = 'סטטוס: גרפיקאי סיים';
const RPC = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/';
const CREDS = need(DATA).credentials;
const [x0, y0] = need(DATA).position;

// הקוד של הגרפיקאי, עם התבנית מהדשבורד (admin/js/graphic-prompts.js) במקום השורה GRAPHIC_PROMPTS
function agentCode() {
  const shared = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'js', 'graphic-prompts.js'), 'utf8').replace(/^export /gm, '');
  const code = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
  if (!code.includes('/* GRAPHIC_PROMPTS */')) throw new Error('חסרה השורה GRAPHIC_PROMPTS ב-agent.js');
  return code.replace('/* GRAPHIC_PROMPTS */', () => '// ---- admin/js/graphic-prompts.js ----\n' + shared + '// ---- סוף graphic-prompts.js ----');
}

// ---------- הצמתים ----------
function http(id, name, position, fn, body) {
  return {
    id, name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position,
    parameters: {
      method: 'POST', url: RPC + fn, authentication: 'predefinedCredentialType', nodeCredentialType: 'supabaseApi',
      sendBody: true, specifyBody: 'json', jsonBody: body, options: { timeout: 15000 },
    },
    credentials: CREDS, executeOnce: true, onError: 'continueRegularOutput', retryOnFail: true, maxTries: 2, waitBetweenTries: 3000,
  };
}
const fresh = `$('${AGENT}').first().json.graphic_file`;
const nodes = [
  http('gr-s-w', S_WORK, [x0 + 120, y0 + 200], 'agent_status_set',
    "={{ JSON.stringify({ p_agent: 'graphic', p_state: 'working', p_task: 'מחפש תמונות ייחוס ומכין את קובץ הפרומפטים', p_progress: 0 }) }}"),
  {
    id: 'gr-refs', name: REFS, type: 'n8n-nodes-base.code', typeVersion: 2, position: [x0 + 360, y0 + 400],
    parameters: { jsCode: fs.readFileSync(path.join(__dirname, 'refs.js'), 'utf8') },
    executeOnce: true, onError: 'continueRegularOutput',
  },
  http('gr-refs-save', REFS_SAVE, [x0 + 600, y0 + 400], 'graphic_refs',
    `={{ JSON.stringify({ p: $('${REFS}').first().json.updates || [] }) }}`),
  {
    id: 'gr-agent', name: AGENT, type: 'n8n-nodes-base.code', typeVersion: 2, position: [x0 + 840, y0 + 400],
    parameters: { jsCode: agentCode() },
    executeOnce: true, onError: 'continueRegularOutput',
  },
  http('gr-save', SAVE, [x0 + 840, y0 + 200], 'graphic_save',
    `={{ JSON.stringify({ p_ids: (${fresh} || {}).attached ? ${fresh}.fresh_ids : [], p_waiting: (${fresh} || {}).waiting || 0, p_attached: Boolean((${fresh} || {}).attached) }) }}`),
  http('gr-s-d', S_DONE, [x0 + 1080, y0 + 200], 'agent_status_set',
    `={{ JSON.stringify(${fresh} ? { p_agent: 'graphic', p_state: 'done', p_progress: 1, p_message: ${fresh}.waiting ? (${fresh}.waiting + ' מוצרים מחכים לתמונה' + (${fresh}.refs ? ', ' + ${fresh}.refs + ' תמונות ייחוס' : '') + (${fresh}.attached ? ', הקבצים צורפו לדוח' : '')) : 'אין מוצרים שמחכים לתמונה' } : { p_agent: 'graphic', p_state: 'failed', p_progress: 1, p_message: 'הקובץ לא נבנה. הדוח נשלח בלי הסעיף' }) }}`),
];
for (const n of nodes) {
  const i = wf.nodes.findIndex((x) => x.name === n.name);
  if (i >= 0) wf.nodes[i] = n; else wf.nodes.push(n);
}

// ---------- החיבורים ----------
const link = (from, to) => { conns[from] = { main: [[{ node: to, type: 'main', index: 0 }]] }; };
link(DATA, S_WORK);
link(S_WORK, REFS);
link(REFS, REFS_SAVE);
link(REFS_SAVE, AGENT);
link(AGENT, REPORT);
link(MARKED, SAVE);
link(SAVE, S_DONE);
link(S_DONE, SENT_TODAY);

// ---------- דוח הבוקר ----------
const report = need(REPORT);
let js = report.parameters.jsCode;
const must = (s) => { if (!js.includes(s)) throw new Error('לא נמצא בדוח: ' + s); };

// הנתונים מ"נתוני הדוח" בשמו. מהגרפיקאי: הרשימה עם תמונות הייחוס, ומה שהוא עשה (graphic_file)
const DATA_NEW = `const data = { ...$('${DATA}').first().json, graphic: $input.first().json.graphic || $('${DATA}').first().json.graphic, graphic_file: $input.first().json.graphic_file || null };`;
const dataLine = js.split('\n').find((l) => l.startsWith('const data = '));
if (!dataLine) throw new Error('לא נמצא בדוח: const data =');
js = js.replace(dataLine, () => DATA_NEW);

// הסוכן ברשימה, אחרי הרחבת הקטלוג
if (!js.includes("{ key: 'graphic'")) {
  const line = "  { key: 'catalog', name: 'הרחבת קטלוג', active: true },\n";
  must(line);
  js = js.replace(line, line + "  { key: 'graphic', name: 'הגרפיקאי', active: true },\n");
}
// הקוד של הסעיף
const START = '// ---- הגרפיקאי (מיילסטון 27) ----\n';
const END = '// ---- סוף הגרפיקאי ----\n';
if (js.includes(START)) js = js.slice(0, js.indexOf(START)) + js.slice(js.indexOf(END) + END.length);
must("let html = '<div dir=\"rtl\"");
const section = fs.readFileSync(path.join(__dirname, 'report-section.js'), 'utf8');
js = js.replace("let html = '<div dir=\"rtl\"", () => START + section + END + "\nlet html = '<div dir=\"rtl\"");
// הענף בלולאה
if (!js.includes("agent.key === 'graphic'")) {
  must('  } else if (mine.length) {\n');
  js = js.replace('  } else if (mine.length) {\n', "  } else if (agent.key === 'graphic') {\n    body += graphicSection();\n  } else if (mine.length) {\n");
}
// הקבצים (prompts, refs) עוברים לצומת השליחה
const RET_OLD = '    ids: (data.events || []).map((e) => e.id),\n  },\n}];';
const RET_27 = '    ids: (data.events || []).map((e) => e.id),\n  },\n  ...($input.first().binary?.prompts ? { binary: { prompts: $input.first().binary.prompts } } : {}),\n}];';
const RET_NEW = '    ids: (data.events || []).map((e) => e.id),\n  },\n  ...($input.first().binary?.prompts ? { binary: { ...$input.first().binary } } : {}),\n}];';
if (js.includes(RET_27)) js = js.replace(RET_27, () => RET_NEW);
if (!js.includes(RET_NEW)) { must(RET_OLD); js = js.replace(RET_OLD, () => RET_NEW); }
report.parameters.jsCode = js;

// ---------- המייל: מצרף רק את הקבצים שקיימים ----------
need(SEND).parameters.options.attachments = "={{ ['prompts', 'refs'].filter((k) => $binary[k]).join(',') }}";

fs.writeFileSync(FILE, JSON.stringify(wf, null, 2) + '\n');
console.log(`הגרפיקאי נוסף ל-n8n. ${wf.nodes.length} צמתים בקובץ.`);
