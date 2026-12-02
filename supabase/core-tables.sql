-- הטבלאות הבסיסיות: chain_items (המחירים מכל הסניפים) ו-substitutes (מטמון החלופות של Gemini).
-- הן נוצרו בהקמה (מיילסטונים 2 ו-4) ישירות ב-Supabase. הקובץ הזה מתעד אותן כמו שהן היום (2.12.2026),
-- כדי שאפשר יהיה לבדוק את ה-RLS מהריפו. זה הקובץ הראשון: כל קובצי ה-SQL האחרים באים אחריו.
-- אפשר להריץ שוב בלי נזק: לא מוחק נתונים ולא משנה עמודות קיימות.
--
-- מי כותב: n8n (עדכון המחירים) ו-api/substitutes.js ב-Vercel, שניהם עם המפתח הסודי (עוקף RLS).
-- מי קורא: הדפדפן, עם המפתח הציבורי (anon), קריאה בלבד. אין לדפדפן הרשאת כתיבה לאף אחת מהן.
--
-- עמודות שנוספו אחר כך, בקבצים שלהן:
--   price-change-alerts.sql: previous_price, previous_price_per_kg, price_changed_at, והטריגר chain_items_keep_previous_price
--   auto-basket.sql: האינדקס chain_items_chain_loaded_idx והטריגר auto_basket_after_prices

-- ---------- chain_items: שורה לכל מוצר בכל סניף ----------
-- chain_id: הסניף (מ-data/chains.json). item_code: הקוד בקובץ הרשת (בדרך כלל הברקוד).
-- loaded_at: מתי השורה התעדכנה. שורה ישנה ביותר מ-12 שעות מהעדכון האחרון של הסניף = הרשת הפסיקה למכור.
create table if not exists public.chain_items (
  chain_id text not null,
  item_code text not null,
  item_name text,
  manufacturer text,
  quantity numeric,
  unit text,
  price numeric,
  price_updated_at timestamptz,
  loaded_at timestamptz not null default now(),
  price_per_kg numeric,
  primary key (chain_id, item_code)
);

alter table public.chain_items enable row level security;

drop policy if exists "anon read chain_items" on public.chain_items;
create policy "anon read chain_items" on public.chain_items
  for select to anon using (true);

-- ---------- substitutes: מטמון החלופות ----------
-- חלופה אחת לכל מוצר חסר בכל סניף. suggested_item_code ריק = אין חלופה.
create table if not exists public.substitutes (
  chain_id text not null,
  missing_barcode text not null,
  suggested_item_code text,
  reason text,
  model text,
  created_at timestamptz not null default now(),
  primary key (chain_id, missing_barcode)
);

alter table public.substitutes enable row level security;

drop policy if exists "anon read substitutes" on public.substitutes;
create policy "anon read substitutes" on public.substitutes
  for select to anon using (true);

-- ---------- הרשאות: הדפדפן קורא בלבד ----------
revoke insert, update, delete, truncate on public.chain_items from anon, authenticated;
revoke insert, update, delete, truncate on public.substitutes from anon, authenticated;
grant select on public.chain_items to anon, authenticated;
grant select on public.substitutes to anon, authenticated;
