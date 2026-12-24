-- Production-only, applied while prelaunch is closed. No browser grants yet.
-- All exposed functions remain invokers. Private definer wrappers validate a verified
-- account, hold a share lock on the release gate, then use the existing role,
-- revision, ownership and season checks in the original ledger command.
create function ledger_spike.require_launch()
returns void language plpgsql security invoker set search_path='' as $$
declare ready boolean; opened boolean;
begin
  perform ledger_spike.require_verified_account();
  select data_ready,launch_open into strict ready,opened from ledger_spike.production_gate where id for share;
  if not (ready and opened) then
    raise exception 'League transactions are not open' using errcode='42501';
  end if;
end $$;
revoke all on function ledger_spike.require_launch() from public,anon,authenticated;

create function ledger_spike.production_request_franchise(p_team integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.request_franchise(p_team);
end $$;
create or replace function public.spike_request_franchise(p_team integer) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_request_franchise(p_team)
$$;
revoke all on function ledger_spike.production_request_franchise(integer),public.spike_request_franchise(integer) from public,anon,authenticated;

create function ledger_spike.production_list_franchise_claims() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.list_franchise_claims();
end $$;
create or replace function public.spike_list_franchise_claims() returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_list_franchise_claims()
$$;
revoke all on function ledger_spike.production_list_franchise_claims(),public.spike_list_franchise_claims() from public,anon,authenticated;

create function ledger_spike.production_review_franchise_claim(p_user uuid,p_approve boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.review_franchise_claim(p_user,p_approve);
end $$;
create or replace function public.spike_review_franchise_claim(p_user uuid,p_approve boolean) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_review_franchise_claim(p_user,p_approve)
$$;
revoke all on function ledger_spike.production_review_franchise_claim(uuid,boolean),public.spike_review_franchise_claim(uuid,boolean) from public,anon,authenticated;

create function ledger_spike.production_preview_cut(p_contract uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.preview_cut(p_contract);
end $$;
create or replace function public.spike_preview_cut(p_contract uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_preview_cut(p_contract)
$$;
revoke all on function ledger_spike.production_preview_cut(uuid),public.spike_preview_cut(uuid) from public,anon,authenticated;

create function ledger_spike.production_confirm_cut(p_contract uuid,p_revision bigint,p_effective_year integer,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.confirm_cut(p_contract,p_revision,p_effective_year,p_request);
end $$;
create or replace function public.spike_confirm_cut(p_contract uuid,p_revision bigint,p_effective_year integer,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_confirm_cut(p_contract,p_revision,p_effective_year,p_request)
$$;
revoke all on function ledger_spike.production_confirm_cut(uuid,bigint,integer,uuid),public.spike_confirm_cut(uuid,bigint,integer,uuid) from public,anon,authenticated;

create function ledger_spike.production_preview_admin(p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.preview_admin(p_action,p_input);
end $$;
create or replace function public.spike_preview_admin(p_action text,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_preview_admin(p_action,p_input)
$$;
revoke all on function ledger_spike.production_preview_admin(text,jsonb),public.spike_preview_admin(text,jsonb) from public,anon,authenticated;

create function ledger_spike.production_confirm_admin(p_action text,p_input jsonb,p_revision bigint,p_first_open integer,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.confirm_admin(p_action,p_input,p_revision,p_first_open,p_request);
end $$;
create or replace function public.spike_confirm_admin(p_action text,p_input jsonb,p_revision bigint,p_first_open integer,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_confirm_admin(p_action,p_input,p_revision,p_first_open,p_request)
$$;
revoke all on function ledger_spike.production_confirm_admin(text,jsonb,bigint,integer,uuid),public.spike_confirm_admin(text,jsonb,bigint,integer,uuid) from public,anon,authenticated;

create function ledger_spike.production_admin_events() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.admin_events();
end $$;
create or replace function public.spike_admin_events() returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_admin_events()
$$;
revoke all on function ledger_spike.production_admin_events(),public.spike_admin_events() from public,anon,authenticated;

create function ledger_spike.production_preview_season(p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.preview_season(p_action,p_input);
end $$;
create or replace function public.spike_preview_season(p_action text,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_preview_season(p_action,p_input)
$$;
revoke all on function ledger_spike.production_preview_season(text,jsonb),public.spike_preview_season(text,jsonb) from public,anon,authenticated;

create function ledger_spike.production_confirm_season(p_action text,p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.confirm_season(p_action,p_input,p_revision,p_request);
end $$;
create or replace function public.spike_confirm_season(p_action text,p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_confirm_season(p_action,p_input,p_revision,p_request)
$$;
revoke all on function ledger_spike.production_confirm_season(text,jsonb,bigint,uuid),public.spike_confirm_season(text,jsonb,bigint,uuid) from public,anon,authenticated;

create function ledger_spike.production_preview_auction(p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.preview_auction(p_input);
end $$;
create or replace function public.spike_preview_auction(p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_preview_auction(p_input)
$$;
revoke all on function ledger_spike.production_preview_auction(jsonb),public.spike_preview_auction(jsonb) from public,anon,authenticated;

create function ledger_spike.production_confirm_auction(p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.confirm_auction(p_input,p_revision,p_request);
end $$;
create or replace function public.spike_confirm_auction(p_input jsonb,p_revision bigint,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_confirm_auction(p_input,p_revision,p_request)
$$;
revoke all on function ledger_spike.production_confirm_auction(jsonb,bigint,uuid),public.spike_confirm_auction(jsonb,bigint,uuid) from public,anon,authenticated;

create function ledger_spike.production_save_terms(p_choices jsonb,p_revision bigint,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform ledger_spike.require_launch();
  return ledger_spike.save_terms(p_choices,p_revision,p_request);
end $$;
create or replace function public.spike_save_terms(p_choices jsonb,p_revision bigint,p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select ledger_spike.production_save_terms(p_choices,p_revision,p_request)
$$;
revoke all on function ledger_spike.production_save_terms(jsonb,bigint,uuid),public.spike_save_terms(jsonb,bigint,uuid) from public,anon,authenticated;

