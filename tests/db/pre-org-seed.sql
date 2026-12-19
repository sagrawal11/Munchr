-- Rows in the shape the hosted project had on 2026-12-19: migrations through 20260615000000, no organizations.
insert into public.operators (email) values ('real@duke.test');
insert into public.machines (id, name, building, latitude, longitude) values
  (501, 'Perkins', 'Perkins Library', 36.0021, -78.9384), (502, 'Bryan Center', 'Bryan Center', 36.0009, -78.9406);
insert into public.products (name) values ('Celsius'), ('Red Bull');
insert into public.machine_inventory (machine_id, product_id, available)
  select 501, id, true from public.products where name in ('Celsius', 'Red Bull');
insert into public.analytics_events (event_type, session_id, query, timestamp)
  select 'search_performed', 'hosted-' || g, 'celsius', now() - g * interval '1 hour' from generate_series(1, 50) g;
insert into public.sales (machine_id, product_id, quantity, price, sold_at)
  select 501, id, 1, 3.00, now() from public.products where name = 'Celsius';
insert into public.imports (source) values ('csv');
