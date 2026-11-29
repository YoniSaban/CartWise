// סוקר הקוד: הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// הסוקר רץ בשיחה עם Claude לפני כל דחיפה של קוד (לא ב-n8n). כאן רק מציגים מה נשמר ב-review_findings וב-review_runs.
// ממצא קריטי באדום ובראש הסעיף. ממצא פתוח (קריטי או חשוב) חוזר כל יום עד שמסמנים fixed או ignored.
const REVIEW_SEV = { high: 'קריטי', medium: 'חשוב', low: 'שיפור' };
function reviewTable(list) {
  const rows = list.sort((a, b) => (SEV_ORDER[a.detail.severity] - SEV_ORDER[b.detail.severity]) || a.ref_id - b.ref_id).map((e, i) => {
    const d = e.detail;
    const sev = d.severity === 'high' ? `<b style="color:#B42318">${REVIEW_SEV.high}</b>` : REVIEW_SEV[d.severity] || esc(d.severity);
    const where = esc(d.file || '') + (d.line ? `<span style="color:#667085">:${d.line}</span>` : '');
    return `<tr style="background:${SEV_COLOR[d.severity] || '#fff'}"><td>${i + 1}</td><td>${e.ref_id}</td><td>${sev}</td>`
      + `<td style="direction:ltr;text-align:right">${where}</td><td>${esc(d.text)}</td><td>${esc(d.fix || '')}</td><td>${waitCell(e)}</td></tr>`;
  });
  return `<table ${table}>${th(["מס'", 'מזהה', 'דרגה', 'קובץ', 'הבעיה', 'התיקון', 'ממתין'])}${rows.join('')}</table>`;
}
function reviewSection(mine) {
  let body = '';
  const findings = mine.filter((e) => e.ref_table === 'review_findings');
  const runs = mine.filter((e) => e.ref_table === 'review_runs');
  const other = mine.filter((e) => !findings.includes(e) && !runs.includes(e));
  const high = findings.filter((e) => e.detail.severity === 'high' && e.kind === 'action');
  if (high.length) {
    body += `<p style="color:#B42318;font-weight:bold">⚠ ${high.length === 1 ? 'ממצא קריטי אחד' : high.length + ' ממצאים קריטיים'} בקוד</p>`;
  }
  for (const r of runs) {
    const d = r.detail;
    const when = new Date(d.run_at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    const what = d.scope === 'all' ? `סקירה של כל הקוד (${d.files} קבצים)` : `סקירה לפני דחיפה (${d.files} קבצים)`;
    const found = d.findings ? `${d.findings} ממצאים חדשים` : 'לא נמצאו בעיות חדשות';
    body += `<p>${what} ב-${esc(when)}, גרסה ${esc(d.commit || '')}: ${found}.${d.blocked ? ' <b style="color:#B42318">הדחיפה נעצרה.</b>' : ''}</p>`;
  }
  if (findings.length) {
    body += block(findings, reviewTable)
      + `<p style="font-size:13px;color:#475467">אחרי תיקון, או אם זה בכוונה: בעורך הטבלאות, בטבלה review_findings, מחפשים לפי המזהה, ובעמודה status כותבים fixed או ignored. `
      + `<a href="${EDITOR}">פתיחת עורך הטבלאות</a></p>`;
  }
  if (other.length) body += block(other, titlesList);
  return body || '<p>לא היו דחיפות של קוד מאז הדוח הקודם, ואין ממצאים פתוחים.</p>';
}
