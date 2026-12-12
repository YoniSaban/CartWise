# מוסיף לאתר בבת אחת את כל ההצעות שאושרו ושהתמונה שלהן אושרה (מיילסטון 35).
#   python -X utf8 tools/add-approved.py add        ← מוריד תמונות, מקטין ל-600px, מוסיף ל-products.json ומעלה גרסאות
#   (אחרי בדיקה, commit ו-push)
#   python -X utf8 tools/add-approved.py finalize   ← מסמן כ"נוסף" ומוחק מהדלי את מה שכבר באתר
# המפתח הסודי נקרא רק ממשתנה הסביבה CARTWISE_SUPABASE_SECRET (או מהגדרות המשתמש ב-Windows) ולא מודפס.
import hashlib, io, json, os, pathlib, re, sys, urllib.request
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SB = 'https://myfvbmcmpdxtxubdraaq.supabase.co'
SIDE = 600  # גודל התמונה באתר. המקור (1024) נשמר ב-builds/originals, שלא עולה לריפו


def secret():
    key = os.environ.get('CARTWISE_SUPABASE_SECRET', '').strip()
    if not key and os.name == 'nt':
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, 'Environment') as k:
                key = winreg.QueryValueEx(k, 'CARTWISE_SUPABASE_SECRET')[0].strip()
        except OSError:
            pass
    if not key:
        sys.exit('חסר משתנה הסביבה CARTWISE_SUPABASE_SECRET')
    return key


KEY = secret()
HEADERS = {'apikey': KEY, **({'Authorization': f'Bearer {KEY}'} if KEY.startswith('eyJ') else {})}


def call(method, path, body=None):
    headers = dict(HEADERS)
    data = None
    if body is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(body).encode()
    req = urllib.request.Request(SB + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


def approved():
    rows = []
    while True:
        page = json.loads(call('GET', '/rest/v1/catalog_suggestions?select=id,barcode,name,size,manufacturer,category,keywords,img_source,img_status'
                                      f'&status=eq.approved&order=id&limit=1000&offset={len(rows)}'))
        rows += page
        if len(page) < 1000:
            return rows


def products():
    return json.loads((ROOT / 'data/products.json').read_text(encoding='utf-8'))


def bump(path, pattern):
    text = path.read_text(encoding='utf-8')
    new, n = re.subn(pattern, lambda m: m.group(1) + str(int(m.group(2)) + 1), text, count=1)
    assert n == 1, pattern
    path.write_text(new, encoding='utf-8')


def add():
    items = products()
    have = {p['barcode'] for p in items}
    originals = ROOT / 'builds/originals'
    originals.mkdir(parents=True, exist_ok=True)
    added, waiting, problems = [], 0, []
    for s in approved():
        b = s['barcode']
        if b in have:
            continue
        if not (s['img_source'] == 'upload' or s['img_status'] == 'approved'):
            waiting += 1
            continue
        if not s['category']:
            problems.append(f"{b} {s['name']}: בלי קטגוריה")
            continue
        try:
            raw = call('GET', f'/storage/v1/object/catalog-images/{b}.jpg')
            img = Image.open(io.BytesIO(raw)).convert('RGB')
            assert img.width == img.height and img.width >= 1024, f'{img.width}x{img.height}'
        except Exception as e:
            problems.append(f"{b} {s['name']}: תמונה ({e})")
            continue
        (originals / f'{b}.jpg').write_bytes(raw)
        target = ROOT / f'assets/products/{b}.jpg'
        img.resize((SIDE, SIDE), Image.LANCZOS).save(target, 'JPEG', quality=85, optimize=True, progressive=True)
        h = hashlib.md5(target.read_bytes()).hexdigest()[:8]
        name = s['name'].strip()
        words = s['keywords'] or [w for w in name.split() if len(w) > 1][:3]
        maker = re.sub(r'\s+בע"?מ$', '', (s['manufacturer'] or '').strip())
        items.append({'barcode': b, 'name': name, 'size': s['size'] or '', 'category': s['category'], 'keywords': words,
                      'manufacturer': maker, 'image': f'assets/products/{b}.jpg?h={h}'})
        have.add(b)
        added.append(b)
    if added:
        (ROOT / 'data/products.json').write_text(json.dumps(items, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        bump(ROOT / 'js/app.js', r'(data/products\.json\?v=)(\d+)')
        bump(ROOT / 'index.html', r'(js/app\.js\?v=)(\d+)')
    print(f'נוספו {len(added)} (בקטלוג {len(items)}). מחכים לאישור תמונה: {waiting}')
    for p in problems:
        print('  לא נוסף:', p)


def finalize():
    have = {p['barcode'] for p in products()}
    done = [s for s in approved() if s['barcode'] in have]
    for i in range(0, len(done), 100):
        part = done[i:i + 100]
        ids = ','.join(str(s['id']) for s in part)
        call('PATCH', f'/rest/v1/catalog_suggestions?id=in.({ids})', {'status': 'added'})
        call('DELETE', '/storage/v1/object/catalog-images', {'prefixes': [f"{s['barcode']}.jpg" for s in part]})
    print(f'סומנו כנוספו: {len(done)}')


if __name__ == '__main__':
    {'add': add, 'finalize': finalize}[sys.argv[1]]()
