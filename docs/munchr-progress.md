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
| Current release | R1 |
| Last verified | 2026-12-13: `npm test` 439 passed + 15 expected-fail · `npm run lint` 0 errors / 5 pre-existing warnings · browser checks on a dev server pointed at an unreachable DB (fallback path) · `npm run build` last run at R0 |
| Next exact task | R1 / I01–I03 + B04: forward migration for observations, assortment and requests (backfill as historical sightings with unknown time), resolver with an injected clock, tested on a disposable local Postgres under `tests/db/` |
| Resume commands | `git switch build/r0-r1-baseline && npm ci && npm test && npm run lint && npm run build` |

When resuming: read the spec, read this file, `git log --oneline master..HEAD` and `git diff`, then start at the
earliest unfinished dependency below.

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
| B05 | R2 | reproduced | `app/request/page.js:43-44` awaits `trackEvent`, which swallows errors (`lib/analytics.js:34`), then shows "sent to the operator" | B05 | Persisted request + receipt endpoint |
| B06 | R1 | done (local) | Was: `getSessionId()` read sessionStorage outside the try, so blocked storage rejected every tracking call; every location failure was logged as a denial. Now storage failures fall back to a per-page id, `trackEvent` never rejects, and `location_permission_denied` carries `denied`/`timeout`/`unavailable`/`unsupported`/`unknown` (closed set enforced by `/api/track`). A timeout no longer marks the button as denied | `lib/analytics.test.js` (B06 block), `tests/api-track.test.js` | Outcome rides in `query` until E01 adds typed event properties |
| B07 | R3 | reproduced (inspection) | `app/page.js:146` stores the first result's building as `building_id`; misses carry none (`:144`); report scopes by it (`app/operator/report/page.js:79`) so a Wilkinson miss vanishes from the Wilkinson report | lands with fix | Separate requested area / top result / destination fields (E02) |
| B08 | R3 | reproduced | Funnel rate = views ÷ searches (`app/operator/page.js:140`, `app/demo/page.js:107`), exceeds 100% | B08 | Linked search IDs (E01) + engaged-search metric (E04) |
| B09 | R3 | reproduced | Report tallies raw `query` strings; requests feed `byHour` and item totals (`lib/demandReport.js:143,174`); PDF labels sessions "Unique students" (`app/operator/report/page.js:169`) | B09 ×2 | Key by matched intent; reconcile §11 labels |
| B10 | R3 | reproduced | Demo `DEMO_OPTS` $2.50 × 100% (`scripts/generate-demo-dataset.mjs:34`) vs real $2 × 15% | B10 | One assumption set; regenerate demo |
| B11 | R3 | reproduced | Dashboard + report fetch all events in one `select('*')` (`app/operator/page.js:47`, `app/operator/report/page.js:62`), above the 1000-row API cap; hours via `getHours()` in browser TZ (`lib/demandReport.js:146`) | B11 (TZ) | Server aggregates or stable pagination; Duke time |
| B12 | R5 | reproduced | `guessMapping` maps "qty" → units sold; sales appended on replay; duplicate slot keeps first; `source: 'csv'` hardcoded (`lib/integrations/commit.js:104,113`) | B12 ×4 | Ingestion modes + ledger (D01–D03) |
| B13 | R1 | reproduced | `lib/supabase.js` wrapper exposes only `auth`/`from`; `lib/org.js:17,30` call `.rpc` and swallow the TypeError | B13 | Delegate rpc; fail closed after cutover |
| B14 | R5 | reproduced | `nextMachineId` = client max+1 (`lib/integrations/commit.js:61`); `planCommit` matches by name with no org scope (`:19`) | B14 ×2 | DB sequence; org-scoped external-ID match |

## Work items by release (§26)

| ID | Rel | Status | Depends on | Files | Tests / evidence | Risk / blocker | Next action |
|---|---|---|---|---|---|---|---|
| Q01 | R0 | done (local) | — | `package.json`, `eslint.config.mjs`, `vitest.config.js` | baseline table above | — | keep green |
| R0 fixtures + checklist | R0 | done (local) | — | `tests/baseline-defects.test.js`, this file | 20 expected-fail | — | flip each `it.fails` as fixes land |
| S01 | R1 | done (local) | — | `lib/matcher.js`, `lib/search.js`, `lib/demandReport.js` (`reportCoverage`), `src/components/SearchBar.js` | parity suite + matcher tests | inventory previews (R5) must also call it | wire import preview in D01 |
| S02 | R1 | done (local) | S01 | `lib/matcher.js`, `app/page.js` (clarify UI) | `lib/matcher.test.js`; browser: Hot Cheetos → "Which one do you mean?" → pick → 6 machines; purple doritos suggestion via keyboard → 11 | logging the accepted correction waits on E01 | — |
| S03 | R1 | todo | S01, E01 | `lib/analytics.js`, track route, migration | — | hosted migration state unknown | store matcher version + ids on searches |
| I01 | R1 | todo | — | new migration | — | must be additive on a legacy DB | observation/assortment tables |
| I02 | R1 | todo | I01 | backfill SQL | — | Arts Annex (#64) has `[]`: uninspected or empty? (human) | backfill as historical sightings, unknown time |
| I03 | R1 | todo | I01 | migration + DB tests | — | — | constraints, indexes, public projection |
| F01 | R1 | todo | I01 | operator field checklist page | — | — | phone checklist writing observations |
| B01–B04, B06, B13 | R1 | reproduced | see defects | | | | |
| P01–P04 | R1 | todo | I01 | migrations, `tests/db/` | — | needs local Postgres harness | anon / nonmember / operator A / B tests |
| C01–C04 | R2 | todo | I01, S01 | | | | |
| U01–U04 | R2 | todo | S01, C04 | | | | |
| B05 | R2 | reproduced | C02 | | | | |
| E01–E03 | R2 | todo | S03 | `docs/analytics-events.md` | | | |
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

## Missing prerequisites (config, data, operations)

- Hosted Supabase migration state is **unverified** (notes suggest `20260618*` org/audit migrations are not applied). Nothing here assumes it.
- No provider credentials, sample exports, telemetry samples or machine photos exist. Integrations stay fixture-only.
- `MUNCHR_ORG_ID` is not set (tenant cutover not done). A non-Duke deployment must also set `NEXT_PUBLIC_FALLBACK_CATALOG=none` so it never shows the bundled Duke survey.
- Hosted schema check attempted 2026-12-13: direct Postgres host is IPv6-only (unreachable from this network) and a read-only REST check was declined by the session's permission policy. Applied-migration state remains **unverified**; run the checks in `security/MULTI_TENANCY_ROLLOUT.md` from a machine with access before any cutover.
- `npm audit` advisories (8) need triage; no dependency churn without a decision.
- No observed-at dates exist for the manual survey. Backfilled sightings keep an unknown observation time.
