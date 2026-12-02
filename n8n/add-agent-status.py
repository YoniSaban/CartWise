# מיילסטון 25: מוסיף ל-n8n/daily-prices.json את כתיבת הסטטוס של 6 הסוכנים ל-agent_status (חדר הבקרה בדשבורד).
# "עובד" לפני הצומת הראשון של כל סוכן, ו"סיים" או "נכשל" אחרי צומת השמירה שלו.
# הצמתים נכנסים בשרשרת. הצומת שאחרי כל אחד מהם לא קורא את הקלט מהצומת הקודם, כך שהנתונים לא משתנים.
# יוצא דופן אחד: "התרחבות, סניפים" קרא את $input (התשובה של expansion_due). הסקריפט משנה אותו לקרוא את הצומת בשמו.
# כל צומת רץ פעם אחת, ותקלה בו לא עוצרת את הסוכן. אפשר להריץ שוב: מה שכבר נוסף לא נוסף פעמיים.
# אין כאן סוד: ה-Credential נלקח מצומת "סוכנים: קלט קהילה".
# הרצה מתיקיית הפרויקט: python n8n/add-agent-status.py ואז python n8n/build-import.py
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'n8n', 'daily-prices.json')
RPC = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/agent_status_set'

with open(SRC, encoding='utf-8') as f:
    wf = json.load(f)
nodes = {n['name']: n for n in wf['nodes']}
conns = wf['connections']
CREDS = nodes['סוכנים: קלט קהילה']['credentials']
added = 0


def js(s):
    return json.dumps(s, ensure_ascii=False).replace("'", "\\'")[1:-1]


def status_node(name, node_id, position, body):
    return {
        'id': node_id,
        'name': name,
        'type': 'n8n-nodes-base.httpRequest',
        'typeVersion': 4.2,
        'position': position,
        'parameters': {
            'method': 'POST',
            'url': RPC,
            'authentication': 'predefinedCredentialType',
            'nodeCredentialType': 'supabaseApi',
            'sendBody': True,
            'specifyBody': 'json',
            'jsonBody': body,
            'options': {'timeout': 15000},
        },
        'credentials': CREDS,
        'executeOnce': True,
        'onError': 'continueRegularOutput',
        'retryOnFail': True,
        'maxTries': 2,
        'waitBetweenTries': 3000,
    }


def working_body(agent, task):
    return "={{ JSON.stringify({ p_agent: '%s', p_state: 'working', p_task: '%s', p_progress: 0 }) }}" % (agent, js(task))


def done_body(agent):
    # צומת השמירה עם "המשך בשגיאה" מחזיר error: אז הסוכן נכשל, עם ההודעה
    return ("={{ JSON.stringify({ p_agent: '%s', p_state: $json.error ? 'failed' : 'done', p_progress: 1, "
            "p_message: $json.error ? String($json.error.message || $json.error.description || $json.error).slice(0, 300) : null }) }}") % agent


def targets(src, output=0):
    main = conns.get(src, {}).get('main', [])
    return main[output] if len(main) > output else []


def connect(src, output, dst):
    main = conns.setdefault(src, {}).setdefault('main', [])
    while len(main) <= output:
        main.append([])
    if not any(c['node'] == dst for c in main[output]):
        main[output].append({'node': dst, 'type': 'main', 'index': 0})


def add(name, node_id, position, body):
    global added
    if name not in nodes:
        node = status_node(name, node_id, position, body)
        wf['nodes'].append(node)
        nodes[name] = node
        added += 1
    return name


def insert(src, output, dst, name, node_id, body, dy=-140):
    """src → name → dst במקום src → dst. אם כבר הוכנס, לא עושה כלום."""
    if name in nodes and any(c['node'] == name for c in targets(src, output)):
        return name
    sx, sy = nodes[src]['position']
    dx, _ = nodes[dst]['position']
    add(name, node_id, [(sx + dx) // 2, sy + dy], body)
    main = conns[src]['main'][output]
    for c in main:
        if c['node'] == dst:
            c['node'] = name
    connect(name, 0, dst)
    return name


# ---------- 5 הסוכנים בשרשרת של 09:30 ----------
insert('סוכנים: פעם ביום?', 0, 'סוכנים: קלט קהילה', 'סטטוס: קהילה עובד', 'as-cm-w',
       working_body('community', 'בודק דיווחים ובקשות'))
done = insert('סוכנים: שמירת המלצות', 0, 'סוכנים: התאמה, קטלוג', 'סטטוס: קהילה סיים', 'as-cm-d',
              done_body('community'))
insert(done, 0, 'סוכנים: התאמה, קטלוג', 'סטטוס: התאמה עובד', 'as-pm-w',
       working_body('product_match', 'מחפש את אותו מוצר בברקוד אחר'), dy=0)

done = insert('סוכנים: שמירת התאמות', 0, 'סוכנים: קטלוג, מועמדים', 'סטטוס: התאמה סיים', 'as-pm-d',
              done_body('product_match'))
insert(done, 0, 'סוכנים: קטלוג, מועמדים', 'סטטוס: קטלוג עובד', 'as-ct-w',
       working_body('catalog', 'מחפש מוצרים חדשים לקטלוג'), dy=0)

done = insert('סוכנים: שמירת הצעות', 0, 'סוכנים: ריקול, כתבות', 'סטטוס: קטלוג סיים', 'as-ct-d',
              done_body('catalog'))
insert(done, 0, 'סוכנים: ריקול, כתבות', 'סטטוס: ריקולים עובד', 'as-rc-w',
       working_body('recalls', 'קורא כתבות ריקול'), dy=0)

insert('סוכנים: שמירת ריקולים', 0, 'סוכנים: התרחבות, הגיע הזמן?', 'סטטוס: ריקולים סיים', 'as-rc-d',
       done_body('recalls'))

# התרחבות: רק כשהגיע הזמן (ב-1 לחודש)
insert('סוכנים: התרחבות, לרוץ?', 0, 'סוכנים: התרחבות, סניפים', 'סטטוס: התרחבות עובד', 'as-ex-w',
       working_body('expansion', 'מוריד את קובצי הסניפים של כל הרשתות'))
insert('סוכנים: שמירת התרחבות', 0, 'סוכנים: נתוני הדוח', 'סטטוס: התרחבות סיים', 'as-ex-d',
       done_body('expansion'))

# "התרחבות, סניפים" קורא את expansion_due בשם הצומת, ולא מהקלט (שעכשיו הוא צומת הסטטוס)
code = nodes['סוכנים: התרחבות, סניפים']['parameters']
code['jsCode'] = code['jsCode'].replace("const due = $input.first().json || {};",
                                        "const due = $('סוכנים: התרחבות, הגיע הזמן?').first().json || {};")
assert '$input' not in code['jsCode'], 'עוד $input ב"התרחבות, סניפים"'

# הרחבת קטלוג רצה רק כשמגיע הזמן (due). ביום אחר: "ממתין", ולא "סיים"
nodes['סטטוס: קטלוג סיים']['parameters']['jsonBody'] = (
    "={{ JSON.stringify($('סוכנים: קטלוג, מועמדים').first().json.due === false"
    " ? { p_agent: 'catalog', p_state: 'idle', p_message: 'לא היה צריך לרוץ היום (רץ ביום ראשון)' }"
    " : { p_agent: 'catalog', p_state: $json.error ? 'failed' : 'done', p_progress: 1,"
    " p_message: $json.error ? String($json.error.message || $json.error.description || $json.error).slice(0, 300) : null }) }}")

# ---------- מבצעים: אחרי העדכון של כל סניף ----------
CHAINS = ['שופרסל', 'וולט', 'טיב טעם', 'רמי לוי', 'AM:PM', 'קרפור', 'שופרסל הרצליה', 'טיב טעם הרצליה', 'סטופ מרקט']
manual = 'מבצעים: בדיקה ידנית'
for i, prefix in enumerate(CHAINS):
    upsert = f'{prefix}: upsert ל-Supabase'
    first = f'{prefix}: חיפוש מבצעים' if f'{prefix}: חיפוש מבצעים' in nodes else f'{prefix}: קובץ מבצעים'
    w = f'{prefix}: מבצעים, סטטוס עובד'
    insert(upsert, 0, first, w, f'as-pr{i}-w', working_body('promos', prefix), dy=-200)
    # הבדיקה הידנית עוברת גם היא דרך "עובד"
    for c in targets(manual):
        if c['node'] == first:
            c['node'] = w

    save = f'{prefix}: שמירת מבצעים'
    x, y = nodes[save]['position']
    d = add(f'{prefix}: מבצעים, סטטוס סיים', f'as-pr{i}-d', [x + 240, y - 120],
            "={{ JSON.stringify({ p_agent: 'promos', p_state: 'done', p_task: '%s', p_progress: 1 }) }}" % js(prefix))
    connect(save, 0, d)

    failed = f'{prefix}: מבצעים נכשלו'
    x, y = nodes[failed]['position']
    fnode = add(f'{prefix}: מבצעים, סטטוס נכשל', f'as-pr{i}-f', [x + 240, y],
                "={{ JSON.stringify({ p_agent: 'promos', p_state: 'failed', p_task: '%s', "
                "p_message: 'נכשל ב%s' }) }}" % (js(prefix), js(prefix)))
    connect(failed, 0, fnode)

with open(SRC, 'w', encoding='utf-8') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('נוספו', added, 'צמתים. סה"כ:', len(wf['nodes']))
