// שומר הפרטיות (מיילסטון 32): הכללים לחיפוש מידע פרטי, מפתחות וסיסמאות.
// קובץ אחד לשני מקומות, כדי שהכללים יהיו זהים:
//   1. tools/review-checks.cjs, לפני כל דחיפה (require).
//   2. הבדיקה השבועית ב-n8n: n8n/privacy/install.cjs מעתיק את הקוד שבין START ל-END לתוך צומת Code.
// בלי ספריות, ובלי require: רק JavaScript ו-Buffer, כדי שירוץ גם בתוך n8n.
// ממצא אף פעם לא מכיל את הערך עצמו (את המייל, את המפתח). רק סוג, קובץ ושורה. אחרת הדוח עצמו מדליף.
// שורה שיש בה privacy-ok לא נבדקת. משתמשים בזה רק כשהערך בכוונה ציבורי.

// ---- START privacy rules ----
const PRIVACY = (() => {
  // סוגי קבצים שהם טקסט. קובץ בלי סיומת נחשב טקסט אם אין בו תו 0.
  const TEXT_EXT = /\.(js|cjs|mjs|ts|json|html?|css|sql|md|py|txt|ya?ml|toml|cmd|bat|ps1|sh|env|example|svg|csv|xml|ini|cfg|conf|log)$/i;
  const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
  const BINARY_EXT = /\.(gif|ico|zip|gz|pdf|woff2?|ttf|otf|mp4|mp3|webm|avif|bmp|psd|xlsx?|docx?|pptx?)$/i;
  // הקבצים של הכללים עצמם (מכילים את הדפוסים)
  const SELF = /^(tools\/privacy-rules\.cjs|tools\/review-checks\.cjs)$/;
  // קובצי רשתות וסניפים: טלפונים עסקיים ציבוריים
  const PHONE_SKIP = /^data\/|(^|\/)[a-z-]*stores?\.json$/i;

  const EMAIL_OK_DOMAIN = /(^|\.)(example\.(com|org|net)|users\.noreply\.github\.com|localhost|test|invalid|example)$/i;
  const EMAIL_OK_LOCAL = /(no-?reply|^git)$/i;
  // "logo@2x.png" ודומיו: לא מייל
  const FILE_TLD = /^(png|jpe?g|webp|gif|svg|css|js|cjs|mjs|json|html?|md|txt|sql|py|ico|zip|gz|map)$/i;

  const PLACEHOLDER = /^(|<.*>|your[_-].*|xxx+|\.\.\.|changeme|example.*|\*+|__[A-Z_]+__)$/i;

  function add(out, severity, check, file, line, text, fix) {
    out.push({ severity, check, file, line: line || null, text, fix: fix || null });
  }
  function lineAt(t, i) {
    let n = 1;
    for (let k = 0; k < i; k++) if (t.charCodeAt(k) === 10) n++;
    return n;
  }
  function lineText(t, i) {
    const s = t.lastIndexOf('\n', i) + 1;
    const e = t.indexOf('\n', i);
    return t.slice(s, e < 0 ? t.length : e);
  }
  function jwtRole(tok) {
    try {
      const b = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const p = JSON.parse(Buffer.from(b, 'base64').toString('utf8'));
      return { ok: true, role: p.role || null, iss: p.iss || null };
    } catch (e) {
      return { ok: false };
    }
  }
  function emailOk(local, domain) {
    const tld = domain.split('.').pop();
    return EMAIL_OK_DOMAIN.test(domain) || EMAIL_OK_LOCAL.test(local) || FILE_TLD.test(tld);
  }

  function isText(file, buf) {
    if (TEXT_EXT.test(file) || /(^|\/)\.env(\..+)?$/.test(file) || /(^|\/)\.[a-z]+rc$/i.test(file)) return true;
    if (IMAGE_EXT.test(file) || BINARY_EXT.test(file)) return false;
    if (/\.[A-Za-z0-9]{1,6}$/.test(file)) return false;
    // בלי סיומת: טקסט אם אין תו 0 ב-8000 הבתים הראשונים
    if (!buf) return true;
    const n = Math.min(buf.length, 8000);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
    return true;
  }

  // ---------- טקסט ----------
  function scanText(file, t) {
    const out = [];
    if (SELF.test(file) || t == null) return out;
    const each = (re, fn) => {
      for (const m of t.matchAll(re)) {
        if (/privacy-ok/.test(lineText(t, m.index))) continue;
        fn(m, lineAt(t, m.index));
      }
    };

    // 1. מפתחות ידועים
    each(/sb_secret_[A-Za-z0-9_-]{10,}/g, (m, l) => add(out, 'high', 'secret', file, l,
      'מפתח סודי של Supabase (sb_secret_) בקובץ.', 'מוחקים, ומחליפים את המפתח ב-Supabase, כי הוא כבר נחשף.'));
    each(/AIza[0-9A-Za-z_-]{35}/g, (m, l) => add(out, 'high', 'secret', file, l,
      'מפתח Google/Gemini בקובץ.', 'מוחקים, ומחליפים את המפתח ב-Google AI Studio.'));
    each(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, (m, l) => add(out, 'high', 'secret', file, l,
      'מפתח פרטי (PRIVATE KEY) בקובץ, למשל מפתח SSH.', 'מוחקים, ויוצרים מפתח חדש. את הישן מסירים מכל שרת שהוא מוכר בו.'));
    each(/\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g, (m, l) => add(out, 'high', 'secret', file, l,
      'טוקן של GitHub בקובץ.', 'מוחקים, ומבטלים את הטוקן בהגדרות של GitHub.'));
    each(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, (m, l) => {
      const j = jwtRole(m[0]);
      if (!j.ok || j.role === 'anon') return;
      const what = j.iss === 'n8n' ? 'מפתח API של n8n' : j.role ? `טוקן JWT עם הרשאת ${j.role}` : 'טוקן JWT (לא המפתח הציבורי)';
      add(out, 'high', 'secret', file, l, `${what} בקובץ. רק המפתח הציבורי (anon/publishable) מותר.`,
        'מוחקים, ומחליפים את המפתח או הטוקן במקום שבו נוצר.');
    });
    each(/Bearer\s+([A-Za-z0-9._-]{20,})/g, (m, l) => {
      if (jwtRole(m[1]).role === 'anon') return;
      add(out, 'high', 'secret', file, l, 'טוקן Bearer קבוע בקובץ.', 'מעבירים ל-Credentials של n8n או למשתני הסביבה של Vercel.');
    });
    // 2. השמה של סיסמה או מפתח
    each(/["']?(password|passwd|pwd|api[_-]?key|apikey|secret|client[_-]?secret|access[_-]?token|auth[_-]?token|token|app[_-]?password)["']?\s*[:=]\s*["']([^"'\n]{8,})["']/gi, (m, l) => {
      const v = m[2].trim();
      if (PLACEHOLDER.test(v) || v.startsWith('=') || v.includes('{{') || v.includes('${') || /^sb_publishable_/.test(v)) return;
      if (/^(process\.env|env\.|Deno\.env|\$env|\$credentials)/.test(v) || /\s/.test(v) && !/^[a-z]{4} [a-z]{4} [a-z]{4} [a-z]{4}$/.test(v)) return;
      add(out, 'high', 'secret', file, l, `ערך שנראה כמו סיסמה או מפתח (${m[1]}).`,
        'אם זה אמיתי: מוחקים, ומעבירים למשתני הסביבה של Vercel או ל-Credentials של n8n.');
    });
    // 3. סיסמת אפליקציה של Gmail (16 אותיות, בדרך כלל בארבע קבוצות), רק ליד מילה שמרמזת על סיסמה
    each(/\b[a-z]{4} [a-z]{4} [a-z]{4} [a-z]{4}\b/g, (m, l) => {
      if (!/smtp|app.?pass|password|סיסמ/i.test(lineText(t, m.index))) return;
      add(out, 'high', 'secret', file, l, 'נראה כמו סיסמת אפליקציה של Gmail.', 'מוחקים, ומבטלים את הסיסמה בחשבון Google (App passwords).');
    });
    // 4. מייל
    each(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g, (m, l) => {
      const local = m[0].slice(0, m[0].indexOf('@'));
      if (emailOk(local, m[1])) return;
      add(out, 'high', 'email', file, l, 'כתובת מייל אמיתית בקובץ.',
        'מחליפים במשתנה (למשל __ALERT_TO__) או בכתובת של example.com. אם זה בכוונה ציבורי: privacy-ok באותה שורה.');
    });
    // 5. טלפון ישראלי (נייד ונייח)
    if (!PHONE_SKIP.test(file)) {
      each(/(?<![\d.\/=#-])(?:\+972[- ]?|0)(?:5\d|7\d|[2-489])[- ]?\d{3}[- ]?\d{4}(?![\d])/g, (m, l) => add(out, 'high', 'phone', file, l,
        'מספר טלפון בקובץ.', 'מוחקים או מחליפים במספר לדוגמה. אם זה טלפון עסקי ציבורי: privacy-ok באותה שורה.'));
    }
    // 6. כתובת של השרת בענן (sslip.io או nip.io עם כתובת IP). הכתובת נשמרת רק בזיכרון הפרויקט
    each(/\b\d{1,3}[-.]\d{1,3}[-.]\d{1,3}[-.]\d{1,3}\.(sslip|nip)\.io\b/gi, (m, l) => add(out, 'high', 'server', file, l,
      'כתובת של שרת (sslip.io או nip.io עם כתובת IP) בקובץ.', 'מוחקים, וכותבים במקום "n8n בענן". הכתובת נשמרת רק בזיכרון הפרויקט.'));
    // 7. ייצוא של n8n
    if (/^n8n\/.*\.json$/.test(file)) scanN8n(file, t, out);
    return out;
  }

  function scanN8n(file, t, out) {
    let wf;
    try {
      wf = JSON.parse(t.replace(/^﻿/, ''));
    } catch (e) {
      return;
    }
    if (!wf || !Array.isArray(wf.nodes)) return;
    if (wf.pinData && Object.keys(wf.pinData).length) {
      add(out, 'high', 'n8n', file, null, 'בייצוא יש נתונים מוצמדים (pinData). הם יכולים להכיל מיילים, טוקנים ונתוני משתמשים.',
        'ב-n8n: Unpin בכל צומת, ומייצאים שוב.');
    }
    const SECRET_NAME = /authorization|api[-_]?key|apikey|token|secret|password|cookie/i;
    for (const n of wf.nodes) {
      const p = n.parameters || {};
      for (const group of ['headerParameters', 'queryParameters', 'bodyParameters']) {
        for (const x of (p[group] && p[group].parameters) || []) {
          const v = x && typeof x.value === 'string' ? x.value : '';
          if (x && SECRET_NAME.test(x.name || '') && v.length >= 8 && !v.startsWith('=') && !PLACEHOLDER.test(v)) {
            add(out, 'high', 'n8n', file, null, `בצומת "${n.name}" יש ערך קבוע בשדה ${x.name}, במקום הפניה ל-Credential.`,
              'ב-n8n: מעבירים את הערך ל-Credential, ומייצאים שוב.');
          }
        }
      }
      if (n.credentials) {
        for (const [k, c] of Object.entries(n.credentials)) {
          const keys = c && typeof c === 'object' ? Object.keys(c).filter((q) => q !== 'id' && q !== 'name') : ['?'];
          if (keys.length) {
            add(out, 'high', 'n8n', file, null, `בצומת "${n.name}" ה-Credential (${k}) מכיל יותר מהפניה (מזהה ושם).`,
              'מייצאים שוב מ-n8n. בייצוא רגיל יש רק id ו-name.');
          }
        }
      }
    }
  }

  // ---------- תמונות: EXIF ----------
  function tiffTags(buf, start) {
    // מחזיר { gps, artist } מ-IFD0 של בלוק TIFF שמתחיל ב-start
    const found = { gps: false, artist: false };
    if (start + 8 > buf.length) return found;
    const le = buf[start] === 0x49;
    const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
    const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
    const ifd = start + u32(start + 4);
    if (ifd + 2 > buf.length) return found;
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > buf.length) break;
      const tag = u16(e);
      if (tag === 0x8825) found.gps = true;
      if (tag === 0x013b || tag === 0x9c9d || tag === 0x8298) {
        const len = u32(e + 4);
        if (len > 1) found.artist = true;
      }
    }
    return found;
  }
  function scanImage(file, buf) {
    const out = [];
    if (!buf || buf.length < 12) return out;
    let tags = null;
    try {
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        // JPEG: בלוקים APP עד תחילת התמונה
        let o = 2;
        while (o + 4 < buf.length && buf[o] === 0xff) {
          const marker = buf[o + 1];
          const len = buf.readUInt16BE(o + 2);
          if (marker === 0xe1 && buf.toString('latin1', o + 4, o + 10) === 'Exif\0\0') {
            tags = tiffTags(buf, o + 10);
            break;
          }
          if (marker === 0xda) break;
          o += 2 + len;
        }
      } else if (buf.toString('latin1', 1, 4) === 'PNG') {
        let o = 8;
        while (o + 8 < buf.length) {
          const len = buf.readUInt32BE(o);
          const type = buf.toString('latin1', o + 4, o + 8);
          if (type === 'eXIf') tags = tiffTags(buf, o + 8);
          if ((type === 'tEXt' || type === 'iTXt') && /^(Author|Artist|Copyright)\0/.test(buf.toString('latin1', o + 8, o + 20))) {
            tags = Object.assign(tags || { gps: false }, { artist: true });
          }
          if (type === 'IEND') break;
          o += 12 + len;
        }
      } else if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
        let o = 12;
        while (o + 8 < buf.length) {
          const type = buf.toString('latin1', o, o + 4);
          const len = buf.readUInt32LE(o + 4);
          if (type === 'EXIF') {
            const s = buf.toString('latin1', o + 8, o + 14) === 'Exif\0\0' ? o + 14 : o + 8;
            tags = tiffTags(buf, s);
          }
          o += 8 + len + (len % 2);
        }
      }
    } catch (e) {
      return out;
    }
    if (tags && tags.gps) add(out, 'medium', 'exif', file, null, 'בתמונה יש מיקום GPS (EXIF).', 'שומרים את התמונה מחדש בלי נתוני EXIF, למשל ב-Squoosh.');
    if (tags && tags.artist) add(out, 'medium', 'exif', file, null, 'בתמונה יש שם של יוצר או זכויות (EXIF).', 'שומרים את התמונה מחדש בלי נתוני EXIF.');
    return out;
  }

  // ---------- קובץ אחד ----------
  function scanFile(file, buf) {
    if (IMAGE_EXT.test(file)) return scanImage(file, buf);
    if (!isText(file, buf)) return [];
    return scanText(file, Buffer.isBuffer(buf) ? buf.toString('utf8') : buf);
  }

  // ---------- מייל ב-commit ----------
  // מותר: כתובת ה-noreply של GitHub, וכתובות noreply (commits מהאתר של GitHub, Claude)
  function commitEmailOk(email) {
    const e = String(email || '').toLowerCase();
    return /@users\.noreply\.github\.com$/.test(e) || /^no-?reply@/.test(e);
  }

  return { scanFile, scanText, scanImage, isText, commitEmailOk };
})();
// ---- END privacy rules ----

if (typeof module === 'object' && module && module.exports) module.exports = PRIVACY;
