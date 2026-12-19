# Rollout (Q02)

How to turn each new piece on or off without a deploy of new code, in what order schema changes land, and
how to check a change before readers depend on it.

## Switches

Each one is an environment variable. Unset means on. Set it to `0` and redeploy (or restart) to switch the
piece off. Nothing is deleted either way, so switching back on is the same step in reverse.

| Variable | Where it acts | Off means |
|---|---|---|
| `MUNCHR_CROWD_WRITES` | server, `/api/submit` | Reports, undos and requests answer 503 `paused` and store nothing. Students see "Reports are paused for now, so this isn't saved. Try again later." |
| `MUNCHR_EVIDENCE_LABELS` | server, `/api/machines` | No public stock evidence is served, so every item reads "current stock unknown" (or "previously seen" from the assortment). The evidence stays in the database. |
| `NEXT_PUBLIC_ANALYTICS_V2` | browser, `lib/analytics.js` | Events go out in the original shape (no event id, search id, bands, origin, gap or shown state). `is_test` is still sent so test traffic stays out of reports. Reports read these as legacy events. |
| `NEXT_PUBLIC_IMPORTS` | browser, `importBatch`; server, `/api/cron/connectors` | CSV and Nayax imports stop before writing anything and say "Imports are paused". Scheduled connectors don't run. |
| `NEXT_PUBLIC_RECOMMENDATIONS` | browser, `computeDemandReport` | The rule-based suggestions are hidden on the dashboard, printable report and demo, which say they're switched off. The numbers stay. |
| `MUNCHR_HELD_SOURCES` | server, `/api/machines` | Not on/off: a comma list of stock sources (`student`, `operator`, `import`, `field_audit`) to leave out of public labels while one is misbehaving. Their rows stay; labels fall back to the other sources on the next read. |

`NEXT_PUBLIC_*` values are baked in at build time, so changing one needs a rebuild, not just a restart. They're
rollout controls, not access controls: anyone can still call the database within what RLS allows. Only the two
`MUNCHR_*` switches are enforced on the server.

## Order for schema changes

1. Add the column or table with a forward migration. Never edit or renumber an applied one.
2. Backfill if old rows need a value. Leave unknowns as null rather than guessing.
3. Make writers send the new field. `/api/track` drops newer columns group by group when a database predates
   them, so the app keeps working while a migration is pending.
4. Only then switch readers (reports, labels) to the new field, and keep them reading old rows as legacy.

A changed check (like `20261218000100`, which widens `distance_band` to feet bands) goes first too. Until it's
applied, `/api/track` stores the event without the band rather than losing it.

`20261219000100_report_snapshots` adds a table and two functions and changes nothing existing. Until it's
applied, the Monthly publication page says it couldn't load snapshots and saves nothing; every other page works.

`20261220000100_import_ledger` changes existing rules, so its window needs care:

- It replaces inventory's unique (machine, product) with (machine, product, slot). The current inventory editor
  works on both. The editor on `master` names the old key, so "Add product" errors (and writes nothing) until
  this branch's code is live. Deploy the code right after the migration.
- It stops signed-in users writing `sales` and `imports` directly. Don't run an import between applying it and
  deploying the code: the old page would create machines and then fail. Set `NEXT_PUBLIC_IMPORTS=0` on the new
  code if imports should stay off a little longer.
- `nulls not distinct` needs Postgres 15 or newer (hosted Supabase projects are 15+; check before applying).

`20261221000100_connector_runs` moves the import into `import_batch_for()` and keeps `import_batch()` working the
same way for operators, so either order with the code is safe. Until it's applied, the integrations page just
doesn't list scheduled runs.

`20261222000100_action_decisions` and `20261223000100_trials` add tables and functions and change nothing existing;
apply them in that order (trials reference decisions), before the code. Until they're applied, Suggestions and
Trials show a load error and save nothing, and the Monthly publication won't save a draft without the month's
trials; every other page works.

`20261224000100_popular_products` adds `popular_products()` and lets `intent_source` hold `popular`. Either order
with the code is safe: until it's applied, the API returns no popular ids, so the start screen shows no list and no
search can carry the new tag. The check constraint is re-added, which scans `analytics_events` once.

`20261225000100_analytics_start` makes `popular_products()` count only from 2027-01-06 (midnight, Duke time), the
same start the dashboard and report use (`ANALYTICS_START` in `lib/demandReport.js`), and keeps a stock report
from a test session `withdrawn` so it never moves a public label or lands in the review queue. Either order with the
code is safe. Older events stay in the table and are simply not counted.

## First go-live

Checked 2026-12-19 (read-only, through the public API): the hosted project has the tables from the first four
migrations and none after, so it's at `20260615000000`. That's 20 migrations behind this branch, from
`20260618000000_org_isolation` (which puts every existing row in the Duke org) to `20261224000100`. `npm run test:db`
replays exactly that upgrade over rows in the hosted shape and checks they're all kept and scoped to Duke.

Done on 2026-12-19: the 20 migrations went in as one transaction (dry run with rollback first), the history table
was created with all 24 versions, and PR #1 was merged minutes later. The hosted project had a Supabase
`ensure_rls` event trigger that turns on RLS for new public tables; every table here already has RLS, so it changed
nothing. The steps, for a project in the same state:

Schema first, then code, with nobody running an import in between. From the repo root:

```
supabase login
supabase link --project-ref lbtddmlaekgmqlpwhoyo        # asks for the database password
supabase db dump --linked -f ~/munchr-backup-schema.sql
supabase db dump --linked --data-only --use-copy -f ~/munchr-backup-data.sql
supabase migration list --linked
# If Remote is blank for the first four (the tables were made by hand), record them as applied:
supabase migration repair --linked --status applied 20260609000109 20260614000000 20260614120000 20260615000000
supabase db push --linked --dry-run                     # should list the 20 migrations, nothing else
supabase db push --linked
```

Then merge to `master`; Vercel deploys it. No new environment variables are needed: every switch above is on
when unset, and `MUNCHR_ORG_ID` stays unset while Duke is the only org. The backups stay outside the repo.

## Scheduled connectors (D05)

Nothing is scheduled yet, on purpose: a feed runs on a schedule only once it's verified with the operator
(scope, IDs, freshness, slot meanings, cadence, terms; see spec §14). To turn one on:

1. Add it to `MUNCHR_CONNECTORS` (a JSON array; the fields are at the top of `lib/integrations/schedule.js`) with
   `"verified": true`, its org id, mode, mapping and the source's permitted `cadenceMinutes` (15 at least).
2. Put its token or key in a `MUNCHR_SECRET_*` variable and name that variable in `secretEnv`. No other variable
   can be named, so a config can't send a server secret to a feed URL. Feed URLs must be https.
3. Set `CRON_SECRET`, then add a cron at the host that calls `GET /api/cron/connectors` (Vercel sends
   `Authorization: Bearer $CRON_SECRET` itself). Every 15 minutes is enough: the route runs only what's due.

A config line with a problem is skipped and logged as `connector config:`. Alerts are logged as
`connector alert:` (point the host's log alert at it) and listed on the integrations page.

The migration list and what each adds is in the README. `npm run test:db` checks both an upgrade from the
legacy schema and a clean install.

## Shadow-compare before switching a reader

`scripts/shadow-compare.mjs` reads one database and prints, side by side:

- the report numbers (searches, sessions, no-result rate, engagement rate, confirmed finds) from the events as
  stored and from the same events cut to the original shape, which is what `NEXT_PUBLIC_ANALYTICS_V2=0` sends;
- how many assortment items would change label when `MUNCHR_EVIDENCE_LABELS` goes from off to on, as
  "from → to" counts.

```
NEXT_PUBLIC_SUPABASE_URL=… NEXT_PUBLIC_SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… \
  node scripts/shadow-compare.mjs --days 30
```

It only reads. It refuses any URL that isn't `127.0.0.1` or `localhost` unless `--remote` is passed, and running it
against the hosted project needs the owner's go-ahead first. Read a big gap as a question to answer before
switching, not as a bug in either side: the legacy reader counts every refinement of a search as another search
and can't link a find to its search.

## Restore

First check, in the Supabase dashboard (Database → Backups), whether the hosted project has backups and how far
back they go. That depends on the plan, and it's the fastest way back. The steps below are the logical backup and
restore that was rehearsed on a disposable local stack, for when a dashboard restore isn't available or a copy is
needed elsewhere. Running any of them against the hosted project needs the owner's go-ahead.

```
# 1. Fingerprint and back up the source (both only read it)
psql "$SOURCE_DB" -X -A -t -F ' ' -f scripts/db-fingerprint.sql > before.txt
supabase db dump --db-url "$SOURCE_DB" --data-only --use-copy -f data.sql

# 2. Leave out Supabase's storage and function-hook data, which the postgres role may not write.
#    Only when they're empty (Munchr stores no files): this prints each table and its row count.
awk '/^COPY "(storage|supabase_functions)"\./{t=$2; n=0; b=1; next} b && /^\\\.$/{print t, n; b=0; next} b{n++}' data.sql
awk '/^COPY "(storage|supabase_functions)"\./{s=1} !s{print} s && /^\\\.$/{s=0}' data.sql \
  | grep -v '"supabase_functions"."hooks_id_seq"' > data-app.sql

# 3. Target: a new, empty project with this repo's migrations applied (supabase db push; locally, db reset).

# 4. Load the rows in one transaction with triggers off, replacing the few rows migrations seed.
#    This empties every public table first: only ever point it at the new target, never a live database.
psql "$TARGET_DB" -X -v ON_ERROR_STOP=1 --single-transaction \
  -c "set session_replication_role = replica" \
  -c "do \$\$ begin execute (select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ' cascade' from pg_tables where schemaname = 'public'); end \$\$" \
  -f data-app.sql

# 5. Prove it: same rows and same content in every app table, and the same migration history.
psql "$TARGET_DB" -X -A -t -F ' ' -f scripts/db-fingerprint.sql > after.txt && diff before.txt after.txt
```

Then sign in as an operator, check the dashboard numbers match, and make one search and one report.

**Rehearsed 2026-12-14** on the disposable local stack (Postgres 17.6, Supabase CLI 2.109.1). Backed up 43
tables, cut 10 empty storage and hook tables, reset the database from the 17 migrations and restored. All 13
fingerprinted tables (12 in `public` plus the operator's `auth.users` and `auth.identities` rows) came back with
identical row counts and content hashes. The migration history matched the repo, and each sequence matched its
table's highest id. A new search and a "Found it" report saved (with a receipt), a fresh operator sign-in worked,
and the dashboard showed the same numbers as before (19 searches, 26 sessions, 16% no-result rate). The first
attempt rolled back whole because the postgres role can't write `storage.buckets_vectors`, which is why step 2
exists.

## Never

- Point a test or the demo at production.
- Replace a live database with the demo or the bundled Duke catalog. The demo reads only
  `lib/demo/sampleDemandData.js`, and `NEXT_PUBLIC_FALLBACK_CATALOG=none` keeps the bundled survey off a
  non-Duke deployment.
