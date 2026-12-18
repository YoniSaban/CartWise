-- סל אוטומטי, לכל עיר בנפרד: נבנה מחדש אחרי כל עדכון מחירים של סניף (טריגר על chain_items).
-- כלל: מספר המוצרים לפי ההגדרה auto_basket_min בדשבורד (ברירת מחדל 25).
-- קודם מוצרים שנמצאים (וזמינים) בהכי הרבה סניפים של העיר, ואז לפי סדר העדיפות. (7.12.2026)
-- הרשימות עצמן (מוצרים וסניפים): supabase/auto-basket-candidates.sql

create table if not exists public.auto_basket_candidates (
  barcode text primary key,
  name text not null,
  priority int not null
);

-- city הוא עיר, או "אונליין" לרשתות האונליין (מיילסטון 40). המפתח הוא (סניף, עיר), מאז supabase/online-stores.sql
create table if not exists public.auto_basket_branches (
  chain_id text not null,
  city text not null,
  primary key (chain_id, city)
);

create table if not exists public.auto_basket (
  city text not null,
  barcode text not null,
  position int not null,
  chains_found int not null,
  chains_total int not null,
  built_at timestamptz not null default now(),
  primary key (city, barcode)
);

alter table public.auto_basket_candidates enable row level security;
alter table public.auto_basket_branches enable row level security;
alter table public.auto_basket enable row level security;
drop policy if exists "auto_basket public read" on public.auto_basket;
create policy "auto_basket public read" on public.auto_basket for select to anon, authenticated using (true);

create or replace function public.refresh_auto_basket()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- גודל הסל בכל עיר: ההגדרה auto_basket_min מהדשבורד (ברירת מחדל 25 אם חסרה)
  v_size int := coalesce(public.setting('auto_basket_min'), 25)::int;
begin
  -- עדכון מחירים נשלח בכמה חלקים במקביל. הנעילה גורמת לבנייה לרוץ אחת אחרי השנייה,
  -- אחרת שתי בניות מוחקות ומכניסות באותו זמן ונכשלות על כפילות (409)
  perform pg_advisory_xact_lock(hashtext('cartwise_auto_basket'));

  delete from public.auto_basket where true;

  insert into public.auto_basket (city, barcode, position, chains_found, chains_total)
  select city, barcode, rn, n_found, total
  from (
    select f.*,
           row_number() over (partition by city order by n_found desc, priority) as rn
    from (
      select t.city, t.total, k.barcode, k.priority, count(distinct i.chain_id)::int as n_found
      from (select city, count(*)::int as total from public.auto_basket_branches group by city) t
      join public.auto_basket_branches b on b.city = t.city
      -- העדכון האחרון של הסניף. מוצר ששורתו ישנה ממנו ביותר מ-12 שעות ירד מהקובץ: "לא זמין"
      cross join lateral (
        select max(x.loaded_at) as latest from public.chain_items x where x.chain_id = b.chain_id
      ) u
      join public.chain_items i on i.chain_id = b.chain_id and i.price > 0
        and i.loaded_at >= u.latest - interval '12 hours'
      join public.auto_basket_candidates k on k.barcode = i.item_code
      group by t.city, t.total, k.barcode, k.priority
    ) f
  ) r
  where rn <= v_size;
end;
$$;

revoke all on function public.refresh_auto_basket() from public, anon, authenticated;

create or replace function public.auto_basket_after_prices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.refresh_auto_basket();
  return null;
end;
$$;

revoke all on function public.auto_basket_after_prices() from public, anon, authenticated;

drop trigger if exists auto_basket_after_prices on public.chain_items;
create trigger auto_basket_after_prices
after insert or update or delete on public.chain_items
for each statement execute function public.auto_basket_after_prices();

-- אינדקס לחיפוש העדכון האחרון של כל סניף (max(loaded_at) בבנייה). בלעדיו כל בנייה לקחה כ-3 שניות,
-- וחלקי העדכון שעומדים בתור על הנעילה חרגו מזמן ההרצה (57014). הוחל ב-25.11.2026, migration chain_items_chain_loaded_idx.
create index if not exists chain_items_chain_loaded_idx on public.chain_items (chain_id, loaded_at desc);
