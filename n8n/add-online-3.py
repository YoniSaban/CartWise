# מיילסטון 35: מוסיף ל-Workflow שלושה סניפי אונליין (שופרסל 413, רמי לוי 039, קרפור 471), כהעתקה של הענף של אותה רשת בתל אביב.
# הרצה מתיקיית הפרויקט: python n8n/add-online-3.py [קובץ קלט] [קובץ פלט]
# ברירת מחדל: n8n/daily-prices.json (קלט ופלט). אפשר להריץ שוב: ענף שכבר קיים לא נוסף.
# רמי לוי 039 שונה מהסניפים הרגילים: הקובץ ZIP (לא gz), השם בלי תת-רשת (pricefull{רשת}-039-YYYYMMDDHHMM),
# שם המוצר בתגית ItemNm, קודי ירקות קצרים (100 במקום 7290000000100), ובקובץ המבצעים פרטי ההנחה ברמת המבצע ולא ברמת המוצר.
import copy
import json
import re
import sys
import uuid

SRC = sys.argv[1] if len(sys.argv) > 1 else 'n8n/daily-prices.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else SRC

# (שם הענף בתל אביב, chain_id, החלפות של מספר הסניף בקוד)
BRANCHES = [
    ('שופרסל', 'shufersal', [
        (r'storeId=1(?!\d)', 'storeId=413'),
        (r'-001-001-', r'-\\d{3}-413-'),
        (r'סניף 001', 'סניף 413'),
    ]),
    ('רמי לוי', 'rami_levi', [
        (r'-\\d\{3\}-733-', '-039-'),
        (r'סניף 733', 'סניף 039'),
    ]),
    ('קרפור', 'carrefour', [
        (r'-402-', '-471-'),
        (r'סניף 402', 'סניף 471'),
    ]),
]
OLD_IDS = {'shufersal': '001', 'rami_levi': '733', 'carrefour': '402'}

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


added = []
for index, (label, chain, subs) in enumerate(BRANCHES):
    new_label, new_chain = label + ' אונליין', chain + '_online'
    source = [n for n in nodes if n['name'].startswith(label + ': ')]
    assert source, label
    if any(n['name'].startswith(new_label + ': ') for n in nodes):
        continue
    rename = {n['name']: new_label + n['name'][len(label):] for n in source}

    def convert(text):
        # הפניות לצמתים ($('שופרסל: ...')) ושמות בהודעות
        text = text.replace(label, new_label)
        text = re.sub(r'''(['"])%s\1''' % chain, lambda m: m[1] + new_chain + m[1], text)
        for a, b in subs:
            text = re.sub(a, b, text)
        return text

    for node in source:
        clone = copy.deepcopy(node)
        clone['name'] = rename[node['name']]
        clone['id'] = str(uuid.uuid5(uuid.NAMESPACE_URL, 'cartwise/' + clone['name']))
        clone['position'] = [node['position'][0], node['position'][1] + 9000 + index * 100]
        clone['parameters'] = walk(clone['parameters'], convert)
        left = json.dumps(clone['parameters'], ensure_ascii=False)
        assert not re.search(r'''['"\\]%s['"\\]''' % chain, left), (clone['name'], 'chain id')
        assert "$('%s: " % label not in left, (clone['name'], 'node reference')
        assert not re.search(r'-%s-|storeId=%s\b' % (OLD_IDS[chain], int(OLD_IDS[chain])), left), (clone['name'], 'old store id')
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

by_name = {n['name']: n for n in nodes}


def patch(name, old, new, count=1):
    p = by_name[name]['parameters']
    assert p['jsCode'].count(old) == count, (name, old, p['jsCode'].count(old))
    p['jsCode'] = p['jsCode'].replace(old, new)


RL = 'רמי לוי אונליין: '
if any(a[1] == 'rami_levi' for a in added):
    # הקובץ של 039 הוא ZIP. צומת הפריסה מזהה את הסוג לפי הסיומת
    by_name[RL + 'שם קובץ']['parameters']['jsCode'] = (
        "// רמי לוי אונליין (039): הקובץ ZIP ולא gz, למרות הסיומת .gz בשם\n"
        "const item = $input.first();\n"
        "item.binary.data.fileName = 'pricefull.zip';\n"
        "item.binary.data.fileExtension = 'zip';\n"
        "item.binary.data.mimeType = 'application/zip';\n"
        "return [item];")
    m = RL + 'מיפוי וסינון'
    patch(m, "  const code = g('ItemCode');",
          "  // בקובץ של 039 הירקות בקוד קצר (100). בסניפים של רמי לוי ובקטלוג: 7290000000100\n"
          "  const raw = g('ItemCode');\n"
          "  const code = /^\\d{3}$/.test(raw) && WEIGHTED.has('7290000000' + raw) ? '7290000000' + raw : raw;")
    patch(m, "g('ItemName')", "(g('ItemName') || g('ItemNm'))")
    patch(m, "g('ManufactureName')", "(g('ManufactureName') || g('ManufacturerName'))")
    patch(m, "g('PriceUpdateTime')", "(g('PriceUpdateTime') || g('PriceUpdateDate'))")
    # מבצעים: הקובץ קטן (כ-200 מבצעים), ZIP, ופרטי ההנחה (RewardType, MinQty, DiscountedPrice...) ברמת המבצע.
    # הצומת פורס ומעביר לפורמט של שאר הסניפים: PromotionItem לכל מוצר, עם פרטי ההנחה בתוכו
    by_name[RL + 'קריאת מבצעים']['parameters']['jsCode'] = r"""// רמי לוי אונליין (039): קובץ PromoFull בפורמט אחר מהסניפים.
// 1. ZIP ולא gz. 2. המוצרים ב-<Item> בתוך <PromotionItems>, ופרטי ההנחה ברמת המבצע.
// הצומת מעביר לפורמט שהכללים (promo-rules.js) מכירים: <PromotionItem> לכל מוצר, עם RewardType, MinQty, MaxQty, DiscountedPrice ו-DiscountRate.
const zlib = require('zlib');
const buf = await this.helpers.getBinaryDataBuffer(0, 'data');
let xml;
if (buf[0] === 0x50 && buf[1] === 0x4b) {
  const method = buf.readUInt16LE(8);
  const size = buf.readUInt32LE(18);
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  const body = size ? buf.subarray(start, start + size) : buf.subarray(start);
  xml = (method === 8 ? zlib.inflateRawSync(body) : body).toString('utf8');
} else if (buf[0] === 0x1f && buf[1] === 0x8b) {
  xml = zlib.gunzipSync(buf).toString('utf8');
} else {
  xml = buf.toString('utf8');
}
const tag = (s, t) => {
  const r = s.match(new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>', 'i'));
  return r ? r[1].trim() : '';
};
let total = 0;
const out = xml.replace(/<Promotion>([\s\S]*?)<\/Promotion>/g, (all, s) => {
  total++;
  if (/<PromotionItem>/i.test(s)) return all;
  const extra = ['RewardType', 'MinQty', 'DiscountedPrice', 'DiscountRate']
    .map((t) => '<' + t + '>' + tag(s, t) + '</' + t + '>').join('') + '<MaxQty>' + (tag(s, 'MaxQty') || tag(s, 'MAXQTY')) + '</MaxQty>';
  const body = s.replace(/<Item>([\s\S]*?)<\/Item>/g, (x, it) => '<PromotionItem>' + it + extra + '</PromotionItem>');
  return '<Promotion>' + body + '</Promotion>';
});
if (!total) throw new Error('בקובץ המבצעים של רמי לוי אונליין אין רשומות Promotion');
return [{ json: { data: out } }];"""

if added:
    switch = by_name['לפי רשת']['parameters']
    window = by_name['בין 06:00 ל-20:00?']['parameters']
    for label, chain, new_chain, rename in added:
        for params, key in ((switch, 'output'), (window, 'jsCode')):
            assert "'freshmarket'" in params[key]
            params[key] = re.sub(r"'freshmarket'((?:, '\w+_online')*)\]",
                                 lambda m: "'freshmarket'%s, '%s']" % (m[1], new_chain), params[key])
        outputs = conns['לפי רשת']['main']
        order = re.findall(r"'(\w+)'", switch['output'])
        first = outputs[order.index(chain)]
        outputs.append([{**link, 'node': rename[link['node']]} for link in first if link['node'] in rename])
        assert len(outputs) == len(order)
    switch['numberOutputs'] = len(conns['לפי רשת']['main'])

# טבלת הצעות הקטלוג בדוח הבוקר: "X מתוך 18 סניפים"
for n in nodes:
    if n['name'] == 'סוכנים: דוח הבוקר':
        n['parameters']['jsCode'] = n['parameters']['jsCode'].replace(' מתוך 15</td>', ' מתוך 18</td>')

with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(data if isinstance(data, list) else wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('צמתים:', len(nodes), '| ענפים שנוספו:', len(added), '| יציאות במתג:', len(conns['לפי רשת']['main']))
