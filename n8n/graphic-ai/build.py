# בונה את n8n/graphic-ai/workflow.json: "הגרפיקאי: תמונות" (מיילסטון 33),
# ואת ref-search.json: "הגרפיקאי: חיפוש ייחוס", שמחפש כל 5 דקות תמונת ייחוס למוצרים שאושרו.
# הרצה: python -X utf8 n8n/graphic-ai/build.py   ואחר כך ייבוא ב-n8n (n8n import:workflow) והפעלה.
# אין כאן סוד: ה-Credentials נשמרים ב-n8n בלבד (Supabase account, Gemini n8n, OpenAI).
import json, pathlib
D = pathlib.Path(__file__).parent
code = lambda n: (D / n).read_text(encoding='utf-8')
SB = 'https://myfvbmcmpdxtxubdraaq.supabase.co'
CRED = {'supabase': {'supabaseApi': {'id': 'rqhfOSZUcrowyT5R', 'name': 'Supabase account'}},
        'gemini': {'googlePalmApi': {'id': 'pLuHh3G2AS3tZZ47', 'name': 'Gemini n8n'}},
        'openai': {'httpHeaderAuth': {'id': 'rfi3OBG6hKWrjkog', 'name': 'OpenAI'}}}
def node(i, name, typ, ver, x, params, cred=None, on_error=None):
    n = {'id': f'n{i}', 'name': name, 'type': typ, 'typeVersion': ver, 'position': [x, 0], 'parameters': params}
    if cred: n['credentials'] = cred
    if on_error: n['onError'] = on_error
    return n
rpc = lambda fn: {'method': 'POST', 'url': f'{SB}/rest/v1/rpc/{fn}', 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi',
                  'sendBody': True, 'specifyBody': 'json', 'jsonBody': '={}', 'options': {'timeout': 30000}}
nodes = [
  node(1, 'כל 20 דקות', 'n8n-nodes-base.scheduleTrigger', 1.2, 0, {'rule': {'interval': [{'field': 'cronExpression', 'expression': '10,30,50 * * * *'}]}}),
  node(2, 'הפעלה ידנית', 'n8n-nodes-base.manualTrigger', 1, 0, {}),
  node(3, 'מה ליצור', 'n8n-nodes-base.httpRequest', 4.2, 220, rpc('graphic_ai_pending'), CRED['supabase']),
  node(4, 'ייחוס', 'n8n-nodes-base.code', 2, 440, {'jsCode': code('ref.js')}),
  node(5, 'OpenAI', 'n8n-nodes-base.httpRequest', 4.2, 660, {
      'method': 'POST', 'url': 'https://api.openai.com/v1/images/edits', 'authentication': 'genericCredentialType', 'genericAuthType': 'httpHeaderAuth',
      'sendBody': True, 'contentType': 'multipart-form-data', 'bodyParameters': {'parameters': [
        {'name': 'model', 'value': 'gpt-image-2'}, {'name': 'prompt', 'value': '={{ $json.prompt }}'}, {'name': 'size', 'value': '1024x1024'},
        {'name': 'quality', 'value': "={{ /^ביצ(ים|י )/.test($json.name || '') && !/שוקולד|קינדר/.test($json.name) ? 'medium' : 'low' }}"}, {'name': 'output_format', 'value': 'jpeg'},
        {'parameterType': 'formBinaryData', 'name': 'image[]', 'inputDataFieldName': 'data'}]},
      'options': {'timeout': 280000, 'batching': {'batch': {'batchSize': 2, 'batchInterval': 30000}}}}, CRED['openai'], 'continueRegularOutput'),
  node(6, 'המרה', 'n8n-nodes-base.code', 2, 880, {'jsCode': code('convert.js')}),
  node(7, 'העלאה', 'n8n-nodes-base.httpRequest', 4.2, 1100, {
      'method': 'POST', 'url': f"={SB}/storage/v1/object/catalog-images/{{{{ $json.barcode }}}}.jpg",
      'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi',
      'sendHeaders': True, 'headerParameters': {'parameters': [{'name': 'x-upsert', 'value': 'true'}, {'name': 'Content-Type', 'value': 'image/jpeg'}]},
      'sendBody': True, 'contentType': 'binaryData', 'inputDataFieldName': 'data', 'options': {'timeout': 60000}}, CRED['supabase'], 'continueRegularOutput'),
  node(8, 'בדיקת התאמה', 'n8n-nodes-base.httpRequest', 4.2, 1320, {
      'method': 'POST', 'url': 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
      'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'googlePalmApi', 'sendBody': True, 'specifyBody': 'json',
      'jsonBody': "={{ JSON.stringify($('המרה').all()[$itemIndex].json.gemini) }}", 'options': {'timeout': 25000, 'batching': {'batch': {'batchSize': 1, 'batchInterval': 7000}}}}, CRED['gemini'], 'continueRegularOutput'),
  node(9, 'סיכום', 'n8n-nodes-base.code', 2, 1540, {'jsCode': code('summary.js')}),
  node(10, 'שמירת ייחוס', 'n8n-nodes-base.httpRequest', 4.2, 1760, {**rpc('graphic_refs'), 'jsonBody': '={{ JSON.stringify({ p: $json.refs }) }}'}, CRED['supabase'], 'continueRegularOutput'),
  node(11, 'שמירת תוצאות', 'n8n-nodes-base.httpRequest', 4.2, 1980, {**rpc('graphic_ai_saved'), 'jsonBody': "={{ JSON.stringify({ p: $('סיכום').first().json.saved }) }}"}, CRED['supabase']),
]
link = lambda a, b: {a: {'main': [[{'node': b, 'type': 'main', 'index': 0}]]}}
order = ['מה ליצור', 'ייחוס', 'OpenAI', 'המרה', 'העלאה', 'בדיקת התאמה', 'סיכום', 'שמירת ייחוס', 'שמירת תוצאות']
# בדיקת ההתאמה: Gemini מגביל קצב (429), לכן קריאה כל 7 שניות וניסיון חוזר
nodes[7].update({'retryOnFail': True, 'maxTries': 4, 'waitBetweenTries': 5000})
conn = {'כל 20 דקות': {'main': [[{'node': 'מה ליצור', 'type': 'main', 'index': 0}]]}, 'הפעלה ידנית': {'main': [[{'node': 'מה ליצור', 'type': 'main', 'index': 0}]]}}
for a, b in zip(order, order[1:]): conn.update(link(a, b))
wf = {'id': 'CartWiseGraphicAI', 'name': 'הגרפיקאי: תמונות', 'active': False, 'nodes': nodes, 'connections': conn,
      'settings': {'executionOrder': 'v1', 'timezone': 'Asia/Jerusalem', 'binaryMode': 'separate', 'executionTimeout': 1140}}
(D / 'workflow.json').write_text(json.dumps([wf], ensure_ascii=False, indent=1), encoding='utf-8')
print('nodes', len(nodes))

# ---------- "הגרפיקאי: חיפוש ייחוס" ----------
# אותו תנאי כמו ב-graphic_ai_pending: עוד לא חיפשו, או "לא נמצא" לפני יותר מ-7 ימים. עד 100 בריצה, לפי סדר האישור
week_ago = "{{ new Date(Date.now() - 7 * 864e5).toISOString() }}"
due = (f"={SB}/rest/v1/catalog_suggestions?select=id,barcode,name&status=eq.approved&ref_image_url=is.null"
       f"&or=(ref_checked_at.is.null,and(ref_source.eq.none,ref_checked_at.lt.{week_ago}))&order=decided_at.asc.nullslast,id&limit=100")
s_nodes = [
  node(1, 'כל 5 דקות', 'n8n-nodes-base.scheduleTrigger', 1.2, 0, {'rule': {'interval': [{'field': 'cronExpression', 'expression': '*/5 * * * *'}]}}),
  node(2, 'למי חסר ייחוס', 'n8n-nodes-base.httpRequest', 4.2, 220, {'url': due, 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'supabaseApi', 'options': {'timeout': 30000}}, CRED['supabase']),
  node(3, 'חיפוש', 'n8n-nodes-base.code', 2, 440, {'jsCode': code('ref-search.js')}),
  node(4, 'שמירה', 'n8n-nodes-base.httpRequest', 4.2, 660, {**rpc('graphic_refs'), 'jsonBody': '={{ JSON.stringify({ p: $json.refs }) }}'}, CRED['supabase']),
]
s_order = [n['name'] for n in s_nodes]
s_conn = {}
for a, b in zip(s_order, s_order[1:]): s_conn.update(link(a, b))
# ריצה מוצלחת לא נשמרת ב-n8n (288 ביום): התוצאה נראית ב-ref_checked_at
swf = {'id': 'CartWiseRefSearch', 'name': 'הגרפיקאי: חיפוש ייחוס', 'active': False, 'nodes': s_nodes, 'connections': s_conn,
       'settings': {'executionOrder': 'v1', 'timezone': 'Asia/Jerusalem', 'executionTimeout': 290, 'saveDataSuccessExecution': 'none'}}
(D / 'ref-search.json').write_text(json.dumps([swf], ensure_ascii=False, indent=1), encoding='utf-8')
print('ref-search nodes', len(s_nodes))
