// סוכן ההתרחבות, שלב 2: הניקוד. כללים קבועים, בלי AI. Gemini רק כותב את הנימוק (שלב 3).
// אזור: גוש דן והשרון (n8n/expansion/cities.json, מרשימת היישובים של הלמ"ס). install.cjs מכניס את הרשימה במקום CITIES_JSON.
// עיר: לפחות 4 רשתות עם קבצים זמינים. ציון = רשתות שכבר באתר × 2 + רשתות חדשות. שוויון: יותר סניפים.
// רשת (רק כאלה שלא באתר): קבצים זמינים וטריים, סניפים בערים של האתר, סניפים ב-3 הערים המומלצות, וסניפים באזור.
// עיר או רשת שיוני דחה (rejected) ב-180 הימים האחרונים לא מומלצת.
const CITIES = /*CITIES_JSON*/ { cities: {} };
const MIN_CHAINS = 4;
const TOP = 3;

const src = $('סוכנים: התרחבות, סניפים').first().json;
if (!src.ran) return [{ json: { ran: false } }];

// שמות ערים: בלי גרשיים, מקף כרווח, "קרית" = "קריית". "תל אביב-יפו" = "תל אביב" (כמו באתר)
const norm = (s) => String(s || '').replace(/["'״׳`]/g, '').replace(/[-–]/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^קרית /, 'קריית ').replace(/^תל אביב יפו$/, 'תל אביב');
const byCode = new Map(Object.entries(CITIES.cities).map(([code, name]) => [code, norm(name)]));
const names = new Set(byCode.values());
// לחיפוש בתוך שם הסניף: הארוכים קודם ("רמת השרון" לפני "השרון")
const byLength = [...names].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);

// עיר של סניף. code: קוד למ"ס. name: שם. none: כתוב 0 או ריק. outside: עיר מחוץ לאזור
function cityOf(s) {
  const raw = String(s.city || '').trim();
  if (/^\d+$/.test(raw) && raw !== '0') return byCode.has(raw) ? { city: byCode.get(raw), how: 'code' } : { city: null, how: 'outside' };
  if (raw && raw !== '0') { const n = norm(raw); return names.has(n) ? { city: n, how: 'name' } : { city: null, how: 'outside' }; }
  // אין עיר בקובץ: מחפשים את שם העיר בשם הסניף, או בסוף הכתובת ("..., נתניה"). לא באמצע, כי "תל אביב 11" הוא רחוב בחיפה
  const name = norm(s.name);
  const addr = norm(s.address);
  const hit = byLength.find((n) => new RegExp(`(^|\\s)${n}(\\s|$)`).test(name))
    || byLength.find((n) => new RegExp(`(^|[\\s,])${n}$`).test(addr));
  return hit ? { city: hit, how: 'text' } : { city: null, how: 'none' };
}

// הסניפים של שופרסל ווולט: מהקבצים הדחוסים. מזהים את הרשת לפי ChainID שבקובץ
const chains = src.chains.map((c) => ({ ...c }));
let extracted = [];
try { extracted = $('סוכנים: התרחבות, קריאת XML').all(); } catch (e) { extracted = []; }
for (const item of extracted) {
  const xml = String(item.json?.data || '');
  const code = (xml.match(/<ChainID>(\d{13})<\/ChainID>/i) || [])[1];
  const c = chains.find((x) => x.gz && x.code === code);
  if (!c) continue;
  c.stores = [...xml.matchAll(/<Store>([\s\S]*?)<\/Store>/gi)].map((m) => {
    const g = (t) => ((m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`, 'i')) || [])[1] || '').trim();
    return { id: String(Number(g('StoreID')) || g('StoreID')), name: g('StoreName'), city: g('City'), address: g('Address') };
  });
}
for (const c of chains) {
  if (c.gz && !c.stores.length) { c.ok = false; c.error = c.error || 'הקובץ הדחוס לא נקרא'; }
  if (c.ok && !c.stores.length) { c.ok = false; c.error = 'קובץ הסניפים ריק'; }
  // רשת שאינה באתר צריכה גם קובצי מחירים טריים
  if (c.ok && !c.in_site && c.fresh === false) { c.ok = false; c.error = `אין קובץ מחירים מ-3 הימים האחרונים`; }
}

const siteCities = new Set((src.site_cities || []).map(norm));
const rejected = new Set((src.rejected || []).map((r) => `${r.kind}:${norm(r.name)}`));
const cities = new Map(); // עיר -> { chains: Map(id -> סניפים), branches }
const unknown = [];
const perChain = new Map(); // רשת -> { region, site, byCity: Map }
for (const c of chains.filter((x) => x.ok)) {
  const active = c.active ? new Set(c.active) : null;
  const stat = { region: 0, site: 0, byCity: new Map(), total: 0, none: 0, text: 0 };
  for (const s of c.stores) {
    if (active && !active.has(s.id)) continue;
    stat.total++;
    const { city, how } = cityOf(s);
    if (how === 'none') stat.none++;
    if (how === 'text') stat.text++;
    if (!city) continue;
    stat.region++;
    stat.byCity.set(city, (stat.byCity.get(city) || 0) + 1);
    if (siteCities.has(city)) { stat.site++; continue; }
    const row = cities.get(city) || { chains: new Map(), branches: 0 };
    row.chains.set(c.id, (row.chains.get(c.id) || 0) + 1);
    row.branches++;
    cities.set(city, row);
  }
  perChain.set(c.id, stat);
  if (stat.none + stat.text > stat.total / 2) unknown.push({ name: c.name, total: stat.total, found: stat.text });
}

const chainById = new Map(chains.map((c) => [c.id, c]));
const cityRows = [...cities.entries()].map(([name, r]) => {
  const ids = [...r.chains.keys()];
  const inSite = ids.filter((id) => chainById.get(id).in_site);
  return {
    kind: 'city', name, chains: ids.length, branches: r.branches,
    site_chains: inSite.length, score: inSite.length * 2 + (ids.length - inSite.length),
    details: {
      in_site: inSite.map((id) => `${chainById.get(id).name} (${r.chains.get(id)})`),
      new: ids.filter((id) => !chainById.get(id).in_site).map((id) => `${chainById.get(id).name} (${r.chains.get(id)})`),
    },
  };
}).filter((r) => r.chains >= MIN_CHAINS && !rejected.has(`city:${r.name}`))
  .sort((a, b) => b.score - a.score || b.branches - a.branches || a.name.localeCompare(b.name, 'he'));
const topCities = cityRows.slice(0, TOP).map((r, i) => ({ ...r, rank: i + 1 }));
const topNames = new Set(topCities.map((r) => r.name));

const chainRows = chains.filter((c) => c.ok && !c.in_site && !rejected.has(`chain:${norm(c.name)}`)).map((c) => {
  const s = perChain.get(c.id);
  const inTop = [...s.byCity.keys()].filter((n) => topNames.has(n));
  return {
    kind: 'chain', name: c.name, chains: null, branches: s.total,
    site_branches: s.site, top_cities: inTop.length, region: s.region,
    details: {
      in_site_cities: [...s.byCity.entries()].filter(([n]) => siteCities.has(n)).map(([n, k]) => `${n} (${k})`),
      top_cities: inTop.map((n) => `${n} (${s.byCity.get(n)})`),
      region: s.region, unknown_city: s.none,
    },
  };
}).filter((r) => r.region > 0)
  .sort((a, b) => b.site_branches - a.site_branches || b.top_cities - a.top_cities || b.region - a.region);
const topChains = chainRows.slice(0, TOP).map((r, i) => ({ ...r, rank: i + 1 }));

// נימוק מתבנית: משמש כש-Gemini לא עונה
const list = (a) => (a.length ? a.join(', ') : 'אין');
const branches = (n) => (n === 1 ? 'סניף אחד' : `${n} סניפים`);
const and = (t) => (/^\d/.test(t) ? 'ו-' : 'ו') + t;
// facts: כל המספרים, בשביל Gemini. reason: משפט קצר לדוח (הטבלה כבר מראה את הרשימות)
const factsOf = (r) => (r.kind === 'city'
  ? `${r.chains} רשתות בעיר, ${r.site_chains} מהן כבר באתר (${list(r.details.in_site)}). חדשות: ${list(r.details.new)}. ${branches(r.branches)}.`
  : `${branches(r.site_branches)} בערים של האתר (${list(r.details.in_site_cities)}), ${branches(r.region)} בגוש דן והשרון`
    + (r.details.top_cities.length ? `, כולל בערים המומלצות: ${list(r.details.top_cities)}` : '') + '. קובצי מחירים מעודכנים.');
const template = (r) => (r.kind === 'city'
  ? `${r.site_chains} מתוך ${r.chains} הרשתות בעיר כבר באתר, ולכן רוב העבודה היא רק להוסיף סניפים.`
    + (r.details.new.length ? ` רשתות חדשות: ${list(r.details.new)}.` : '')
  : `${branches(r.site_branches)} בערים של האתר ${and(branches(r.region))} בגוש דן והשרון, וקובצי המחירים מעודכנים.`);
const suggestions = [...topCities, ...topChains].map((r) => ({ ...r, facts: factsOf(r), reason: template(r) }));

const facts = suggestions.map((r) => ({
  kind: r.kind === 'city' ? 'עיר' : 'רשת', rank: r.rank, name: r.name, facts: r.facts,
}));
const prompt = [
  'אתה כותב דוח קצר בעברית למנהל של "סל חכם", אתר שמשווה מחירי סל קניות בין רשתות שיווק.',
  `היום באתר: הערים ${[...siteCities].join(' ו')}, והרשתות ${chains.filter((c) => c.in_site).map((c) => c.name).join(', ')}.`,
  'הדירוג כבר נקבע לפי כללים. אל תשנה אותו ואל תוסיף ערים או רשתות.',
  'לכל שורה כתוב משפט נימוק אחד, עד 25 מילים, בעברית פשוטה וחמה, בלי אנגלית ובלי מונחים טכניים: למה כדאי ולמה זה קל להוסיף.',
  'השתמש רק במספרים שבנתונים. רשת שכבר באתר פירושה שאפשר להוסיף סניף שלה בעיר החדשה כמעט בלי עבודה.',
  'הנתונים:', JSON.stringify(facts),
].join('\n');

return [{
  json: {
    ran: true,
    suggestions,
    summary: {
      checked: chains.length,
      ok: chains.filter((c) => c.ok).length,
      failed: chains.filter((c) => !c.ok).map((c) => ({ name: c.name, error: c.error })),
      unknown,
      cities_considered: cities.size,
      cities_min: cityRows.length,
    },
    // אין אף רשת עם קבצים: לא רושמים ריצה, וניסיון חוזר מחר
    all_failed: !chains.some((c) => c.ok),
    gemini: suggestions.length ? {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            rows: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
              kind: { type: 'STRING' }, rank: { type: 'INTEGER' }, reason: { type: 'STRING' },
            }, required: ['kind', 'rank', 'reason'] } },
          },
          required: ['rows'],
        },
      },
    } : null,
  },
}];
