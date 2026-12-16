// שומר הפרטיות (מיילסטון 32): הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני הלולאה על הסוכנים.
// הסעיף מופיע רק כשיש מה לדווח: כל יום (מ-17.12.2026, שלב ב של האינסטלטור).
// בממצא אין את הערך עצמו (המייל, המפתח), רק סוג ומקום.
const PRIVACY_SEV = { high: 'קריטי', medium: 'חשוב', low: 'שיפור' };
const PRIVACY_SRC = { repo: 'קובץ בריפו', commit: 'commit', supabase: 'Supabase' };
function privacyTable(list) {
  const rows = list.sort((a, b) => (SEV_ORDER[a.detail.severity] - SEV_ORDER[b.detail.severity]) || a.ref_id - b.ref_id).map((e, i) => {
    const d = e.detail;
    const sev = d.severity === 'high' ? `<b style="color:#B42318">${PRIVACY_SEV.high}</b>` : PRIVACY_SEV[d.severity] || esc(d.severity);
    const where = esc(d.place || '') + (d.line ? `<span style="color:#667085">:${d.line}</span>` : '');
    return `<tr style="background:${SEV_COLOR[d.severity] || '#fff'}"><td>${i + 1}</td><td>${sev}</td><td>${esc(PRIVACY_SRC[d.source] || d.source)}</td>`
      + `<td style="direction:ltr;text-align:right">${where}</td><td>${esc(d.text)}</td><td>${esc(d.fix || '')}</td><td>${waitCell(e)}</td></tr>`;
  });
  return `<table ${table}>${th(["מס'", 'דרגה', 'איפה', 'מקום', 'הבעיה', 'התיקון', 'ממתין'])}${rows.join('')}</table>`;
}
function privacySection(mine) {
  let body = '';
  const findings = mine.filter((e) => e.ref_table === 'security_findings');
  const runs = mine.filter((e) => e.ref_table === 'security_runs');
  const high = findings.filter((e) => e.detail.severity === 'high' && e.kind === 'action');
  if (high.length) {
    body += `<p style="color:#B42318;font-weight:bold">⚠ ${high.length === 1 ? 'ממצא קריטי אחד' : high.length + ' ממצאים קריטיים'}: מידע פרטי או הרשאה פתוחה</p>`;
  }
  if (!runs.length) body += '<p style="color:#B42318">בדיקת הפרטיות לא רצה היום.</p>';
  for (const r of runs) {
    const d = r.detail;
    if (!d.repo_ok) {
      body += `<p style="color:#B42318">הריפו לא נבדק היום: ${esc(d.error || 'תקלה')}. ההרשאות ב-Supabase נבדקו. ננסה שוב מחר בבוקר.</p>`;
    } else {
      body += `<p>הבדיקה היומית: ${d.files} קבצים בריפו, ${d.commits} commits מהשבוע האחרון, וההרשאות ב-Supabase. `
        + (d.findings ? `${d.findings} ממצאים חדשים.` : 'לא נמצא שום דבר חדש.')
        + (d.open && !d.findings ? ` ${d.open} ממצאים עדיין פתוחים.` : '') + '</p>';
    }
  }
  if (findings.length) {
    body += block(findings, privacyTable)
      + `<p style="font-size:13px;color:#475467">אחרי תיקון, או אם זה בכוונה: בדשבורד, בחדר הבקרה, אצל האינסטלטור, לוחצים "תוקן", "מתעלמים" או "מוכר". `
      + `<a href="https://cartwise-admin-phi.vercel.app/#agents/health">פתיחת האינסטלטור בדשבורד</a></p>`;
  }
  return body;
}
