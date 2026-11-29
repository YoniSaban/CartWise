// סוכן הריקולים: הסעיף בדוח הבוקר. install.js מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// ריקול חדש שמוצג באתר: באדום, בראש הסעיף. התאמה לא ודאית: טבלה לאישור. בסוף: מה מוצג באתר עכשיו, וכמה כתבות נבדקו.
const recallDay = (d) => (d ? new Date(d).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric' }) : '');
const recallLink = (d) => {
  const meta = [d.source, recallDay(d.published_at)].filter(Boolean).map(esc).join(', ');
  return `<a href="${esc(d.url)}">${esc(d.title)}</a>` + (meta ? ` <span style="color:#667085">(${meta})</span>` : '');
};
function recallsTable(list) {
  const rows = list.map((e, i) => {
    const d = e.detail;
    return `<tr><td>${i + 1}</td><td>${e.ref_id}</td><td>${esc(d.product_name)}<br><span style="color:#667085">${esc(d.barcode)}</span></td>`
      + `<td>${recallLink(d)}</td><td>${esc(d.reason)}</td><td>${waitCell(e)}</td></tr>`;
  });
  return `<table ${table}>${th(["מס'", 'מזהה', 'מוצר', 'כתבה', 'למה', 'ממתין'])}${rows.join('')}</table>`;
}
function recallSection(mine) {
  let body = '';
  const shown = mine.filter((e) => e.ref_table === 'product_recalls' && e.kind === 'info');
  const pending = mine.filter((e) => e.ref_table === 'product_recalls' && e.kind === 'action');
  const other = mine.filter((e) => !shown.includes(e) && !pending.includes(e));
  if (shown.length) {
    body += `<div style="background:#FEF3F2;border:2px solid #B42318;padding:8px 12px;margin:8px 0"><p style="color:#B42318;font-weight:bold;margin:0 0 6px">⚠ ריקול חדש: ${shown.length === 1 ? 'מוצר אחד מסומן' : shown.length + ' מוצרים מסומנים'} עכשיו באתר</p><ol style="margin:0">`
      + shown.map((e) => `<li><b>${esc(e.detail.product_name)}</b>: ${recallLink(e.detail)}<br><span style="color:#475467">${esc(e.detail.reason)}</span></li>`).join('')
      + '</ol></div><p style="font-size:13px;color:#475467">התאמה שגויה: בעורך הטבלאות, בטבלה product_recalls, בעמודה status כותבים rejected, והסימון יורד מהאתר מייד.</p>';
  }
  if (pending.length) {
    body += `<h4>אולי ריקול: ממתין לאישור שלך (${pending.length})</h4>${block(pending, recallsTable)}`
      + `<p style="font-size:13px;color:#475467">איך מאשרים: בעורך הטבלאות, בטבלה product_recalls, מחפשים לפי המזהה, ובעמודה status כותבים approved (מסמן באתר) או rejected. `
      + `<a href="${EDITOR}">פתיחת עורך הטבלאות</a></p>`;
  }
  if (other.length) body += block(other, titlesList);
  const active = (data.recall_active || []).filter((r) => !shown.some((e) => e.ref_id === r.id));
  if (active.length) {
    body += `<p><b>מסומנים באתר כרגע (${active.length})</b></p><ol>`
      + active.map((r) => `<li>${esc(r.product_name)} (${r.id}): ${recallLink(r)}, עוד ${Math.max(0, r.days_left)} ימים</li>`).join('')
      + '</ol><p style="font-size:13px;color:#475467">הסימון יורד לבד 30 יום אחרי הכתבה. לסיים קודם: בעמודה status כותבים ended.</p>';
  }
  const run = data.recall_run;
  if (!run) body += '<p style="color:#B54708">הסוכן לא רץ היום (אתרי החדשות לא ענו). הוא ינסה שוב מחר.</p>';
  else {
    const s = run.summary || {};
    if (!run.google_ok) body += `<p style="color:#B54708">Google News לא ענה${s.google_error ? ' (' + esc(s.google_error) + ')' : ''}. נבדק ה-RSS הישיר של ynet, mako, ישראל היום ו-וואלה.</p>`;
    if (!run.gemini_ok) body += '<p style="color:#B54708">Gemini לא ענה היום. כל התאמה שנמצאה בקוד ממתינה לאישור שלך, ושום דבר לא סומן באתר בלי אישור.</p>';
    if (!shown.length && !pending.length) body += `<p>נבדקו ${s.articles || 0} כתבות ריקול חדשות. אף אחת לא על מוצר מהקטלוג.</p>`;
    else body += `<p style="color:#475467;font-size:13px">נבדקו ${s.articles || 0} כתבות ריקול חדשות.</p>`;
    if (s.overflow) body += `<p style="color:#B54708">${s.overflow} כתבות נוספות ייבדקו מחר.</p>`;
  }
  return body;
}
