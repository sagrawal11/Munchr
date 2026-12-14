-- F01: machine facts a field check can verify, kept separate from stock evidence. Unknown stays null (or
-- absent from both payment lists): a method nobody checked is neither accepted nor refused.
-- Rollback: drop the added columns.
alter table public.machines
  add column if not exists asset_label          text,      -- the label/serial printed on the cabinet
  add column if not exists equipment_type       text,
  add column if not exists payment_accepted     text[] not null default '{}',
  add column if not exists payment_not_accepted text[] not null default '{}',
  add column if not exists access               text,
  add column if not exists service_contact      text,      -- the operator's contact printed on the machine
  add column if not exists verified_at          timestamptz;

alter table public.machines
  add constraint machines_equipment_type_check check (equipment_type is null or equipment_type in ('snack', 'drink', 'combo', 'cooler', 'micro_market', 'other')),
  add constraint machines_payment_check check (
    payment_accepted     <@ array['card', 'cash', 'dukecard', 'food_points', 'mobile']::text[] and
    payment_not_accepted <@ array['card', 'cash', 'dukecard', 'food_points', 'mobile']::text[] and
    not (payment_accepted && payment_not_accepted)),
  add constraint machines_access_check check (access is null or access in ('public', 'card_entry', 'residents_only', 'restricted')),
  add constraint machines_text_lengths_check check (coalesce(length(asset_label), 0) <= 80 and coalesce(length(service_contact), 0) <= 120);
