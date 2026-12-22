-- Development-only franchise claims. All identity and audit tables stay private.
-- Account identity comes from auth.uid(), never from a browser-supplied user ID
-- or a display name. A commissioner must be bootstrapped by the database owner
-- after verifying that person's actual sign-in; never promote the first signup.
create unique index membership_one_active_manager_per_team
  on ledger_spike.membership(team_id) where active;
create table ledger_spike.commissioner (
  user_id uuid primary key references auth.users(id),
  granted_at timestamptz not null default now()
);
create table ledger_spike.franchise_claim (
  user_id uuid primary key references auth.users(id),
  team_id integer not null references ledger_spike.team(id),
  status text not null check(status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  check ((status='pending' and reviewed_at is null and reviewed_by is null) or
         (status<>'pending' and reviewed_at is not null and reviewed_by is not null))
);
create table ledger_spike.membership_event (
  id bigint generated always as identity primary key,
  actor_id uuid not null references auth.users(id),
  subject_id uuid not null references auth.users(id),
  team_id integer not null references ledger_spike.team(id),
  action text not null check(action in ('request','approve','reject')),
  created_at timestamptz not null default now()
);
alter table ledger_spike.commissioner enable row level security;
alter table ledger_spike.franchise_claim enable row level security;
alter table ledger_spike.membership_event enable row level security;
revoke all on ledger_spike.commissioner,ledger_spike.franchise_claim,ledger_spike.membership_event from public,anon,authenticated;

create function ledger_spike.require_verified_account()
returns uuid language plpgsql stable set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id=actor and not u.is_anonymous and u.email_confirmed_at is not null
  ) then raise exception 'Verified account required' using errcode='42501'; end if;
  return actor;
end $$;

create function ledger_spike.account_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); result jsonb;
begin
  select jsonb_build_object(
    'teamId',(select team_id from ledger_spike.membership where user_id=actor and active),
    'isCommissioner',exists(select 1 from ledger_spike.commissioner where user_id=actor),
    'claim',(select jsonb_build_object('teamId',team_id,'status',status) from ledger_spike.franchise_claim where user_id=actor),
    'availableTeams',(select coalesce(jsonb_agg(t.id order by t.id),'[]'::jsonb) from ledger_spike.team t
      where not exists(select 1 from ledger_spike.membership m where m.team_id=t.id and m.active))
  ) into result;
  return result;
end $$;

create function ledger_spike.request_franchise(p_team integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); prior ledger_spike.franchise_claim%rowtype;
begin
  perform 1 from ledger_spike.league_state where id for update;
  if exists(select 1 from ledger_spike.membership where user_id=actor and active) then
    raise exception 'Account already assigned';
  end if;
  if not exists(select 1 from ledger_spike.team where id=p_team) or
    exists(select 1 from ledger_spike.membership where team_id=p_team and active) then
    raise exception 'Franchise unavailable';
  end if;
  select * into prior from ledger_spike.franchise_claim where user_id=actor;
  if found and prior.status='pending' then
    if prior.team_id=p_team then return ledger_spike.account_state(); end if;
    raise exception 'A claim is already pending; ask the commissioner to review it';
  end if;
  insert into ledger_spike.franchise_claim(user_id,team_id,status) values(actor,p_team,'pending')
    on conflict(user_id) do update set team_id=excluded.team_id,status='pending',
      requested_at=now(),reviewed_at=null,reviewed_by=null;
  insert into ledger_spike.membership_event(actor_id,subject_id,team_id,action) values(actor,actor,p_team,'request');
  return ledger_spike.account_state();
end $$;

create function ledger_spike.list_franchise_claims()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=ledger_spike.require_verified_account(); result jsonb;
begin
  if not exists(select 1 from ledger_spike.commissioner where user_id=actor) then
    raise exception 'Commissioner access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('userId',c.user_id,'teamId',c.team_id,'email',u.email,
      'requestedAt',c.requested_at) order by c.requested_at),'[]'::jsonb)
    into result from ledger_spike.franchise_claim c join auth.users u on u.id=c.user_id where c.status='pending';
  return result;
end $$;

create function ledger_spike.review_franchise_claim(p_user uuid,p_approve boolean)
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
    if not exists(select 1 from auth.users u where u.id=p_user and not u.is_anonymous and u.email_confirmed_at is not null)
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

revoke execute on function ledger_spike.require_verified_account(),ledger_spike.account_state(),
  ledger_spike.request_franchise(integer),ledger_spike.list_franchise_claims(),
  ledger_spike.review_franchise_claim(uuid,boolean) from public,anon,authenticated;
grant execute on function ledger_spike.account_state(),ledger_spike.request_franchise(integer),
  ledger_spike.list_franchise_claims(),ledger_spike.review_franchise_claim(uuid,boolean) to authenticated;
create function public.spike_account_state() returns jsonb language sql stable security invoker set search_path='' as $$
  select ledger_spike.account_state() $$;
create function public.spike_request_franchise(p_team integer) returns jsonb language sql security invoker set search_path='' as $$
  select ledger_spike.request_franchise(p_team) $$;
create function public.spike_list_franchise_claims() returns jsonb language sql stable security invoker set search_path='' as $$
  select ledger_spike.list_franchise_claims() $$;
create function public.spike_review_franchise_claim(p_user uuid,p_approve boolean) returns jsonb language sql security invoker set search_path='' as $$
  select ledger_spike.review_franchise_claim(p_user,p_approve) $$;
revoke execute on function public.spike_account_state(),public.spike_request_franchise(integer),
  public.spike_list_franchise_claims(),public.spike_review_franchise_claim(uuid,boolean) from public,anon,authenticated;
grant execute on function public.spike_account_state(),public.spike_request_franchise(integer),
  public.spike_list_franchise_claims(),public.spike_review_franchise_claim(uuid,boolean) to authenticated;
