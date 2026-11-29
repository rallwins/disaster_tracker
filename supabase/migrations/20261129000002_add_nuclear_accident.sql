-- Adds the nuclear_accident hazard type. Run after 20261129000001_init.sql.
-- Note: ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older Postgres versions;
-- run this statement on its own in the Supabase SQL editor.
alter type hazard_type add value if not exists 'nuclear_accident';
