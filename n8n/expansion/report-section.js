// סוכן ההתרחבות: הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// הסעיף מופיע רק ביום שהסוכן רץ (פעם בחודש). 3 ערים ו-3 רשתות, עם נימוק. בסוף: רשתות שהקבצים שלהן לא זמינים.
function expansionSection() {
  const run = data.expansion_run;
  if (!run) return '';
  const s = run.summary || {};
  const list = run.suggestions || [];
  const cities = list.filter((x) => x.kind === 'city');
  const chains = list.filter((x) => x.kind === 'chain');
  const join = (a) => (a && a.length ? a.map(esc).join(', ') : '');
  let body = '<p>פעם בחודש: לאן הכי קל להתרחב בגוש דן והשרון, לפי קובצי הסניפים הציבוריים של הרשתות. המלצה בלבד, שום דבר לא נוסף לאתר.</p>';
  if (cities.length) {
    body += `<h4>3 ערים מומלצות</h4><table ${table}>${th(["מס'", 'עיר', 'רשתות', 'כבר באתר', 'סניפים', 'למה'])}`
      + cities.map((c) => `<tr><td>${c.rank}</td><td><b>${esc(c.name)}</b></td><td>${c.chains}</td>`
        + `<td>${join(c.details?.in_site)}</td><td>${c.branches}</td><td>${esc(c.reason)}</td></tr>`).join('')
      + '</table>';
  } else {
    body += '<p>אין עיר באזור עם סניפים של לפחות 4 רשתות (חוץ מהערים שכבר באתר).</p>';
  }
  if (chains.length) {
    body += `<h4>3 רשתות מומלצות</h4><table ${table}>${th(["מס'", 'רשת', 'סניפים בערים של האתר', 'בערים המומלצות', 'למה'])}`
      + chains.map((c) => `<tr><td>${c.rank}</td><td><b>${esc(c.name)}</b></td><td>${join(c.details?.in_site_cities) || 'אין'}</td>`
        + `<td>${join(c.details?.top_cities) || 'אין'}</td><td>${esc(c.reason)}</td></tr>`).join('')
      + '</table>';
  } else {
    body += '<p>אין רשת חדשה עם קבצים זמינים וסניפים באזור.</p>';
  }
  const failed = (s.failed || []).map((f) => f.name);
  if (failed.length) body += `<p style="color:#B54708">הקבצים לא זמינים החודש: ${join(failed)}.</p>`;
  const unknown = (s.unknown || []).map((u) => `${u.name} (זוהו ${u.found} מתוך ${u.total})`);
  if (unknown.length) body += `<p style="font-size:13px;color:#475467">בקובץ של ${join(unknown)} העיר לא כתובה, והיא זוהתה לפי שם הסניף בלבד.</p>`;
  if (!run.gemini_ok) body += '<p style="font-size:13px;color:#475467">Gemini לא ענה, ולכן הנימוקים נכתבו מתבנית.</p>';
  body += '<p style="font-size:13px;color:#475467">רוצה להוסיף? כתוב ל-Claude "תוסיף את [העיר או הרשת]", ונתכנן כמו הרצליה. '
    + `לא מתאים: בעורך הטבלאות, בטבלה expansion_suggestions, בעמודה status כותבים rejected, וזה לא יומלץ שוב חצי שנה. <a href="${EDITOR}">פתיחת עורך הטבלאות</a></p>`;
  return body;
}
