-- בדיקת הצופה בדשבורד, בלי לשמור כלום. מריצים ב-SQL Editor אחרי dashboard-viewer.sql.
-- הבלוק יוצר משתמש צופה זמני, ובסוף נזרקת "שגיאה" מכוונת שמציגה את התוצאות, ולכן הכול מתבטל.
-- התוצאה המצופה: "0 נכשלו".

do $$
declare
  v_admin uuid;
  v_viewer uuid := gen_random_uuid();
  v_reads text[] := array[
    'admin_me()', 'admin_agents()', 'admin_auto_baskets()', 'admin_barcode_links()', 'admin_branches(''{"rami_levi":["1"]}'')',
    'admin_categories()', 'admin_home(array[''rami_levi''])', 'admin_log_list()', 'admin_promo_status()', 'admin_queue(''matches'')',
    'admin_recalls_active()', 'admin_settings_get()', 'admin_to_add()', 'admin_usage()'];
  v_writes text[] := array[
    'admin_decide(''product_matches'', -1, ''approved'', null)', 'admin_image_decide(-1, ''approve'', null)',
    'admin_match_check_mark(-1, ''fixed'')', 'admin_match_snooze(-1, 7)', 'admin_match_unlink(-1)', 'admin_merge(-1, -2)', 'admin_promo_check()',
    'admin_recall_end(-1)', 'admin_security_mark(-1, ''fixed'')', 'admin_settings_set(''price_change_pct'', null)',
    'admin_suggestion_category(-1, null)', 'admin_suggestion_name(-1, ''xx'')', 'admin_suggestion_subcategory(-1, null)', 'admin_suggestions_decide(array[]::bigint[], array[]::bigint[])', 'admin_undo(-1)'];
  v_fn text;
  v_who text;
  v_state text;
  v_pass int := 0;
  v_bad text[] := '{}';
  r jsonb;
  n int;
begin
  select u.id into v_admin from auth.users u join public.admins a on a.email = lower(u.email)
    where u.email_confirmed_at is not null limit 1;
  insert into auth.users (id, aud, role, email, email_confirmed_at)
    values (v_viewer, 'authenticated', 'authenticated', 'viewer-test@example.com', now());
  insert into public.dashboard_viewers (email, expires_at) values ('viewer-test@example.com', now() + interval '1 day');

  foreach v_who in array array['viewer', 'early', 'expired', 'admin'] loop
    if v_who = 'early' then
      update public.dashboard_viewers set starts_at = now() + interval '1 second' where email = 'viewer-test@example.com';
    elsif v_who = 'expired' then
      update public.dashboard_viewers set starts_at = now() - interval '1 day', expires_at = now() - interval '1 second' where email = 'viewer-test@example.com';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', case when v_who = 'admin' then v_admin else v_viewer end, 'role', 'authenticated')::text, true);

    foreach v_fn in array v_reads loop
      v_state := 'ok';
      begin
        execute 'set local role authenticated';
        execute 'select to_jsonb(public.' || v_fn || ')' into r;
      exception when others then v_state := sqlstate || ' ' || sqlerrm;
      end;
      execute 'reset role';
      if (v_who in ('early', 'expired') and v_state like '42501%') or (v_who in ('viewer', 'admin') and v_state = 'ok') then v_pass := v_pass + 1;
      else v_bad := array_append(v_bad, v_who || ' ' || v_fn || ': ' || v_state); end if;
    end loop;

    -- המנהל לא נבדק בכתיבה כאן (admin-approvals-test.sql)
    if v_who <> 'admin' then
      foreach v_fn in array v_writes loop
        v_state := 'ok';
        begin
          execute 'set local role authenticated';
          execute 'select to_jsonb(public.' || v_fn || ')' into r;
        exception when others then v_state := sqlstate || ' ' || sqlerrm;
        end;
        execute 'reset role';
        if v_state like '42501 not_admin%' then v_pass := v_pass + 1;
        else v_bad := array_append(v_bad, v_who || ' ' || v_fn || ': ' || v_state); end if;
      end loop;
    end if;

    -- תמונות: צופה קורא ולא מעלה. מי שעוד לא התחיל או שפג תוקפו לא רואה כלום
    execute 'set local role authenticated';
    select count(*) into n from storage.objects where bucket_id = 'catalog-images';
    execute 'reset role';
    if (v_who in ('early', 'expired')) = (n = 0) then v_pass := v_pass + 1; else v_bad := array_append(v_bad, v_who || ' תמונות: ' || n); end if;
    if v_who <> 'admin' then
      v_state := 'ok';
      begin
        execute 'set local role authenticated';
        insert into storage.objects (bucket_id, name) values ('catalog-images', 'viewer-test.jpg');
      exception when others then v_state := sqlstate;
      end;
      execute 'reset role';
      if v_state = '42501' then v_pass := v_pass + 1; else v_bad := array_append(v_bad, v_who || ' העלאה: ' || v_state); end if;

      execute 'set local role authenticated';
      update storage.objects set name = name where bucket_id = 'catalog-images';
      get diagnostics n = row_count;
      execute 'reset role';
      if n = 0 then v_pass := v_pass + 1; else v_bad := array_append(v_bad, v_who || ' החלפת תמונות: ' || n); end if;

      v_state := 'ok';
      begin
        execute 'set local role authenticated';
        update public.dashboard_viewers set expires_at = now() + interval '1 year';
      exception when others then v_state := sqlstate;
      end;
      execute 'reset role';
      if v_state = '42501' then v_pass := v_pass + 1; else v_bad := array_append(v_bad, v_who || ' הארכת תוקף: ' || v_state); end if;
    end if;
  end loop;

  -- שומר הפרטיות: נקי עכשיו, ומתריע אם can_view() נכנסת לפונקציה שמשנה נתונים
  if public.security_audit() = '[]'::jsonb then v_pass := v_pass + 1; else v_bad := array_append(v_bad, 'audit: ' || public.security_audit()::text); end if;
  execute replace(pg_get_functiondef('public.admin_undo(bigint)'::regprocedure), 'public.is_admin()', 'public.can_view()');
  if jsonb_array_length(public.security_audit()) = 1 then v_pass := v_pass + 1; else v_bad := array_append(v_bad, 'audit לא התריע'::text); end if;

  raise exception E'תוצאות הבדיקה (הכול בוטל): % עברו, % נכשלו\n%', v_pass, cardinality(v_bad), array_to_string(v_bad, E'\n');
end;
$$;
