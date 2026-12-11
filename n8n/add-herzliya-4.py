# מוסיף ל-Workflow ארבעה סניפים בהרצליה (קרפור, AM:PM, וולט מרקט, רמי לוי), כהעתקה של הענף של אותה רשת בתל אביב.
# הרצה מתיקיית הפרויקט: python n8n/add-herzliya-4.py [קובץ קלט] [קובץ פלט]
# ברירת מחדל: n8n/daily-prices.json (קלט ופלט). אפשר להריץ שוב: ענף שכבר קיים לא נוסף.
import copy
import json
import re
import sys
import uuid

SRC = sys.argv[1] if len(sys.argv) > 1 else 'n8n/daily-prices.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else SRC

# (שם הענף בתל אביב, chain_id, מספר סניף בתל אביב, מספר סניף בהרצליה)
BRANCHES = [
    ('וולט', 'wolt', '025', '020'),
    ('רמי לוי', 'rami_levi', '733', '715'),
    ('AM:PM', 'ampm', '524', '545'),
    ('קרפור', 'carrefour', '402', '459'),
]

with open(SRC, encoding='utf-8') as f:
    data = json.load(f)
wf = next(w for w in data if w['name'] == 'daily-prices') if isinstance(data, list) else data
nodes, conns = wf['nodes'], wf['connections']
names = {n['name'] for n in nodes}


def walk(value, fn):
    if isinstance(value, str):
        return fn(value)
    if isinstance(value, list):
        return [walk(v, fn) for v in value]
    if isinstance(value, dict):
        return {k: walk(v, fn) for k, v in value.items()}
    return value


added = []
for index, (label, chain, old, new) in enumerate(BRANCHES):
    new_label, new_chain = label + ' הרצליה', chain + '_herzliya'
    source = [n for n in nodes if n['name'].startswith(label + ': ')]
    if any(n['name'].startswith(new_label + ': ') for n in nodes):
        continue
    rename = {n['name']: new_label + n['name'][len(label):] for n in source}

    def convert(text):
        text = text.replace(label, new_label)
        text = re.sub(r'''(['"])%s\1''' % chain, lambda m: m[1] + new_chain + m[1], text)
        return re.sub(r'(?<![\w.])%s(?![\w.])' % old, new, text)

    for node in source:
        clone = copy.deepcopy(node)
        clone['name'] = rename[node['name']]
        clone['id'] = str(uuid.uuid5(uuid.NAMESPACE_URL, 'cartwise/' + clone['name']))
        clone['position'] = [node['position'][0], node['position'][1] + 6000 + index * 100]
        clone['parameters'] = walk(clone['parameters'], convert)
        left = json.dumps(clone['parameters'], ensure_ascii=False)
        assert not re.search(r'''['"\\]%s['"\\]''' % chain, left), (clone['name'], 'chain id')
        assert "$('%s: " % label not in left, (clone['name'], 'node reference')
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
    # כניסות מבחוץ: "מבצעים: יש בקשה?" וההרצה הידנית
    for src in ('מבצעים: יש בקשה?', 'הרצה ידנית'):
        for output in conns[src]['main']:
            output.extend({**link, 'node': rename[link['node']]} for link in list(output) if link['node'] in rename)
    added.append((label, chain, new_chain, rename))

if added:
    by_name = {n['name']: n for n in nodes}
    switch = by_name['לפי רשת']['parameters']
    window = by_name['בין 06:00 ל-20:00?']['parameters']
    for label, chain, new_chain, rename in added:
        for params, key in ((switch, 'output'), (window, 'jsCode')):
            assert "'stop_market'" in params[key]
            params[key] = re.sub(r"'stop_market'((?:, '\w+_herzliya')*)\]",
                                 lambda m: "'stop_market'%s, '%s']" % (m[1], new_chain), params[key])
        # היציאה החדשה של המתג מתחברת לצומת הראשון של הענף, כמו אצל הסניף בתל אביב
        outputs = conns['לפי רשת']['main']
        order = re.findall(r"'(\w+)'", switch['output'])
        first = outputs[order.index(chain)]
        outputs.append([{**link, 'node': rename[link['node']]} for link in first if link['node'] in rename])
        assert len(outputs) == len(re.findall(r"'(\w+)'", switch['output']))
    switch['numberOutputs'] = len(conns['לפי רשת']['main'])

# טבלת הצעות הקטלוג בדוח הבוקר: "X מתוך 13 סניפים"
for n in nodes:
    if n['name'] == 'סוכנים: דוח הבוקר':
        n['parameters']['jsCode'] = n['parameters']['jsCode'].replace(' מתוך 9</td>', ' מתוך 13</td>')

with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('צמתים:', len(nodes), '| ענפים שנוספו:', len(added), '| יציאות במתג:', conns['לפי רשת']['main'].__len__())
