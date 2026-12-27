-- Accept verified email or a real Supabase-managed Discord identity.
-- Provider identity records are written by Auth, not editable user_metadata.
-- These helper functions are private, invoker-only and reachable only through
-- the existing authenticated, role/ownership-gated security-definer RPCs.
create function ledger_spike.is_eligible_account(p_user uuid)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select 1 from auth.users u where u.id=p_user and not u.is_anonymous
      and ((nullif(btrim(u.email),'') is not null and u.email_confirmed_at is not null)
        or exists (select 1 from auth.identities i where i.user_id=u.id
          and i.provider='discord' and nullif(btrim(i.provider_id),'') is not null))
  )
$$;
create function ledger_spike.discord_identity(p_user uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('discordId',i.provider_id,
    'discordName',coalesce(nullif(i.identity_data->>'preferred_username',''),
      nullif(i.identity_data->>'name',''),nullif(i.identity_data->>'full_name','')))
  from auth.identities i where i.user_id=p_user and i.provider='discord'
    and nullif(btrim(i.provider_id),'') is not null
  order by i.provider_id limit 1
$$;
revoke all on function ledger_spike.is_eligible_account(uuid),ledger_spike.discord_identity(uuid)
  from public,anon,authenticated;

create or replace function ledger_spike.require_verified_account()
returns uuid language plpgsql stable set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not ledger_spike.is_eligible_account(actor) then raise exception 'Verified account required' using errcode='42501'; end if;
  return actor;
end $$;

create or replace function ledger_spike.account_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); result jsonb;
begin
  select jsonb_build_object(
    'teamId',(select team_id from ledger_spike.membership where user_id=actor and active),
    'isCommissioner',exists(select 1 from ledger_spike.commissioner where user_id=actor),
    'claim',(select jsonb_build_object('teamId',team_id,'status',status) from ledger_spike.franchise_claim where user_id=actor),
    'availableTeams',(select coalesce(jsonb_agg(t.id order by t.id),'[]'::jsonb) from ledger_spike.team t
      where not exists(select 1 from ledger_spike.membership m where m.team_id=t.id and m.active))
  ) || coalesce(ledger_spike.discord_identity(actor),'{}'::jsonb) into result;
  return result;
end $$;

create or replace function ledger_spike.list_franchise_claims()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); result jsonb;
begin
  if not exists(select 1 from ledger_spike.commissioner where user_id=actor) then
    raise exception 'Commissioner access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('userId',c.user_id,'teamId',c.team_id,'email',case when u.email_confirmed_at is not null then nullif(btrim(u.email),'') end,
      'requestedAt',c.requested_at) || coalesce(ledger_spike.discord_identity(c.user_id),'{}'::jsonb) order by c.requested_at),'[]'::jsonb)
    into result from ledger_spike.franchise_claim c join auth.users u on u.id=c.user_id where c.status='pending';
  return result;
end $$;

create or replace function ledger_spike.review_franchise_claim(p_user uuid,p_approve boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); claim ledger_spike.franchise_claim%rowtype;
begin
  perform 1 from ledger_spike.league_state where id for update;
  if not exists(select 1 from ledger_spike.commissioner where user_id=actor) then
    raise exception 'Commissioner access required' using errcode='42501';
  end if;
  select * into claim from ledger_spike.franchise_claim where user_id=p_user and status='pending';
  if not found or p_approve is null then raise exception 'No pending claim'; end if;
  if p_approve then
    if not ledger_spike.is_eligible_account(p_user)
      or exists(select 1 from ledger_spike.membership where active and (user_id=p_user or team_id=claim.team_id)) then
      raise exception 'Account or franchise unavailable';
    end if;
    insert into ledger_spike.membership(user_id,team_id,active) values(p_user,claim.team_id,true)
      on conflict(user_id) do update set team_id=excluded.team_id,active=true;
  end if;
  update ledger_spike.franchise_claim set status=case when p_approve then 'approved' else 'rejected' end,
    reviewed_at=now(),reviewed_by=actor where user_id=p_user;
  insert into ledger_spike.membership_event(actor_id,subject_id,team_id,action)
    values(actor,p_user,claim.team_id,case when p_approve then 'approve' else 'reject' end);
  return ledger_spike.list_franchise_claims();
end $$;
