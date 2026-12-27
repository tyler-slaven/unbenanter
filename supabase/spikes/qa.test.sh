#!/usr/bin/env bash
# CI-only database integration test. Never point at Supabase or an existing database.
set -euo pipefail
[[ "${PGHOST:-}" == "127.0.0.1" && "${PGDATABASE:-}" == "unbenannter_ci" ]] || { echo 'Refusing non-CI database'; exit 1; }
cd "$(dirname "$0")"
psql=(psql -X -v ON_ERROR_STOP=1)
# Minimal Supabase auth surface for PostgreSQL role and authorization tests.
"${psql[@]}" <<'SQL'
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key,aud text,role text,email text,email_confirmed_at timestamptz,created_at timestamptz,updated_at timestamptz,is_anonymous boolean not null default false,raw_user_meta_data jsonb not null default '{}'::jsonb);
create table auth.identities(provider_id text not null, user_id uuid not null references auth.users(id) on delete cascade, identity_data jsonb not null default '{}'::jsonb, provider text not null, unique(provider,provider_id));
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to anon,authenticated;
grant execute on function auth.uid() to anon,authenticated;
SQL
"${psql[@]}" -f contract-cut.sql
"${psql[@]}" -f contract-cut.test.sql
for migration in read-snapshot franchise-claims commissioner-actions season-controls auction-import contract-terms offseason-review discord-without-email; do
  "${psql[@]}" -f "$migration.sql"
done
node seed-dev.cjs | "${psql[@]}"
# Validate the fully upgraded schema, not just historical feature versions.
for fixture in franchise-claims commissioner-actions season-controls; do
  "${psql[@]}" -f "$fixture.test.sql"
done
# Contract assignment tests extend the auction fixture before its rollback.
{ sed '/^rollback;$/,$d' auction-import.test.sql; cat contract-terms.test.sql; printf '\nrollback;\nselect $$PASS: auction import and contract terms$$ as result;\n'; } | "${psql[@]}"
# Review access must be commissioner-only even when the user has a valid manager session.
"${psql[@]}" <<'SQL'
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('91000000-0000-4000-8000-000000000001','review-admin@example.invalid',now()),
 ('91000000-0000-4000-8000-000000000002','review-manager@example.invalid',now());
insert into ledger_spike.commissioner values ('91000000-0000-4000-8000-000000000001');
insert into ledger_spike.membership(user_id,team_id) values ('91000000-0000-4000-8000-000000000002',1);
insert into ledger_spike.offseason_review(snapshot) values ('{"reviewOnly":true,"marker":"test-only"}');
set local role anon;
do $$ begin
 begin perform public.spike_offseason_review(); raise exception 'FAIL anonymous review'; exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
do $$ begin
 begin perform public.spike_offseason_review(); raise exception 'FAIL manager review'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',true);
do $$ begin
 if public.spike_offseason_review()->>'marker' is distinct from 'test-only' then raise exception 'FAIL commissioner review'; end if;
end $$;
reset role;
rollback;
do $$ begin
 if (select working_year from ledger_spike.league_state where id)<>2027 or (select revision from ledger_spike.league_state where id)<>0 or exists(select 1 from auth.users) or exists(select 1 from ledger_spike.offseason_review) then raise exception 'FAIL persisted fixture'; end if;
end $$;
select 'PASS: private review role isolation and all test fixtures rolled back' result;
SQL

# Run production access gate against isolated fictional fixtures, never hosted development.
"${psql[@]}" -f ../production/prelaunch.sql
"${psql[@]}" -f ../production/player-birthdates.sql
"${psql[@]}" -f ../production/season-production.sql
"${psql[@]}" -f ../production/prelaunch.test.sql

# Install and grant the reviewed production command wrappers only in isolated CI.
"${psql[@]}" -f ../production/launch-permissions.sql
"${psql[@]}" -f ../production/launch-grants.sql
"${psql[@]}" -f ../production/launch-permissions.test.sql
"${psql[@]}" -c "update ledger_spike.production_gate set data_ready=true,launch_open=true where id"
"${psql[@]}" -f discord-without-email.test.sql
for fixture in franchise-claims commissioner-actions season-controls; do
  "${psql[@]}" -f "$fixture.test.sql"
done
{ sed '/^rollback;$/,$d' auction-import.test.sql; cat contract-terms.test.sql; printf '\nrollback;\nselect $$PASS: released auction import and contract terms$$ as result;\n'; } | "${psql[@]}"
"${psql[@]}" -c "update ledger_spike.production_gate set launch_open=false,data_ready=false where id"
"${psql[@]}" <<'SQL'
do $$ begin
 if (select working_year from ledger_spike.league_state where id)<>2027 or (select revision from ledger_spike.league_state where id)<>0 or exists(select 1 from auth.users) or exists(select 1 from ledger_spike.production_gate where launch_open or data_ready) then raise exception 'FAIL persisted released fixture'; end if;
end $$;
select 'PASS: all original fixtures repeated under production permissions and rolled back' result;
SQL

"${psql[@]}" -f active-season-cut-preview.sql
# Rehearse the owner-only season bootstrap using a fictional 228-pick auction.
node ../production/bootstrap.test.cjs | "${psql[@]}"
