# Analytics Events Reference

Every student action that matters is captured as a row in the Supabase `analytics_events`
table. Events are emitted client-side through `lib/analytics.js` (`track.*` wrappers) and
written via `POST /api/track`. Tracking never breaks the student experience: `trackEvent` never throws, retries a
network error or 5xx once with the same `event_id`, and resolves `{ ok, status }` so user-initiated writes can check
it.

## Contract versions

| `schema_version` | Since | What changed |
|---|---|---|
| null (v1) | launch | original fields; intent fields from 2026-12-13 (S03) |
| 2 | 2026-12-13 (E01–E03) | every event: `event_id`, `schema_version`, `is_test`; searches: `search_id`, `eligible_count`; clicks and directions: `search_id`, `result_rank`, `distance_band`; `app_opened`: `campaign`, `placement`, `landing_route` |

Requests and reports are the exception to "emitted client-side": `/api/submit` stores the receipt (`product_requests`
or `observations`) and writes their analytics row itself, keyed by the receipt id, so a retry can't add a second
row. `/api/track` refuses both event types.

v1 rows stay as they were. Nothing back-fills a `search_id`, so historic clicks stay unlinked rather than guessed.
Migration: `20261213000500_event_contract_v2.sql`. Columns and validation change together: the API allowlist in
`app/api/track/route.js`, the database checks, `tests/api-track.test.js` and `tests/db/events.test.sql`.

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
| `building_id` | text | searches: the first result's building (not where the search happened, B07); clicks and directions: the machine's building; requests: the requested building |
| `campus` | text | `west` \| `east` \| `both` |
| `result_count` | integer | number of results (search only) |
| `device_type` | text | `mobile` \| `desktop` (viewport < 768px → mobile) |
| `intent_type` | text | searches only: `product` \| `family` \| `category` \| `building` \| `ambiguous` \| `unknown` \| `empty` |
| `intent_source` | text | how it matched: `suggestion` \| `correction` (accepted "Did you mean") \| `clarification` (picked from "Which one do you mean?") \| `popular` (tapped in "Popular right now"; never counted toward that list) \| `alias` \| `exact` \| `tokens` \| `category` \| `substring` \| `machine_name` |
| `intent_ids` | text | comma-separated stable ids: matched products, the building, or the ambiguous candidates (max 40) |
| `matcher_version` | text | `MATCHER_VERSION` from `lib/matcher.js` at search time |
| `event_id` | uuid | v2: generated per event on the device; unique, so a retry is stored once |
| `schema_version` | smallint | v2: contract version; null = v1 |
| `search_id` | uuid | v2: one per submitted search, carried by the clicks, directions and filter changes that follow it |
| `result_rank` | smallint | v2: 1-based position of the clicked machine in the results |
| `distance_band` | text | Feet since 2026-12-18 (H03): `under_250ft` \| `250_500ft` \| `500_1000ft` \| `1000_2000ft` \| `2000ft_plus`, each boundary in the band above it. Computed on the device from where the person started: the building they picked, else their shared location; null with neither. Coordinates are never sent. On a search (not a building lookup): the band to the nearest usable result on the whole campus. On a view, directions or an offered alternative: the band to that machine. Earlier events carry metre bands (`under_100m` \| `100_250m` \| `250_500m` \| `500m_1km` \| `over_1km`), still accepted from cached pages and reported as their own series |
| `eligible_count` | integer | v2, searches: results not reported sold out or disputed (C04 ranking) |
| `desired_building` | text | v2: where the student wants the product (requests) |
| `origin_building` | text | searches: the building the student chose under "Where are you?" (2026-12-14 to 2026-12-19), then the nearest machine building to a shared location (within ~160 m, accuracy ≤ 100 m, computed in the browser; disclosed on the privacy page only). Never coordinates, never the landing URL; null = unknown, which includes every search before 2026-12-14. A check refuses coordinates |
| `local_gap` | text | product searches with an `origin_building`: `none` (a usable match within 250 m) \| `distance` (only further away) \| `access` (nearby ones aren't open to everyone) \| `stockout` (matches exist, none usable) \| `assortment` (nothing carries it). Classified on the device over the whole campus, ignoring personal filters; unknown access counts as usable. null otherwise |
| `shown_state` | text | views and directions from a search: the stock state the result showed for its best matching product (`available` \| `previously_seen` \| `unknown` \| `conflict` \| `sold_out`), so a later answer can be compared with it. null when the result had no stock state (building searches, map taps) |
| `campaign`, `placement` | text | v2, `app_opened`: `?c=` and `?p=` slugs from a printed QR, else null |
| `landing_route` | text | v2, `app_opened`: the path the tab opened on (`/`, `/request`) |
| `is_test` | boolean | v2: internal testing (open any page with `?test=1`; the tab stays tagged). Exclude from every operational number |
| `timestamp` | timestamptz | set server-side at insert |

Writes go only through `POST /api/track` (service role), which allowlists event types and caps every field. The legacy anonymous insert policy was dropped in `20261213000100_scope_hardening.sql`, so the public anon key can't write rows directly. Reads: operators, scoped to their org.

## Event types

| `event_type` | Fired when | Key fields | Wrapper |
|---|---|---|---|
| `search_performed` | A search returns ≥1 result | `query`, `normalized_query`, `result_count`, `campus`, `building_id` (first result's building), `origin_building` if picked, intent fields | `track.search(query, normalized, count, campus, building, intent)` |
| `no_results_returned` | A search returns 0 results | `query`, `campus`, `result_count` = 0, intent fields | `track.noResults(query, campus, intent)` |
| `app_opened` | First page load of a tab, on `/` or `/request` (shared guard `trackAppOpenedOnce`) | `query` = source: the `?src=` slug, `unknown` (invalid slug), `direct` (no referrer) or `untagged` (referrer, no tag); `campaign`, `placement`, `landing_route` | `trackAppOpenedOnce()` |
| `product_clicked` | User picks a **product** from search autocomplete (fired with the search it starts) | `query` (product name), `campus`, `search_id` | `track.productClicked(name, campus, link)` |
| `machine_clicked` | User opens a machine's inventory | `machine_id`, `building_id`, `campus`; `search_id`, `result_rank`, `distance_band` when it's one of the current results | `track.machineClicked(id, building, campus, link)` |
| `directions_clicked` | User taps Get Directions (no detail view needed first) | `machine_id`, `building_id`; link fields as above | `track.directionsClicked(id, building, link)` |
| `building_filter_used` | Campus filter changed. It revises the current results and never counts as a second search | `campus`, `search_id` if a search is showing | `track.campusFilter(campus, link)` |
| `category_filter_used` | (reserved) category chip used | `query` (chip id), `campus` | `track.categoryFilter(chip, campus)` |
| `location_permission_enabled` | Geolocation granted | — | `track.locationEnabled()` |
| `location_permission_denied` | A location request produced no position | `query` = outcome: `denied` \| `timeout` \| `unavailable` \| `unsupported` \| `unknown` (closed set; the API replaces anything else with `unknown`). Rows before 2026-12-13 have no outcome and mean any failure | `track.locationDenied(outcome)` |
| `product_requested` | A product request is **stored** by `POST /api/submit` (written by the server, never by `/api/track`) | `event_id` = the request's receipt id; `query` = sanitized request text; `product_id` when it matches a catalog product; `machine_id`, `building_id` = `desired_building`, `campus`, `search_id`. Rows before 2026-12-13 came from `/api/track` with no receipt and unsanitized text | `submit({ type: 'request', … })` |
| `availability_reported` | A student report is **stored** by `POST /api/submit` | `event_id` = the observation's receipt id; `query` = outcome (`found` \| `sold_out` \| `not_carried` \| `cant_get_in` \| `broken` \| `payment`); `product_id`, `machine_id`, `building_id`, `search_id`. Undo and supersede don't add rows: count reports from `observations` (accepted, not superseded), not from this event | `submit({ type: 'report', … })` |
| `outcome_prompt_shown` | The return-from-directions prompt appears (once per trip, when the tab is visible again) | `machine_id`, `search_id` | `track.promptShown(id, link)` |
| `outcome_prompt_dismissed` | Student taps "Not now" on a "Did you find it?" prompt | `machine_id`, `search_id` | `track.promptDismissed(id, link)` |
| `alternative_selected` | Student takes the "Next closest" offer after a stockout or machine problem, or a similar item offered when nothing usable matched (H02) | `machine_id`, `building_id` of the alternative, `search_id`; for a similar item also `query` (its catalog name), `product_id`, `result_rank` (its position, 1–3) and `distance_band` when a starting point was known | `track.alternativeChosen(id, building, link)` |
| `alternative_shown` | One per similar item offered when nothing usable matched (H02), once per search | `query` (catalog name), `product_id`, `machine_id`, `building_id` of the machine offered, `result_rank` (1–3), `distance_band` when known, `search_id` | `track.alternativeShown(product, machine, rank, link)` |

### Notes on disjoint search streams

A zero-result search fires **`no_results_returned` instead of `search_performed`** (see
`app/page.js`). The two streams are therefore disjoint and additive:

```
total search demand = count(search_performed) + count(no_results_returned)
no-result rate      = count(no_results_returned) / total search demand
```

`lib/demandReport.js` relies on this when computing demand totals and unmet-demand rate.

### Saved items and shared links (F03)

No events are added. Opening a shared link (`/?product=`, `/?machine=` or `/?building=`) or a saved item runs an
ordinary search with the item's current name (so `intent_source` is `exact`), or opens the machine
(`machine_clicked`), counted like one the student typed. Saving, removing and sharing aren't tracked, and favorites
stay in the browser's localStorage (`munchr_favorites`), apart from the session tag in sessionStorage. A link
carries one id and nothing else; any other parameter on an arriving link is ignored and dropped from the address.

### Restock watch (F04)

No events are added and nothing is sent. A student can watch a product at a machine while it reads sold out; the
watch is kept in localStorage (`munchr_watches`) and checked against the catalog whenever the page loads it. It
alerts in the app only when a credible "in stock" is newer than the known absence: an operator, import or field
check, or two separate student reports (one report doesn't alert, and an expired or unknown state is never a
return). Each return alerts once; a newer sold-out re-arms the watch. There are no browser notifications: those
need explicit consent, revocation, quiet hours, endpoint protection and revised disclosures first.

### Photo assist (F02)

No student events are added. The field check's optional photo assist (`NEXT_PUBLIC_PHOTO_ASSIST=fixture`, off by
default) writes the same `field_audit` observations as the manual checklist; a sighting the reviewer accepted from a
proposal carries `detail = 'photo_assist'`. Two operator audit-log actions record the review, with counts only:
`field_audit.photo_review` (`proposed`, `confirmed`, `falseAdditions`, `falseRemovals`, `missed`, `uncertain`,
`unrecognized`, `reviewMs`), compared with what the reviewer saved, and `field_audit.undo` (`products`), when the last
save's product checks are withdrawn. The photo is re-encoded on the phone without its metadata and is never sent
anywhere; no detector service is connected, so the only detector is a test fixture that doesn't read the photo.

### Reserved / not-yet-wired

- `category_filter_used` has a wrapper but isn't fired (category chips were removed).
- Events before 2026-12-13 have no intent fields (`matcher_version` null). The report re-derives their product from `query` with the current matcher, the same way search does; terms it can't resolve stay as typed (grouped ignoring case and spacing).

### One linked journey (checked 2026-12-13 on a local Supabase stack)

Open `/?src=qr&c=fall&p=wilkinson_2f&test=1`, pick "Celsius" from the suggestions, tap Get Directions on the second
result without opening it. Stored: `app_opened` (qr / fall / wilkinson_2f / `/`), `product_clicked`,
`search_performed` (22 results, 21 eligible, source `suggestion`) and `directions_clicked` (rank 2). The last three
share one `search_id`; all four are v2 and `is_test`. Posting the same `event_id` twice stores one row.

## How the reports count (spec §11, E04)

`lib/demandReport.js` is the one place these are defined; the operator dashboard, the printable report and the
`/demo` sample (`scripts/generate-demo-dataset.mjs`) all use it.

| Number | Definition |
|---|---|
| Searches | Distinct `search_id`s across `search_performed` + `no_results_returned`. A repeated event for one search counts once; a legacy event without an id counts as one search. Building lookups ("Perkins") are counted apart from product demand. |
| Search volume by kind | Each search once as a product (or family), category, building lookup or unresolved term, from the intent recorded with it (re-derived for older events). Searches with no `search_id` (before E01) are also shown as their own series. |
| Popular right now (start screen) | `popular_products()`: product ids from `search_performed` with `intent_type = product`, not tests, not taps on the list itself (`intent_source = popular`), searched by 3+ different sessions in the last 14 days; top 8, the page shows up to 5 that a machine in view carries. Ids and totals only; the threshold is fixed in the database. |
| No-result rate | Zero-result searches ÷ searches. Shown as "Insufficient data" when there are no searches. |
| Search engagement | Searches with at least one linked `machine_clicked` or `directions_clicked` ÷ searches, with the view and directions rates beside it. v2 actions link by `search_id`; a legacy action counts once for its session if that session searched. Map taps with no search behind them are counted separately and never raise the rate, so it can't pass 100%. |
| Local gap | Product searches with an `origin_building` and no usable match within 250 m ÷ product searches classified that way, split by reason (further away, not open to everyone, sold out, not stocked). Product searches with no building chosen are shown as unknown, never as non-gaps. |
| Reliability (self-reports) | For each search × machine that was viewed or got directions: the state shown then against the person's later stock answer (found, sold out, not carried). Only "available" and "sold out" are claims about now; "previously seen", unknown and disputed are counted apart. Agreement = agreed ÷ answered claims; coverage = answered ÷ claims. Shown on the dashboard. |
| Reliability (field checks) | The independent series, on `/operator/health`: for each product a field check records, the label rebuilt from the evidence that had arrived before the check, against what the checker saw (seen, or empty slot / not here). Same claims and agreement rule as self-reports. Built from stored observations, so it needs no extra capture. |
| After a no-result search (H01) | For each `no_results_returned`, what the same tab did in the next five minutes (`lib/recovery.js`). Linked to the miss's `search_id` (explicit): a request, an offered alternative taken, or a campus filter change followed by a view or directions (found it on another campus). Matched only by time (inferred): a request without the id, a near spelling or the matcher's own correction (fixed the spelling), or a search for something else (possible substitution, never counted as a choice). Explicit wins over inferred; a plain retry of the same term isn't a follow-up. The miss stays a miss in every other number, and its outcome (directions, machine view, request, none, with the destination building) is kept beside it. "Nothing more seen" doesn't mean they gave up. Probable corrections are grouped for alias review. |
| Alternatives (H02) | Offered when no exact match is usable (none, or all reported sold out or disputed) and there's no spelling suggestion or filter to clear first: up to three catalog products with the same `getProductLabel` kind (a diet or zero-sugar term only gets diet or zero-sugar items; a term whose kind can't be told gets none), each at its nearest machine that isn't reported sold out or disputed, from the person's location or chosen building. Each offer is a search × product, once. Selection rate = offers chosen on that search ÷ offers, shown per product with its offer count and average position. A choice with no logged offer, and the "Next closest" machine offer, aren't counted. A choice isn't a purchase. |
| Distance sensitivity (H03) | Eligible searches (a usable result; an older search with no eligible count counts if it had results), not building lookups, that carry a `search_id`, by the band to their nearest usable result: searches, those with directions on that search, and the rate once a band has 10 searches ("Too few" below that). Older metre bands and searches with no starting point are their own rows. Sliced by kind of product (`getProductLabel`) or Duke hour, one at a time. Directions are also counted by the chosen machine's own band (each search × machine once), which needn't be the nearest. Getting directions doesn't show distance walked. |
| Searched together (H04, exploratory) | Products searched in the same session (product, family or unresolved terms; not categories or buildings), each unordered pair once per session. Spellings merge through the product key; a misspelling that was then corrected, and a miss followed by a search for something else within five minutes (a likely replacement, H01), don't form pairs. Lift = (sessions with both ÷ N) ÷ ((sessions with A ÷ N) × (sessions with B ÷ N)), N = sessions that searched for any product. A pair supports placing the two together only with 5+ sessions on 3+ campus days (each session dated by its first product search); otherwise it's marked "too little support". |
| What's growing (O02) | Qualifying searches: every search that isn't a building lookup, found or not, once per `search_id`, so a product nobody stocks can still grow. For the chosen period (7, 14 or 30 days) and the same length just before it: each product's count and its share per 100 qualifying searches, and the change in that share. Zero searches before is marked "new". A product under 5 searches in both periods is hidden and counted. Slices: all, weekdays, weekends, morning (6–11), midday (11–2), afternoon (2–5), evening (5–10), late night (10–6), Duke time. Changes are withheld as inadequate evidence when either period has under 30 qualifying searches, part of the read failed, or 48 hours pass with no events of any kind (a launch or an outage). Exam periods from `EXAM_PERIODS` (`lib/hours.js`, campus dates, inclusive) are noted against the period they touch. `emergingDemand` in `lib/demandReport.js`; the demo runs the same function |
| Confirmed finds | Distinct searches with at least one "found" answer, by campus week (from Monday). Answer rate = prompted searches (`outcome_prompt_shown` with a `search_id`) that got an answer ÷ prompted searches. Find rate = "found" ÷ product answers (found, sold out, not carried). "Couldn't get in" is counted apart. Answers are counted as sent; an undo isn't subtracted. |
| Products | The matcher's product, so "KitKat", "Kit Kat" and "kitkat" are one row. Unknown terms are grouped ignoring case and spacing and keep their first spelling. |
| Requests | Raw `product_requested` count, plus explicit demand (distinct session × product × place) and combined reach (a miss and a request from one tab for one product count once). Requests never enter search totals or the hour chart. |
| Hours | Campus time, America/New_York, whatever the viewer's timezone, across daylight saving. |
| Sessions | One browser tab. Never labelled students, people or visitors. |
| A building's report | Searches whose `origin_building` (or `desired_building`) is that building, requests for it, and the views and directions those searches led to, wherever they went. A search whose first result is there isn't its demand. Searches with no place, including all older ones, aren't in any building's report; the report says how many (`scopeToBuilding`, B07). |

Reports read events in stable pages (timestamp, then id) until a page comes back empty, so a period larger than the
API's row limit (`max_rows`, 1000 locally) is read in full. Test traffic (`is_test`) is left out.


## Aggregate CSV (O03)

"Download CSV" on the Demand report writes the printed report's figures, from the same `computeDemandReport`
object and the same scope (period, building, the time the data was read), one row per figure:
`section,item,measure,value`. `lib/reportCsv.js`.

- `scope` rows come first: period, building, data-through time, time zone, events read, and `complete`
  (`yes`, or `no: …` when part of the read failed, so every count is low).
- Sections: `headline`, `volume`, `top_searches`, `unmet` and `requests` (each with `machines_stocking`),
  `buildings` (machine views for all locations; views or directions for one building), `by_hour` (Duke time),
  `assumptions`.
- Aggregates only: no session ids, sources, placements or campaigns.
- Unresolved terms typed fewer than 3 times fold into one `other terms typed under 3 times` row, so one-off free
  text doesn't leave the system.
- A cell that would start with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`, so a typed term
  can't run as a spreadsheet formula.
- Checked past the API's 1,000-row page: 2,500 events read through `fetchReportEvents` give 2,500 searches in the
  CSV (`lib/demandReport.test.js`).

## Monthly publication (O04)

`/operator/publication` makes a dated draft of one finished campus month (midnight on the 1st to midnight on the
next 1st, Duke time) with `monthlyPublication` in `lib/publication.js`, from the same `computeDemandReport` and
`emergingDemand` as the dashboard.

- Contents: top searches, unmet local requests (QR requests, with whether anything stocks them), high-interest sites
  (machine views by building), the three peak hours, changes against the same number of days before (or why they
  aren't compared), limitations, up to three suggestions awaiting a decision, and the trial decisions recorded that
  month (product, machine, outcome and date only; the operator's reason and name stay out of the snapshot).
- Saved as an immutable aggregate in `report_snapshots`: no session ids, sources, placements or campaigns, and
  unresolved terms typed under 3 times folded into one row before saving. A later draft of the same month is a new
  row; nothing is edited or removed.
- A draft prints with "Draft, not reviewed. Don't share it." Its CSV stays locked until a member of the org ticks
  that they've read every section and marks it reviewed, which records their name and time.
- Print and CSV come from the stored snapshot, so a month exports the same way every time, however events change.

## Supply and sales (V01–V02)

`/operator/supply` reads `demandVsSales` in `lib/supply.js` for one explicit window (the last 7 or 30 days, ending
at the last whole hour, shown in Duke time). No events are added; it reads these:

- **Searches here** (local intent): distinct `search_performed` / `no_results_returned` searches whose
  `intent_type` is `product` or `family`, whose `intent_ids` include the product's id, and whose `origin_building`
  (or `desired_building`) is the machine's building. Searches without a recorded intent aren't attributed.
- **Searched while out**: those made during verified sold-out time. "Possibly" means during a student report, a
  stretch between agreeing checks, or unknown time. The rate is over searches whose stock state was known.
- Sales are never tied to a search or a session, only counted beside them.

Stock history comes only from `observations` (never the current catalog): verified checks, student reports,
inferred stretches between checks that agree, and gaps. A feed that stops leaves a gap, not zero stock, and a
period without sales data shows "No sales data", not zero sales. Revenue counts only sales with a transaction id,
a currency and a price basis.

## Suggestions (R01–R03)

`/operator/suggestions` reads `candidateActions` in `lib/actions.js` (model `rank-v1-2026-12`) over the last 14 or 30
days. No events are added. Each candidate is tied to one product, one building, the window and a written reason, and
only local evidence counts: searches whose `origin_building` is that building, and requests for one.

- **Fixes come first.** A term that matches no product but has product corrections, or could mean several, is a
  spelling fix. A listed product that students found sold out nearby, with a machine in reach that carries it, is a
  stock check.
- **Operations next.** When a verified stockout met searches (`unavailableSearches` above 0 on the supply page), the
  stock check becomes "Refill earlier".
- **Slot changes last**, and only these are scored: add the product to the best suitable machine in reach (its own
  building first), add it closer, or look into a new site when no machine in reach can take it. "In reach" is 820 ft,
  the same 250 m edge the search uses for a local gap.

Scored factors, each scaled 0 to 1 across the review-ready slot changes (zero included, so a lone positive is 1):

| Factor | Weight | Raw value |
|---|---|---|
| Local gap | 30 | Sessions from the building that searched for the product and found no usable option in reach, leaving out those that also requested it |
| Local requests | 25 | Sessions that requested the product for the building |
| Additional coverage | 15 | Buildings newly in reach of the product if the chosen machine carries it |
| Distance sensitivity | 10 | How much engagement drops in this distance band against the nearest band (report distance table); missing when a band has too few searches |
| Trend | 10 | The product's change per 100 searches from "What's Growing", only when that comparison has adequate evidence |
| Comparable sales | 10 | Units per 24 in-stock hours of the product at other machines with sales data |

The score is 100 times the weighted mean of the factors that are available, shown with the share of the weights
they cover. Suggestions are grouped by the set of factors used, so a score without sales never sits beside one with
them. The score orders suggestions within a group; it isn't a chance of success. A count-only rank (local sessions
alone) sits beside it as the baseline, and the report card is renamed "Most Wanted, by Count" to match.

- **Review threshold:** 5 sessions across 3 different days. Anything under it is listed under "Collect more
  evidence" with no score. It's a starting point to check against trial outcomes, not a significance test.
- **If it sold:** sessions × 5%, 15% and 30% × the product's price, as possible gross sales before displacement.
  Hidden without a price.
- **Decisions** (`action_decisions`, R03): accept, reject or defer, with the action (any of the nine), a reason of 3
  to 500 characters (whitespace and control characters collapsed), the model version, score, coverage, evidence
  and window. `record_action_decision` stamps the org and the operator's email; rows are never edited or removed.

## Trials (X01–X03)

`/operator/trials` turns an accepted suggestion (add, add closer, refill earlier, rotate, adjust slots or seasonal
change) into a trial, measures it with `trialResult` in `lib/trials.js`, and prints it as a one-page case study.

- **Plan** (`plan_trial`, X01): hypothesis, owner, scope, product added and the one it replaces, machine, comparison
  machine, baseline and trial dates (four weeks each by default), primary measure, guardrails, other planned changes
  and review date. It can't start before the day it's recorded, and the plan never changes afterwards.
- **Measures:** machine revenue per day with sales data, units of the added product per day with sales data, the
  local gap rate (share of product searches from the machine's building with no usable option in reach), and the
  find rate (share of student reports at the machine that found the product). A rate needs 5 classified searches or
  reports, or it isn't shown.
- **Adjusted change:** the trial machine's change minus the comparison machine's, so $60 → $67 against $54 → $57 is
  +$4 per day. Without a comparison machine only the raw change is shown, and it's labelled as not adjusted.
- **Revenue** counts only days a sales feed covered (each import's first to last sale) and only sales with a
  transaction id, a currency and a price basis; two currencies aren't totalled. A change in revenue is claimed only
  when every period at both machines is fully covered, and the missing days are listed otherwise. Evidence is read a
  week either side of the periods so a feed's coverage isn't cut at their edges.
- **Outcome** (`record_trial_outcome`): expand, continue, revise, reverse or inconclusive, with a reason and the
  operating cost, once the trial has started, and only once. Every trial stays listed and counted, failed and
  inconclusive ones included.
- **Case study** (X03): prediction (hypothesis and the suggestion's score and evidence), plan, result, totals and
  categories, missing data, caveats and the operator's decision. It carries "Not reviewed by the partner. Don't use
  their name or numbers in a pitch." until a member ticks that the partner has read it and records the review
  (`review_trial_case`), which can only follow an outcome.

## Placement: geographic coverage and demand weighting (spec §15, G01–G03)

`/operator/placement` reads only the catalog, so it works before there's any traffic. `lib/coverage.js` is the one
definition, tested against the spec's table on the bundled catalog (`lib/coverage.test.js`).

| Number | Definition |
|---|---|
| Building point | One per building: the mean of its machines' coordinates. |
| Covered | A building whose nearest machine carrying the product is within the limit (250, 500, 1,000 or 2,000 ft), as a straight line. |
| New buildings | Buildings a site moves from beyond the limit to within it. Ranked by this, then by total distance saved across all buildings. |
| Candidates | Located machines with an item list that don't already carry the product. Placements made one after another recompute the baseline, so overlapping gains count once. |
| Open at | A Duke time. Carriers known to be closed then never count; carriers whose hours nobody checked count only in the upper number, so the result is a range. |
| Site checks | Holds (and chills) the product, doors, hours, free slot, operator agreement. A failed check marks the site unsuitable; slots and agreements aren't in the catalog, so they always stay open. A ranked site is a candidate, never a recommendation. |

It counts buildings, not people: a residence hall can look well placed and serve few visitors.

The demand-weighted modes (G03, `placementDemand` in `lib/demandReport.js`) use one declared definition at a time:

| Mode | Weight per building |
|---|---|
| Product-seeking sessions | Distinct sessions that searched for the product (matcher's label, so "monster" is Monster) from a building they chose (`origin_building`). A building filter isn't where someone is, so it doesn't count. |
| Local requests | Distinct sessions that asked for the product at a building (`product_requested`). |

- Demand with no building is reported as unlocated, never spread over buildings; demand from the other campus,
  when one is filtered, is reported as such.
- Sites rank by newly reached demand, then buildings, then distance saved. Placements made one after another
  recompute the baseline, so overlapping demand counts once.
- Below 5 located sessions or requests for the product in the period (30 or 90 days), the page says so and ranks
  by buildings.
- A new machine site is estimated only for demand seen in at least two campus weeks, beyond the limit of every
  carrier, with no suitable machine (not ruled out by a site check) within the limit. Demand from a building
  with no machine has no point to measure from, so it's listed as not placed.
