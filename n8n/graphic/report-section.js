// הגרפיקאי: הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// data.graphic: המוצרים שמחכים לתמונה, עם תמונת הייחוס אם נמצאה (מיילסטון 29).
// data.graphic_file: מה הצומת "סוכנים: גרפיקאי" עשה (האם הקבצים צורפו).
const TO_ADD = 'https://cartwise-admin-phi.vercel.app/#approvals/catalog/to_add';
function graphicSection() {
  const list = Array.isArray(data.graphic) ? data.graphic : [];
  const file = data.graphic_file;
  if (!list.length) return '<p>אין מוצרים שמחכים לתמונה.</p>';
  let body = `<p>${list.length === 1 ? 'מוצר אחד מחכה' : list.length + ' מוצרים מחכים'} לתמונה.</p><ol>`
    + list.map((x) => `<li>${esc(x.name)} ${esc(x.size || '')} <span style="color:#667085">(${esc(x.barcode)})</span>`
      + (x.sent_at ? '' : ' <b style="color:#027A48">חדש</b>')
      + (x.ref_image_url ? ` · <a href="${esc(x.ref_image_url)}">תמונת ייחוס</a>` : ' · <span style="color:#B54708">בלי תמונת ייחוס</span>')
      + '</li>').join('')
    + '</ol>';
  if (!file) {
    body += '<p style="color:#B54708">הגרפיקאי לא הצליח לבנות את הקבצים היום. אפשר להוריד אותם מהדשבורד.</p>';
  } else if (file.attached) {
    body += `<p><b>מצורף למייל:</b> קובץ הפרומפטים (${esc(file.file_name)})`
      + (file.refs_name ? ` וקובץ ZIP עם ${file.refs === 1 ? 'תמונת ייחוס אחת' : file.refs + ' תמונות ייחוס'} (${esc(file.refs_name)})` : '')
      + '.</p>'
      + (file.refs_name ? '<p>ב-ChatGPT: מעלים את קובץ ה-ZIP, ומדביקים באותה הודעה את הפרומפט האחד לכל המוצרים. תמונות הייחוס רק כדי לדייק את האריזה, ולא עולות לאתר.</p>' : '');
  } else {
    body += '<p>הקבצים כבר נשלחו בדוח קודם, ואין מוצר חדש מאז.</p>';
  }
  body += `<p style="font-size:13px;color:#475467">את התמונות מעלים בדשבורד, ושם אפשר גם להוריד את הקבצים מחדש. `
    + `<a href="${TO_ADD}">פתיחת מסך "להוספה"</a></p>`;
  return body;
}
