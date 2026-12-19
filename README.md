# Munchr

**Campus vending search + demand intelligence.** Munchr helps Duke students find snacks and drinks across campus vending machines, and turns their search behavior into demand analytics for vending operators.

> The core insight: sales data shows what people *bought*. Munchr shows what people *wanted but couldn't find*.

Munchr is a two-sided product:

- **Student app** (`/`) — a mobile-first map + search experience for finding vending machines and products.
- **Operator console** (`/operator`) — an analytics dashboard and a printable **Demand Report** that quantifies product demand, unmet demand, and stocking recommendations.

---

## Architecture

| Layer | Tech | Where |
|---|---|---|
| Framework | Next.js 15 (App Router) + React 19 | `app/` |
| Map | Leaflet + react-leaflet | `src/components/VendingMap.js` (dynamic import, client-only) |
| Database / Auth | Supabase (Postgres + Auth + RLS) | `lib/supabase.js`, `supabase/migrations/` |
| Styling | Plain CSS modules per component + `app/globals.css` | — |
| Tests | Vitest | `*.test.js` (node env) |
| Hosting | Vercel | — |

### Routes

- `app/page.js` — student app (search, map, nearest machine, campus filter), with items saved in the browser and stable share links `/?product=`, `/?machine=` and `/?building=` (`lib/favorites.js`). A renamed item resolves through the matcher's curated aliases, so add the old name there when renaming; an id nothing resolves to reads as no longer listed. A sold-out item can be watched for a restock in the app (`lib/watches.js`), with no signup and no notifications.
- `app/operator/page.js` — operator analytics dashboard (auth-gated). Uses `computeDemandReport` for all aggregation and renders dependency-free CSS/SVG charts (`lib/chartUtils.js`).
- `app/operator/report/page.js` — the **Demand Report** (printable one-pager), with an aggregate CSV download (`lib/reportCsv.js`).
- `app/operator/publication/page.js` — the **monthly publication**: a dated draft of a finished month (`lib/publication.js`) saved as an immutable snapshot, marked reviewed by a named person before it's printed or downloaded for sharing.
- `app/operator/supply/page.js` — **supply and sales**: stock history, stockouts and searches while out beside units, revenue and sales coverage, per machine and product over an explicit window (`lib/supply.js`). Unknown time and missing sales data are shown as such, never as zero.
- `app/operator/suggestions/page.js` — **suggestions**: candidate actions tied to a product, building and window (`lib/actions.js`), fixes and operations before scored slot changes, a count-only baseline beside the score, and accept, reject or defer with a reason.
- `app/operator/trials/page.js` — **trials**: plan a trial from an accepted suggestion, measure it against its baseline and a comparison machine (`lib/trials.js`), record the outcome, and print a case study that stays marked unreviewed until the partner's review is recorded.
- `app/operator/integrations/page.js` — **imports**: a CSV or Nayax pull in one mode (planogram, stock, sales, refill), checked by the database's own dry run, then written all at once (`lib/integrations/`). Also lists recent scheduled runs and their alerts.
- `app/operator/inventory/page.js` — the **inventory editor** (auth-gated CRUD: edit machines, add/remove products, toggle availability, add new machines).
- `app/operator/login/page.js` — Supabase email/password login.
- `src/components/OperatorNav.js` — the operator pages' shared navigation (grouped by view) and status line. Each view shows one state at a time (loading, no access, couldn't load, partial, empty, stale), decided by `viewState` in `lib/operatorView.js`. The dashboard's period and the report's building ride in the URL (`?days=7&building=…`), so links, reloads and prints keep them.
- `app/operator/reports/page.js` — **student reports** review: items needing a decision first, evidence timeline, accept / reject / resolve (reversible, audit-logged). Field check is `app/operator/audit/page.js`, with undo of the last save and an optional photo assist (`lib/photoAssist.js`, test detector only, behind `NEXT_PUBLIC_PHOTO_ASSIST`).
- `app/api/track/route.js` — receives analytics events (service-role insert).
- `app/api/machines/route.js` — public catalog read for the student app, with each machine's current public stock evidence.
- `app/api/cron/connectors/route.js` — runs verified, due connectors for the host's scheduler (`CRON_SECRET`; nothing is scheduled until a feed is verified, see `docs/rollout.md`).
- `app/api/submit/route.js` — the acknowledged student write: availability reports, undo and product requests. Returns a receipt; a retry with the same submission id gets the same receipt. Rules live in `lib/submissions.js`.

---

## Data model (Supabase)

Forward-only migrations in `supabase/migrations/`, applied in filename order. Never edit one that has
been applied; add a new file. `npm run test:db` checks every migration on a disposable local Postgres
(legacy upgrade and clean install) before it goes anywhere near a hosted project.

**Every new table needs explicit grants in its own migration.** Supabase no longer exposes new `public`
tables to `anon`/`authenticated`/`service_role` automatically, and RLS only filters rows a role is
already allowed to touch. Follow the pattern in `20261213000400_explicit_api_grants.sql`.

| Migration | What it adds |
|---|---|
| `20260609000109_initial_schema` | `analytics_events` (see [docs/analytics-events.md](docs/analytics-events.md)) |
| `20260614000000_catalog_schema` | `machines`, `products`, `machine_inventory` (public read) |
| `20260614120000_operator_allowlist` | `operators` allowlist + `is_operator()` |
| `20260615000000_integrations` | `external_id`, inventory `price`, `sales`, `imports` |
| `20260618000000_org_isolation` | `organizations`, `org_id` everywhere, org-scoped RLS, `current_org_ids()` |
| `20260618000100_audit_log` | `audit_log` + `log_audit()` |
| `20261213000000_inventory_evidence` | assortment fields on `machine_inventory`; `observations` (evidence history); `public_item_evidence` view; backfill of manual entries as sightings with unknown time |
| `20261213000100_scope_hardening` | drops the legacy anonymous analytics insert; machine-ownership triggers on inventory and sales |
| `20261213000200_search_intent` | intent type/source/ids and matcher version on `analytics_events` |
| `20261213000300_field_audit` | verified machine facts: asset label, equipment type, access, service contact, payment accepted / not accepted, `verified_at` |
| `20261213000400_explicit_api_grants` | least-privilege Data API grants (Supabase no longer auto-grants new tables) |
| `20261213000500_event_contract_v2` | event id, schema version, search link, rank, distance band, campaign fields and the test flag on `analytics_events` |
| `20261213000600_submissions` | student receipts: submission id and session on `observations`, a `withdrawn` state for undo, and the `product_requests` table |
| `20261213000700_machine_hours` | `machines.hours` (weekly hours and dated exceptions, entered in the field check; null = not verified) |
| `20261214000100_origin_building` | `analytics_events.origin_building` (the building a person picks as where they are; null = unknown; never coordinates) |
| `20261214000200_local_gap` | `analytics_events.local_gap` (why a product search from a chosen building had no usable match nearby; closed set) |
| `20261214000300_shown_state` | `analytics_events.shown_state` (the stock state a result showed before a view or trip; closed set) |
| `20261218000100_distance_feet_bands` | `analytics_events.distance_band` accepts feet bands (250 / 500 / 1,000 / 2,000 ft boundaries) besides the older metre ones. Apply before the code; until then `/api/track` keeps events but drops a feet band |
| `20261219000100_report_snapshots` | `report_snapshots`: immutable monthly publication snapshots per org, written only via `save_report_snapshot()` and `review_report_snapshot()` (org and actor stamped server-side; no edit or delete by any role) |
| `20261220000100_import_ledger` | imports: `import_batch()` checks (dry run) or writes a whole batch in one transaction, org taken from the sign-in; `imports` gains mode, file digest, schema version and counts (an exact replay is refused); `sales` gains import, row identity and price basis; machine ids from a sequence; one inventory row per machine, product and slot; `observations` gain `delta` and a `removal` kind. Needs Postgres 15+ |
| `20261221000100_connector_runs` | scheduled connectors: `connector_runs` (one running run per connector, outcome, attempts, alerts; org members read, only the server writes); `start_connector_run()` / `finish_connector_run()`; the import moves into server-only `import_batch_for(org, actor, …)`, and `import_batch()` keeps working for operators |
| `20261222000100_action_decisions` | `action_decisions`: an operator's accept/reject/defer on a suggestion, with the suggestion as it stood, written only via `record_action_decision()` and kept as written |
| `20261223000100_trials` | `trials`: `plan_trial`, `record_trial_outcome`, `review_trial_case` (plan immutable, outcome and review once each) |
| `20261224000100_popular_products` | `popular_products(p_org)`: product ids that 3+ sessions searched in 14 days, totals only, for the start screen's "Popular right now" (anon can call it, not read events); `intent_source` accepts `popular` so taps on that list never count toward it |

**Assortment vs. evidence.** `machine_inventory` says what a machine usually carries (`status`:
planned, previously_seen, confirmed, retired). `available = false` is an operator's listing toggle:
hidden from students, kept for review. `updated_at` is an edit time and is never shown as freshness.
What someone actually saw lives in `observations` (who, when, optional count, moderation state, expiry).
Students read only the `public_item_evidence` projection; raw observations are org-scoped.

**Catalog source.** The database is the source of truth. `src/data/vendingMachines.js` is a dated
fallback (assortment last updated 2026-02-24) shown, with a notice, only when the live read fails or no
database is configured, and only on Duke deployments (`NEXT_PUBLIC_FALLBACK_CATALOG`, default `duke`;
set `none` for any other org).

### Seeding / migrating the catalog

`scripts/migrate-catalog.mjs` loads the static catalog into Supabase (idempotent upserts, computes `category`/`label`).

```bash
node scripts/migrate-catalog.mjs --dry-run   # validate derivation, no DB writes
node scripts/migrate-catalog.mjs             # upsert into Supabase (uses SERVICE_ROLE_KEY)
```

⚠️ **Do not re-run the seed after editing inventory in the DB** — its upserts overwrite edits and do not delete removed rows. It is a one-time initial load.

---

## Analytics & the Demand Report

Student actions are tracked client-side via `lib/analytics.js` (`track.*`) → `POST /api/track` → `analytics_events`. Tracking **never throws**: a failed event can't break the app. (Corollary: if the table is missing, tracking fails silently, so verify the table exists.)

Reports ("Sold out", "Found it") and product requests are different: they go through `POST /api/submit`, and the student only sees "Request recorded" (or the report's time and Undo) once the row is stored. The stored row is the receipt; it also writes one `analytics_events` row. `/api/track` refuses those two event types, so they can't be counted without a receipt.

The Demand Report (`lib/demandReport.js`) reads `analytics_events` + the catalog and computes:
- Top searched products, unmet ("searched but not found") demand, and a transparent **estimated lost revenue** figure.
- Building-level demand, by-hour demand, and rule-based stocking recommendations.

Tunable assumptions (avg vend price, conversion rate) live in `REPORT_DEFAULTS` in `lib/demandReport.js`.

Full event catalog: **[docs/analytics-events.md](docs/analytics-events.md)**.

QR codes and placements: each printed code gets its own file and manifest entry via `node scripts/make-qr.mjs <id> <path>`; see **[docs/distribution.md](docs/distribution.md)**.

Where adding a product would reach more buildings, and what to check before suggesting a site: `/operator/placement` (definitions in [docs/analytics-events.md](docs/analytics-events.md#placement-geographic-coverage-spec-15-g01g02)).

Switches, schema order, shadow-compare and restore: **[docs/rollout.md](docs/rollout.md)**. When something breaks: **[docs/incidents.md](docs/incidents.md)**, with the signals on `/operator/health`.

---

## Local development

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm test           # run the Vitest suite once
npm run test:watch # watch mode
npm run lint       # ESLint 9 (next/core-web-vitals)
npm run test:db    # migrations + RLS on a throwaway local Postgres (needs a Postgres server install)
```

### Environment variables (`.env.local`)

```
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>      # client + public reads
SUPABASE_SERVICE_ROLE_KEY=<service role key>  # server-only (API routes, seed script)
MUNCHR_ORG_ID=<org id>                        # optional until tenant cutover; scopes the public catalog + analytics
NEXT_PUBLIC_FALLBACK_CATALOG=duke             # 'duke' (default) or 'none': whether the bundled Duke survey may be shown
NEXT_PUBLIC_FILTERS=                          # '1' shows the hours / entry / payment filters; leave unset until field checks cover them
NEXT_PUBLIC_PHOTO_ASSIST=                     # 'fixture' shows the F02 photo assist on the field check with its test detector only; leave unset
# Rollout switches (docs/rollout.md): unset = on, '0' = off
MUNCHR_CROWD_WRITES=                          # '0' pauses reports, undos and requests
MUNCHR_EVIDENCE_LABELS=                       # '0' serves no public stock evidence
NEXT_PUBLIC_ANALYTICS_V2=                     # '0' sends events in the original shape
NEXT_PUBLIC_IMPORTS=                          # '0' pauses CSV and Nayax imports
NEXT_PUBLIC_RECOMMENDATIONS=                  # '0' hides the rule-based suggestions
MUNCHR_HELD_SOURCES=                          # e.g. 'import': leave a misbehaving stock feed out of public labels (rows kept)
```

**Hours in the field check** are typed as campus (America/New_York) time, segments separated by `;`:
`Mon-Fri 07:00-23:00; Sat 10:00-18:00; Sun closed; 2026-12-24 closed`, or `24/7`. Days not listed count as
closed, a range may run past midnight (`Sat 22:00-02:00`), and a dated line overrides that day. The form
refuses anything it can't read; leaving it blank keeps whatever was recorded before.

To run the app without touching any hosted project, point it at an unreachable URL (the student app
falls back to the dated survey and tracking calls fail harmlessly):
`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:59999 NEXT_PUBLIC_SUPABASE_ANON_KEY=x SUPABASE_SERVICE_ROLE_KEY=x npm run dev`

> ⚠️ Never expose `SUPABASE_SERVICE_ROLE_KEY` to the browser. It is used only in API routes and the seed script.

---

## Testing

- `npm test`: Vitest, node environment, no database or browser. Covers the shared matcher
  (`lib/matcher.test.js`), search/report parity over every product, building and legacy alias
  (`tests/search-report-parity.test.js`), campus and the student view (`lib/campus.test.js`,
  `tests/student-view.test.js`), catalog fallback (`lib/catalogClient.test.js`, `tests/api-machines.test.js`),
  report math, analytics payloads and org resolution. The R0 `it.fails` reproductions of the spec's defects
  (B01–B14) have all been promoted to real tests beside the code they fixed.
- `npm run test:db`: applies the migrations to a throwaway Postgres and runs the SQL assertions in
  `tests/db/` as anon, a signed-in non-member, and operators in two orgs: once as an upgrade of an
  older project (old auto-grant defaults, legacy data) and once as a clean install under today's
  Supabase defaults. It only ever uses its own Unix socket; it cannot reach a hosted database.
- Full local stack (optional, for browser checks of the operator console): in a scratch folder run
  `supabase init`, copy `supabase/migrations/` in, `supabase start`, then start the app with that
  stack's URL and keys in the shell (shell variables win over `.env.local`). Seed it with
  `NEXT_PUBLIC_SUPABASE_URL=<local url> SUPABASE_SERVICE_ROLE_KEY=<local key> node scripts/migrate-catalog.mjs`;
  the script prints its target host before writing. `supabase stop --no-backup` when done.

Progress against the build spec, with evidence per work ID, is in [docs/munchr-progress.md](docs/munchr-progress.md).

---

## Security

Munchr collects **no student PII** (anonymous session IDs only), enforces database access with
Supabase **row-level security**, validates all untrusted input, and ships hardened HTTP security
headers (CSP, HSTS, X-Frame-Options, etc.). The full posture, threat model, and abuse-case test
results are documented in `SECURITY.md` and the `security/` audit folder, which are kept **internal**
(git-ignored) and available to partners on request. Re-verify with `npm test` and `npm audit`.

## Key conventions

- **Don't run `npm run build` while `npm run dev` is running** — both write to `.next` and corrupt it. Stop dev first.
- The catalog read path falls back to the static file, so the student app keeps working even if Supabase is unreachable.
- Decisions of record live in [docs/adr/](docs/adr/).
