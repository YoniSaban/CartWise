# מוסיף ל-Workflow שתי רשתות בתל אביב (יוחננוף, פרשמרקט), כהעתקה של ענף טיב טעם (אותו שרת קבצים, Cerberus).
# הרצה מתיקיית הפרויקט: python n8n/add-tlv-2.py [קובץ קלט] [קובץ פלט]
# ברירת מחדל: n8n/daily-prices.json. מריצים אחרי add-herzliya-4.py. אפשר להריץ שוב.
import copy
import json
import re
import sys
import uuid

SRC = sys.argv[1] if len(sys.argv) > 1 else 'n8n/daily-prices.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else SRC
TEMPLATE = ('טיב טעם', 'tiv_taam', 'TivTaam', '7290873255550', '019')

# (שם, chain_id, שם משתמש ציבורי בשרת הקבצים, מספר רשת, מספר סניף, קודים של מוצרים במשקל)
BRANCHES = [
    ('יוחננוף', 'yohananof', 'yohananof', '7290803800003', '032', [
        ('623', 'בננות'), ('620', 'בצל יבש'), ('681', 'כרוב לבן'), ('7290000000695', 'מלפפונים'),
        ('725', 'עגבניות'), ('742', 'פלפל אדום'), ('345', 'תפוחי אדמה'), ('788', 'תפוחי עץ גרני סמית'),
        ('407326', 'בשר בקר טחון'), ('501383', 'פילה אמנון'), ('407708', 'חזה עוף'), ('400013', 'עוף שלם טרי')]),
    ('פרשמרקט', 'freshmarket', 'freshmarket', '7290876100000', '032', [
        ('999949', 'בננות'), ('999919', 'בצל יבש'), ('999909', 'כרוב לבן'), ('999903', 'מלפפונים'),
        ('999901', 'עגבניות'), ('999906', 'פלפל אדום'), ('999925', 'תפוחי אדמה'), ('999943', 'תפוחי עץ גרני סמית'),
        ('2774', 'בשר בקר טחון'), ('2332350', 'פילה אמנון'), ('2019', 'חזה עוף'), ('4105', 'עוף שלם טרי')]),
]

with open(SRC, encoding='utf-8') as f:
    data = json.load(f)
wf = next(w for w in data if w['name'] == 'daily-prices') if isinstance(data, list) else data
nodes, conns = wf['nodes'], wf['connections']


def walk(value, fn):
    if isinstance(value, str):
        return fn(value)
    if isinstance(value, list):
        return [walk(v, fn) for v in value]
    if isinstance(value, dict):
        return {k: walk(v, fn) for k, v in value.items()}
    return value


label, chain, user, code, store = TEMPLATE
source = [n for n in nodes if n['name'].startswith(label + ': ')]
added = []
for index, (new_label, new_chain, new_user, new_code, new_store, weighted) in enumerate(BRANCHES):
    if any(n['name'].startswith(new_label + ': ') for n in nodes):
        continue
    rename = {n['name']: new_label + n['name'][len(label):] for n in source}
    table = 'const WEIGHTED = new Set([\n' + ''.join("  '%s', // %s\n" % w for w in weighted) + ']);'

    def convert(text):
        text = text.replace(label, new_label).replace(user, new_user).replace(code, new_code)
        text = re.sub(r'''(['"])%s\1''' % chain, lambda m: m[1] + new_chain + m[1], text)
        text = re.sub(r'(?<![\w.])%s(?![\w.])' % store, new_store, text)
        return re.sub(r'const WEIGHTED = new Set\(\[.*?\]\);', lambda m: table, text, flags=re.S)

    for node in source:
        clone = copy.deepcopy(node)
        clone['name'] = rename[node['name']]
        clone['id'] = str(uuid.uuid5(uuid.NAMESPACE_URL, 'cartwise/' + clone['name']))
        clone['position'] = [node['position'][0], node['position'][1] + 6500 + index * 100]
        clone['parameters'] = walk(clone['parameters'], convert)
        left = json.dumps(clone['parameters'], ensure_ascii=False)
        for bad in (user, code, "'%s'" % chain, "$('%s: " % label):
            assert bad not in left, (clone['name'], bad)
        nodes.append(clone)
    for src, dst in rename.items():
        if src in conns:
            clone = copy.deepcopy(conns[src])
            for outputs in clone.values():
                for output in outputs:
                    for link in output or []:
                        assert link['node'] in rename, (src, link['node'])
                        link['node'] = rename[link['node']]
            conns[dst] = clone
    for src in ('מבצעים: יש בקשה?', 'הרצה ידנית'):
        for output in conns[src]['main']:
            output.extend({**link, 'node': rename[link['node']]} for link in list(output) if link['node'] in rename
                          and link['node'].startswith(label + ': '))
    added.append((new_chain, rename))

by_name = {n['name']: n for n in nodes}
switch = by_name['לפי רשת']['parameters']
window = by_name['בין 06:00 ל-20:00?']['parameters']
for new_chain, rename in added:
    for params, key in ((switch, 'output'), (window, 'jsCode')):
        params[key], count = re.subn(r"(\['shufersal'[^\]]*)\]", lambda m: "%s, '%s']" % (m[1], new_chain), params[key])
        assert count == 1
    outputs = conns['לפי רשת']['main']
    order = re.findall(r"'(\w+)'", switch['output'])
    outputs.append([{**link, 'node': rename[link['node']]} for link in outputs[order.index(chain)] if link['node'] in rename])
    assert len(outputs) == len(order)
    switch['numberOutputs'] = len(outputs)

# טבלת הצעות הקטלוג בדוח הבוקר: "X מתוך 15 סניפים"
report = by_name['סוכנים: דוח הבוקר']['parameters']
report['jsCode'] = report['jsCode'].replace(' מתוך 13</td>', ' מתוך 15</td>')

with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('צמתים:', len(nodes), '| רשתות שנוספו:', len(added), '| יציאות במתג:', len(conns['לפי רשת']['main']))
