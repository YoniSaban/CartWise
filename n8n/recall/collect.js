// סוכן הריקולים (מיילסטון 18), שלב 1: כתבות ריקול מששת אתרי החדשות.
// ראשי: חיפוש Google News (RSS ציבורי), "ריקול" רק ב-ynet, mako, N12, ישראל היום, וואלה ורשת 13. מחזיר כתבות של כמה ימים אחורה.
// גיבוי, ולקישור ישיר לכתבה: RSS ישיר של ynet, mako, ישראל היום ו-וואלה. N12 ורשת 13 חוסמים גישה אוטומטית.
// רק כתבות מ-30 הימים האחרונים (כתבה ישנה יותר לא מוסיפה סימון), ורק כאלה שהכותרת שלהן מדברת על ריקול או החזרת מוצר.
const DAYS = 30;
const SITES = ['ynet.co.il', 'mako.co.il', 'n12.co.il', 'israelhayom.co.il', 'walla.co.il', '13tv.co.il'];
const GOOGLE = 'https://news.google.com/rss/search?hl=he&gl=IL&ceid=IL:he&q='
  + encodeURIComponent(`(ריקול OR "קריאה לציבור להחזיר" OR "משרד הבריאות מזהיר") (${SITES.map((s) => 'site:' + s).join(' OR ')}) when:${DAYS}d`);
const DIRECT = [
  { source: 'ynet', url: 'https://www.ynet.co.il/Integration/StoryRss2.xml' },
  { source: 'mako', url: 'https://rcs.mako.co.il/rss/news-israel.xml' },
  { source: 'ישראל היום', url: 'https://www.israelhayom.co.il/rss.xml' },
  { source: 'וואלה', url: 'https://rss.walla.co.il/feed/1' },
];
const SOURCE_BY_HOST = [
  ['ynet', 'ynet'], ['mako', 'mako'], ['n12', 'N12'], ['israelhayom', 'ישראל היום'], ['walla', 'וואלה'], ['13tv', 'רשת 13'],
];
// כותרת של ריקול: ריקול, החזרה, איסוף מהמדפים, אזהרה של משרד הבריאות
const RECALL = /ריקול|recall|להחזיר|מחזירה|החזרת|נאספ|איסוף|מוריד[הים]* מהמדפים|הורדה מהמדפים|אזהר[הת].{0,30}(משרד הבריאות|צרכנ)|משרד הבריאות.{0,30}(מזהיר|קורא|אזהרה)|אין לצרוך|לא לצרוך/i;
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' };

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
};
const sourceOf = (url, fallback) => {
  const host = (() => { try { return new URL(url).hostname; } catch (e) { return ''; } })();
  const hit = SOURCE_BY_HOST.find(([h]) => host.includes(h));
  return hit ? hit[1] : fallback;
};
// כותרת להשוואה: בלי שם האתר שגוגל מוסיף בסוף, בלי סימנים
const key = (title) => decode(title).replace(/\s+-\s+[^-]{1,30}$/, '').replace(/[^֐-׿a-z0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

function parse(xml, fallbackSource) {
  const items = [];
  for (const m of String(xml).matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0];
    const link = decode(tag(it, 'link'));
    const sourceTag = it.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
    const title = decode(tag(it, 'title'));
    const date = new Date(decode(tag(it, 'pubDate')));
    items.push({
      title: title.replace(/\s+-\s+[^-]{1,30}$/, '').trim(),
      url: link,
      source: sourceTag ? sourceOf(sourceTag[1], decode(sourceTag[2])) : sourceOf(link, fallbackSource),
      published_at: isNaN(date) ? null : date.toISOString(),
      description: decode(tag(it, 'description')).slice(0, 600),
      key: key(title),
    });
  }
  return items;
}

const fetchText = (url) => this.helpers.httpRequest({ url, headers: UA, json: false, timeout: 30000, encoding: 'utf8' });
const since = Date.now() - DAYS * 86400000;
const recent = (a) => a.url.startsWith('https://') && a.title && (!a.published_at || new Date(a.published_at).getTime() >= since);
const isRecall = (a) => RECALL.test(a.title) || RECALL.test(a.description.slice(0, 200));

let google = [];
let googleError = null;
try {
  google = parse(await fetchText(GOOGLE), 'Google News');
  if (!google.length) googleError = 'לא חזרו כתבות';
} catch (e) {
  googleError = String(e.message || e).slice(0, 200);
}

const direct = [];
const directErrors = [];
for (const f of DIRECT) {
  try {
    direct.push(...parse(await fetchText(f.url), f.source));
  } catch (e) {
    directErrors.push(f.source);
  }
}

// כתבה מגוגל שיש לה גם קישור ישיר באחד ה-RSS: לוקחים את הקישור הישיר, כדי לקרוא את גוף הכתבה
const directByKey = new Map(direct.map((a) => [a.key, a]));
const articles = new Map();
for (const g of google.filter(recent).filter(isRecall)) {
  const d = directByKey.get(g.key);
  const a = d ? { ...g, url: d.url, source: d.source, direct: true } : { ...g, direct: false };
  articles.set(a.url, a);
}
for (const d of direct.filter(recent).filter(isRecall)) {
  if (![...articles.values()].some((a) => a.key === d.key)) articles.set(d.url, { ...d, direct: true });
}

return [{
  json: {
    google_ok: !googleError,
    google_error: googleError,
    direct_errors: directErrors,
    google_count: google.length,
    direct_count: direct.length,
    articles: [...articles.values()].slice(0, 40),
    urls: [...articles.keys()].slice(0, 40),
    // כל הפידים נכשלו: לא רושמים ריצה, וניסיון חוזר בבדיקה הבאה
    all_failed: Boolean(googleError) && directErrors.length === DIRECT.length,
  },
}];
