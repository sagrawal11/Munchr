# Analytics Events Reference

Every student action that matters is captured as a row in the Supabase `analytics_events`
table. Events are emitted client-side through `lib/analytics.js` (`track.*` wrappers) and
written via `POST /api/track`. Tracking is fire-and-forget — failures are swallowed so they
can never break the student experience.

## Table: `analytics_events`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | primary key, auto |
| `event_type` | text | one of the events below |
| `session_id` | text | anonymous per-tab UUID (sessionStorage; per page load when storage is blocked), not a user id |
| `query` | text | search term / product name (event-dependent) |
| `normalized_query` | text | normalized search term (search only) |
| `product_id` | text | stable product slug (e.g. `diet-coke`) when a search resolved to one product or a family with a primary; slug pattern enforced |
| `machine_id` | text | machine id (machine/directions events) |
| `building_id` | text | building name — result zone (search) or clicked machine's building |
| `campus` | text | `west` \| `east` \| `both` |
| `result_count` | integer | number of results (search only) |
| `device_type` | text | `mobile` \| `desktop` (viewport < 768px → mobile) |
| `intent_type` | text | searches only: `product` \| `family` \| `category` \| `building` \| `ambiguous` \| `unknown` \| `empty` |
| `intent_source` | text | how it matched: `suggestion` \| `correction` (accepted "Did you mean") \| `clarification` (picked from "Which one do you mean?") \| `alias` \| `exact` \| `tokens` \| `category` \| `substring` \| `machine_name` |
| `intent_ids` | text | comma-separated stable ids: matched products, the building, or the ambiguous candidates (max 40) |
| `matcher_version` | text | `MATCHER_VERSION` from `lib/matcher.js` at search time |
| `timestamp` | timestamptz | set server-side at insert |

Writes go only through `POST /api/track` (service role), which allowlists event types and caps every field. The legacy anonymous insert policy was dropped in `20261213000100_scope_hardening.sql`, so the public anon key can't write rows directly. Reads: operators, scoped to their org.

## Event types

| `event_type` | Fired when | Key fields | Wrapper |
|---|---|---|---|
| `search_performed` | A search returns ≥1 result | `query`, `normalized_query`, `result_count`, `campus`, `building_id` (top/nearest result's building), intent fields | `track.search(query, normalized, count, campus, building, intent)` |
| `no_results_returned` | A search returns 0 results | `query`, `campus`, `result_count` = 0, intent fields | `track.noResults(query, campus, intent)` |
| `product_clicked` | User picks a **product** from search autocomplete | `query` (product name), `campus` | `track.productClicked(name, campus)` |
| `machine_clicked` | User opens a machine's inventory | `machine_id`, `building_id`, `campus` | `track.machineClicked(id, building, campus)` |
| `directions_clicked` | (reserved) user requests directions | `machine_id`, `building_id` | `track.directionsClicked(id, building)` |
| `building_filter_used` | Campus filter changed | `campus` | `track.campusFilter(campus)` |
| `category_filter_used` | (reserved) category chip used | `query` (chip id), `campus` | `track.categoryFilter(chip, campus)` |
| `location_permission_enabled` | Geolocation granted | — | `track.locationEnabled()` |
| `location_permission_denied` | A location request produced no position | `query` = outcome: `denied` \| `timeout` \| `unavailable` \| `unsupported` \| `unknown` (closed set; the API replaces anything else with `unknown`). Rows before 2026-12-13 have no outcome and mean any failure | `track.locationDenied(outcome)` |

### Notes on disjoint search streams

A zero-result search fires **`no_results_returned` instead of `search_performed`** (see
`app/page.js`). The two streams are therefore disjoint and additive:

```
total search demand = count(search_performed) + count(no_results_returned)
no-result rate      = count(no_results_returned) / total search demand
```

`lib/demandReport.js` relies on this when computing demand totals and unmet-demand rate.

### Reserved / not-yet-wired

- `directions_clicked` and `category_filter_used` have wrappers but are not currently fired
  (no directions feature; category chips were removed). They remain defined for future use.
- Events before 2026-12-13 have no intent fields (`matcher_version` null). Their meaning has to be re-derived from `query` and is uncertain; reports should keep them in an unresolved bucket rather than guess (lands with B09).
