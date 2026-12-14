# Munchr build progress

Tracks every work ID in [docs/build/Munchr-Build.md](build/Munchr-Build.md) (the spec) against the code. A row
is **done** only when real code plus a passing test proves it, never because of a mock screen, an untested
migration or a plan. Mocked integrations can be "done (local)" while their production connection stays pending.

**Status key:** `todo` · `reproduced` (failing test or file:line evidence, not fixed) · `in progress` ·
`done (local)` (code + tests pass locally) · `blocked` (needs a human, credential or decision) · `n/a`

## Resume here

| | |
|---|---|
| Branch | `build/r0-r1-baseline` (off `master` @ `ce40609`) |
| Current release | R2 complete locally → R3 next |
| Last verified | 2026-12-14 (R2 boundary): `npm test` 548 passed + 11 expected-fail · `npm run test:db` ok (legacy upgrade and clean install, 8 branch migrations) · `npm run lint` 0 errors / 5 pre-existing warnings · `npm run build` ok (23 routes) and `next start` smoke test (filters hidden without the flag; search, report, undo) · end-to-end on the local Supabase stack, see the R2 handoff below |
| Next exact task | R3 / E04: one set of metric definitions for cards, charts, PDFs, CSV and demo fixtures, binned in America/New_York with the reporting window, coverage, timezone and data cutoff shown; then A01–A04, B07–B11, Q02–Q03 |
| Resume commands | `git switch build/r0-r1-baseline && npm ci && npm test && npm run test:db && npm run lint && npm run build` |

When resuming: read the spec, read this file, `git log --oneline master..HEAD` and `git diff`, then start at the
earliest unfinished dependency below.

## Release handoffs

### R2 crowd pilot (2026-12-14)

**What works now (local only, nothing deployed):** a student can say "Found it", "Sold out" or report a machine
problem from a result card, the machine view or the return from directions; the answer is stored before the
thanks appears, can be undone for 30 minutes, and a second answer from the same tab replaces the first.
Opposite answers from different students show "Recent reports disagree" until an operator settles it at
`/operator/reports`, where every decision is reversible and audit-logged. Cards say where (floor and landmark),
how far (straight-line), hours, entry, payment and stock, and say plainly what isn't verified. Requests at
`/request` are recorded only once stored and survive a dropped connection. Events share one `search_id` per
journey and never carry coordinates.

**End-to-end walk on the local stack (Diet Coke at Physics):** report → "Reported available just now"; undo →
back to "Previously seen"; sold out then a same-tab correction → "Reported available"; a second tab's sold
out → "Recent reports disagree"; operator rejected it → students saw "Reported available 2 minutes ago";
directions saved the trip and the return asked "Back from Physics Building? Did you find Diet Coke?"; a request
for Takis Fuego failed offline with the text kept, then recorded on retry (1 row, 1 event); expiring the
accepted report put the card back to "Previously seen here. Current stock unknown". Analytics: 4
`availability_reported`, 1 `directions_clicked`, 1 `outcome_prompt_shown`, 1 `product_requested`, all
`is_test`.

**Found and fixed during the walk:** an undone report was marked "replaced" by the same tab's next answer
(`c79c9f3`); the map was rebuilt on every search, which threw from Leaflet mid-zoom and re-centred a panned
map every minute (`7409b0b`).

**Kept hidden or limited on purpose:** hours / entry / payment filters stay off until field checks cover them
(`NEXT_PUBLIC_FILTERS=1`); rate limits are per server instance; undoing a correction doesn't restore the answer
it replaced; `operator_seen_at` on requests has no dashboard control yet; the report prompt only shows when the
live catalog loaded.

**Needs you before any of this is live:** apply `…0000` to `…0700` to the hosted project (after confirming the
org/audit migrations there), rotate the database password, and the field and phone checks listed under Human
work.

## Baseline (R0 / Q01)

| Item | Result |
|---|---|
| Spec snapshot | Checkout matches the spec's ZIP baseline: 64 entries, 52 building names, 163 product names in `src/data/vendingMachines.js` |
| Runtime | Node 22.16.0 · npm 10.9.2 · Next 15.5.19 · React 19.1.0 · Vitest 4.1.8 |
| `npm ci` | ok (106 packages). `npm audit`: 8 advisories (1 critical, 5 high, 2 moderate), not triaged yet, see prerequisites |
| `npm test` | 119/119 before any change |
| `npm run lint` | **broken at baseline**: `next lint` → "ESLint must be installed"; `.eslintrc.js` extended CRA's `react-app` (never installed). Fixed in `4dd83d6`: ESLint 9 + `eslint.config.mjs` (`next/core-web-vitals`), `lint` = `eslint .`. Now 0 errors, 5 warnings (4× `<img>`, 1 App-Router font false positive) |
| `npm run build` | ok (21 routes). `next.config.js` sets `eslint.ignoreDuringBuilds`, so lint is its own step |
| Local DB | Docker 29.7.2, Supabase CLI 2.109.1, Postgres 17 (`/usr/local/opt/postgresql@17`) available. **`.env.local` points at the hosted project. Never run tests or `next dev` against it** |
| Harness | `tests/baseline-defects.test.js`: 2 measurements + 20 `it.fails` reproductions (each verified to fail on its assertion, not a crash) |

## Defects (§03–04)

| ID | Rel | Status | Evidence (current code) | Test | Next action |
|---|---|---|---|---|---|
| B01 | R1 | done (local) | Was: finder resolved aliases, report used raw containment; 45/52 alias keys disagreed and all 6 §05 rows reproduced (Purple Doritos 11/0, Kit Kat 48/0, Dr Pepper 42/0, Energy drink 29/0, Hot Cheetos 0/40, Perkins 1/0). Now both go through `lib/matcher.js` | `tests/search-report-parity.test.js` (52 legacy aliases + 163 products + 52 buildings, set equality), `lib/matcher.test.js` | — |
| B02 | R1 | done (local) | Was: suggestions and /request read the static file even after the live catalog loaded. Now `SearchBar` uses `suggest(term, machines)` and `/request`, the dashboard and the report resolve against the active catalog via `lib/catalogClient.js`. Fallback check: `/api/machines` returns `source: live|unconfigured|error` (503); a valid empty live list stays empty; failure uses the survey dated 2026-02-24 with a visible notice, and only when `NEXT_PUBLIC_FALLBACK_CATALOG` is Duke-scoped | `lib/matcher.test.js` suggest, `lib/catalogClient.test.js`, `tests/api-machines.test.js`; browser: /request?machine=4 → Wilkinson; fallback notice shown with the DB unreachable | — |
| B03 | R1 | done (local) | Was: `getMachineCampus` defaulted unknown buildings to West (22/64 only via that default; the Ruby and Arts Annex sit on Campus Drive but were listed West), and the location callback replaced filtered results without updating the map. Now `lib/campus.js` derives `west`/`east`/`unknown` from coordinates (41/21/2), the seed script uses the same function, and `deriveView()` in `lib/search.js` produces the list and the map together from (catalog, query, campus, location). Cross-campus building prompt counts the search only once accepted; an `unknown` building switches the filter to Both | `lib/campus.test.js`, `tests/student-view.test.js` (East search → location → catalog refresh); browser: East + Celsius → 6 East results sorted by distance, 6 markers; Perkins → "is on West Campus" → accept → West + Perkins machine | Hosted `machines.campus` was seeded with the old rule; the app no longer reads it. Re-run `scripts/migrate-catalog.mjs` after authorization to correct it |
| B04 | R1 | done (local) | Was: `mapMachineRow` gave the machine the newest item `updated_at` and treated `available = null` as in stock. Now each item carries its own `stock` state (`previously_seen` for a manual entry with unknown time, `unknown` for no record), operator-disabled rows stay hidden but kept, and `lastUpdated` is never derived from edit times. Unknown copy is "Current stock unknown" (§08). The old test asserting edit-time freshness encoded the defect and was replaced, not loosened | `lib/catalog.test.js`, `src/utils/freshness.test.js` | Dated evidence arrives with the observations table (I01) and the resolver (C04) |
| B05 | R2 | done (local) | Was: `/request` awaited `trackEvent`, which swallowed errors, then said "sent to the operator". Now the request goes through `POST /api/submit`, is stored in `product_requests` with a receipt, and the page says "Request recorded" only after that. Offline, 429 and 500 keep the text and offer Try again with the same submission id; nothing claims operator delivery (`operator_seen_at` tracks that separately) | `tests/api-submit.test.js`, `lib/submissions.test.js`, `lib/analytics.test.js` (promoted) | — |
| B06 | R1 | done (local) | Was: `getSessionId()` read sessionStorage outside the try, so blocked storage rejected every tracking call; every location failure was logged as a denial. Now storage failures fall back to a per-page id, `trackEvent` never rejects, and `location_permission_denied` carries `denied`/`timeout`/`unavailable`/`unsupported`/`unknown` (closed set enforced by `/api/track`). A timeout no longer marks the button as denied | `lib/analytics.test.js` (B06 block), `tests/api-track.test.js` | Outcome stays in `query` (closed set), documented in the v2 contract |
| B07 | R3 | reproduced (inspection) | `app/page.js:146` stores the first result's building as `building_id`; misses carry none (`:144`); report scopes by it (`app/operator/report/page.js:79`) so a Wilkinson miss vanishes from the Wilkinson report | lands with fix | Separate requested area / top result / destination fields (E02) |
| B08 | R3 | reproduced | Funnel rate = views ÷ searches (`app/operator/page.js:140`, `app/demo/page.js:107`), exceeds 100% | B08 | Linked search IDs (E01) + engaged-search metric (E04) |
| B09 | R3 | reproduced | Report tallies raw `query` strings; requests feed `byHour` and item totals (`lib/demandReport.js:143,174`); PDF labels sessions "Unique students" (`app/operator/report/page.js:169`) | B09 ×2 | Key by matched intent; reconcile §11 labels |
| B10 | R3 | reproduced | Demo `DEMO_OPTS` $2.50 × 100% (`scripts/generate-demo-dataset.mjs:34`) vs real $2 × 15% | B10 | One assumption set; regenerate demo |
| B11 | R3 | reproduced | Dashboard + report fetch all events in one `select('*')` (`app/operator/page.js:47`, `app/operator/report/page.js:62`), above the 1000-row API cap; hours via `getHours()` in browser TZ (`lib/demandReport.js:146`) | B11 (TZ) | Server aggregates or stable pagination; Duke time |
| B12 | R5 | reproduced | `guessMapping` maps "qty" → units sold; sales appended on replay; duplicate slot keeps first; `source: 'csv'` hardcoded (`lib/integrations/commit.js:104,113`) | B12 ×4 | Ingestion modes + ledger (D01–D03) |
| B13 | R1 | done (local) | Was: the `lib/supabase.js` wrapper had no `rpc`, so `getOperatorOrgId`/`logAudit` threw a swallowed TypeError: no org scope, no audit rows. Now the wrapper delegates `rpc`; `resolveOperatorOrg` returns ok / legacy (RPC missing = pre-cutover) / none / error, and the inventory editor and imports refuse to load or write on none/error instead of falling back to unscoped queries. `logAudit` reports `{ ok }` | `lib/org.test.js`; `tests/db/permissions.test.sql`: operator A's `log_audit` persists a row with actor + org, anon and non-members write nothing | Hosted audit/org migrations unverified |
| B14 | R5 | reproduced | `nextMachineId` = client max+1 (`lib/integrations/commit.js:61`); `planCommit` matches by name with no org scope (`:19`) | B14 ×2 | DB sequence; org-scoped external-ID match |

## Work items by release (§26)

| ID | Rel | Status | Depends on | Files | Tests / evidence | Risk / blocker | Next action |
|---|---|---|---|---|---|---|---|
| Q01 | R0 | done (local) | — | `package.json`, `eslint.config.mjs`, `vitest.config.js` | baseline table above | — | keep green |
| R0 fixtures + checklist | R0 | done (local) | — | `tests/baseline-defects.test.js`, this file | 20 expected-fail | — | flip each `it.fails` as fixes land |
| S01 | R1 | done (local) | — | `lib/matcher.js`, `lib/search.js`, `lib/demandReport.js` (`reportCoverage`), `src/components/SearchBar.js` | parity suite + matcher tests | inventory previews (R5) must also call it | wire import preview in D01 |
| S02 | R1 | done (local) | S01 | `lib/matcher.js`, `app/page.js` (clarify UI) | `lib/matcher.test.js`; browser: Hot Cheetos → "Which one do you mean?" → pick → 6 machines; purple doritos suggestion via keyboard → 11 | accepted corrections log `intent_source` (S03) | — |
| S03 | R1 | done (local), capture side | S01 | `lib/analytics.js` (`searchIntentFields`), `app/api/track/route.js`, `supabase/migrations/20261213000200_search_intent.sql`, `lib/matcher.js` (`INTENT_TYPES`/`INTENT_SOURCES`, pick `via`) | `lib/analytics.test.js` S03 block, `tests/api-track.test.js`, `lib/matcher.test.js` vocabulary guard, `tests/db/events.test.sql` | Reports still re-resolve text; using stored ids and an unresolved bucket for pre-S03 events lands with B09 (R3). The route retries without the new columns on PGRST204 so a deploy ahead of the migration doesn't drop events | search events store intent type/source/ids, primary product id, matcher version, campus filter, result count; accepted corrections logged |
| I01 | R1 | done (local) | — | `supabase/migrations/20261213000000_inventory_evidence.sql` | `npm run test:db` (`tests/db/inventory.test.sql`) | Request/review records land with B05/C02 (R2), not here | `machine_inventory` = assortment (status planned/previously_seen/confirmed/retired, slot, capacity, price/currency, source, confidence, effective dates); new `observations` table |
| I02 | R1 | done (local) | I01 | same migration (backfill) | `tests/db/inventory.test.sql`: 3 available legacy rows → 3 sightings with unknown time; disabled row kept, no sighting; ids preserved | Arts Annex (#64) empty list: uninspected or empty? Human check (F01); treated as uninspected | historical sightings, unknown time, idempotent by dedupe key |
| I03 | R1 | done (local) | I01 | same migration | `tests/db/inventory.test.sql`: negative count, future/pre-2020 time, unknown time from a live source, product kind without product, spoofed org, duplicate key all rejected; out-of-assortment and over-capacity held `pending`; `public_item_evidence` hides pending/expired/superseded/machine-level rows and student counts; view is read-only | Student-facing reads of the view wait for C04 (R2); today the app shows the same `previously_seen`/`unknown` from `machine_inventory` | constraints, scope triggers, index, public projection |
| F01 | R1 | done (local) | I01 | `app/operator/audit/page.js` (+ `audit.css`), `lib/fieldAudit.js`, `supabase/migrations/20261213000300_field_audit.sql` | `lib/fieldAudit.test.js`; `tests/db/field-audit.test.sql`; browser on a local Supabase stack (390px): signed in as a local operator, checked Wilkinson: facts saved, 2 product checks stored as `field_audit` with org stamped, "Can't see" wrote nothing, unknown product refused with a clear message, audit row persisted; touch targets ≥ 44px | Doesn't create cabinets (client-assigned ids are B14); new products must already exist in the catalog | phone checklist per stop |
| B01–B04, B06, B13 | R1 | done (local) | see the Defects table above for evidence per ID | | | | |
| P01–P04 | R1 | done (local) for DB scope | I01 | `supabase/migrations/20261213000100_scope_hardening.sql`, `tests/db/` | `tests/db/permissions.test.sql` as anon, non-member, operator A (duke), operator B (acme); mutation check: removing the hardening migration fails the suite | Found and fixed: anon could insert analytics directly, skipping `/api/track` validation; an operator could attach inventory/sales rows to another org's machine; legacy auto-grants let anon INSERT/UPDATE/DELETE/TRUNCATE every table (TRUNCATE ignores RLS), and on a new Supabase project nothing was granted at all (`20261213000400_explicit_api_grants.sql`). Not yet: building picker before location (P01 UI, R2 with U01), retention/deletion jobs and k≥10 suppression (P02–P03, R4) | public catalog read, private reads denied, cross-org writes denied, audit persisted |
| C04 | R2 | done (local) | I01 | `lib/stockState.js` (`resolveStock`, `itemStock`, `stockLabel`, `STOCK_RANK`), `lib/catalog.js` (ships `public_item_evidence`), `lib/search.js` (`deriveView` ranks by stock), `app/page.js` (per-product labels, clock re-resolves on focus and every minute) | `lib/stockState.test.js` (spec clock test + rules + assortment fallback), `lib/catalog.test.js`, `tests/student-view.test.js` (stockout ranks last, recovers after expiry); browser on local stack: Celsius → operator-checked machine first, "Reported sold out 20 minutes ago" last | Windows are pilot hypotheses (`STOCK_DEFAULTS`); counts hidden until `countsVerified`; one page of 1000 evidence rows | machine detail + map popup labels come with U01. Fixed after C01: a report seconds "ahead" of a lagging page clock was dropped as future evidence (now tolerated up to the DB's 5-minute bound), and the browser reused a stale catalog for up to the stale-while-revalidate window (catalog fetch is now `no-cache`; CDN window 60 s + 60 s) |
| C02 | R2 | done (local) | C04, E01 | `supabase/migrations/20261213000600_submissions.sql`, `app/api/submit/route.js`, `lib/submissions.js` | `tests/api-submit.test.js` (spec write test: same receipt on retry; same-session correction supersedes; undo withdraws without deleting; other session's id → 409; org scope; per-session throttle; 500 never returns a receipt; mutations of supersede, session check, early duplicate and conflict checks each fail a test); `tests/db/submissions.test.sql` (receipt required for student rows, id stored once, withdrawn hidden but kept, requests org-isolated, anon locked out, operator can only mark seen, moderation reversal; mutating the grant or the receipt rule fails it); HTTP on local stack: same flows against PostgREST | Rate limit is per instance (as `/api/track`); undoing a correction doesn't restore the answer it replaced | — |
| C01 | R2 | done (local) | C02 | `src/components/ReportPrompt.js`, `app/page.js` (prompt on each product result, machine detail and the return from directions; evidence from the receipt refreshes the label; cards keep their places within a search), `lib/search.js` (`keepPlaces`), `lib/submissions.js` (`DETAIL_LABELS`), `lib/analytics.js` (`promptShown`, `promptDismissed`, `alternativeChosen`) | `tests/student-view.test.js` (`keepPlaces`), `tests/api-track.test.js`, `tests/api-submit.test.js`; browser at 390px on local stack: Found it in one tap → "Thanks, recorded at …" + Undo → "Undone. Nothing was counted." (row withdrawn, 2 of 3 reports counted); offline Sold out → error, Try again → recorded with "Next closest: Broadhead Center"; card order unchanged; "Not now" hides it; directions → return asks "Back from Levine Science Research Center? Did you find Celsius?" once; machine detail → Payment problem → Cash stored as `payment`/`cash`; no console errors on a clean load | Hidden when the catalog isn't live (the bundled survey can't store reports); no component tests (no DOM test library; covered by the browser run); `availability_reported` also logs undone reports: count from `observations` | — |
| C03 | R2 | done (local) | C02 | `/api/submit` (groups by session+machine+item within 30 min, same-session supersede, per-session throttle), `lib/moderation.js` (`buildQueue`: held, "doesn't carry it", machine problem, contradiction within 2 h, burst of 5 in 15 min; `rowActions`), `app/operator/reports/page.js` (queue, evidence timeline, accept/reject/resolve, audit rows), dashboard link | `lib/moderation.test.js`; `tests/db/submissions.test.sql` (operator reverses a rejection; row kept); browser on local stack as a duke operator: 3 items flagged; rejected the contradicting Teer stockout (gone from the public view), resolved "Doesn't carry it" (expired, kept); `report.reject` and `report.resolve` audit rows with the operator's email | Windows are pilot hypotheses (`MODERATION_DEFAULTS`); one page of 1000 rows; no notification when something needs a decision | — |
| U01 | R2 | done (local) | S01, C04 | `lib/machineFacts.js` (where line, access, payment, straight-line distance), `lib/search.js` (`sort`: best / nearest / recent), `lib/catalog.js` (field-checked access/payment/verified date, falls back to older columns before `…0300`), `app/page.js` (cards, machine detail, sort control), `src/components/VendingMap.js` (popups show the same facts and stock labels), `src/components/VendingMachineItemCard.js` (per-product label in detail) | `lib/machineFacts.test.js`, `tests/student-view.test.js` (sorts), `lib/catalog.test.js` (verified facts; missing-column fallback with a mocked client); browser at 390px with location on: Wilkinson card "0.2 mi straight-line · Wilkinson · Bottom Floor · Straight down the stairs… · Card swipe to enter · Takes Debit/credit card, DukeCard · not Cash · Celsius Reported sold out 10 minutes ago"; Nearest orders by distance (110 ft, 480 ft, 0.1 mi…); Recently checked puts the 4-minute-old report first; Teer popup shows "Celsius: Reported available 4 minutes ago"; detail lists per-product labels | Map and list stay in sync through `deriveView` (B03); survey data has typos ("FLoor 1") for field checks to fix | — |
| U02 | R2 | done (local, hidden) | U01, F01 | `supabase/migrations/20261213000700_machine_hours.sql` (`machines.hours`, object or null), `lib/hours.js` (parse/format, open-at in America/New_York, overnight ranges, dated exceptions), `lib/fieldAudit.js` + `app/operator/audit/page.js` (hours field, refuses unreadable text), `lib/machineFacts.js` (`hoursLine`, `factsLine`, `FILTERS`/`meets`: true / false / not verified; entry separate from payment; the survey's card-only flag doesn't qualify), `lib/search.js` (`filters` on results and the unsearched map; `unverified`, `hiddenByFilters`), `lib/catalog.js` (steps back one column set per missing migration), `app/page.js` (filters panel behind `NEXT_PUBLIC_FILTERS=1`, "Not verified: …" on cards, "N matches hidden by your filters · Clear filters") | `lib/hours.test.js` (EST and EDT, overnight, exceptions, unreadable input), `lib/machineFacts.test.js`, `lib/fieldAudit.test.js`, `tests/student-view.test.js` (filters, unknowns, map = list), `lib/catalog.test.js` (missing `hours` keeps access/payment); `tests/db/field-audit.test.sql` (non-object hours rejected, operator records hours; fails without `…0700`); local stack: catalog loaded all 64 machines with access/payment before `…0700`; field check refused "sometimes", saved `Mon 01:00-02:00; …` and `24/7`; browser in America/Chicago at 00:3x showed Wilkinson "Open now" (01:3x campus time), Teer "Open 24/7 · Doesn't take Food Points · Entry not verified"; Food Points → 21 results incl. unknowns marked, verified-only → Wilkinson alone (1 marker); + Cash → "22 matches hidden… Clear filters"; before search, Open 24/7 verified-only → 1 of 64 markers; keyboard toggles | Filters stay off until field checks cover enough machines (human: §24 field audits); "Open now" uses the minute clock on the page; Food Points / DukeCard as payment vs DukeCard entry are separate filters by design | Turn on with `NEXT_PUBLIC_FILTERS=1` after a coverage review |
| U04 | R2 | done (local) | U01, U02 | `src/components/SearchBar.js` (combobox + listbox semantics, active option announced), `src/components/ReportPrompt.js` (focus follows each step; the pressed button no longer drops focus to the page), `app/page.js` (result count announced in a status region; campus select named), `src/components/ProductImage.js` (decorative alt; names are always written beside it), CSS: contrast (Search, Reset, suggestion type, request privacy note, operator subtitle, field-check hints), visible focus rings on the search box, selects, summary and links, results grid that shrinks, fixed gutters under 480px, sort control and logo capped to the screen | No DOM test runner, so verified in the browser on the local stack with axe-core 4.14 (already in node_modules via eslint-plugin-jsx-a11y; WCAG 2.0/2.1/2.2 A+AA) on home, filters, suggestions, results, machine detail, request, operator reports and field check: 0 violations except map markers. Keyboard only: type, Arrow-down (aria-activedescendant = Celsius), Enter, Tab to Found it (9 stops, all with a ring, none inside the map), Enter → focus on "Thanks, recorded at …", Tab → Undo → "Undone. Nothing was counted." announced; "Something else" keeps focus in the prompt. Reflow: 320px at 200% text, 390px and 1280px: nothing past the right edge, mobile buttons ≥ 44px. Map tiles blocked and location denied: 22 results, cards and Get Directions usable | Leaflet markers fail target-size where they overlap; every machine is also a list card (WCAG 2.5.8 equivalent-control exception), and nothing requires the map. Location denial uses a browser `alert()`; a dismissed dialog leaves the search usable. "Not now" hides the prompt and focus returns to the page start. Real screen-reader runs (VoiceOver/TalkBack) are human work | — |
| U03 | R2 | done (local) | C02 | `lib/submissions.js` (`resolveRequestContext`), `app/request/page.js`, `app/api/submit/route.js` (server re-checks machine, building and campus) | `lib/submissions.test.js`, `tests/api-submit.test.js`; browser: machine QR → Wilkinson; `?machine=4&building=Perkins Library` asks which place; retired code on East → campus request with a note | Operator receipt tracked in `product_requests.operator_seen_at`; no dashboard control yet | — |
| B05 | R2 | done (local) | C02 | `app/request/page.js` (acknowledges only a stored request, keeps the text, Try again reuses the submission id), `app/api/submit/route.js`, `lib/submissions.js`, `lib/analytics.js` (`postJson`, `submit`); `/api/track` no longer accepts `product_requested` | `tests/api-submit.test.js`, `lib/submissions.test.js`, `tests/api-track.test.js`, `lib/analytics.test.js` (promoted reproduction); browser on local stack: recorded, 500-with-lost-reply then retry (3 calls, 1 row, 1 event), offline and 429 messages with input kept | Operator receipt (`operator_seen_at`) has a column and policy but no dashboard control yet | — |
| E01–E03 | R2 | done (local) | S03 | `supabase/migrations/20261213000500_event_contract_v2.sql`, `lib/analytics.js` (event id, schema version, one retry, `is_test`, `distanceBand`, `trackAppOpenedOnce`), `app/api/track/route.js` (validates v2, upsert on `event_id`), `app/page.js` (`search_id` per search; clicks, directions, filter and suggestion selection link to it), `app/request/page.js`, `docs/analytics-events.md` | `lib/analytics.test.js`, `tests/api-track.test.js`, `tests/db/events.test.sql` (dedupe, coordinates rejected as a band; removing the migration fails the suite); browser on local stack: the spec's linked journey stored 1 open, 1 selection, 1 search, 1 directions with one `search_id`; same `event_id` posted twice → 1 row | Device class is still the viewport (`mobile`/`desktop`); alternatives/follow-up events come with C01; server org stamp on events waits for tenant cutover | — |
| E04 | R3 | todo | E01 | | | | |
| A01–A04 | R3 | todo | E01 | `scripts/make-qr.mjs` | | flyer print is human (§25) | per-variant QR files + manifest |
| B07–B11 | R3 | reproduced | E01–E04 | | | | |
| Q02–Q03 | R3 | todo | | | | | |
| G01–G03 | R4 | todo | S01 | | | | §15 fixture |
| H01–H04 | R4 | todo | E01 | | | | |
| O01–O04 | R4 | todo | E04 | | | | |
| B12, B14 | R5 | reproduced | D01–D03 | | | | |
| D01–D05 | R5 | todo | I01 | `lib/integrations/` | | real feeds need operator authorization | |
| V01–V02 | R5 | todo | D01 | | | | |
| R01–R03 | R6 | todo | E04, G01 | | | | |
| X01–X03 | R6 | todo | R01 | | | | |
| F02–F05 | R7 | todo | F01 | | | F02 photo flow uses a local fixture only | |

## Human work (§24–25) — not engineering, tracked separately

| Item | Owner | Status |
|---|---|---|
| Contact Duke Vending (dukevending@duke.edu / 919-684-8363); confirm Canteen vs Pepsi responsibilities | Sarthak | not started (per this repo) |
| Review + send the §24 draft email | Sarthak | not started |
| Duke I&E / LAUNCH introductions; recruit 5–10 testers | Sarthak | not started |
| Field verification of Perkins, Wilkinson, Fitzpatrick, a gym, one residential area | Sarthak + volunteers | not started |
| Verify machine #4 identity before printing `/request?machine=4` QR | Sarthak | not started |
| Confirm Arts Annex (#64) is truly empty vs uninspected | Sarthak | not started |
| Posting approvals per Duke policy; print + two-phone QR scan check | Sarthak | blocked on A01 + R3 |
| Rotate the hosted database password (it was pasted into a chat session on 2026-12-13) | Sarthak | not started |
| Field-check hours, entry and payment at enough machines to turn on `NEXT_PUBLIC_FILTERS` | Sarthak + volunteers | not started |
| Screen-reader pass on a real phone (VoiceOver, TalkBack) over search, report and request | Sarthak + a tester | not started |

## Missing prerequisites (config, data, operations)

- Hosted Supabase migration state is **unverified** (notes suggest `20260618*` org/audit migrations are not applied). Nothing here assumes it.
- No provider credentials, sample exports, telemetry samples or machine photos exist. Integrations stay fixture-only.
- `MUNCHR_ORG_ID` is not set (tenant cutover not done). A non-Duke deployment must also set `NEXT_PUBLIC_FALLBACK_CATALOG=none` so it never shows the bundled Duke survey.
- Hosted schema check attempted 2026-12-13: direct Postgres host is IPv6-only (unreachable from this network) and a read-only REST check was declined by the session's permission policy. Applied-migration state remains **unverified**; run the checks in `security/MULTI_TENANCY_ROLLOUT.md` from a machine with access before any cutover.
- `npm audit` advisories (8) need triage; no dependency churn without a decision.
- No observed-at dates exist for the manual survey. Backfilled sightings keep an unknown observation time.
- The eight `20261213*` migrations (`…0000` to `…0700`) are verified only on a disposable local Postgres 17 and a disposable local Supabase stack (CLI 2.109.1). Applying them to the hosted project needs your authorization, and should follow the org/audit migrations (their state there is unverified).
- `npm run test:db` needs a Postgres server install (Homebrew `postgresql@17` here; the PATH `initdb` is libpq's and has no server).
