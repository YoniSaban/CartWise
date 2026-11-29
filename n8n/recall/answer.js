// סוכן הריקולים, שלב 3: התשובה של Gemini, והשמירה.
// ברקוד בכתבה או Gemini "same": auto (מוצג באתר מייד). Gemini "maybe": pending (מחכה ליוני). Gemini "no": לא נשמר.
// Gemini לא ענה: כל הזוגות שנמצאו בקוד נשמרים כ-pending, כדי לא לפספס ריקול.
const geminiResult = () => {
  for (const n of ['סוכנים: ריקול, Gemini', 'סוכנים: ריקול, Gemini גיבוי']) {
    try { const j = $(n).first().json; if (j?.candidates) return j; } catch (e) {}
  }
  return null;
};
const feed = $('סוכנים: ריקול, כתבות').first().json;
const agent = $('סוכנים: ריקול, התאמה').first().json;
if (!agent.ran) return [{ json: { payload: { ran: false } } }];

let verdicts = null;
if (agent.gemini) {
  try {
    const res = geminiResult();
    const text = res?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed?.pairs)) verdicts = new Map(parsed.pairs.map((v) => [Number(v?.id), v]));
  } catch (e) {
    verdicts = null;
  }
}
const geminiOk = !agent.gemini || Boolean(verdicts);
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

const rows = [];
const seen = new Set();
const add = (article, item, status, match_type, reason) => {
  // מוצר אחד פעם אחת בכל ריצה, גם אם כמה אתרים כתבו על אותו ריקול
  if (seen.has(item.barcode)) return;
  seen.add(item.barcode);
  rows.push({
    barcode: item.barcode,
    product_name: clean(`${item.name} ${item.size}`, 120) + (item.in_catalog ? '' : ' (הצעה לקטלוג)'),
    in_catalog: item.in_catalog,
    title: clean(article.title, 300), url: article.url, source: article.source, published_at: article.published_at,
    match_type, status, reason: clean(reason, 300),
  });
};
for (const c of agent.certain) add(c.article, c.item, 'auto', 'barcode', c.reason);
let same = 0, maybe = 0, no = 0;
// "same" קודם, כדי שמוצר עם כמה כתבות יוצג באתר אם אחת מהן ודאית
const rank = (p) => ({ same: 0, maybe: 1 }[verdicts?.get(p.id)?.verdict] ?? 2);
for (const p of [...agent.pairs].sort((a, b) => rank(a) - rank(b))) {
  if (!verdicts) { add(p.article, p.item, 'pending', 'rules', `Gemini לא ענה. היצרן ומילה מהשם מופיעים בכתבה: ${p.hit.join(', ')}`); continue; }
  const v = verdicts.get(p.id);
  const verdict = ['same', 'maybe', 'no'].includes(v?.verdict) ? v.verdict : 'maybe';
  if (verdict === 'no') { no++; continue; }
  if (verdict === 'same') same++; else maybe++;
  add(p.article, p.item, verdict === 'same' ? 'auto' : 'pending', 'gemini', v?.reason || 'Gemini לא נימק');
}
const matchesByUrl = new Map();
for (const r of rows) matchesByUrl.set(r.url, (matchesByUrl.get(r.url) || 0) + 1);

return [{
  json: {
    payload: {
      ran: true,
      google_ok: feed.google_ok,
      gemini_ok: geminiOk,
      articles: agent.articles.map((a) => ({ ...a, matches: matchesByUrl.get(a.url) || 0 })),
      rows,
      summary: {
        articles: agent.articles.length,
        found: (feed.articles || []).length,
        google_error: feed.google_error || null,
        direct_errors: feed.direct_errors || [],
        pairs: agent.pairs.length, certain: agent.certain.length, same, maybe, no,
        overflow: agent.overflow || 0,
        shown: rows.filter((r) => r.status === 'auto' && r.in_catalog).length,
        pending: rows.filter((r) => r.status === 'pending').length,
      },
    },
  },
}];
