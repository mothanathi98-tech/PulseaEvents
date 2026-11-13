-- Cover foreign keys introduced by the rewards and post-event flows.

begin;

create index if not exists customer_point_ledger_customer_id_idx
  on public.customer_point_ledger(customer_id);
create index if not exists customer_point_ledger_guest_id_idx
  on public.customer_point_ledger(guest_id);
create index if not exists customer_point_ledger_source_customer_id_idx
  on public.customer_point_ledger(source_customer_id);
create index if not exists customer_point_ledger_venue_id_idx
  on public.customer_point_ledger(venue_id);

create index if not exists payment_intents_event_id_idx
  on public.payment_intents(event_id);
create index if not exists payment_intents_referred_by_customer_id_idx
  on public.payment_intents(referred_by_customer_id);
create index if not exists payment_intents_reward_voucher_id_idx
  on public.payment_intents(reward_voucher_id);

create index if not exists post_event_reward_deliveries_customer_id_idx
  on public.post_event_reward_deliveries(customer_id);
create index if not exists post_event_reward_deliveries_guest_id_idx
  on public.post_event_reward_deliveries(guest_id);
create index if not exists post_event_reward_deliveries_voucher_id_idx
  on public.post_event_reward_deliveries(voucher_id);

create index if not exists rewards_wallet_source_customer_id_idx
  on public.rewards_wallet(source_customer_id);
create index if not exists rewards_wallet_venue_id_idx
  on public.rewards_wallet(venue_id);

commit;