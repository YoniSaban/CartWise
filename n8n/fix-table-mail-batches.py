# 17.12.2026: הצומת "מייל: טבלת מוצרים" קורא מ-Supabase בחבילות של 300 קודים, כמו צמתי המבצעים (fix-promo-batches.py).
# למה: בקשה אחת עם כל הקטלוג מחזירה כותרות מעל המגבלה של n8n (16KB), והמייל נכשל ב-"Header overflow" מ-14.12.2026.
# הרצה מתיקיית הפרויקט: python n8n/fix-table-mail-batches.py [קובץ קלט] [קובץ פלט]. אפשר להריץ שוב.
import json
import sys

SRC = sys.argv[1] if len(sys.argv) > 1 else 'n8n/daily-prices.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else SRC
NODE = 'מייל: טבלת מוצרים'

ANCHOR = "const config = await this.helpers.httpRequest("
HELPER = """// בחבילות של 300 קודים: בקשה אחת עם כל הקטלוג מחזירה כותרות גדולות מדי (Header overflow)
const getByCodes = async (query, codes) => {
  const rows = [];
  for (let i = 0; i < codes.length; i += 300) {
    rows.push(...await get(`${rest}?${query}&item_code=in.(${codes.slice(i, i + 300).join(',')})`, headers));
  }
  return rows;
};
"""
SWAPS = [
    ("await get(`${rest}?select=item_code&chain_id=eq.${c.chain_id}&loaded_at=eq.${at}&item_code=in.(${codes.join(',')})`, headers)",
     "await getByCodes(`select=item_code&chain_id=eq.${c.chain_id}&loaded_at=eq.${at}`, codes)"),
    ("await get(`${rest}?select=item_code,price,previous_price,price_per_kg,previous_price_per_kg&chain_id=eq.${c.chain_id}&price_changed_at=eq.${at}&item_code=in.(${[...byCode.keys()].join(',')})`, headers)",
     "await getByCodes(`select=item_code,price,previous_price,price_per_kg,previous_price_per_kg&chain_id=eq.${c.chain_id}&price_changed_at=eq.${at}`, [...byCode.keys()])"),
]

with open(SRC, encoding='utf-8') as f:
    data = json.load(f)
wf = next(w for w in data if w['name'] == 'daily-prices') if isinstance(data, list) else data
node = next(n for n in wf['nodes'] if n['name'] == NODE)
code = node['parameters']['jsCode']
if HELPER in code:
    print('already fixed')
else:
    for old, new in SWAPS:
        assert code.count(old) == 1, old[:60]
        code = code.replace(old, new)
    assert code.count(ANCHOR) == 1
    node['parameters']['jsCode'] = code.replace(ANCHOR, HELPER + ANCHOR)
    print('fixed')
with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
    f.write('\n')
