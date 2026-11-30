-- מיילסטון 23: בדיקת האישורים, האיחוד והביטול, בלי לשמור כלום.
-- מריצים את כל הקובץ ב-SQL Editor של Supabase, אחרי admin.sql.
--
-- הכול רץ בבלוק אחד, בשם המשתמש של המנהל (לפי הטבלה admins, בלי מייל ובלי מפתח בקובץ),
-- על נתוני בדיקה שנוצרים בתוך הבלוק. בסוף הבלוק נזרקת "שגיאה" מכוונת שמציגה את התוצאות,
-- ולכן Postgres מבטל את כל מה שנעשה: שום שורה לא נשמרת, ושום אירוע לא נסגר באמת.
-- התוצאה המצופה: שורה אחרי שורה עם "עבר", ובסוף "סה"כ: X עברו, 0 נכשלו".

do $$
declare
  v_admin uuid;
  v_users uuid[];
  v_res text[] := '{}';
  v_fail int := 0;
  v_pass int := 0;
  r jsonb;
  v_log bigint;
  v_req_a bigint;
  v_req_b bigint;
  v_ev bigint;
  v_rec bigint;
  v_sug bigint;
  v_rep bigint;
  v_m1 bigint;
  v_m2 bigint;
  v_status text;
  v_text text;
  v_n int;
  v_err text;
begin
  select u.id into v_admin
  from auth.users u join public.admins a on a.email = lower(u.email)
  where u.email_confirmed_at is not null
  limit 1;
  if v_admin is null then
    raise exception 'אין מנהל בטבלה admins';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  -- עד 2 משתמשים עם מקום להצבעה (פחות מ-4 קולות פעילים)
  select coalesce(array_agg(id), '{}') into v_users from (
    select u.id from auth.users u
    where (select count(*) from public.request_votes v join public.product_requests q on q.id = v.request_id
           where v.user_id = u.id and q.status <> 'added') < 4
    order by u.created_at limit 2
  ) x;

  -- ---------- 1. איחוד וביטול איחוד ----------
  insert into public.product_requests (name, status) values ('בדיקה: בקשה א', 'pending') returning id into v_req_a;
  insert into public.product_requests (name, status) values ('בדיקה: בקשה ב', 'pending') returning id into v_req_b;
  insert into public.request_votes (user_id, request_id) select unnest(v_users), v_req_a;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('community', 'action', 'בדיקה', 'product_requests', v_req_a) returning id into v_ev;

  r := public.admin_merge(v_req_a, v_req_b);
  v_log := (r ->> 'log_id')::bigint;
  select status into v_status from public.product_requests where id = v_req_a;
  select count(*) into v_n from public.request_votes where request_id = v_req_b;
  if v_status = 'merged' and v_n = cardinality(v_users)
     and (select handled_at is not null from public.agent_events where id = v_ev) then
    v_pass := v_pass + 1; v_res := array_append(v_res, format('עבר: איחוד. הבקשה אוחדה, %s קולות עברו, האירוע נסגר', v_n)::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, format('נכשל: איחוד (סטטוס %s, קולות בבקשה ב %s)', v_status, v_n)::text);
  end if;

  r := public.admin_undo(v_log);
  select status into v_status from public.product_requests where id = v_req_a;
  if v_status = 'pending'
     and (select count(*) from public.request_votes where request_id = v_req_a) = cardinality(v_users)
     and (select count(*) from public.request_votes where request_id = v_req_b) = 0
     and (select handled_at is null from public.agent_events where id = v_ev)
     and (select duplicate_of is null from public.product_requests where id = v_req_a) then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: ביטול איחוד. הקולות חזרו, והאירוע נפתח שוב'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, format('נכשל: ביטול איחוד (סטטוס %s)', v_status)::text);
  end if;

  -- ---------- 2. ריקול: אישור, אירוע, ביטול ----------
  insert into public.product_recalls (barcode, product_name, title, url, source, match_type, status)
    values ('0000000000999', 'בדיקה', 'כתבת בדיקה', 'https://example.com/test-recall', 'בדיקה', 'rules', 'pending')
    returning id into v_rec;
  insert into public.agent_events (agent, kind, title, ref_table, ref_id)
    values ('recall', 'action', 'בדיקה', 'product_recalls', v_rec) returning id into v_ev;
  r := public.admin_decide('product_recalls', v_rec, 'approved', null);
  v_log := (r ->> 'log_id')::bigint;
  if (select status from public.product_recalls where id = v_rec) = 'approved'
     and (select handled_at is not null from public.agent_events where id = v_ev)
     and (select decided_at is not null from public.product_recalls where id = v_rec) then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: אישור ריקול. הסטטוס approved, והאירוע בדוח נסגר'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: אישור ריקול'::text);
  end if;
  r := public.admin_undo(v_log);
  if (select status from public.product_recalls where id = v_rec) = 'pending'
     and (select handled_at is null from public.agent_events where id = v_ev) then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: ביטול ריקול. חזר לממתין, והאירוע נפתח שוב'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: ביטול ריקול'::text);
  end if;

  -- ---------- 3. הצעת קטלוג: אישור, ואז "נוסף" חוסם ביטול ----------
  insert into public.catalog_suggestions (barcode, name, source, status)
    values ('0000000000998', 'בדיקה', 'popular', 'pending') returning id into v_sug;
  r := public.admin_decide('catalog_suggestions', v_sug, 'approved', null);
  v_log := (r ->> 'log_id')::bigint;
  if (select status from public.catalog_suggestions where id = v_sug) = 'approved' then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: אישור הצעת קטלוג'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: אישור הצעת קטלוג'::text);
  end if;
  update public.catalog_suggestions set status = 'added' where id = v_sug;
  begin
    r := public.admin_undo(v_log);
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: ביטול אחרי "נוסף" לא נחסם'::text);
  exception when others then
    v_err := sqlerrm;
    if v_err = 'changed_since' then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: מוצר שנוסף לקטלוג לא מתבטל'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, ('נכשל: ביטול אחרי "נוסף", שגיאה אחרת: ' || v_err)::text);
    end if;
  end;

  -- ---------- 4. דיווח: דחייה עם סיבה, "כבר טופל", ביטול ----------
  if cardinality(v_users) > 0 then
    insert into public.price_reports (user_id, barcode, chain_id, item_code, price, official_price, report_day)
      values (v_users[1], '0000000000997', 'shufersal', '997', 5, 6, current_date - 400)
      returning id into v_rep;
    r := public.admin_decide('price_reports', v_rep, 'rejected', 'כפול');
    v_log := (r ->> 'log_id')::bigint;
    if (select status = 'rejected' and reject_reason = 'כפול' from public.price_reports where id = v_rep) then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: דחיית דיווח עם סיבה'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: דחיית דיווח'::text);
    end if;
    begin
      r := public.admin_decide('price_reports', v_rep, 'approved', null);
      v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: החלטה שנייה על אותו דיווח לא נחסמה'::text);
    exception when others then
      if sqlerrm = 'already_handled' then
        v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: "הפריט כבר טופל"'::text);
      else
        v_fail := v_fail + 1; v_res := array_append(v_res, ('נכשל: "כבר טופל", שגיאה אחרת: ' || sqlerrm)::text);
      end if;
    end;
    r := public.admin_undo(v_log);
    if (select status = 'pending' and reject_reason is null from public.price_reports where id = v_rep) then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: ביטול דחייה. חזר לממתין, בלי הסיבה'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: ביטול דחייה'::text);
    end if;
    r := public.admin_decide('price_reports', v_rep, 'approved', null);
    if (select status = 'approved' and decided_at > now() - interval '3 days' from public.price_reports where id = v_rep) then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: אישור דיווח. עומד בתנאי התצוגה באתר (3 ימים)'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: אישור דיווח'::text);
    end if;
  else
    v_res := array_append(v_res, 'דילוג: אין משתמש לבדיקת דיווח'::text);
  end if;

  -- ---------- 5. התאמות: אישור דוחה את המתחרה, וביטול מחזיר אותה ----------
  insert into public.product_matches (chain_id, barcode, item_code, item_name, ref_name, status, reason)
    values ('test_chain', '0000000000996', 't1', 'בדיקה 1', 'בדיקה', 'pending', 'נימוק 1') returning id into v_m1;
  insert into public.product_matches (chain_id, barcode, item_code, item_name, ref_name, status, reason)
    values ('test_chain', '0000000000996', 't2', 'בדיקה 2', 'בדיקה', 'pending', 'נימוק 2') returning id into v_m2;
  r := public.admin_decide('product_matches', v_m1, 'approved', null);
  v_log := (r ->> 'log_id')::bigint;
  if (select status from public.product_matches where id = v_m2) = 'rejected' and (r ->> 'siblings')::int = 1 then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: אישור התאמה דחה את ההצעה המתחרה'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: אישור התאמה'::text);
  end if;
  r := public.admin_undo(v_log);
  if (select status from public.product_matches where id = v_m1) = 'pending'
     and (select status = 'pending' and reason = 'נימוק 2' from public.product_matches where id = v_m2) then
    v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: ביטול התאמה. שתיהן חזרו לממתין, עם הנימוק המקורי'::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: ביטול התאמה'::text);
  end if;

  -- ---------- 6. פעולה בת יותר מ-7 ימים ----------
  r := public.admin_decide('product_matches', v_m1, 'rejected', 'בדיקה');
  v_log := (r ->> 'log_id')::bigint;
  update public.admin_log set at = now() - interval '8 days' where id = v_log;
  begin
    r := public.admin_undo(v_log);
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: ביטול של פעולה בת 8 ימים לא נחסם'::text);
  exception when others then
    if sqlerrm = 'too_old' then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: ביטול אחרי 7 ימים נחסם'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, ('נכשל: 7 ימים, שגיאה אחרת: ' || sqlerrm)::text);
    end if;
  end;

  -- ---------- 7. יומן ----------
  -- בתוך הבדיקה כל הפעולות באותו רגע (now() קבוע בטרנזקציה), חוץ מזו שהוזזה 8 ימים אחורה
  select count(*) into v_n from public.admin_log where at = now() or id = v_log;
  r := public.admin_log_list();
  -- 11 פעולות עם משתמש לבדיקת הדיווח, 8 בלי (ה-then של case בתוך if מבלבל את plpgsql, לכן בנפרד)
  v_err := case when cardinality(v_users) > 0 then '11' else '8' end;
  if v_n >= v_err::int and jsonb_array_length(r) >= 7 then
    v_pass := v_pass + 1; v_res := array_append(v_res, format('עבר: כל פעולה נרשמה ביומן (%s שורות)', v_n)::text);
  else
    v_fail := v_fail + 1; v_res := array_append(v_res, format('נכשל: יומן (%s שורות)', v_n)::text);
  end if;

  -- ---------- 8. מי שאינו מנהל ----------
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  begin
    r := public.admin_queue('matches');
    v_fail := v_fail + 1; v_res := array_append(v_res, 'נכשל: משתמש שאינו מנהל קיבל נתונים'::text);
  exception when others then
    if sqlstate = '42501' then
      v_pass := v_pass + 1; v_res := array_append(v_res, 'עבר: משתמש שאינו מנהל נחסם'::text);
    else
      v_fail := v_fail + 1; v_res := array_append(v_res, ('נכשל: שאינו מנהל, שגיאה אחרת: ' || sqlerrm)::text);
    end if;
  end;

  v_res := array_append(v_res, format('סה"כ: %s עברו, %s נכשלו. שום דבר לא נשמר.', v_pass, v_fail)::text);
  raise exception E'תוצאות הבדיקה (הכול בוטל):\n%', array_to_string(v_res, E'\n');
end;
$$;
