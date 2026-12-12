-- מיילסטון 21: דשבורד הניהול, בסיס ההרשאות
-- מריצים פעם אחת ב-SQL Editor של Supabase. אפשר להריץ שוב בלי נזק.
--
-- רק מייל שרשום בטבלה admins הוא מנהל. כל פונקציית admin_* בודקת את זה בשורה הראשונה
-- (is_admin()), ונכשלת אם לא. הדפדפן לא רואה את הטבלה בכלל.
-- המייל של המנהל לא נכנס לריפו: ממלאים אותו בשורה שבסוף הקובץ, ב-SQL Editor בלבד.

-- ---------- המנהלים ----------
create table if not exists public.admins (
  email text primary key check (email = lower(email) and char_length(email) <= 254),
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;
-- בלי מדיניות בכלל: סגורה לגמרי ל-anon ול-authenticated
revoke all on public.admins from anon, authenticated;

-- ---------- האם המחובר מנהל ----------
-- המייל נלקח מ-auth.users לפי המשתמש שבטוקן, ורק אם המייל אומת (בכניסה עם Google הוא תמיד מאומת).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.admins a on a.email = lower(u.email)
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
  );
$$;

-- פנימית: רק פונקציות admin_* (security definer) קוראות לה
revoke execute on function public.is_admin() from public, anon, authenticated;

-- ---------- admin_me(): כניסה לדשבורד ----------
-- מנהל: מחזירה { email }. כל מחובר אחר: שגיאה not_admin. בלי טוקן: אין הרשאה בכלל.
create or replace function public.admin_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'email', (select lower(u.email) from auth.users u where u.id = auth.uid())
  );
end;
$$;

revoke execute on function public.admin_me() from public, anon;
grant execute on function public.admin_me() to authenticated;

-- ---------- המייל של המנהל ----------
-- מחליפים את הכתובת במייל של חשבון Google שלך, מסירים את שני המקפים בתחילת השורה, ומריצים.
-- insert into public.admins (email) values (lower('your-email@example.com')) on conflict do nothing;

-- =====================================================================
-- מיילסטון 23: אישורים ויומן פעולות
-- מריצים את כל הקובץ ב-SQL Editor. אפשר להריץ שוב בלי נזק.
--
-- הפונקציות משנות רק את מה שיוני משנה היום בעורך הטבלאות: status באותיות קטנות, ו-reject_reason
-- בדיווחים ובבקשות. לכן כל הטריגרים הקיימים ממשיכים לעבוד לבד: decided_at, סגירת האירוע בדוח הבוקר,
-- העברת הקולות באיחוד, ודחיית התאמות מתחרות.
-- כל פעולה והרישום שלה ביומן באותה טרנזקציה. היומן שומר את כל מה שצריך כדי לבטל.
-- שגיאות שהדשבורד מתרגם לעברית (ההודעה היא הקוד):
--   already_handled, match_active, bad_target, not_found, cannot_undo, already_undone, too_old, changed_since
-- =====================================================================

-- ---------- יומן הפעולות ----------
create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null check (action in ('approve', 'reject', 'merge', 'undo', 'upload', 'setting', 'promo_check')),
  ref_table text check (char_length(ref_table) <= 40),
  ref_id bigint,
  old_value jsonb,
  new_value jsonb,
  undone_at timestamptz
);

create index if not exists admin_log_at on public.admin_log (at desc);

-- לכידת האירועים שנסגרו בפעולה (handled_at = now()) בלי לסרוק את כל הטבלה
create index if not exists agent_events_handled_at on public.agent_events (handled_at) where handled_at is not null;

alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;

comment on table public.admin_log is 'יומן הפעולות של הדשבורד (מיילסטון 23). נכתב רק דרך פונקציות admin_*';

-- ---------- עזר פנימי: הטבלאות שהדשבורד מחליט עליהן ----------
create or replace function public._admin_table_ok(p_table text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_table in ('price_reports', 'product_requests', 'catalog_suggestions', 'product_matches', 'product_recalls'), false);
$$;

revoke all on function public._admin_table_ok(text) from public, anon, authenticated;

-- ---------- עזר פנימי: הסטטוס הנוכחי של פריט ----------
create or replace function public._admin_status_of(p_table text, p_id bigint)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v text;
begin
  if not public._admin_table_ok(p_table) then
    return null;
  end if;
  execute format('select status from public.%I where id = $1', p_table) into v using p_id;
  return v;
end;
$$;

revoke all on function public._admin_status_of(text, bigint) from public, anon, authenticated;

-- ---------- עזר פנימי: שם קצר של פריט, בשביל היומן ----------
create or replace function public._admin_label(p_table text, p_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case p_table
    when 'price_reports' then (
      select jsonb_build_object('barcode', r.barcode, 'chain_id', r.chain_id, 'price', r.price)
      from public.price_reports r where r.id = p_id)
    when 'product_requests' then (
      select jsonb_build_object('name', q.name) from public.product_requests q where q.id = p_id)
    when 'catalog_suggestions' then (
      select jsonb_build_object('name', trim(s.name || ' ' || coalesce(s.size, '')), 'barcode', s.barcode)
      from public.catalog_suggestions s where s.id = p_id)
    when 'product_matches' then (
      select jsonb_build_object('name', coalesce(m.ref_name, m.barcode), 'chain_id', m.chain_id, 'barcode', m.barcode)
      from public.product_matches m where m.id = p_id)
    when 'product_recalls' then (
      select jsonb_build_object('name', coalesce(x.product_name, x.barcode), 'barcode', x.barcode)
      from public.product_recalls x where x.id = p_id)
  end;
$$;

revoke all on function public._admin_label(text, bigint) from public, anon, authenticated;

-- ---------- admin_queue: הממתינים מסוג אחד ----------
-- p_kind: reports, requests, suggestions, matches, recalls. עד 100, לפי חשיבות.
-- מחזירה גם את מספר הממתינים בכל סוג (pending), לתגים בלשוניות.
create or replace function public.admin_queue(p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
  v_extra jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if p_kind = 'reports' then
    -- כמה דיווחים קודמים של אותו מדווח אושרו (מספר בלבד, בלי לחשוף מי הוא)
    select jsonb_agg(x.item order by x.prio desc, x.created_at) into v_items
    from (
      select coalesce(r.agent_priority, -1) as prio, r.created_at, jsonb_build_object(
        'id', r.id, 'barcode', r.barcode, 'chain_id', r.chain_id, 'item_code', r.item_code,
        'price', r.price, 'official_price', r.official_price, 'suspicious', r.suspicious,
        'created_at', r.created_at, 'advice', r.agent_advice, 'reason', r.agent_reason,
        'priority', r.agent_priority, 'duplicate_of', r.duplicate_of,
        'reporter_approved', (select count(*) from public.price_reports o
                              where o.user_id = r.user_id and o.id <> r.id and o.status = 'approved'),
        'reporter_total', (select count(*) from public.price_reports o
                           where o.user_id = r.user_id and o.id <> r.id)) as item
      from public.price_reports r
      where r.status = 'pending'
      order by coalesce(r.agent_priority, -1) desc, r.created_at
      limit 100
    ) x;

  elsif p_kind = 'requests' then
    select jsonb_agg(x.item order by x.prio desc, x.created_at) into v_items
    from (
      select coalesce(q.agent_priority, -1) as prio, q.created_at, jsonb_build_object(
        'id', q.id, 'name', q.name, 'created_at', q.created_at,
        'votes', (select count(*) from public.request_votes v where v.request_id = q.id),
        'advice', q.agent_advice, 'reason', q.agent_reason, 'priority', q.agent_priority,
        'duplicate_of', q.duplicate_of,
        'duplicate_name', (select d.name from public.product_requests d where d.id = q.duplicate_of)) as item
      from public.product_requests q
      where q.status = 'pending'
      order by coalesce(q.agent_priority, -1) desc, q.created_at
      limit 100
    ) x;
    -- הבקשות שאפשר לאחד אליהן: ממתינות ומאושרות
    v_extra := jsonb_build_object('targets', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'votes', t.votes)
             order by t.votes desc, t.id)
      from (
        select q.id, q.name, q.status,
               (select count(*) from public.request_votes v where v.request_id = q.id) as votes
        from public.product_requests q
        where q.status in ('pending', 'approved')
        order by q.id desc
        limit 300
      ) t
    ), '[]'::jsonb));

  elsif p_kind = 'suggestions' then
    select jsonb_agg(x.item order by x.created_at) into v_items
    from (
      select s.created_at, jsonb_build_object(
        'id', s.id, 'barcode', s.barcode, 'name', s.name, 'size', s.size, 'manufacturer', s.manufacturer,
        'category', s.category, 'source', s.source, 'request_id', s.request_id,
        'votes', (select count(*) from public.request_votes v where v.request_id = s.request_id),
        'branches', s.branches, 'price_min', s.price_min, 'price_max', s.price_max,
        'reason', s.reason, 'created_at', s.created_at) as item
      from public.catalog_suggestions s
      where s.status = 'pending'
      order by s.created_at
      limit 600
    ) x;

  elsif p_kind = 'matches' then
    select jsonb_agg(x.item order by x.created_at) into v_items
    from (
      select m.created_at, jsonb_build_object(
        'id', m.id, 'chain_id', m.chain_id, 'barcode', m.barcode, 'item_code', m.item_code,
        'item_name', m.item_name, 'manufacturer', m.manufacturer, 'quantity', m.quantity, 'unit', m.unit,
        'ref_name', m.ref_name, 'ref_manufacturer', m.ref_manufacturer,
        'verdict', m.verdict, 'reason', m.reason, 'created_at', m.created_at,
        'has_active', exists (select 1 from public.product_matches a
                              where a.chain_id = m.chain_id and a.barcode = m.barcode
                                and a.status in ('auto', 'approved'))) as item
      from public.product_matches m
      where m.status = 'pending'
      order by m.created_at
      limit 100
    ) x;

  elsif p_kind = 'recalls' then
    select jsonb_agg(x.item order by x.created_at desc) into v_items
    from (
      select x0.created_at, jsonb_build_object(
        'id', x0.id, 'barcode', x0.barcode, 'product_name', x0.product_name, 'in_catalog', x0.in_catalog,
        'title', x0.title, 'url', x0.url, 'source', x0.source, 'published_at', x0.published_at,
        'match_type', x0.match_type, 'reason', x0.reason, 'created_at', x0.created_at) as item
      from public.product_recalls x0
      where x0.status = 'pending'
      order by x0.created_at desc
      limit 100
    ) x;

  else
    raise exception 'bad kind';
  end if;

  return jsonb_build_object('kind', p_kind, 'items', coalesce(v_items, '[]'::jsonb), 'pending', public._admin_pending())
         || v_extra;
end;
$$;

revoke all on function public.admin_queue(text) from public, anon;
grant execute on function public.admin_queue(text) to authenticated;

-- ---------- admin_decide: אישור או דחייה ----------
-- משנה רק פריט שעדיין pending. p_reason: סיבת הדחייה (עד 200 תווים). בדיווחים ובבקשות נשמרת
-- ב-reject_reason (המדווח רואה אותה באתר). בשאר הטבלאות אין עמודה כזו, והיא נשמרת ביומן בלבד.
create or replace function public.admin_decide(p_table text, p_id bigint, p_status text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := lower(btrim(p_status));
  v_reason text := left(nullif(btrim(p_reason), ''), 200);
  v_old text;
  v_old_reason text;
  v_siblings jsonb := '[]'::jsonb;
  v_events jsonb;
  v_chain text;
  v_barcode text;
  v_decided timestamptz;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if not public._admin_table_ok(p_table) then
    raise exception 'bad table';
  end if;
  if v_status is null or v_status not in ('approved', 'rejected') then
    raise exception 'bad status';
  end if;
  if v_status = 'approved' then
    v_reason := null;
  end if;

  -- נעילת השורה: כששני חלונות מחליטים באותו רגע, רק אחד מצליח
  execute format('select status from public.%I where id = $1 for update', p_table) into v_old using p_id;
  if v_old is distinct from 'pending' then
    raise exception 'already_handled';
  end if;

  if p_table = 'price_reports' then
    select reject_reason into v_old_reason from public.price_reports where id = p_id;
    update public.price_reports
      set status = v_status, reject_reason = case when v_status = 'rejected' then v_reason else reject_reason end
      where id = p_id
      returning decided_at into v_decided;

  elsif p_table = 'product_requests' then
    select reject_reason into v_old_reason from public.product_requests where id = p_id;
    update public.product_requests
      set status = v_status, reject_reason = case when v_status = 'rejected' then v_reason else reject_reason end
      where id = p_id
      returning decided_at into v_decided;

  elsif p_table = 'catalog_suggestions' then
    update public.catalog_suggestions set status = v_status where id = p_id returning decided_at into v_decided;

  elsif p_table = 'product_matches' then
    select chain_id, barcode into v_chain, v_barcode from public.product_matches where id = p_id;
    if v_status = 'approved' then
      -- לכל מוצר וסניף רק התאמה פעילה אחת
      if exists (select 1 from public.product_matches
                 where chain_id = v_chain and barcode = v_barcode and status in ('auto', 'approved')) then
        raise exception 'match_active';
      end if;
      -- הטריגר ידחה את ההצעות האחרות לאותו מוצר וסניף. שומרים אותן כדי שהביטול יחזיר אותן
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'reason', reason)), '[]'::jsonb) into v_siblings
      from public.product_matches
      where chain_id = v_chain and barcode = v_barcode and id <> p_id and status = 'pending';
    end if;
    update public.product_matches set status = v_status where id = p_id returning decided_at into v_decided;

  elsif p_table = 'product_recalls' then
    update public.product_recalls set status = v_status where id = p_id returning decided_at into v_decided;
  end if;

  -- האירועים בדוח הבוקר שהטריגרים סגרו עכשיו (now() קבוע לאורך כל הטרנזקציה)
  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_events
  from public.agent_events where handled_at = now();

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values (
    case v_status when 'approved' then 'approve' else 'reject' end,
    p_table, p_id,
    jsonb_build_object('status', v_old, 'reject_reason', v_old_reason, 'siblings', v_siblings),
    jsonb_build_object('status', v_status, 'reason', v_reason, 'events', v_events,
                       'label', public._admin_label(p_table, p_id))
  )
  returning id into v_log;

  return jsonb_build_object('log_id', v_log, 'status', v_status, 'decided_at', v_decided,
                            'siblings', jsonb_array_length(v_siblings));
end;
$$;

revoke all on function public.admin_decide(text, bigint, text, text) from public, anon;
grant execute on function public.admin_decide(text, bigint, text, text) to authenticated;

-- ---------- admin_merge: איחוד בקשות ----------
-- p_request_id (ממתינה) מאוחדת לתוך p_into_id (ממתינה או מאושרת). הטריגר הקיים מעביר את הקולות.
-- היומן שומר מי הצביע, ומי הצביע גם על הבקשה השנייה, כדי שהביטול יחזיר את הקולות.
create or replace function public.admin_merge(p_request_id bigint, p_into_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text;
  v_old_dup bigint;
  v_target text;
  v_voters jsonb;
  v_both jsonb;
  v_events jsonb;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_request_id is null or p_into_id is null or p_request_id = p_into_id then
    raise exception 'bad_target';
  end if;

  select status, duplicate_of into v_old, v_old_dup from public.product_requests where id = p_request_id for update;
  if v_old is distinct from 'pending' then
    raise exception 'already_handled';
  end if;
  select status into v_target from public.product_requests where id = p_into_id for update;
  if v_target is null or v_target not in ('pending', 'approved') then
    raise exception 'bad_target';
  end if;

  select coalesce(jsonb_agg(v.user_id), '[]'::jsonb) into v_voters
  from public.request_votes v where v.request_id = p_request_id;
  select coalesce(jsonb_agg(v.user_id), '[]'::jsonb) into v_both
  from public.request_votes v
  where v.request_id = p_into_id
    and v.user_id in (select w.user_id from public.request_votes w where w.request_id = p_request_id);

  update public.product_requests set duplicate_of = p_into_id, status = 'merged' where id = p_request_id;

  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_events
  from public.agent_events where handled_at = now();

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values (
    'merge', 'product_requests', p_request_id,
    jsonb_build_object('status', v_old, 'duplicate_of', v_old_dup, 'voters', v_voters, 'both', v_both),
    jsonb_build_object('status', 'merged', 'into', p_into_id, 'events', v_events,
                       'into_name', (select name from public.product_requests where id = p_into_id),
                       'label', public._admin_label('product_requests', p_request_id))
  )
  returning id into v_log;

  return jsonb_build_object('log_id', v_log, 'status', 'merged', 'moved', jsonb_array_length(v_voters));
end;
$$;

revoke all on function public.admin_merge(bigint, bigint) from public, anon;
grant execute on function public.admin_merge(bigint, bigint) to authenticated;

-- ---------- admin_undo: ביטול פעולה ----------
-- רק אישור, דחייה ואיחוד, עד 7 ימים, פעם אחת, ורק אם הפריט לא השתנה מאז (למשל לא נוסף לקטלוג).
-- מחזיר: הסטטוס והסיבה הקודמים, ההתאמות שנדחו לבד, הקולות שעברו באיחוד, והאירועים בדוח הבוקר.
create or replace function public.admin_undo(p_log_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.admin_log;
  v_now text;
  v_prev text;
  v_into bigint;
  v_skipped integer := 0;
  v_log bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into l from public.admin_log where id = p_log_id for update;
  if l.id is null then
    raise exception 'not_found';
  end if;
  if l.action not in ('approve', 'reject', 'merge') or not public._admin_table_ok(l.ref_table) then
    raise exception 'cannot_undo';
  end if;
  if l.undone_at is not null then
    raise exception 'already_undone';
  end if;
  if l.at < now() - interval '7 days' then
    raise exception 'too_old';
  end if;

  execute format('select status from public.%I where id = $1 for update', l.ref_table) into v_now using l.ref_id;
  if v_now is distinct from (l.new_value ->> 'status') then
    raise exception 'changed_since';
  end if;
  v_prev := l.old_value ->> 'status';

  if l.ref_table = 'product_requests' then
    -- איחוד: אם בקשת היעד אוחדה הלאה או נדחתה, הקולות כבר לא שם
    if l.action = 'merge' and (select status from public.product_requests
                               where id = (l.new_value ->> 'into')::bigint) not in ('pending', 'approved') then
      raise exception 'changed_since';
    end if;
    -- אישור: אם הצביעו לבקשה מאז, הביטול היה משאיר קולות על בקשה שלא פתוחה להצבעה
    if l.action = 'approve' and exists (select 1 from public.request_votes
                                        where request_id = l.ref_id and created_at > l.at) then
      raise exception 'changed_since';
    end if;
  end if;

  if l.ref_table = 'price_reports' then
    update public.price_reports
      set status = v_prev, reject_reason = l.old_value ->> 'reject_reason'
      where id = l.ref_id;

  elsif l.ref_table = 'product_requests' then
    update public.product_requests
      set status = v_prev,
          reject_reason = case when l.action = 'merge' then reject_reason else l.old_value ->> 'reject_reason' end,
          duplicate_of = case when l.action = 'merge'
                              then nullif(l.old_value ->> 'duplicate_of', '')::bigint else duplicate_of end
      where id = l.ref_id;

    if l.action = 'merge' then
      v_into := (l.new_value ->> 'into')::bigint;
      -- הקולות שעברו לבקשה השנייה חוזרים (מי שהצביע על שתיהן נשאר גם עם הקול שם)
      delete from public.request_votes v
      where v.request_id = v_into
        and v.user_id in (select (jsonb_array_elements_text(l.old_value -> 'voters'))::uuid)
        and v.user_id not in (select (jsonb_array_elements_text(l.old_value -> 'both'))::uuid);
      -- מחזירים קול רק למי שעדיין קיים ויש לו מקום (עד 5 קולות פעילים)
      insert into public.request_votes (user_id, request_id)
      select u.id, l.ref_id
      from (select (jsonb_array_elements_text(l.old_value -> 'voters'))::uuid as id) u
      where exists (select 1 from auth.users a where a.id = u.id)
        and (select count(*) from public.request_votes v
             join public.product_requests r on r.id = v.request_id
             where v.user_id = u.id and r.status <> 'added') < 5
      on conflict (user_id, request_id) do nothing;
      v_skipped := jsonb_array_length(l.old_value -> 'voters')
                   - (select count(*) from public.request_votes where request_id = l.ref_id);
    end if;

  elsif l.ref_table = 'catalog_suggestions' then
    update public.catalog_suggestions set status = v_prev where id = l.ref_id;

  elsif l.ref_table = 'product_matches' then
    update public.product_matches set status = v_prev where id = l.ref_id;
    -- ההתאמות שהטריגר דחה בגלל האישור חוזרות לממתין, עם הנימוק המקורי
    update public.product_matches m
      set status = 'pending', reason = s.reason
      from (select (e ->> 'id')::bigint as id, e ->> 'reason' as reason
            from jsonb_array_elements(l.old_value -> 'siblings') e) s
      where m.id = s.id and m.status = 'rejected';

  elsif l.ref_table = 'product_recalls' then
    update public.product_recalls set status = v_prev where id = l.ref_id;
  end if;

  -- האירועים בדוח הבוקר נפתחים שוב (אם אין כבר אירוע פתוח לאותו פריט)
  update public.agent_events e
    set handled_at = null
    where e.id in (select (jsonb_array_elements_text(l.new_value -> 'events'))::bigint)
      and e.handled_at is not null
      and not exists (select 1 from public.agent_events o
                      where o.agent = e.agent and o.ref_table is not distinct from e.ref_table
                        and o.ref_id = e.ref_id and o.handled_at is null);

  update public.admin_log set undone_at = now() where id = l.id;

  insert into public.admin_log (action, ref_table, ref_id, old_value, new_value)
  values ('undo', l.ref_table, l.ref_id,
          jsonb_build_object('status', v_now),
          jsonb_build_object('status', v_prev, 'undo_of', l.id, 'undo_action', l.action,
                             'skipped_votes', greatest(v_skipped, 0), 'label', l.new_value -> 'label'))
  returning id into v_log;

  return jsonb_build_object('log_id', v_log, 'status', v_prev, 'skipped_votes', greatest(v_skipped, 0));
end;
$$;

revoke all on function public.admin_undo(bigint) from public, anon;
grant execute on function public.admin_undo(bigint) to authenticated;

-- ---------- admin_log_list: 50 הפעולות האחרונות ----------
create or replace function public.admin_log_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', l.id, 'at', l.at, 'action', l.action, 'ref_table', l.ref_table, 'ref_id', l.ref_id,
      'label', l.new_value -> 'label', 'old_status', l.old_value ->> 'status', 'new_status', l.new_value ->> 'status',
      'reason', l.new_value ->> 'reason', 'into_name', l.new_value ->> 'into_name',
      'undo_action', l.new_value ->> 'undo_action', 'undone_at', l.undone_at,
      'can_undo', l.action in ('approve', 'reject', 'merge') and l.undone_at is null
                  and l.at > now() - interval '7 days'
                  and public._admin_status_of(l.ref_table, l.ref_id) is not distinct from (l.new_value ->> 'status')
    ) order by l.at desc, l.id desc)
    from (select * from public.admin_log order by at desc, id desc limit 50) l
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_log_list() from public, anon;
grant execute on function public.admin_log_list() to authenticated;
