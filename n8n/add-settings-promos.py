# מיילסטון 26: מוסיף ל-n8n/daily-prices.json את הספים מטבלת ההגדרות ואת "מבצעים: בדיקה ידנית" מהדשבורד.
# 1. "מייל: טבלת מוצרים": סף שינוי המחיר נקרא מ-setting('price_change_pct') עם המפתח הציבורי. אם נכשל: 10.
# 2. טריגר "מבצעים: בקשה מהדשבורד" כל 5 דקות (09:00 עד 18:00) -> admin_request_pick() -> "יש בקשה?" -> 9 הסניפים.
#    4 הסניפים הישירים: ישר לענף המבצעים. 5 סניפי Cerberus: לכניסה, ואחרי "אסימון קבצים" צומת IF ששולח לענף
#    המבצעים בלבד (בלי להוריד את קובץ המחירים). כשל בכניסה בזמן בדיקה כזו נרשם ככשל מבצעים, לא ככשל מחירים.
#    כך אף רשת לא מתעדכנת פעם שנייה ביום: ענף המבצעים לא נוגע ב-chain_items.
# 3. הטריגר הידני הישן "מבצעים: בדיקה ידנית" נמחק (n8n לא ייבא אותו, כי יש כבר טריגר ידני).
# אפשר להריץ שוב: מה שכבר נוסף לא נוסף פעמיים. אין כאן סוד: ה-Credential נלקח מצומת "סוכנים: קלט קהילה".
# הרצה מתיקיית הפרויקט: python n8n/add-settings-promos.py ואז python n8n/build-import.py
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'n8n', 'daily-prices.json')
BASE = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/'
TRIGGER = 'מבצעים: בקשה מהדשבורד'
PICK = 'מבצעים: איסוף בקשה'
HAS = 'מבצעים: יש בקשה?'
DIRECT = ['שופרסל', 'וולט', 'קרפור', 'שופרסל הרצליה']
CERBERUS = ['טיב טעם', 'רמי לוי', 'AM:PM', 'טיב טעם הרצליה', 'סטופ מרקט']

with open(SRC, encoding='utf-8') as f:
    wf = json.load(f)
nodes = {n['name']: n for n in wf['nodes']}
conns = wf['connections']
CREDS = nodes['סוכנים: קלט קהילה']['credentials']
log = []


def add(node):
    if node['name'] in nodes:
        return False
    wf['nodes'].append(node)
    nodes[node['name']] = node
    log.append('נוסף: ' + node['name'])
    return True


def link(src, dst, out=0):
    main = conns.setdefault(src, {}).setdefault('main', [])
    while len(main) <= out:
        main.append([])
    if not any(c['node'] == dst for c in main[out]):
        main[out].append({'node': dst, 'type': 'main', 'index': 0})


def promo_only_if(name, node_id, position):
    return {
        'id': node_id,
        'name': name,
        'type': 'n8n-nodes-base.if',
        'typeVersion': 2,
        'position': position,
        'parameters': {
            'conditions': {
                'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose'},
                'conditions': [{
                    'id': 'promoOnly',
                    'leftValue': "={{ $('%s').isExecuted }}" % TRIGGER,
                    'rightValue': True,
                    'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True},
                }],
                'combinator': 'and',
            },
            'options': {},
        },
    }


# ---------- 1. סף שינוי המחיר במייל ----------
mail = nodes['מייל: טבלת מוצרים']['parameters']
old = 'const THRESHOLD = 10;\n'
new = (
    "// הסף מטבלת ההגדרות של הדשבורד (setting, עם המפתח הציבורי). אם הקריאה נכשלה: 10\n"
    "let THRESHOLD = 10;\n"
    "try {\n"
    "  const v = Number(await this.helpers.httpRequest({ method: 'POST', url: `${url}/rest/v1/rpc/setting`,\n"
    "    headers: { ...headers, 'Content-Type': 'application/json' }, body: { p_key: 'price_change_pct' }, json: true }));\n"
    "  if (Number.isFinite(v) && v > 0) THRESHOLD = v;\n"
    "} catch (e) {\n"
    "  THRESHOLD = 10;\n"
    "}\n"
)
if old in mail['jsCode']:
    mail['jsCode'] = mail['jsCode'].replace(old, new).replace(
        '// שינויי מחיר מעל 10% במוצרי האפליקציה', '// שינויי מחיר מעל הסף (ברירת מחדל 10%) במוצרי האפליקציה')
    log.append('מייל: הסף נקרא מ-setting')

# ---------- 3. הטריגר הידני הישן ----------
OLD_MANUAL = 'מבצעים: בדיקה ידנית'
if OLD_MANUAL in nodes:
    wf['nodes'] = [n for n in wf['nodes'] if n['name'] != OLD_MANUAL]
    del nodes[OLD_MANUAL]
    conns.pop(OLD_MANUAL, None)
    log.append('נמחק: ' + OLD_MANUAL)

# ---------- 2. בקשה מהדשבורד ----------
X, Y = 2860, -260
add({
    'id': 'm26a', 'name': TRIGGER, 'type': 'n8n-nodes-base.scheduleTrigger', 'typeVersion': 1.2,
    'position': [X, Y],
    'parameters': {'rule': {'interval': [{'field': 'cronExpression', 'expression': '*/5 9-17 * * *'}]}},
})
add({
    'id': 'm26b', 'name': PICK, 'type': 'n8n-nodes-base.httpRequest', 'typeVersion': 4.2,
    'position': [X + 220, Y],
    'parameters': {
        'method': 'POST', 'url': BASE + 'admin_request_pick',
        'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi',
        'sendBody': True, 'specifyBody': 'json', 'jsonBody': '{}', 'options': {'timeout': 15000},
    },
    'credentials': CREDS,
    'onError': 'continueRegularOutput',
})
# כשל באיסוף (Supabase לא ענה) לא נרשם כהרצה שנכשלה כל 5 דקות: "יש בקשה?" מחזיר [] כשאין id
nodes[PICK]['onError'] = 'continueRegularOutput'
add({
    'id': 'm26c', 'name': HAS, 'type': 'n8n-nodes-base.code', 'typeVersion': 2,
    'position': [X + 440, Y],
    'parameters': {'jsCode': (
        "// יש בקשה מהדשבורד? אם לא, לא עושים כלום (רוב הפעמים)\n"
        "const id = $input.first().json.id;\n"
        "return id ? [{ json: { request_id: id } }] : [];"
    )},
})
link(TRIGGER, PICK)
link(PICK, HAS)

for b in DIRECT:
    link(HAS, b + ': מבצעים, סטטוס עובד')

for i, b in enumerate(CERBERUS):
    token = b + ': אסימון קבצים'
    search = b + ': חיפוש קבצים'
    promo = b + ': מבצעים, סטטוס עובד'
    failed = b + ': נכשל'
    promo_failed = b + ': מבצעים נכשלו'
    gate = b + ': רק מבצעים?'
    fail_gate = b + ': כשל בבדיקת מבצעים?'
    link(HAS, b + ': דף כניסה')

    # אחרי "אסימון קבצים": בדיקה מהדשבורד -> מבצעים בלבד, אחרת המשך רגיל
    tx, ty = nodes[token]['position']
    if add(promo_only_if(gate, 'm26g%d' % i, [tx + 110, ty - 160])):
        main = conns[token]['main']
        main[0] = [c for c in main[0] if c['node'] != search]
        link(token, gate)
        link(gate, promo, 0)
        link(gate, search, 1)

    # כשל בכניסה בזמן בדיקה מהדשבורד: כשל מבצעים, ולא "נכשל" של עדכון המחירים
    fx, fy = nodes[failed]['position']
    if add(promo_only_if(fail_gate, 'm26f%d' % i, [fx - 220, fy + 160])):
        for src, v in conns.items():
            if src == fail_gate:
                continue
            for outs in v.get('main', []):
                for c in outs or []:
                    if c['node'] == failed:
                        c['node'] = fail_gate
        link(fail_gate, promo_failed, 0)
        link(fail_gate, failed, 1)

with open(SRC, 'w', encoding='utf-8') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('\n'.join(log) if log else 'אין שינוי')
print('צמתים:', len(wf['nodes']))
