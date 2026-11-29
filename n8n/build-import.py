# בונה את העותק לייבוא ל-n8n: builds/n8n-import.json (מוחרג מהריפו).
# מחליף את הכתובות (__ALERT_FROM__, __ALERT_TO__) מ-.env, ואת ה-Credentials לפי הסוג,
# לפי ה-Credentials שכבר קיימים ב-n8n במחשב הזה (קריאה בלבד מ-~/.n8n/database.sqlite).
# כך אחרי ייבוא אין משולשים אדומים. אין כאן סוד: רק מזהים ושמות של Credentials.
# הרצה מתיקיית הפרויקט: python n8n/build-import.py
import json
import os
import sqlite3

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'n8n', 'daily-prices.json')
OUT = os.path.join(ROOT, 'builds', 'n8n-import.json')
# אם יש כמה Credentials מאותו סוג, זה השם שנבחר
PREFERRED = {'smtp': 'Gmail SMTP'}

env = {}
with open(os.path.join(ROOT, '.env'), encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            env[k.strip()] = v.strip()

db = sqlite3.connect('file:' + os.path.expanduser('~/.n8n/database.sqlite') + '?mode=ro', uri=True)
creds = {}
for cid, name, ctype in db.execute('select id, name, type from credentials_entity'):
    if ctype not in creds or PREFERRED.get(ctype) == name:
        creds[ctype] = {'id': cid, 'name': name}

with open(SRC, encoding='utf-8') as f:
    text = f.read()
for k in ('ALERT_FROM', 'ALERT_TO'):
    text = text.replace('__%s__' % k, env[k])
wf = json.loads(text)

missing = set()
for node in wf['nodes']:
    for ctype in list((node.get('credentials') or {}).keys()):
        if ctype in creds:
            node['credentials'][ctype] = creds[ctype]
        else:
            missing.add(ctype)

with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
print('נוצר:', OUT, '| צמתים:', len(wf['nodes']))
if missing:
    print('אין ב-n8n Credential מהסוג:', ', '.join(sorted(missing)))
