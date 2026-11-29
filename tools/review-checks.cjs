#!/usr/bin/env node
// סוקר הקוד (מיילסטון 19), שלב 1: הבדיקות הקבועות. בלי ספריות, רק Node ו-git.
//
// שימוש:
//   node tools/review-checks.cjs            מה שעומד להידחף: commits שעוד לא ב-origin/main, ומה שב-git add
//   node tools/review-checks.cjs --all      כל הקבצים שבגיט (הסקירה הראשונה)
//   node tools/review-checks.cjs --base X   השוואה מול ref אחר במקום origin/main
//   node tools/review-checks.cjs --json     פלט JSON בלבד
//
// התוכן נקרא מה-index של git (מה שב-git add), לא מתיקיית העבודה, כדי לא לבדוק עבודה של אחרים שעוד לא נשמרה.
// קוד יציאה 1 אם יש ממצא קריטי (high), אחרת 0.

'use strict';
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const JSON_ONLY = args.includes('--json');
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'origin/main';

const root = git(['rev-parse', '--show-toplevel']).trim();
process.chdir(root);

function git(a, opts = {}) {
  return execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}
function gitOk(a) {
  const r = spawnSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

// ---------- אילו קבצים ----------
const CODE_RE = /^(index\.html|privacy\.html|css\/|js\/|data\/|api\/|supabase\/|n8n\/|tools\/|admin\/|package\.json$)/;
let files;
if (ALL) {
  files = git(['ls-files']).split('\n').filter(Boolean);
} else {
  files = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', base]).split('\n').filter(Boolean);
}
const allChanged = files.slice();
const codeFiles = files.filter((f) => CODE_RE.test(f));

// תוכן מה-index (מה שיידחף)
const cache = new Map();
function staged(f) {
  if (!cache.has(f)) cache.set(f, gitOk(['show', ':' + f]));
  return cache.get(f);
}
function atBase(f) {
  return gitOk(['show', base + ':' + f]);
}

// שורות שנוספו (במצב רגיל). במצב --all: כל השורות.
function addedLines(f) {
  if (ALL) return null;
  const out = gitOk(['diff', '--cached', '-U0', base, '--', f]) || '';
  const set = new Set();
  for (const m of out.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    for (let i = 0; i < count; i++) set.add(start + i);
  }
  return set;
}

const findings = [];
function add(severity, check, file, line, text) {
  findings.push({ severity, check, file, line: line || null, text });
}
function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}
const TEXT_RE = /\.(js|cjs|mjs|json|html|css|sql|md|py|txt|yml|yaml|toml|cmd|bat|ps1|sh|env|example)$|(^|\/)\.env/i;

// ---------- 1. סודות ----------
const PLACEHOLDER = /^(|<.*>|your[_-].*|xxx+|\.\.\.|changeme|example.*|\*+)$/i;
function decodeJwtRole(tok) {
  try {
    const payload = JSON.parse(Buffer.from(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return payload.role || null;
  } catch { return null; }
}
for (const f of allChanged) {
  if (!TEXT_RE.test(f) || f === 'tools/review-checks.cjs') continue;
  const t = staged(f);
  if (t == null) continue;
  for (const m of t.matchAll(/sb_secret_[A-Za-z0-9_-]{10,}/g)) {
    add('high', 'secret', f, lineOf(t, m.index), 'מפתח סודי של Supabase (sb_secret_) בקובץ. מוחקים, ומחליפים את המפתח ב-Supabase כי הוא כבר נחשף.');
  }
  for (const m of t.matchAll(/AIza[0-9A-Za-z_-]{35}/g)) {
    add('high', 'secret', f, lineOf(t, m.index), 'מפתח Google/Gemini בקובץ. מוחקים, ומחליפים את המפתח ב-Google AI Studio.');
  }
  for (const m of t.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g)) {
    const role = decodeJwtRole(m[0]);
    if (role && role !== 'anon') {
      add('high', 'secret', f, lineOf(t, m.index), `טוקן JWT עם הרשאת ${role} בקובץ. רק המפתח הציבורי (anon/publishable) מותר.`);
    }
  }
  for (const m of t.matchAll(/["']?(password|passwd|api[_-]?key|secret|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["']([^"'\n]{8,})["']/gi)) {
    const v = m[2].trim();
    if (PLACEHOLDER.test(v) || v.startsWith('=') || v.includes('{{') || v.includes('${') || /^sb_publishable_/.test(v)) continue;
    if (/^(process\.env|env\.|Deno\.env)/.test(v)) continue;
    add('high', 'secret', f, lineOf(t, m.index), `ערך שנראה כמו סיסמה או מפתח (${m[1]}). אם זה אמיתי: מוחקים, ומעבירים למשתני הסביבה של Vercel או ל-Credentials של n8n.`);
  }
  for (const m of t.matchAll(/Bearer\s+([A-Za-z0-9._-]{20,})/g)) {
    if (decodeJwtRole(m[1]) === 'anon') continue;
    add('high', 'secret', f, lineOf(t, m.index), 'טוקן Bearer קבוע בקובץ. מעבירים ל-Credentials או למשתני סביבה.');
  }
}

// ---------- 2. קובץ .env בגיט ----------
for (const f of allChanged) {
  if (/(^|\/)\.env(\..+)?$/.test(f) && !/\.env\.example$/.test(f)) {
    add('high', 'env-file', f, null, 'קובץ .env נכנס לגיט. מוציאים עם git rm --cached, ומחליפים כל מפתח שהיה בו.');
  }
}

// ---------- 3. תחביר JS (כולל קוד בתוך n8n) ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-review-'));
function checkSyntax(code, label, file, wrap) {
  const body = wrap ? `(async function () {\n${code}\n});\n` : code;
  const p = path.join(tmp, 'c' + Math.random().toString(36).slice(2) + (wrap ? '.cjs' : path.extname(file) || '.js'));
  fs.writeFileSync(p, body);
  const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
  if (r.status !== 0) {
    const msg = (r.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'שגיאת תחביר';
    const lm = (r.stderr || '').match(/\.[cm]?js:(\d+)/);
    const line = lm ? Number(lm[1]) - (wrap ? 1 : 0) : null;
    if (label) {
      // קוד בתוך צומת n8n: השורה היא בתוך הקוד של הצומת, לא בקובץ ה-JSON
      add('high', 'syntax', file, null, `שגיאת תחביר ב${label}${line ? ', שורה ' + line + ' בקוד הצומת' : ''}: ${msg.trim()}`);
    } else {
      add('high', 'syntax', file, line, `שגיאת תחביר: ${msg.trim()}`);
    }
  }
}
for (const f of codeFiles) {
  if (!/\.(js|cjs|mjs)$/.test(f)) continue;
  const t = staged(f);
  if (t == null) continue;
  // קבצי n8n/recall הם גוף של צומת Code (עם return ו-await בחוץ)
  const isNodeBody = /^n8n\//.test(f) && !/\.cjs$/.test(f) && f !== 'n8n/promo-rules.js';
  if (/\.js$/.test(f) && !isNodeBody) {
    // package.json: "type": "module". שומרים את הסיומת .mjs כדי ש-node יבדוק כמודול
    const p = path.join(tmp, path.basename(f, '.js') + '.mjs');
    fs.writeFileSync(p, t);
    const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
    if (r.status !== 0) {
      // אולי סקריפט רגיל (לא מודול)
      const pc = p.replace(/\.mjs$/, '.cjs');
      fs.writeFileSync(pc, t);
      const r2 = spawnSync(process.execPath, ['--check', pc], { encoding: 'utf8' });
      if (r2.status !== 0) {
        const msg = (r.stderr || '').split('\n').find((l) => /Error/.test(l)) || 'שגיאת תחביר';
        const lm = (r.stderr || '').match(/\.[cm]?js:(\d+)/);
        add('high', 'syntax', f, lm ? Number(lm[1]) : null, `שגיאת תחביר: ${msg.trim()}`);
      }
    }
  } else {
    checkSyntax(t, '', f, isNodeBody);
  }
}

// ---------- 4. JSON תקין, וקוד בתוך צמתי n8n ----------
for (const f of codeFiles) {
  if (!/\.json$/.test(f)) continue;
  const t = staged(f);
  if (t == null) continue;
  let obj;
  try {
    obj = JSON.parse(t.replace(/^﻿/, ''));
  } catch (e) {
    add('high', 'json', f, null, `JSON לא תקין: ${e.message}`);
    continue;
  }
  if (/^n8n\//.test(f) && Array.isArray(obj.nodes)) {
    for (const n of obj.nodes) {
      const code = n.parameters && (n.parameters.jsCode || n.parameters.functionCode);
      if (typeof code === 'string' && code.trim()) checkSyntax(code, `צומת "${n.name}"`, f, true);
    }
  }
}

// ---------- 5. טבלה בלי RLS ----------
const allSql = git(['ls-files', 'supabase/*.sql']).split('\n').filter(Boolean)
  .map((f) => staged(f) || '').join('\n').toLowerCase();
for (const f of codeFiles) {
  if (!/\.sql$/.test(f)) continue;
  const t = staged(f);
  if (t == null) continue;
  for (const m of t.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
    const name = m[1].toLowerCase();
    const re = new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:public\\.)?"?${name}"?\\s+enable\\s+row\\s+level\\s+security`);
    if (!re.test(allSql)) {
      add('high', 'rls', f, lineOf(t, m.index), `הטבלה ${name} בלי Row Level Security: הדפדפן יכול לקרוא ולכתוב בה. מוסיפים alter table public.${name} enable row level security.`);
    }
  }
}

// ---------- 6. מספר גרסה בקאש (?v=) ----------
if (!ALL) {
  const SITE_REFS = ['index.html', 'privacy.html', ...git(['ls-files', 'js/*.js']).split('\n').filter(Boolean)];
  // הדשבורד (admin/): admin/index.html ו-admin/js/*.js מפנים לקבצים שב-admin/css ו-admin/js
  const ADMIN_REFS = ['admin/index.html', ...git(['ls-files', 'admin/js/*.js']).split('\n').filter(Boolean)];
  for (const f of codeFiles) {
    const isAdmin = /^admin\/(css|js)\//.test(f);
    if (!isAdmin && !/^(css|js|data)\//.test(f)) continue;
    const REF_FILES = isAdmin ? ADMIN_REFS : SITE_REFS;
    const name = path.basename(f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`${name}\\?v=(\\d+)`, 'g');
    for (const r of REF_FILES) {
      const now = staged(r);
      if (!now) continue;
      const old = atBase(r) || '';
      const nowV = [...now.matchAll(re)];
      if (!nowV.length) continue;
      const oldV = new Set([...old.matchAll(re)].map((m) => m[1]));
      for (const m of nowV) {
        if (oldV.has(m[1])) {
          add('medium', 'cache', r, lineOf(now, m.index), `${f} השתנה, אבל ${path.basename(f)}?v=${m[1]} ב-${r} לא עלה. בטלפון יישאר הקובץ הישן מהקאש. מעלים ל-v=${Number(m[1]) + 1}.`);
        }
      }
    }
  }
}

// ---------- 7-10. בדיקות שורה ----------
const STACK_RE = /\b(react|react-dom|vue|angular|svelte|jquery|webpack|vite|parcel|rollup|esbuild|babel|tailwindcss|next)\b/i;
for (const f of codeFiles) {
  const t = staged(f);
  if (t == null || !/\.(js|cjs|mjs|html|json)$/.test(f)) continue;
  const added = addedLines(f);
  const lines = t.split('\n');
  const isSite = /^(js\/|api\/|index\.html|privacy\.html|admin\/)/.test(f);
  lines.forEach((ln, i) => {
    const no = i + 1;
    if (added && !added.has(no)) return;
    // 7. HTML מתוך משתנה בלי escape
    if (isSite && /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML\s*\(|document\.write\s*\(/.test(ln)
      && /\$\{|['"`]\s*\+|\+\s*['"`]/.test(ln) && !/\besc(ape)?(Html)?\s*\(/.test(ln)) {
      add('medium', 'html-escape', f, no, 'ערך משתנה נכנס ל-HTML בלי escape. אם הוא יכול להגיע ממשתמש או מקובץ רשת: textContent, או escape לפני ההכנסה.');
    }
    // 8. חריגה מהסטאק
    if (/\.html$/.test(f) && /<script[^>]+src=["']https?:\/\//i.test(ln)) {
      add('medium', 'stack', f, no, 'סקריפט חיצוני חדש. לפי הסטאק: בלי ספריות חיצוניות חוץ מגופן מ-Google Fonts. עוצרים ושואלים.');
    }
    if (/\.(js|mjs)$/.test(f) && isSite && /\bfrom\s+["']https?:\/\/|import\s*\(\s*["']https?:\/\//.test(ln)) {
      add('medium', 'stack', f, no, 'ייבוא ספרייה מהרשת. לפי הסטאק: בלי ספריות חיצוניות. עוצרים ושואלים.');
    }
    if (f === 'package.json' && /"(dependencies|devDependencies)"/.test(ln)) {
      add('medium', 'stack', f, no, 'נוספו תלויות ל-package.json. האתר בלי כלי בנייה ובלי ספריות. עוצרים ושואלים.');
    }
    if (isSite && /\bfrom\s+["'](react|vue|jquery)/.test(ln) && STACK_RE.test(ln)) {
      add('medium', 'stack', f, no, 'ספרייה מחוץ לסטאק (React/Vue/jQuery). עוצרים ושואלים.');
    }
    // 9. עברית ו-RTL
    if (/\.html$/.test(f) && /<html\b/i.test(ln) &&!(/lang=["']he["']/.test(ln) && /dir=["']rtl["']/.test(ln))) {
      add('low', 'rtl', f, no, 'תגית <html> בלי lang="he" dir="rtl".');
    }
    if (/<th[^>]*>\s*#\s*<\/th>/i.test(ln)) {
      add('low', 'rtl', f, no, 'תא הכותרת הראשון בטבלה הוא "#". לפי הכללים: "מס\'".');
    }
    // 10. console.log שנשכח (רק בקוד האתר והפונקציה)
    if (isSite && /^\s*console\.log\(/.test(ln)) {
      add('low', 'console', f, no, 'console.log שנשכח בקוד האתר. מוחקים.');
    }
  });
}

fs.rmSync(tmp, { recursive: true, force: true });

// ---------- פלט ----------
const order = { high: 0, medium: 1, low: 2 };
findings.sort((a, b) => order[a.severity] - order[b.severity] || a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0));
const commit = (gitOk(['rev-parse', '--short', 'HEAD']) || '').trim();
const result = {
  mode: ALL ? 'all' : 'diff',
  base: ALL ? null : base,
  commit,
  files: codeFiles.length,
  counts: {
    high: findings.filter((x) => x.severity === 'high').length,
    medium: findings.filter((x) => x.severity === 'medium').length,
    low: findings.filter((x) => x.severity === 'low').length,
  },
  findings,
};

if (JSON_ONLY) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else {
  const label = { high: 'קריטי', medium: 'חשוב', low: 'שיפור' };
  console.log(`סוקר הקוד, בדיקות קבועות: ${result.files} קבצי קוד (${ALL ? 'כל הקוד' : 'מול ' + base}).`);
  if (!findings.length) console.log('לא נמצאו בעיות בבדיקות הקבועות.');
  for (const x of findings) console.log(`[${label[x.severity]}] ${x.file}${x.line ? ':' + x.line : ''}  ${x.text}`);
  console.log('---');
  console.log(JSON.stringify(result));
}
process.exit(result.counts.high ? 1 : 0);
