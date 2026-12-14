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
| `NEXT_PUBLIC_IMPORTS` | browser, `commitCatalog` | CSV and Nayax imports stop before writing anything and say "Imports are paused". |
| `NEXT_PUBLIC_RECOMMENDATIONS` | browser, `computeDemandReport` | The rule-based suggestions are hidden on the dashboard, printable report and demo, which say they're switched off. The numbers stay. |

`NEXT_PUBLIC_*` values are baked in at build time, so changing one needs a rebuild, not just a restart. They're
rollout controls, not access controls: anyone can still call the database within what RLS allows. Only the two
`MUNCHR_*` switches are enforced on the server.

## Order for schema changes

1. Add the column or table with a forward migration. Never edit or renumber an applied one.
2. Backfill if old rows need a value. Leave unknowns as null rather than guessing.
3. Make writers send the new field. `/api/track` drops newer columns group by group when a database predates
   them, so the app keeps working while a migration is pending.
4. Only then switch readers (reports, labels) to the new field, and keep them reading old rows as legacy.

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

## Never

- Point a test or the demo at production.
- Replace a live database with the demo or the bundled Duke catalog. The demo reads only
  `lib/demo/sampleDemandData.js`, and `NEXT_PUBLIC_FALLBACK_CATALOG=none` keeps the bundled survey off a
  non-Duke deployment.
