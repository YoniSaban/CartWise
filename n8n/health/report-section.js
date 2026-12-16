// שומר התקינות והעלויות (14.12.2026): הסעיף בראש דוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר".
// הכל תקין: שורה ירוקה אחת. בעיה או אזהרה: אדום, וטבלה רק של מה שלא תקין.
const HG_AGENT = {
  community: 'מנהל קהילה', promos: 'מבצעים', product_match: 'Mr. OCD, מציאת התאמות', catalog: 'קטלוג ותמונות, הצעות', quality: 'סבתא',
  recalls: 'ריקולים', review: 'סוקר קוד', expansion: 'התרחבות', graphic: 'קטלוג ותמונות, תמונות', privacy: 'האינסטלטור, פרטיות',
  match_check: 'Mr. OCD, בדיקת התאמות', ux: 'גרשון',
};
const HG_LINK = 'https://admin.cartwise.co.il/#agents/health';
function healthSection(mine) {
  const runs = mine.filter((e) => e.ref_table === 'health_runs' && e.detail);
  const run = runs[runs.length - 1];
  if (!run) {
    return '<p style="color:#B42318;font-weight:bold">⚠ האינסטלטור (שומר התקינות) לא רץ היום. כדאי לבדוק את n8n בענן.</p>';
  }
  const d = run.detail;
  const checks = Array.isArray(d.checks) ? d.checks : [];
  const bad = checks.filter((c) => c.status !== 'ok');
  const cost = `OpenAI בערך $${esc(d.openai_usd ?? 0)} החודש (הערכה) · Supabase ${esc(d.db_mb ?? '?')}MB`;
  if (!bad.length) {
    return `<p style="color:#067647;font-weight:bold">✓ הכל תקין: האתר, הדשבורד, Supabase ו-Vercel עונים, כל הסניפים התעדכנו היום, והסוכנים רצו.</p>`
      + `<p style="color:#475467">${cost}</p>`;
  }
  const head = d.problems
    ? `<p style="color:#B42318;font-weight:bold">⚠ ${d.problems === 1 ? 'בעיה אחת' : d.problems + ' בעיות'} במערכת${d.warnings ? (d.warnings === 1 ? ' ועוד אזהרה אחת' : ` ועוד ${d.warnings} אזהרות`) : ''}</p>`
    : `<p style="color:#B54708;font-weight:bold">${d.warnings === 1 ? 'אזהרה אחת' : d.warnings + ' אזהרות'}</p>`;
  const rows = bad.map((c, i) => {
    const sev = c.status === 'fail' ? '<b style="color:#B42318">בעיה</b>' : '<span style="color:#B54708">אזהרה</span>';
    return `<tr style="background:${c.status === 'fail' ? '#FEF3F2' : '#FFFAEB'}"><td>${i + 1}</td><td>${sev}</td><td>${esc(c.group)}</td>`
      + `<td>${esc(HG_AGENT[c.name] || c.name)}</td><td>${esc(c.text)}</td></tr>`;
  });
  return head + `<table ${table}>${th(["מס'", 'דרגה', 'תחום', 'מה', 'מה נמצא'])}${rows.join('')}</table>`
    + `<p style="color:#475467">${cost}. השומר רק מדווח. <a href="${HG_LINK}">לחדר הבקרה</a></p>`;
}
