// הגרפיקאי: הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// data.graphic: המוצרים שמחכים לתמונה. data.graphic_file: מה הצומת "סוכנים: גרפיקאי" עשה (האם הקובץ צורף).
const TO_ADD = 'https://cartwise-admin-phi.vercel.app/#approvals/catalog/to_add';
function graphicSection() {
  const list = Array.isArray(data.graphic) ? data.graphic : [];
  const file = data.graphic_file;
  if (!list.length) return '<p>אין מוצרים שמחכים לתמונה.</p>';
  let body = `<p>${list.length === 1 ? 'מוצר אחד מחכה' : list.length + ' מוצרים מחכים'} לתמונה.</p><ol>`
    + list.map((x) => `<li>${esc(x.name)} ${esc(x.size || '')} <span style="color:#667085">(${esc(x.barcode)})</span>`
      + (x.sent_at ? '' : ' <b style="color:#027A48">חדש</b>') + '</li>').join('')
    + '</ol>';
  body += !file
    ? '<p style="color:#B54708">הגרפיקאי לא הצליח לבנות את הקובץ היום. אפשר להוריד אותו מהדשבורד.</p>'
    : file.attached
    ? `<p><b>קובץ הפרומפטים מצורף למייל הזה</b> (${esc(file.file_name)}): פרומפט אחד לכל המוצרים, ופרומפט לכל מוצר בנפרד.</p>`
    : '<p>הקובץ כבר נשלח בדוח קודם, ואין מוצר חדש מאז.</p>';
  body += `<p style="font-size:13px;color:#475467">את התמונות מעלים בדשבורד, ושם אפשר גם להוריד את הקובץ מחדש. `
    + `<a href="${TO_ADD}">פתיחת מסך "להוספה"</a></p>`;
  return body;
}
