# מוסיף לאתר בבת אחת את כל ההצעות שאושרו ושהתמונה שלהן אושרה (מיילסטון 35).
#   python -X utf8 tools/add-approved.py add        ← מוריד תמונות, מקטין ל-600px, מוסיף ל-products.json ומעלה גרסאות
#   (אחרי בדיקה, commit ו-push)
#   python -X utf8 tools/add-approved.py finalize   ← מסמן כ"נוסף" ומוחק מהדלי את מה שכבר באתר
#   python -X utf8 tools/add-approved.py regen <ברקוד> "<הערה>"   ← מחזיר מוצר שכבר באתר לגרפיקאי, ליצירת תמונה חדשה.
#     התמונה החדשה מחכה לאישור בדשבורד. אחרי האישור, add מחליף את התמונה באתר ו-finalize סוגר. עד אז התמונה הישנה נשארת באתר.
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


def call(method, path, body=None, prefer=None):
    headers = {**HEADERS, **({'Prefer': prefer} if prefer else {})}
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
        page = json.loads(call('GET', '/rest/v1/catalog_suggestions?select=id,barcode,name,size,manufacturer,category,subcategory,keywords,img_source,img_status'
                                      f'&status=eq.approved&order=id&limit=1000&offset={len(rows)}'))
        rows += page
        if len(page) < 1000:
            return rows


def ready(s):
    return s['img_status'] == 'approved' or (s['img_source'] == 'upload' and s['img_status'] is None)


def in_site(s):  # התמונה בדלי היא בדיוק זו ש-add הכניס לאתר. אחרת (אושרה אחרי add, או שההורדה נכשלה) לא סוגרים ולא מוחקים
    original = ROOT / f"builds/originals/{s['barcode']}.jpg"
    return original.exists() and original.read_bytes() == call('GET', f"/storage/v1/object/catalog-images/{s['barcode']}.jpg")


def products():
    return json.loads((ROOT / 'data/products.json').read_text(encoding='utf-8'))


def bump(path, pattern):
    text = path.read_text(encoding='utf-8')
    new, n = re.subn(pattern, lambda m: m.group(1) + str(int(m.group(2)) + 1), text, count=1)
    assert n == 1, pattern
    path.write_text(new, encoding='utf-8')


def add():
    items = products()
    have = {p['barcode']: p for p in items}
    originals = ROOT / 'builds/originals'
    originals.mkdir(parents=True, exist_ok=True)
    added, replaced, waiting, problems = [], [], 0, []
    for s in approved():
        b = s['barcode']
        if not ready(s):
            waiting += 1
            continue
        if b not in have and not s['category']:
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
        image = f'assets/products/{b}.jpg?h={h}'
        if b in have:  # מוצר שכבר באתר: רק התמונה מתחלפת
            if have[b]['image'] != image:
                have[b]['image'] = image
                replaced.append(b)
            continue
        name = s['name'].strip()
        words = s['keywords'] or [w for w in name.split() if len(w) > 1][:3]
        maker = re.sub(r'\s+בע"?מ$', '', (s['manufacturer'] or '').strip())
        have[b] = {'barcode': b, 'name': name, 'size': s['size'] or '', 'category': s['category'], 'keywords': words,
                   'manufacturer': maker, 'image': image}
        if s['subcategory']:  # נבחרה ידנית בדשבורד. ריק: האתר משייך לפי השם (js/subcats.js)
            have[b]['subcategory'] = s['subcategory']
        items.append(have[b])
        added.append(b)
    if added or replaced:
        (ROOT / 'data/products.json').write_text(json.dumps(items, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
        bump(ROOT / 'js/app.js', r'(data/products\.json\?v=)(\d+)')
        bump(ROOT / 'index.html', r'(js/app\.js\?v=)(\d+)')
    print(f'נוספו {len(added)}, הוחלפה תמונה ל-{len(replaced)} (בקטלוג {len(items)}). מחכים לאישור תמונה: {waiting}')
    for p in problems:
        print('  לא נוסף:', p)


def finalize():
    have = {p['barcode'] for p in products()}
    done = []
    for s in approved():
        if s['barcode'] in have and ready(s):
            if in_site(s):
                done.append(s)
            else:
                print('  לא נסגר, צריך להריץ add:', s['barcode'], s['name'])
    for i in range(0, len(done), 100):
        part = done[i:i + 100]
        ids = ','.join(str(s['id']) for s in part)
        call('PATCH', f'/rest/v1/catalog_suggestions?id=in.({ids})', {'status': 'added'})
        call('DELETE', '/storage/v1/object/catalog-images', {'prefixes': [f"{s['barcode']}.jpg" for s in part]})
    print(f'סומנו כנוספו: {len(done)}')


def regen(barcode, note):
    assert re.fullmatch(r'\d{8,14}', barcode), barcode
    rows = json.loads(call('PATCH', f'/rest/v1/catalog_suggestions?barcode=eq.{barcode}&status=in.(added,approved)&ref_image_url=not.is.null&select=barcode',
                           {'status': 'approved', 'img_status': 'regen', 'img_note': note[:300], 'img_attempts': 0}, 'return=representation') or '[]')
    print(barcode, 'נשלח ליצירה מחדש' if rows else 'לא נשלח: אין הצעה כזאת או שאין לה תמונת ייחוס')


if __name__ == '__main__':
    {'add': add, 'finalize': finalize, 'regen': regen}[sys.argv[1]](*sys.argv[2:])
