-- U02: weekly hours with dated exceptions, recorded in a field check (lib/hours.js reads and checks them in
-- America/New_York). null = not verified; the app never assumes a machine is open.
--   { "weekly": { "mon": [["07:00","23:00"]], ... }, "exceptions": { "2026-12-24": [] } }   or   { "always": true, ... }
alter table public.machines
  add column if not exists hours jsonb;

alter table public.machines drop constraint if exists machines_hours_object;
alter table public.machines
  add constraint machines_hours_object check (hours is null or jsonb_typeof(hours) = 'object');
