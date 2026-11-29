// סוכן ההתרחבות, שלב 3: הנימוק של Gemini, והשמירה.
// Gemini רק מחליף את משפט הנימוק. הדירוג והמספרים מהכללים. Gemini לא ענה: נשאר הנימוק מהתבנית, והדוח יוצא בכל מקרה.
const geminiResult = () => {
  for (const n of ['סוכנים: התרחבות, Gemini', 'סוכנים: התרחבות, Gemini גיבוי']) {
    try { const j = $(n).first().json; if (j?.candidates) return j; } catch (e) {}
  }
  return null;
};
const agent = $('סוכנים: התרחבות, ניקוד').first().json;
if (!agent.ran || agent.all_failed) return [{ json: { payload: { ran: false } } }];

let reasons = null;
if (agent.gemini) {
  try {
    const res = geminiResult();
    const text = res?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const rows = JSON.parse(text)?.rows;
    if (Array.isArray(rows)) {
      const kind = (k) => (/עיר|city/i.test(String(k)) ? 'city' : 'chain');
      reasons = new Map(rows.filter((r) => r?.reason).map((r) => [`${kind(r.kind)}:${Number(r.rank)}`, String(r.reason)]));
    }
  } catch (e) {
    reasons = null;
  }
}
const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const suggestions = agent.suggestions.map((r) => {
  const ai = reasons?.get(`${r.kind}:${r.rank}`);
  return {
    kind: r.kind, rank: r.rank, name: r.name, chains: r.chains, branches: r.branches,
    details: { ...r.details, facts: r.facts },
    reason: clean(ai || r.reason, 400),
  };
});

return [{
  json: {
    payload: {
      ran: true,
      gemini_ok: !agent.gemini || Boolean(reasons && reasons.size),
      suggestions,
      summary: agent.summary,
    },
  },
}];
