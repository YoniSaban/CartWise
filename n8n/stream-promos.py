# תיקון סוכן המבצעים (10.12.2026): קובץ PromoFull של סטופ מרקט הרצליה הגיע ל-680MB אחרי פריסה,
# והצומת "קריאת מבצעים" נכשל ("Cannot create a string longer than 0x1fffffe8 characters").
# בכל 5 סניפי Cerberus: הצומת "<רשת>: פריסת מבצעים" נמחק, ו"<רשת>: קריאת מבצעים" הופך לצומת Code
# שפורס את ה-gz בחלקים ושומר רק את שורות מוצרי הקטלוג (n8n/promo-stream.js). "כללי מבצעים" לא משתנה.
# n8n צריך את משתנה הסביבה NODE_FUNCTION_ALLOW_BUILTIN=zlib (ב-n8n-start.cmd).
# אפשר להריץ שוב: הקוד של הצומת מתעדכן מ-promo-stream.js. אין כאן סוד.
# הרצה מתיקיית הפרויקט: python n8n/stream-promos.py ואז python n8n/build-import.py
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'n8n', 'daily-prices.json')
CERBERUS = ['טיב טעם', 'רמי לוי', 'AM:PM', 'טיב טעם הרצליה', 'סטופ מרקט']

with open(SRC, encoding='utf-8') as f:
    wf = json.load(f)
with open(os.path.join(ROOT, 'n8n', 'promo-stream.js'), encoding='utf-8') as f:
    lib = f.read()
nodes = {n['name']: n for n in wf['nodes']}
conns = wf['connections']

BRANCH = r"""
// ---------- הענף ----------
const zlib = require('zlib');
const CHAIN = '__CHAIN__';
const BASE = 'https://yonisaban.github.io/CartWise/';
const products = await this.helpers.httpRequest({ url: BASE + 'data/products.json?t=' + Date.now(), json: true });
// אותם קודים שהכללים בודקים: ברקוד, קודים פנימיים של מוצרים במשקל, והתאמות המוצרים של הסניף
const codes = new Set();
for (const p of products) {
  codes.add(p.barcode);
  for (const c of Object.values(p.chain_codes || {})) codes.add(c);
}
const cfg = String(await this.helpers.httpRequest({ url: BASE + 'js/config.js?t=' + Date.now() }));
const SUPA = cfg.match(/SUPABASE_URL\s*=\s*"([^"]+)"/)[1];
const KEY = cfg.match(/SUPABASE_PUBLISHABLE_KEY\s*=\s*"([^"]+)"/)[1];
try {
  const matches = await this.helpers.httpRequest({
    url: SUPA + '/rest/v1/product_matches?select=item_code&chain_id=eq.' + CHAIN, headers: { apikey: KEY }, json: true,
  });
  for (const m of matches) codes.add(m.item_code);
} catch (e) {
  // בלי ההתאמות: ממשיכים, כמו בכללים
}
const gz = await this.helpers.getBinaryDataBuffer(0, 'data');
const xml = await filterPromoStream(gz, codes, zlib);
return [{ json: { data: xml } }];
"""

log = []
for chain in CERBERUS:
    name_cut, name_read, name_unzip = chain + ': שם קובץ מבצעים', chain + ': קריאת מבצעים', chain + ': פריסת מבצעים'
    chain_id = re.search(r"const CHAIN = '([^']+)'", nodes[chain + ': כללי מבצעים']['parameters']['jsCode']).group(1)
    read = nodes[name_read]
    read['type'] = 'n8n-nodes-base.code'
    read['typeVersion'] = 2
    read['parameters'] = {'jsCode': lib + BRANCH.replace('__CHAIN__', chain_id)}
    read['onError'] = 'continueErrorOutput'
    if name_unzip in nodes:
        wf['nodes'] = [n for n in wf['nodes'] if n['name'] != name_unzip]
        conns.pop(name_unzip, None)
        # "שם קובץ מבצעים" מחובר עכשיו ישר ל"קריאת מבצעים". יציאת השגיאה נשארת
        main = conns[name_cut]['main']
        main[0] = [{'node': name_read, 'type': 'main', 'index': 0}]
        log.append('%s: נמחק "%s"' % (chain, name_unzip))
    log.append('%s: "%s" קורא בחלקים (%s)' % (chain, name_read, chain_id))

# לוודא שאין חיבור שמפנה לצומת שנמחק
names = {n['name'] for n in wf['nodes']}
for src, outs in conns.items():
    for out in outs.get('main', []):
        for c in out or []:
            assert c['node'] in names, (src, c['node'])

with open(SRC, 'w', encoding='utf-8') as f:
    json.dump(wf, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('\n'.join(log))
print('צמתים:', len(wf['nodes']))
