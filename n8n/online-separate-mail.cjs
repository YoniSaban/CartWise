// מיילסטון 40: בשני המיילים של daily-prices (טבלת המוצרים, ומי לא התעדכן עד 09:00) רשת אונליין מופיעה תחת "אונליין" ולא תחת עיר.
// node n8n/online-separate-mail.cjs <קלט> <פלט>. עובד על ייצוא מהענן (מערך) ועל הקובץ בריפו. הרצה שנייה לא משנה כלום.
const fs = require("fs");
const [, , input, output] = process.argv;
const raw = fs.readFileSync(input, "utf8");
const data = JSON.parse(raw);
const wf = Array.isArray(data) ? data[0] : data;

const LOAD = "const chains = await get(BASE + 'data/chains.json?t=' + Date.now());";
const MARK = "// רשת אונליין: \"אונליין\" במקום עיר (מיילסטון 40)\nfor (const c of chains) if (c.online) c.city = 'אונליין';";
const HEAD = "<th>מס'</th><th>עיר</th><th>רשת</th>";
const EDITS = {
  "מייל: מי לא התעדכן עד 09:00": [[LOAD, `${LOAD}\n${MARK}`, 1], [HEAD, HEAD.replace("עיר", "עיר / אונליין"), 1]],
  "מייל: טבלת מוצרים": [
    [LOAD, `${LOAD}\n${MARK}`, 1],
    [HEAD, HEAD.replace("עיר", "עיר / אונליין"), 2],
    ["late.push(`${c.name} ${c.city || ''}`.trim())", "late.push(c.online ? c.name : `${c.name} ${c.city || ''}`.trim())", 1],
    ["אין סל אוטומטי לעיר הזו כרגע.", "אין סל אוטומטי כרגע.", 1],
  ],
};
for (const [name, edits] of Object.entries(EDITS)) {
  const node = wf.nodes.find((n) => n.name === name);
  if (!node) throw new Error(`אין צומת: ${name}`);
  let code = node.parameters.jsCode;
  if (code.includes(MARK)) { console.log("כבר מעודכן:", name); continue; }
  for (const [from, to, times] of edits) {
    const n = code.split(from).length - 1;
    if (n !== times) throw new Error(`${name}: נמצא ${n} פעמים במקום ${times}: ${from.slice(0, 60)}`);
    code = code.split(from).join(to);
  }
  new (Object.getPrototypeOf(async function () {}).constructor)(code); // בדיקת תחביר
  node.parameters.jsCode = code;
  console.log("עודכן:", name);
}
const indent = /^[[{]\r?\n( +)/.exec(raw)?.[1].length ?? 0;
fs.writeFileSync(output, JSON.stringify(data, null, indent) + (raw.endsWith("\n") ? "\n" : ""));
