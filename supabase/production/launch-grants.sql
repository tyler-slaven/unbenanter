-- Only apply in the explicitly approved release transaction after validating real data.
-- Grants alone do not enable commands: every wrapper enforces production_gate.
grant execute on function ledger_spike.production_request_franchise(integer),public.spike_request_franchise(integer) to authenticated;
grant execute on function ledger_spike.production_list_franchise_claims(),public.spike_list_franchise_claims() to authenticated;
grant execute on function ledger_spike.production_review_franchise_claim(uuid,boolean),public.spike_review_franchise_claim(uuid,boolean) to authenticated;
grant execute on function ledger_spike.production_preview_cut(uuid),public.spike_preview_cut(uuid) to authenticated;
grant execute on function ledger_spike.production_confirm_cut(uuid,bigint,integer,uuid),public.spike_confirm_cut(uuid,bigint,integer,uuid) to authenticated;
grant execute on function ledger_spike.production_preview_admin(text,jsonb),public.spike_preview_admin(text,jsonb) to authenticated;
grant execute on function ledger_spike.production_confirm_admin(text,jsonb,bigint,integer,uuid),public.spike_confirm_admin(text,jsonb,bigint,integer,uuid) to authenticated;
grant execute on function ledger_spike.production_admin_events(),public.spike_admin_events() to authenticated;
grant execute on function ledger_spike.production_preview_season(text,jsonb),public.spike_preview_season(text,jsonb) to authenticated;
grant execute on function ledger_spike.production_confirm_season(text,jsonb,bigint,uuid),public.spike_confirm_season(text,jsonb,bigint,uuid) to authenticated;
grant execute on function ledger_spike.production_preview_auction(jsonb),public.spike_preview_auction(jsonb) to authenticated;
grant execute on function ledger_spike.production_confirm_auction(jsonb,bigint,uuid),public.spike_confirm_auction(jsonb,bigint,uuid) to authenticated;
grant execute on function ledger_spike.production_save_terms(jsonb,bigint,uuid),public.spike_save_terms(jsonb,bigint,uuid) to authenticated;
