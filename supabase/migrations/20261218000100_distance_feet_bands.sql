-- H03: distance bands in feet, with 250, 500, 1,000 and 2,000 ft as the boundaries. Rows already stored keep their
-- metre band (reports read those as an older series), so both sets stay valid. Still a band, never a distance or
-- coordinates. Apply before the code that sends feet bands.
-- Rollback: update rows with a feet band to null, then re-add the metre-only check from 20261213000500.
alter table public.analytics_events drop constraint if exists analytics_distance_band_check;
alter table public.analytics_events add constraint analytics_distance_band_check check (distance_band is null or distance_band in (
  'under_250ft', '250_500ft', '500_1000ft', '1000_2000ft', '2000ft_plus',
  'under_100m', '100_250m', '250_500m', '500m_1km', 'over_1km'
));
