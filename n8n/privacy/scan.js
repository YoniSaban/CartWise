// שומר הפרטיות (מיילסטון 32): הבדיקה השבועית של הריפו הציבורי. גוף של צומת Code ב-n8n.
// install.cjs מכניס את הכללים מ-tools/privacy-rules.cjs במקום /*PRIVACY_RULES*/, כך שהם זהים לבדיקה שלפני כל דחיפה.
// 1. מוריד את ענף main כקובץ tar.gz אחד מגיטהאב (ריפו ציבורי, בלי טוקן), ובודק כל קובץ.
// 2. בודק את המייל של ה-commits מ-8 הימים האחרונים (GitHub API, בלי טוקן).
// הפלט: { p: { files, commits, error, findings } } ל-security_save(), שמוסיפה גם את בדיקת Supabase.
// ממצא לא מכיל את הערך עצמו. תקלה בהורדה לא עוצרת: נשמרת כ-error, ובדיקת Supabase רצה בכל זאת.
const zlib = require('zlib');
/*PRIVACY_RULES*/

const REPO = 'YoniSaban/CartWise';
const UA = 'CartWise-privacy-check';
const findings = [];
let files = 0;
let commits = 0;
const errors = [];
let commitsNote = null;

// ---------- 1. כל הקבצים ב-main ----------
// tar: כותרת של 512 בתים לכל קובץ, ואחריה התוכן מרופד ל-512. גיטהאב מוסיף כותרות pax (שם ארוך).
function untar(buf, onFile) {
  let o = 0;
  let longName = null;
  while (o + 512 <= buf.length) {
    const h = buf.subarray(o, o + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).replace(/\0[\s\S]*$/, '');
    let name = str(0, 100);
    const prefix = str(345, 500);
    if (prefix) name = prefix + '/' + name;
    const size = parseInt(str(124, 136).trim() || '0', 8) || 0;
    const type = String.fromCharCode(h[156] || 48);
    const body = buf.subarray(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = body.toString('utf8').match(/\d+ path=([^\n]*)\n/);
      longName = m ? m[1] : null;
      continue;
    }
    if (type === 'g' || type === 'L') {
      if (type === 'L') longName = body.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (type === '0' || type === '\0') {
      onFile(longName || name, body);
    }
    longName = null;
  }
}

try {
  const gz = await this.helpers.httpRequest({
    url: `https://codeload.github.com/${REPO}/tar.gz/refs/heads/main`,
    encoding: 'arraybuffer', json: false, timeout: 120000, headers: { 'User-Agent': UA },
  });
  const tar = zlib.gunzipSync(Buffer.from(gz));
  untar(tar, (path, body) => {
    // השם מתחיל בתיקייה CartWise-main/
    const file = path.replace(/^[^/]+\//, '');
    if (!file) return;
    files++;
    for (const x of PRIVACY.scanFile(file, body)) findings.push({ source: 'repo', ...x });
  });
  if (!files) errors.push('הקובץ מגיטהאב ריק');
} catch (e) {
  errors.push('ההורדה מגיטהאב נכשלה: ' + String(e.message || e).slice(0, 150));
}

// ---------- 2. המייל של ה-commits מהשבוע האחרון ----------
try {
  // commits מלפני המעבר לכתובת ה-noreply (11.12.2026) כבר ציבוריים, והוחלט לא לשכתב את ההיסטוריה. לא מדווחים עליהם
  const SWITCH = Date.parse('2026-12-12T00:00:00+02:00');
  const since = new Date(Math.max(Date.now() - 8 * 24 * 3600 * 1000, SWITCH)).toISOString();
  const list = await this.helpers.httpRequest({
    url: `https://api.github.com/repos/${REPO}/commits?sha=main&per_page=100&since=${since}`,
    json: true, timeout: 60000, headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
  });
  for (const c of Array.isArray(list) ? list : []) {
    commits++;
    const a = c.commit?.author?.email;
    const m = c.commit?.committer?.email;
    if (!PRIVACY.commitEmailOk(a) || !PRIVACY.commitEmailOk(m)) {
      findings.push({
        source: 'commit', severity: 'high', check: 'email', file: 'commit ' + String(c.sha || '').slice(0, 7), line: null,
        text: 'כתובת מייל אישית בפרטי ה-commit. היא ציבורית בגיטהאב.',
        fix: 'git config user.email לכתובת ה-noreply של GitHub, וב-GitHub: Settings > Emails > Block command line pushes that expose my email.',
      });
    }
  }
} catch (e) {
  // בלי commits: לא עוצרים, והריצה עדיין נחשבת מוצלחת. ה-API של גיטהאב מגביל 60 בקשות בשעה בלי טוקן
  commitsNote = 'רשימת ה-commits לא נקראה';
}

return [{ json: { p: { files, commits, error: errors.join(' · ') || null, findings }, commitsNote } }];
