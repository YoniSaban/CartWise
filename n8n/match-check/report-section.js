// בודק ההתאמות (13.12.2026): הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// ממצא חדש מופיע פעם אחת. ממצא קריטי (התאמה עם יצרן אחר) חוזר כל יום עד שמסמנים אותו בדשבורד.
// בסוף: שורת סיכום של כל הממצאים הפתוחים, וקישור לחדר הבקרה.
const MC_KIND = { size: 'גודל', price: 'מחיר חריג', maker: 'יצרן אחר בהתאמה', duplicate: 'כפילות בקטלוג' };
const MC_SEV = { high: 'קריטי', medium: 'חשוב', low: 'שיפור' };
const MC_MAX = 40;
const MC_LINK = 'https://admin.cartwise.co.il/#agents/match_check';
function matchCheckTable(list) {
  const sorted = list.sort((a, b) => (SEV_ORDER[a.detail.severity] - SEV_ORDER[b.detail.severity])
    || String(a.detail.kind).localeCompare(String(b.detail.kind)) || a.ref_id - b.ref_id);
  const rows = sorted.slice(0, MC_MAX).map((e, i) => {
    const d = e.detail;
    const sev = d.severity === 'high' ? `<b style="color:#B42318">${MC_SEV.high}</b>` : MC_SEV[d.severity] || esc(d.severity);
    return `<tr style="background:${SEV_COLOR[d.severity] || '#fff'}"><td>${i + 1}</td><td>${sev}</td><td>${esc(MC_KIND[d.kind] || d.kind)}</td>`
      + `<td>${esc(d.product || '')}<br><span style="color:#667085">${esc(d.barcode)}</span></td><td>${esc(d.text)}</td><td>${esc(d.fix || '')}</td><td>${waitCell(e)}</td></tr>`;
  });
  const more = sorted.length > MC_MAX ? `<p style="color:#475467">ועוד ${sorted.length - MC_MAX} ממצאים, בדשבורד.</p>` : '';
  return `<table ${table}>${th(["מס'", 'דרגה', 'בדיקה', 'מוצר', 'מה נמצא', 'מה לעשות', 'ממתין'])}${rows.join('')}</table>${more}`;
}
function matchCheckSection(mine) {
  let body = '';
  const findings = mine.filter((e) => e.ref_table === 'match_check_findings' && e.detail);
  const runs = mine.filter((e) => e.ref_table === 'match_check_runs' && e.detail);
  const maker = findings.filter((e) => e.detail.kind === 'maker');
  const price = findings.filter((e) => e.detail.kind === 'price' && e.detail.severity === 'high');
  if (maker.length) {
    body += `<p style="color:#B42318;font-weight:bold">⚠ ${maker.length === 1 ? 'התאמה אחת עם יצרן אחר' : maker.length + ' התאמות עם יצרן אחר'}: כנראה מחיר של מוצר אחר באתר</p>`;
  }
  if (price.length) {
    body += `<p style="color:#B42318;font-weight:bold">⚠ ${price.length === 1 ? 'מוצר אחד' : price.length + ' מוצרים'} עם מחיר רחוק פי 3 ומעלה מהחציון</p>`;
  }
  const run = runs[runs.length - 1];
  if (run) {
    const d = run.detail;
    if (d.error) {
      body += `<p style="color:#B42318">הבדיקה לא רצה היום: ${esc(d.error)}.</p>`;
    } else {
      const kinds = Object.entries(d.open_by_kind || {}).map(([k, n]) => `${MC_KIND[k] || k}: ${n}`).join(', ');
      body += `<p>נבדקו ${d.products} מוצרים ב-${d.rows} שורות של סניפים. `
        + (d.findings ? `${d.findings} ממצאים חדשים.` : 'אין ממצא חדש.')
        + ` פתוחים בסך הכל: ${d.open}${kinds ? ` (${esc(kinds)})` : ''}.</p>`;
    }
  }
  if (findings.length) body += block(findings, matchCheckTable);
  if (findings.length || (run && run.detail.open)) {
    body += `<p style="font-size:13px;color:#475467">הבודק רק מדווח. אחרי תיקון, או אם זה בסדר: בדשבורד, בחדר הבקרה, אצל בודק ההתאמות, לוחצים "תוקן" או "מתעלמים". `
      + `<a href="${MC_LINK}">פתיחת בודק ההתאמות בדשבורד</a></p>`;
  }
  return body;
}
