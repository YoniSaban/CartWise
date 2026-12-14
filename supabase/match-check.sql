-- בודק ההתאמות (match-checker, 13.12.2026). תוכנית: spec/plans/match-checker.md
-- מריצים ב-SQL Editor של Supabase אחרי product-match.sql (משתמש ב-pm_qty, pm_dim, pm_norm). אחריו: admin-status.sql, ואחריו morning-report.sql.
-- אפשר להריץ שוב בלי נזק.
--
-- כל בוקר, בריצה של 06:30, n8n שולח את הקטלוג (data/products.json) ואת רשימת הסניפים ל-match_check_save().
-- הפונקציה בודקת בכל הסניפים: גודל שונה מהקטלוג, מחיר חריג מול שאר הסניפים, התאמה פעילה עם יצרן אחר,
-- וכפילויות בקטלוג. רק מדווחת: שום מחיר ושום התאמה לא משתנים. הממצאים בדוח הבוקר ובחדר הבקרה בדשבורד.
-- יוני מסמן ממצא מהדשבורד דרך admin_match_check_mark(): "תוקן" או "מתעלמים". הדפדפן לא רואה כלום מזה.

-- ---------- הסוכן החדש ב-agent_events ----------
alter table public.agent_events drop constraint if exists agent_events_agent_check;
alter table public.agent_events add constraint agent_events_agent_check
  check (agent in ('community', 'promos', 'product_match', 'catalog', 'quality', 'recall', 'review', 'privacy', 'ux', 'match_check'));

-- ---------- טבלאות ----------
create table if not exists public.match_check_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  products integer not null default 0,
  rows_checked integer not null default 0,
  findings integer not null default 0,
  high integer not null default 0,
  open integer not null default 0,
  error text check (char_length(error) <= 300)
);

create table if not exists public.match_check_findings (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.match_check_runs (id) on delete cascade,
  -- size: גודל שונה מהקטלוג. price: מחיר חריג. maker: התאמה פעילה עם יצרן אחר. duplicate: כפילות בקטלוג
  kind text not null check (kind in ('size', 'price', 'maker', 'duplicate')),
  severity text not null check (severity in ('high', 'medium', 'low')),
  barcode text not null check (char_length(barcode) <= 20),
  chain_id text check (char_length(chain_id) <= 40),
  product text check (char_length(product) <= 200),
  text text not null check (char_length(text) <= 600),
  fix text check (char_length(fix) <= 300),
  details jsonb,
  fingerprint text not null check (char_length(fingerprint) <= 200),
  -- fixed: תוקן (או נעלם לבד). ignored: מתעלמים
  status text not null default 'open' check (status in ('open', 'fixed', 'ignored')),
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists match_check_findings_open_idx on public.match_check_findings (fingerprint) where status in ('open', 'ignored');

alter table public.match_check_runs enable row level security;
alter table public.match_check_findings enable row level security;
revoke all on public.match_check_runs from anon, authenticated;
revoke all on public.match_check_findings from anon, authenticated;

comment on table public.match_check_findings is 'ממצאי בודק ההתאמות (13.12.2026). נכתבת רק דרך match_check_save() ו-admin_match_check_mark()';

-- ---------- ממצא שנסגר: האירוע בדוח נסגר ----------
create or replace function public.match_check_findings_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := lower(trim(new.status));
  if new.status is distinct from old.status then
    new.decided_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.match_check_findings_before_update() from public, anon, authenticated;

drop trigger if exists match_check_findings_before on public.match_check_findings;
create trigger match_check_findings_before
  before update on public.match_check_findings
  for each row execute function public.match_check_findings_before_update();

create or replace function public.match_check_findings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'open' and old.status = 'open' then
    update public.agent_events
      set handled_at = now()
      where ref_table = 'match_check_findings' and ref_id = new.id and handled_at is null;
  end if;
  return null;
end;
$$;

revoke execute on function public.match_check_findings_after_update() from public, anon, authenticated;

drop trigger if exists match_check_findings_after on public.match_check_findings;
create trigger match_check_findings_after
  after update on public.match_check_findings
  for each row execute function public.match_check_findings_after_update();

-- ---------- עזר: יצרן אמיתי ----------
-- מותג ויצרן האם הם אותו יצרן (14.12.2026: ג'ילט מול P&G סומן בטעות "יצרן אחר").
-- הכינויים נשמרים אחרי pm_norm. מוסיפים שורה כשמתגלה עוד מותג
create table if not exists public.mc_maker_alias (
  alias text primary key,
  maker text not null
);
alter table public.mc_maker_alias enable row level security;
revoke all on public.mc_maker_alias from anon, authenticated;

insert into public.mc_maker_alias (alias, maker)
select public.pm_norm(a), m from (values
  ('P&G', 'פרוקטר וגמבל'), ('PG', 'פרוקטר וגמבל'), ('פרוקטר & גמבל', 'פרוקטר וגמבל'), ('פרוקטר אנד גמבל', 'פרוקטר וגמבל'),
  ('פרוקטר וגמבל', 'פרוקטר וגמבל'), ('Procter & Gamble', 'פרוקטר וגמבל'), ('גילט', 'פרוקטר וגמבל'), ('ג''ילט', 'פרוקטר וגמבל'),
  ('Gillette', 'פרוקטר וגמבל'), ('אורל בי', 'פרוקטר וגמבל'), ('Oral B', 'פרוקטר וגמבל'), ('פנטן', 'פרוקטר וגמבל'),
  ('Pantene', 'פרוקטר וגמבל'), ('הד אנד שולדרס', 'פרוקטר וגמבל'), ('Head & Shoulders', 'פרוקטר וגמבל'), ('אריאל', 'פרוקטר וגמבל'),
  ('פמפרס', 'פרוקטר וגמבל'), ('Pampers', 'פרוקטר וגמבל'), ('אולוויז', 'פרוקטר וגמבל'), ('Always', 'פרוקטר וגמבל'),
  ('פיירי', 'פרוקטר וגמבל'), ('Fairy', 'פרוקטר וגמבל'),
  ('שטראוס', 'שטראוס עלית'), ('עלית', 'שטראוס עלית'), ('שטראוס עלית', 'שטראוס עלית'), ('שטראוס גרופ', 'שטראוס עלית'),
  ('אסם', 'אסם נסטלה'), ('נסטלה', 'אסם נסטלה'), ('אסם נסטלה', 'אסם נסטלה'), ('Nestle', 'אסם נסטלה'),
  ('יוניליוור', 'יוניליוור'), ('Unilever', 'יוניליוור'), ('תלמה', 'יוניליוור'), ('קנור', 'יוניליוור'),
  ('דאב', 'יוניליוור'), ('Dove', 'יוניליוור'), ('אקס', 'יוניליוור'), ('Axe', 'יוניליוור'), ('רקסונה', 'יוניליוור')
) v(a, m)
on conflict (alias) do update set maker = excluded.maker;

-- ריק, "לא ידוע", "---" וכדומה: לא יצרן, ולא משווים לפיו. מותג מוכר: היצרן שלו
create or replace function public.mc_maker(s text)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when public.pm_norm(s) in ('', 'לא ידוע', 'לא צוין', 'כללי', 'unknown', 'none', 'null') then null
    when public.pm_norm(s) !~ '[0-9a-zא-ת]' then null
    else coalesce((select a.maker from public.mc_maker_alias a where a.alias = public.pm_norm(s)), public.pm_norm(s))
  end;
$$;

revoke execute on function public.mc_maker(text) from public, anon, authenticated;

-- ---------- match_check_scan: הבדיקה עצמה ----------
-- p = { products: [{ barcode, name, size, manufacturer, unit }], chains: [{ chain_id, name }] }
-- מחזירה { rows, findings: [{ kind, severity, barcode, chain_id, product, text, fix, details }] }. לא כותבת כלום.
create or replace function public.match_check_scan(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
set statement_timeout = '60s'
as $$
  with cat as (
    select x ->> 'barcode' as barcode, coalesce(x ->> 'name', '') as name,
      coalesce(x ->> 'size', '') as size, coalesce(x ->> 'manufacturer', '') as mf
    from jsonb_array_elements(coalesce(p -> 'products', '[]'::jsonb)) x
    where x ->> 'barcode' ~ '^[0-9]{4,14}$' and coalesce(x ->> 'unit', '') <> 'kg'
  ),
  chn as (
    select x ->> 'chain_id' as chain_id, coalesce(x ->> 'name', x ->> 'chain_id') as cname
    from jsonb_array_elements(coalesce(p -> 'chains', '[]'::jsonb)) x
    where x ->> 'chain_id' ~ '^[a-z_]{2,40}$'
  ),
  -- הגודל בקטלוג, רק כשהוא פשוט: "500 גרם", "1.5 ליטר", "1 ק"ג", "750 מ"ל"
  catq as (
    select c.barcode, m[1]::numeric * case when m[2] in ('ק"ג', 'ליטר') then 1000 else 1 end as q,
      case when m[2] in ('גרם', 'ק"ג') then 'g' else 'ml' end as dim
    from cat c
    cross join lateral regexp_match(c.size, '^\s*([0-9]+(?:\.[0-9]+)?)\s*(גרם|ק"ג|מ"ל|ליטר)\s*$') m
    where m is not null
  ),
  -- שורה עדכנית: לא ישנה ביותר מ-12 שעות מהעדכון האחרון של הסניף
  fresh as (
    select h.chain_id, h.cname,
      (select max(i.loaded_at) from public.chain_items i where i.chain_id = h.chain_id) - interval '12 hours' as cutoff
    from chn h
  ),
  direct as (
    select i.chain_id, f.cname, c.barcode, i.item_code, i.item_name, i.manufacturer, i.price,
      public.pm_qty(i.quantity, i.unit) as q, public.pm_dim(i.unit) as dim, 'barcode' as via
    from cat c
    cross join fresh f
    join public.chain_items i on i.chain_id = f.chain_id and i.item_code = c.barcode and i.loaded_at >= f.cutoff
  ),
  -- התאמה פעילה, רק בסניף שבו הברקוד עצמו חסר (כמו באתר)
  matched as (
    select i.chain_id, f.cname, m.barcode, i.item_code, i.item_name, i.manufacturer, i.price,
      public.pm_qty(i.quantity, i.unit) as q, public.pm_dim(i.unit) as dim, 'match' as via
    from public.product_matches m
    join cat c on c.barcode = m.barcode
    join fresh f on f.chain_id = m.chain_id
    join public.chain_items i on i.chain_id = m.chain_id and i.item_code = m.item_code and i.loaded_at >= f.cutoff
    where m.status in ('auto', 'approved')
      and not exists (select 1 from direct d where d.chain_id = m.chain_id and d.barcode = m.barcode)
  ),
  r as (select * from direct union all select * from matched),

  -- 1. גודל: שונה ביותר מ-5% מהקטלוג, באותו סוג מידה
  f_size as (
    select r.barcode, null::text as chain_id, 'size' as kind, 'medium' as severity,
      string_agg(r.cname || ': ' || trim(to_char(r.q, 'FM999999990.##')) || case when r.dim = 'g' then ' גרם' else ' מ"ל' end
        || case when r.via = 'match' then ' (בהתאמה)' else '' end, ', ' order by r.cname) as list,
      max(q.q) as cat_q, max(q.dim) as cat_dim,
      jsonb_agg(jsonb_build_object('chain_id', r.chain_id, 'q', r.q, 'via', r.via, 'item_code', r.item_code, 'item_name', r.item_name)) as details
    from r join catq q on q.barcode = r.barcode
    where r.q is not null and r.dim = q.dim and abs(r.q - q.q) > q.q * 0.05
    group by r.barcode
  ),
  -- בכמה סניפים יש למוצר גודל באותו סוג מידה (כדי לדעת אם כולם חולקים על הקטלוג)
  n_size as (
    select r.barcode, count(*) as n_all
    from r join catq q on q.barcode = r.barcode
    where r.q is not null and r.dim = q.dim
    group by r.barcode
  ),

  -- 2. מחיר חריג: לפחות 3 סניפים עם מחיר, פי 2 מהחציון או פחות מחציו. פי 3: קריטי
  med as (
    select r.barcode, percentile_cont(0.5) within group (order by r.price) as med, count(*) as n
    from r where r.price > 0 group by r.barcode having count(*) >= 3
  ),
  outl as (
    select r.*, m.med, m.n, r.price / m.med as ratio
    from r join med m on m.barcode = r.barcode
    where r.price > 0 and m.med > 0 and (r.price >= m.med * 2 or r.price <= m.med * 0.5)
  ),
  f_price as (
    select o.barcode, null::text as chain_id, 'price' as kind,
      case when max(greatest(o.ratio, 1 / o.ratio)) >= 3 then 'high' else 'medium' end as severity,
      string_agg(o.cname || ': ₪' || trim(to_char(o.price, 'FM99990.00'))
        || case when o.via = 'match' then ' (בהתאמה)' else '' end, ', ' order by o.cname) as list,
      max(o.med) as med, max(o.n) as n,
      jsonb_agg(jsonb_build_object('chain_id', o.chain_id, 'price', o.price, 'ratio', round(o.ratio::numeric, 2), 'via', o.via, 'item_code', o.item_code)) as details
    from outl o
    group by o.barcode
  ),

  -- 3. התאמה פעילה שהיצרן שלה שונה מהיצרן בקטלוג (יצרן שונה = מוצר שונה)
  f_maker as (
    select r.barcode, r.chain_id, r.cname, r.item_code, r.item_name, r.manufacturer, c.mf
    from r join cat c on c.barcode = r.barcode
    where r.via = 'match'
      -- קוד פנימי של הסניף שהוא סוף הברקוד (פרשמרקט: 46327 מול 7290000046327): אותו מוצר. ביצרן שם הספק
      and not (length(r.item_code) >= 4 and right(r.barcode, length(r.item_code)) = r.item_code)
      and public.mc_maker(r.manufacturer) is not null and public.mc_maker(c.mf) is not null
      and position(public.mc_maker(r.manufacturer) in public.mc_maker(c.mf)) = 0
      and position(public.mc_maker(c.mf) in public.mc_maker(r.manufacturer)) = 0
  ),

  -- 4. כפילות בקטלוג: אותו שם, יצרן וגודל בברקודים שונים
  f_dup as (
    select min(c.barcode) as barcode, string_agg(c.barcode, ', ' order by c.barcode) as list, min(c.name) as name
    from cat c
    where public.pm_norm(c.name) <> ''
    group by public.pm_norm(c.name), coalesce(public.mc_maker(c.mf), ''), public.pm_norm(c.size)
    having count(*) > 1
  ),

  findings as (
    select jsonb_build_object('kind', 'size', 'severity', s.severity, 'barcode', s.barcode, 'chain_id', null,
      'product', c.name || coalesce(' ' || nullif(c.size, ''), ''),
      'text', case when jsonb_array_length(s.details) = n.n_all
          then 'בכל הסניפים הגודל שונה מהקטלוג (' || c.size || '): ' || s.list || '. כנראה הגודל בקטלוג שגוי.'
          else 'ב-' || jsonb_array_length(s.details) || ' מתוך ' || n.n_all || ' סניפים הגודל שונה מהקטלוג (' || c.size || '): ' || s.list || '.' end,
      'fix', case when jsonb_array_length(s.details) = n.n_all
          then 'לתקן את הגודל בקטלוג (data/products.json), אחרי בדיקה על האריזה.'
          else 'לבדוק אם הסניף מוכר אריזה אחרת באותו ברקוד, או שהנתון בקובץ של הרשת שגוי.' end,
      'details', s.details) as x
    from f_size s join cat c on c.barcode = s.barcode join n_size n on n.barcode = s.barcode
    -- 14.12.2026: רק כשרוב הסניפים חולקים על הקטלוג (אז הקטלוג כנראה שגוי), או כשיש התאמה בגודל אחר.
    -- מיעוט של סניפים עם אותו ברקוד וגודל אחר הוא רעש בקובץ של הסניף, ולא משנה את האתר
    where jsonb_array_length(s.details) * 2 > n.n_all or s.details @> '[{"via": "match"}]'
    union all
    select jsonb_build_object('kind', 'price', 'severity', s.severity, 'barcode', s.barcode, 'chain_id', null,
      'product', c.name || coalesce(' ' || nullif(c.size, ''), ''),
      'text', 'מחיר חריג מול החציון (₪' || trim(to_char(s.med, 'FM99990.00')) || ' ב-' || s.n || ' סניפים): ' || s.list || '.',
      'fix', 'לבדוק שזה אותו מוצר ואותה אריזה, ושהמחיר לא לק"ג או למארז.',
      'details', s.details) as x
    from f_price s join cat c on c.barcode = s.barcode
    union all
    select jsonb_build_object('kind', 'maker', 'severity', 'high', 'barcode', m.barcode, 'chain_id', m.chain_id,
      'product', c.name || coalesce(' ' || nullif(c.size, ''), ''),
      'text', m.cname || ': ההתאמה היא "' || coalesce(m.item_name, '') || '" של ' || m.manufacturer
        || ', והיצרן בקטלוג הוא ' || m.mf || '. יצרן שונה הוא מוצר שונה.',
      'fix', 'בטבלה product_matches: לשנות את ההתאמה ל-rejected, אם זה באמת מוצר אחר.',
      'details', jsonb_build_object('item_code', m.item_code, 'item_name', m.item_name, 'manufacturer', m.manufacturer)) as x
    from f_maker m join cat c on c.barcode = m.barcode
    union all
    select jsonb_build_object('kind', 'duplicate', 'severity', 'low', 'barcode', d.barcode, 'chain_id', null,
      'product', d.name,
      'text', 'אותו שם, יצרן וגודל בקטלוג בכמה ברקודים: ' || d.list || '.',
      'fix', 'להשאיר ברקוד אחד, זה שנמכר ביותר סניפים, ולמחוק את השני מהקטלוג.',
      'details', jsonb_build_object('barcodes', d.list)) as x
    from f_dup d
  )
  select jsonb_build_object(
    'products', (select count(*) from cat),
    'rows', (select count(*) from r),
    'findings', coalesce((select jsonb_agg(x) from findings), '[]'::jsonb));
$$;

revoke execute on function public.match_check_scan(jsonb) from public, anon, authenticated;
grant execute on function public.match_check_scan(jsonb) to service_role;

-- ---------- match_check_save: n8n שומר את הבדיקה ----------
-- p = { products, chains } (כמו ב-match_check_scan), או { error } כשהקטלוג לא נטען.
-- ממצא שכבר פתוח מתעדכן (הטקסט והפרטים של היום). ממצא שסומן "מתעלמים" לא חוזר.
-- ממצא פתוח שלא נמצא היום: נסגר לבד (fixed). רק אם הבדיקה רצה עד הסוף.
create or replace function public.match_check_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '90s'
as $$
declare
  v_scan jsonb;
  x jsonb;
  v_run bigint;
  v_id bigint;
  v_new integer := 0;
  v_high integer := 0;
  v_open integer;
  v_fp text;
  v_seen text[] := '{}';
  v_err text := left(nullif(trim(p ->> 'error'), ''), 300);
begin
  if v_err is null and jsonb_array_length(coalesce(p -> 'products', '[]'::jsonb)) = 0 then
    v_err := 'הקטלוג לא נטען';
  end if;

  insert into public.match_check_runs (error) values (v_err) returning id into v_run;

  if v_err is not null then
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      values ('match_check', 'info', 'בודק ההתאמות לא רץ: ' || v_err, 'match_check_runs', v_run);
    return jsonb_build_object('run_id', v_run, 'error', v_err);
  end if;

  v_scan := public.match_check_scan(p);

  for x in select * from jsonb_array_elements(v_scan -> 'findings') loop
    -- מחיר חריג: גם הסניפים החריגים במזהה, כדי ש"מתעלמים" על סניף אחד לא יסתיר חריגה בסניף אחר
    v_fp := left(x ->> 'kind' || '|' || (x ->> 'barcode') || '|' || coalesce(x ->> 'chain_id',
      case when x ->> 'kind' = 'price' then (select string_agg(d ->> 'chain_id', ',' order by d ->> 'chain_id')
        from jsonb_array_elements(x -> 'details') d) end, ''), 200);
    v_seen := v_seen || v_fp;
    -- כבר פתוח: מעדכנים לתמונה של היום. מתעלמים: לא נוגעים
    update public.match_check_findings f
      set severity = x ->> 'severity', text = left(x ->> 'text', 600), details = x -> 'details', seen_at = now()
      where f.fingerprint = v_fp and f.status = 'open';
    if found or exists (select 1 from public.match_check_findings f where f.fingerprint = v_fp and f.status = 'ignored') then
      continue;
    end if;
    insert into public.match_check_findings (run_id, kind, severity, barcode, chain_id, product, text, fix, details, fingerprint)
      values (v_run, x ->> 'kind', x ->> 'severity', x ->> 'barcode', x ->> 'chain_id', left(x ->> 'product', 200),
        left(x ->> 'text', 600), left(x ->> 'fix', 300), x -> 'details', v_fp)
      returning id into v_id;
    v_new := v_new + 1;
    if x ->> 'severity' = 'high' then v_high := v_high + 1; end if;
    insert into public.agent_events (agent, kind, title, ref_table, ref_id)
      -- רק ממצא קריטי נשאר בדוח עד שמסמנים אותו. השאר מופיעים פעם אחת, והפתוחים נספרים בשורת הסיכום
      values ('match_check', case when x ->> 'severity' = 'high' then 'action' else 'info' end,
        left(coalesce(x ->> 'product', x ->> 'barcode') || ': ' || (x ->> 'text'), 300), 'match_check_findings', v_id);
  end loop;

  -- מה שלא נמצא היום: תוקן
  -- רק אם הבדיקה ראתה שורות של סניפים. סריקה ריקה (סניפים או מחירים שלא נטענו) לא סוגרת כלום
  if coalesce((v_scan ->> 'rows')::integer, 0) > 0 then
    update public.match_check_findings f set status = 'fixed'
      where f.status = 'open' and not (f.fingerprint = any (v_seen));
  else
    update public.match_check_runs set error = 'לא נמצאו שורות של סניפים. שום ממצא לא נסגר' where id = v_run;
  end if;

  select count(*) into v_open from public.match_check_findings where status = 'open';
  update public.match_check_runs
    set products = (v_scan ->> 'products')::integer, rows_checked = (v_scan ->> 'rows')::integer,
        findings = v_new, high = v_high, open = v_open
    where id = v_run;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('match_check', 'info', 'בודק ההתאמות בדק', 'match_check_runs', v_run);
  return jsonb_build_object('run_id', v_run, 'new', v_new, 'high', v_high, 'open', v_open,
    'products', (v_scan ->> 'products')::integer, 'rows', (v_scan ->> 'rows')::integer);
end;
$$;

revoke execute on function public.match_check_save(jsonb) from public, anon, authenticated;
grant execute on function public.match_check_save(jsonb) to service_role;

-- ---------- admin_match_check_mark: סימון ממצא מהדשבורד ----------
create or replace function public.admin_match_check_mark(p_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('fixed', 'ignored') then
    raise exception 'bad status';
  end if;
  update public.match_check_findings set status = p_status where id = p_id;
  if not found then
    raise exception 'not found';
  end if;
  return jsonb_build_object('id', p_id, 'status', p_status);
end;
$$;

revoke all on function public.admin_match_check_mark(bigint, text) from public, anon;
grant execute on function public.admin_match_check_mark(bigint, text) to authenticated;
