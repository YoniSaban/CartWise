# מיילסטון 22: מוסיף ל-n8n/daily-prices.json את רישום הריצות של כל סניף ב-branch_runs,
# ואת הקישור לדשבורד ומספר הממתינים בראש דוח הבוקר. אפשר להריץ שוב: מה שכבר נוסף לא נוסף פעמיים.
# אין כאן סוד: ה-Credential נלקח מצומת ה-upsert הקיים של אותו ענף.
# הרצה מתיקיית הפרויקט: python n8n/add-branch-runs.py ואז python n8n/build-import.py
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'n8n', 'daily-prices.json')
RPC = 'https://myfvbmcmpdxtxubdraaq.supabase.co/rest/v1/rpc/branch_run_save'
DASHBOARD = 'https://cartwise-admin-phi.vercel.app/#home'

CHAINS = {
    'שופרסל': 'shufersal',
    'וולט': 'wolt',
    'טיב טעם': 'tiv_taam',
    'רמי לוי': 'rami_levi',
    'AM:PM': 'ampm',
    'קרפור': 'carrefour',
    'שופרסל הרצליה': 'shufersal_herzliya',
    'טיב טעם הרצליה': 'tiv_taam_herzliya',
    'סטופ מרקט': 'stop_market',
}

with open(SRC, encoding='utf-8') as f:
    wf = json.load(f)
nodes = {n['name']: n for n in wf['nodes']}
conns = wf['connections']


def rpc_node(name, node_id, position, creds, body):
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
            'options': {},
        },
        'credentials': creds,
        # פעם אחת לענף, גם אם ה-upsert החזיר כמה מנות. תקלה כאן לא עוצרת את המבצעים
        'executeOnce': True,
        'onError': 'continueRegularOutput',
        'retryOnFail': True,
        'maxTries': 3,
        'waitBetweenTries': 5000,
    }


def connect(src, output, dst):
    main = conns.setdefault(src, {}).setdefault('main', [])
    while len(main) <= output:
        main.append([])
    if not any(c['node'] == dst for c in main[output]):
        main[output].append({'node': dst, 'type': 'main', 'index': 0})


added = 0
for i, (prefix, chain) in enumerate(CHAINS.items()):
    upsert = nodes[f'{prefix}: upsert ל-Supabase']
    mapping = f'{prefix}: מיפוי וסינון'
    failed = nodes[f'{prefix}: נכשל']
    creds = upsert['credentials']

    ok_name = f'{prefix}: ריצה נשמרה'
    if ok_name not in nodes:
        x, y = upsert['position']
        body = ("={{ JSON.stringify({ p_chain: '%s', p_ok: true, p_items: $('%s').all()"
                ".reduce((s, i) => s + (i.json.rows || []).length, 0) }) }}") % (chain, mapping)
        node = rpc_node(ok_name, f'br{i}ok', [x + 220, y + 200], creds, body)
        wf['nodes'].append(node)
        nodes[ok_name] = node
        added += 1
    connect(upsert['name'], 0, ok_name)

    fail_name = f'{prefix}: כשל נשמר'
    if fail_name not in nodes:
        x, y = failed['position']
        body = ("={{ JSON.stringify({ p_chain: '%s', p_ok: false, p_error: String(typeof $json.error === 'string' "
                "? $json.error : ($json.error?.message || $json.error?.description || $json.message "
                "|| JSON.stringify($json.error ?? $json))).slice(0, 300) }) }}") % chain
        node = rpc_node(fail_name, f'br{i}fail', [x + 220, y], creds, body)
        wf['nodes'].append(node)
        nodes[fail_name] = node
        added += 1
    connect(failed['name'], 0, fail_name)

# דוח הבוקר: בראש המייל קישור לדשבורד ומספר הממתינים (pending מ-agent_morning_report)
report = nodes['סוכנים: דוח הבוקר']['parameters']
code = report['jsCode']
marker = "html += `<p>בוקר טוב. זה מה שהסוכנים מצאו"
header = (
    "// ראש הדוח: קישור לדשבורד ומספר הממתינים לאישור (מיילסטון 22)\n"
    "const pendingTotal = Number(data.pending?.total ?? 0);\n"
    "html += `<p style=\"font-size:16px\"><a href=\"" + DASHBOARD + "\" style=\"font-weight:bold\">פתח את הדשבורד</a>"
    " · ${pendingTotal ? pendingTotal + ' ממתינים לאישור' : 'אין ממתינים לאישור'}</p>`;\n"
)
if 'pendingTotal' not in code:
    assert marker in code, 'לא נמצא המקום בדוח הבוקר'
    code = code.replace(marker, header + marker, 1)
    report['jsCode'] = code
    added += 1

with open(SRC, 'w', encoding='utf-8') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('נוספו', added, 'שינויים. צמתים:', len(wf['nodes']))
