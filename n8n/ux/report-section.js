// גרשון, סוקר ה-UX/UI: הסעיף בדוח הבוקר. install.cjs מכניס את הקוד הזה לצומת "סוכנים: דוח הבוקר", לפני בניית ה-HTML.
// בעיות באתר היום (issue) בטבלה אחת, והמלצות לקראת התרחבות (idea) בטבלה שנייה. הסעיף מופיע רק כשיש מה להראות.
function uxIssuesTable(list) {
  const rows = list.sort((a, b) => (SEV_ORDER[a.detail.severity] - SEV_ORDER[b.detail.severity]) || a.ref_id - b.ref_id).map((e, i) => {
    const d = e.detail;
    const sev = d.severity === 'high' ? `<b style="color:#B42318">${SEVERITY.high}</b>` : SEVERITY[d.severity] || esc(d.severity);
    return `<tr style="background:${SEV_COLOR[d.severity] || '#fff'}"><td>${i + 1}</td><td>${e.ref_id}</td><td>${sev}</td><td>${esc(d.screen || '')}</td>`
      + `<td>${esc(d.text)}</td><td>${esc(d.design_ref || '')}</td><td>${esc(d.fix || '')}</td><td>${waitCell(e)}</td></tr>`;
  });
  return `<table ${table}>${th(["מס'", 'מזהה', 'דרגה', 'איפה', 'מה רואים', 'מה כתוב במערכת העיצוב', 'הצעה', 'ממתין'])}${rows.join('')}</table>`;
}
function uxIdeasTable(list) {
  const rows = list.sort((a, b) => (SEV_ORDER[a.detail.severity] - SEV_ORDER[b.detail.severity]) || a.ref_id - b.ref_id).map((e, i) => {
    const d = e.detail;
    return `<tr style="background:${SEV_COLOR[d.severity] || '#fff'}"><td>${i + 1}</td><td>${e.ref_id}</td><td>${SEVERITY[d.severity] || esc(d.severity)}</td><td>${esc(d.screen || '')}</td>`
      + `<td>${esc(d.text)}</td><td>${esc(d.needed_at || '')}</td><td>${esc(d.fix || '')}</td><td>${waitCell(e)}</td></tr>`;
  });
  return `<table ${table}>${th(["מס'", 'מזהה', 'חשיבות', 'תחום', 'ההמלצה', 'מתי נחוץ', 'הצעד הבא', 'ממתין'])}${rows.join('')}</table>`;
}
function uxSection(mine) {
  let body = '';
  const findings = mine.filter((e) => e.ref_table === 'ux_findings');
  const runs = mine.filter((e) => e.ref_table === 'ux_runs');
  const issues = findings.filter((e) => e.detail.kind !== 'idea');
  const ideas = findings.filter((e) => e.detail.kind === 'idea');
  const high = issues.filter((e) => e.detail.severity === 'high' && e.kind === 'action');
  if (high.length) body += `<p style="color:#B42318;font-weight:bold">⚠ ${high.length === 1 ? 'בעיית עיצוב חמורה אחת' : high.length + ' בעיות עיצוב חמורות'} באתר</p>`;
  for (const r of runs) {
    const d = r.detail;
    const when = new Date(d.run_at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    const s = d.scale || {};
    const scale = [['products', 'מוצרים'], ['chains', 'רשתות'], ['branches', 'סניפים'], ['cities', 'ערים']]
      .filter(([k]) => Number.isFinite(Number(s[k])) && s[k] !== null).map(([k, label]) => `${Number(s[k])} ${label}`).join(', ');
    const found = d.issues || d.ideas ? `${d.issues || 0} בעיות חדשות ו-${d.ideas || 0} המלצות חדשות` : 'לא נמצא דבר חדש';
    body += `<p>גרשון בדק את האתר ב-${esc(when)} (גרסה ${esc(d.commit || '')}): ${found}.${scale ? ` היקף האתר: ${esc(scale)}.` : ''}</p>`;
    if (d.summary) body += `<p style="color:#475467">${esc(d.summary)}</p>`;
  }
  if (issues.length) body += '<h4>בעיות עיצוב ושימושיות באתר היום</h4>' + block(issues, uxIssuesTable);
  if (ideas.length) body += '<h4>המלצות לקראת התרחבות</h4>' + block(ideas, uxIdeasTable);
  if (findings.length) {
    body += `<p style="font-size:13px;color:#475467">אחרי החלטה: בעורך הטבלאות, בטבלה ux_findings, מחפשים לפי המזהה, ובעמודה status כותבים fixed (תוקן), ignored (נשאר בכוונה) או later (לאחר כך). `
      + `<a href="${EDITOR}">פתיחת עורך הטבלאות</a></p>`;
  }
  return body;
}
