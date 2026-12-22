-- Synthetic roles/defaults. Disposable PostgreSQL/PGlite only, not Supabase.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role supabase_admin nologin;
create schema auth;
create schema extensions;
create schema privilege_test;
create table auth.users (
  id uuid primary key, email text, phone text, raw_user_meta_data jsonb,
  email_confirmed_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth, public to authenticated;
grant usage on schema public to anon, service_role;
grant usage, create on schema public to supabase_admin;
grant execute on function auth.uid() to authenticated;

-- Reproduce the broad per-schema defaults observed in the audit. The old
-- migrations revoke only part of these. PUBLIC's global EXECUTE is implicit.
alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on routines to anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public
  grant all on routines to anon, authenticated, service_role;

create table privilege_test.snapshots (name text primary key, value jsonb);
create view privilege_test.default_acls as
select jsonb_agg(jsonb_build_object('owner',defaclrole,'schema',defaclnamespace,
  'kind',defaclobjtype,'acl',defaclacl) order by defaclrole,defaclnamespace,defaclobjtype) as value
from pg_catalog.pg_default_acl;

-- Minimal stand-in for Supabase Storage (only what migrations and contracts touch).
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text not null, owner uuid, created_at timestamptz default now(), unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, anon, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
