# 14.12.2026: מחירי המדף בצומת "<סניף>: כללי מבצעים" נקראים מ-Supabase בחבילות של 300 קודים.
# למה: עם 1,078 מוצרים בקטלוג, בקשה אחת (item_code=in.(...)) מחזירה כותרות של כ-19KB, מעל המגבלה של n8n (16KB),
# והצומת נכשל ב-"Parse Error: Header overflow".
# הרצה מתיקיית הפרויקט: python n8n/fix-promo-batches.py [קובץ קלט] [קובץ פלט]. אפשר להריץ שוב.
import json
import sys

SRC = sys.argv[1] if len(sys.argv) > 1 else 'n8n/daily-prices.json'
OUT = sys.argv[2] if len(sys.argv) > 2 else SRC

OLD = """const prices = await this.helpers.httpRequest({
  url: SUPA + '/rest/v1/chain_items?select=item_code,price,price_per_kg&chain_id=eq.' + CHAIN + '&item_code=in.(' + codes.join(',') + ')',
  headers: { apikey: KEY }, json: true,
});"""
NEW = """// בחבילות של 300 קודים: בקשה אחת עם כל הקטלוג מחזירה כותרות גדולות מדי (Header overflow)
const prices = [];
for (let i = 0; i < codes.length; i += 300) {
  prices.push(...await this.helpers.httpRequest({
    url: SUPA + '/rest/v1/chain_items?select=item_code,price,price_per_kg&chain_id=eq.' + CHAIN + '&item_code=in.(' + codes.slice(i, i + 300).join(',') + ')',
    headers: { apikey: KEY }, json: true,
  }));
}"""

with open(SRC, encoding='utf-8') as f:
    data = json.load(f)
wf = next(w for w in data if w['name'] == 'daily-prices') if isinstance(data, list) else data
done = fixed = 0
for n in wf['nodes']:
    if not n['name'].endswith(': כללי מבצעים'):
        continue
    code = n['parameters']['jsCode']
    if NEW in code:
        done += 1
        continue
    assert code.count(OLD) == 1, n['name']
    n['parameters']['jsCode'] = code.replace(OLD, NEW)
    fixed += 1
assert fixed + done == 18, (fixed, done)
with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('fixed', fixed, 'already', done)
