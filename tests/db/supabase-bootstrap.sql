-- Test-only: recreate the parts of Supabase's platform the migrations depend on.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create publication supabase_realtime;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase's default privileges: table grants are broad; RLS policies do the restricting.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
