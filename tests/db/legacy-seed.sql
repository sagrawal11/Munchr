-- Data as it could exist just before the 2026-12-13 migrations: two orgs, operators in each, and machines,
-- inventory (including an operator-disabled row), analytics and sales for both. Applied as the owner.
insert into public.organizations (name, slug) values ('Acme Vending', 'acme') on conflict (slug) do nothing;

insert into public.operators (email, org_id) values
  ('a@duke.test', (select id from public.organizations where slug = 'duke')),
  ('b@acme.test', (select id from public.organizations where slug = 'acme'));

insert into public.machines (id, name, building, latitude, longitude, org_id) values
  (1,   'Wilkinson',   'Wilkinson Building', 36.0033, -78.9378, (select id from public.organizations where slug = 'duke')),
  (2,   'Arts Annex',  'Arts Annex',         35.9997, -78.9187, (select id from public.organizations where slug = 'duke')),
  (900, 'Acme Lobby',  'Acme HQ',            35.9000, -78.9000, (select id from public.organizations where slug = 'acme'));

insert into public.products (name) values ('Sprite'), ('Diet Coke'), ('Water'), ('Takis');

insert into public.machine_inventory (machine_id, product_id, available, org_id, updated_at)
select m, (select id from public.products where name = p), a, (select org_id from public.machines where id = m), u::timestamptz
from (values
  (1,   'Sprite',    true,  '2026-01-02 12:00Z'),
  (1,   'Diet Coke', true,  '2026-01-01 08:00Z'),
  (1,   'Water',     false, '2026-01-03 09:00Z'),   -- operator-disabled: kept for review
  (900, 'Takis',     true,  '2026-01-05 10:00Z')
) v(m, p, a, u);

insert into public.analytics_events (event_type, session_id, query, timestamp, org_id) values
  ('search_performed', 's-duke', 'sprite', now(), (select id from public.organizations where slug = 'duke')),
  ('search_performed', 's-acme', 'takis',  now(), (select id from public.organizations where slug = 'acme'));

insert into public.sales (machine_id, product_id, quantity, price, sold_at, org_id) values
  (1,   (select id from public.products where name = 'Sprite'), 1, 2.00, now(), (select id from public.organizations where slug = 'duke')),
  (900, (select id from public.products where name = 'Takis'),  1, 2.50, now(), (select id from public.organizations where slug = 'acme'));
