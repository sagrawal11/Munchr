# Munchr build progress

Tracks every work ID in [docs/build/Munchr-Build.md](build/Munchr-Build.md) (the spec) against the code. A row
is **done** only when real code plus a passing test proves it, never because of a mock screen, an untested
migration or a plan. Mocked integrations can be "done (local)" while their production connection stays pending.

**Status key:** `todo` · `reproduced` (failing test or file:line evidence, not fixed) · `in progress` ·
`done (local)` (code + tests pass locally) · `blocked` (needs a human, credential or decision) · `n/a`

## Resume here

| | |
|---|---|
| Branch | `build/images-analytics-start` (off `master` @ `16a6c74`) |
| Current release | Live on munchr.app since 2026-12-19: R0 to R7 and the Sunflower redesign (PR #1, merge `e8c1b79`), with the hosted database migrated through `20261224000100`; this branch adds `20261225000100` |
| Last verified | 2026-12-19 (Sunflower screen 1): `npm test` 794 passed · `npm run lint` 0 errors / 4 pre-existing warnings · `npm run build` exit 0, no hosted-project references · browser walk at 320/390/768/1280 (below) |
| Next exact task | Engineering waits on the human work below. First: rotate the database password, then (with authorization) apply `20261213000000` through `20261224000100` to the hosted project, schema before code (`docs/rollout.md`), then deploy. After that, the F02 field test and the first real trial |
| Resume commands | `git switch build/r0-r1-baseline && npm ci && npm test && npm run test:db && npm run lint && npm run build` |

When resuming: read the spec, read this file, `git log --oneline master..HEAD` and `git diff`, then start at the
earliest unfinished dependency below.

## Release handoffs

### Pictures, analytics start and a simpler operator dashboard (2026-12-19)

- Analytics count from 2027-01-06, midnight Duke time: dashboard, report and `popular_products()` (migration
  `20261225000100_analytics_start`). Before that the dashboard says "Counting starts January 6". Older rows stay.
- Test mode sticks: `?test=1` once per browser keeps it on (localStorage `munchr_test`) until `?test=0`. Test
  stock reports are stored `withdrawn`, so they never change a public label or reach the review queue.
- Every product (163) and every building with a machine (51) has a photo; anything new without one gets a Sunflower
  placeholder instead of a broken image. Building photos were supplied by the owner. Rubenstein Hall is filed under
  Sanford School of Public Policy (machine 44); `lib/coverage.test.js` keeps the §15 worked example on the spec's
  52-building snapshot.
- Operator nav: five sections (Overview, Reports, Decisions, Machines, Data) with tabs inside a section. The dashboard
  shows the four numbers, Unmet demand, Top searches and Direct requests; the other nine views sit under "More
  insights", one at a time. Approved from a mockup (`screen4.html`).
- Verified: `npm test` 798 passed (one fewer per-building case after the merge), lint clean, every operator page at
  1280 and 390 with axe clean and no overflow.

### Sunflower redesign, screen 3: the operator pages and /demo (2026-12-19)

Approved from a mockup (`screen3.html`, real pages and local data with the proposed styles laid over them). The blue
band is gone: operator pages and `/demo` get a slim charcoal bar (white wordmark, an "Operators" or "Sample dashboard"
tag, and Sign out on every signed-in page, where before only the dashboard had it); other pages keep the cream bar
(`src/components/Hero.js`, styles in `src/styles/pages.css`). Every page now uses DM Sans and the Sunflower tokens:
the operator stylesheets' hard-coded navy and blues were mapped to tokens, Quicksand, `Footer.css`, the `.container`
and hero rules and `public/munchrlogo.png` are deleted, and the footer is the Sunflower one everywhere.

**Views:** white cards on a soft background with thin rules; charcoal bars, unmet demand yellow with an outline; the
selected period yellow. The nav keeps its groups and links in a white bar with the current page underlined in yellow;
on phones it's one row that scrolls sideways and opens on the current page (`OperatorNav.js`). Tables of a label then
figures right-align the figures in tabular numerals (`.num-cols`, `.num-cols-3`). `.report-print` is the yellow main
action and `.secondary` marks Print and CSV where the view's main task is something else. Sign-in and the five operator
policy pages use the shared form and text-page layouts; sign-in now has a visible focus ring (the fields had
`outline: none`) and its error under the fields.

**Copy:** sentence case on the dashboard, `/demo` and shared cards, em-dashes in their sentences replaced (missing-value
dashes in table cells stay). "How far people go" no longer refers to the removed building picker. The Trust page was
softened to what the code backs: no "no personal information" or "can never see", no multi-factor authentication
(sign-in is password-only; MFA moved to the roadmap, and the DPA's "managed authentication with MFA" line was fixed
too), no "17-category audit, all pass", no 72-hour promise.

Correction to the screen 3 proposal: the operator tables were already in sideways-scrolling boxes, so no data was
hidden on phones; nothing showed that they scroll.

### Sunflower redesign, screen 2: About, Privacy, Terms, the request page and the app icon (2026-12-19)

Approved from a mockup (`screen2.html`, real pages with the proposed styles laid over them). The blue band becomes the
finder's cream header on `/about`, `/privacy`, `/terms` and `/request` (`STUDENT_PAGES` in `src/components/Hero.js`,
styles in `src/styles/pages.css`): the wordmark and a "Find snacks" button. Text pages are plain `.mn-doc` markup;
the request page starts at the top, has a visible label, one yellow action, the error under the field, and the
check only after a receipt. The app icon is the kit's bitten M (`public/brand/bitten-m-*.png`, a rebuilt
`favicon.ico`, the manifest in cream); the old `favicon.png` was a stock mountains picture. Sunflower's tokens and
DM Sans now load once from `app/layout.js`; Quicksand loads only with the blue band (operator pages and `/demo`), so
student pages make no Google Fonts request.

**Copy:** About is rewritten in Sarthak's voice from the facts the old version had (Wilkinson, Science Drive, French
Family Sciences); Privacy and Terms are short and general by his choice, but every line is true: no "no way to
identify you", no "we remove names" (only emails, phone numbers and links are stripped), no "rolling" retention
(nothing deletes old events), and hosting, maps and directions services are named. Terms says Munchr is independent
of Duke and the machine companies.

**Walk:** the four pages at 390 and 1280 px, the request page's empty, failed (mocked 503, text kept), recorded
(mocked receipt), conflicting-link and unknown-code states, the operator login still blue with Quicksand, the finder
footer unchanged. axe clean on all four; no em-dashes on them.

### Sunflower redesign, screen 1: the mobile finder (2026-12-19)

Kit: `Munchr-Redesign-Kit.zip` + style guide (kept outside the repo; only `src/styles/sunflower.css`, its DM Sans
faces and OFL licence, and `public/brand/` came in). Process: one screen at a time, proposal first, Sarthak approves,
then build. Styles for this screen are scoped to `.mn-finder` in `src/styles/finder.css`; other pages keep the blue
hero until their pass (`src/components/Hero.js` skips `/`).

**Approved decisions:** map first under a cream header with an in-flow white sheet (no drag); kit pins, smaller when
zoomed out, the selected one yellow and labelled; a pin or a result's building opens the machine (no popup);
Directions is the one yellow action and stays on screen; "Did you find it?" only in the machine view (and after
directions); one Save for a one-machine building; unknown stock said once under a machine's products; the search
keeps its query and the clear button replaces Reset; the native campus picker; inline location errors.

**Location (B07/H03):** "Where are you?" is gone, and so is a building picker (Sarthak: it cluttered the start
screen). "Use my location" is the only location control, and only when tapped. A shared location sends its nearest machine building as `origin_building` (`nearestBuilding` in
`lib/search.js`: accuracy ≤ 100 m, within ~160 m; never coordinates). Sarthak decided there is no in-app notice and
no opt-out; the privacy page keeps one plain sentence. This departs from spec P01's "separate clear disclosure and
choice" by his decision. Without location, `origin_building` is null, so local-gap counts only cover students who
share location.

**Walk (dev, then the production build, local stack, `MUNCHR_ORG_ID=1` so only Duke's 64 machines show):** start,
Celsius results (22), a result's building → Bryan Center with the yellow pin, View all 63, Perkins (one machine,
building Save), Randolph ("Which machine in Randolph Residence Hall?"), Red Bull (no match; map shows Bryan Center
and Keohane Quad), East campus + Perkins (campus question, Yes switches to West), saved items, a restock watch, the
back-from-directions prompt, refused location (inline message, `location_permission_denied` still sent), GPS at
Perkins (search sent `origin_building: Perkins Library`, no coordinates in any payload). No horizontal scroll at
320/390/768/1280; axe clean except `target-size` on overlapping map pins at campus zoom (known; the list is the
alternative). No console errors.

**Changes after the first review (2026-12-19):** every map pin is yellow (the selected one is bigger and labelled);
the building picker is gone; the start screen shows "Popular right now" from `popular_products()` (migration
`20261224000100`: totals only, 3+ sessions in 14 days, never tests or taps on the list), each with where it is, or
the nearest machine when location is shared. Tapping one is a normal search tagged `intent_source = popular`. Until
the hosted database has the migration, or before enough people have searched, the list simply doesn't show.

**Not done in this pass:** favicons and app icons (`public/manifest.json` still names the blue theme), the other
screens, and a real-phone check.

### R7 handoff (2026-12-19)

**What works now (local only, nothing deployed):** students can save a product, building or machine on their own
device (localStorage, never sent), reopen or remove each one, and clear them all. Share links are stable
(`/?product=`, `/?machine=`, `/?building=`), carry one id and nothing else, follow a rename and say so, and say
plainly when the item is no longer listed. A product that reads sold out at a machine can be watched; the app shows
"Back in stock" once, in the app, when an operator, import or field check, or two separate student reports, say so
after the absence. There are no notifications. The field check can undo its last save, and has an optional photo
assist behind `NEXT_PUBLIC_PHOTO_ASSIST=fixture`, which only a test detector drives. Staying on the web is recorded
in `docs/adr/0002-stay-on-the-web.md` (F05).

**End-to-end walk (dev, then the production build, against the local stack with disposable seeds):**
- Saved Celsius, a building and machine 4, shared Celsius (`/?product=celsius` on the clipboard), then opened, removed
  and cleared them (cancelling the confirm kept the list). localStorage held only `munchr_favorites` and
  `munchr_watches`; nothing about saving reached analytics. Old links followed renames (`purple-doritos`,
  `west-dining-hall`); `/?machine=999` and a retired product said they're no longer listed. Extra parameters on an
  arriving link were dropped from the address.
- With an operator count of 0 for Butterfinger at Wilkinson, only that item offered "Watch for a restock". After a
  seeded operator refill, the home page said "Back in stock: Butterfinger at Wilkinson Vending Machine (operator
  confirmed 2 minutes ago)". It stayed until dismissed, then didn't come back on reload.
- Photo assist (dev, switch on): a JPEG carrying EXIF with GPS text came back re-encoded at 1600px with neither, as a
  blob on the page. The review showed listed beside suggested, one glare-flagged item, one unreadable wrapper and an
  empty slot with no product guessed. Accepting both suggestions marked them Seen; the saved sightings carry
  `detail = 'photo_assist'`; the review metrics and the undo reached the audit log; undo set both to `withdrawn` and
  left an earlier check alone. With the switch unset (production build) the panel doesn't render, and save and undo
  work the same.
- All 13 operator pages and the field-check review were axe clean with no overflow at 320 or 390. No console or page
  errors apart from the Google Fonts stylesheet the policy has always blocked.

**Found and fixed along the way:**
- 22 of 52 buildings pointed at photos that were never in the repo, so their cards showed a broken image (a defect
  from before this work). They now show a plain placeholder, with a test that every building's image exists or is
  none.
- The content security policy blocked the photo preview's blob URL. Images may now come from `blob:`; fetching blobs
  stays blocked (`tests/csp.test.js`).
- A note on machine cards was under AA contrast.

**Kept limited on purpose:**
- Map markers fail axe target-size at phone widths. Every machine is also a full-size card in the results list,
  which WCAG 2.5.8 accepts as the equivalent control; bigger markers would hide neighbors on the map.
- Restock alerts only show when the student opens Munchr. Browser notifications need consent, revocation, quiet
  hours, endpoint protection and revised disclosures first.
- No detector service reads the photos. The fixture proves the review, the provenance and the metrics, not
  detection. Its confidence floor (0.8) is a starting value for the field test to check.

**Needs you before any of this is live:**
- R7 adds no migrations; the finder redesign adds `20261224000100` (popular products). The hosted project still needs `20261213000000` through `20261224000100`, schema before
  code (`docs/rollout.md`), and the database password rotated first.
- Before photo assist leaves the fixture: choose and authorize a detector service, agree storage and deletion of the
  photos, and disclose the processing to operators and reviewers. Then run the field test below.
- Carried from R6: the first real trial, the pilot feed (D04), the exam periods, hosted backups, uptime and 5xx
  alerts, and gating Sources, Health, Placement, Suggestions and Trials to a founder role.

### R6 handoff (2026-12-19)

**What works now (local only, nothing deployed):** `/operator/suggestions` lists what to do building by building.
Fixes come first (a misspelled search, a product students found sold out that nobody has checked), then refills
when a verified stockout met searches, then slot changes, and only those are scored. Each one names its product,
building, window and reason, with the evidence for and against it, access, the nearest alternative, freshness,
uncertainty and what it might sell. The score shows which factors it used and the share of the weights they cover,
a count-only rank sits beside it, and anything under 5 sessions across 3 days waits under "Collect more evidence".
An operator accepts, rejects or defers each one with a reason that's kept as written. An accepted one becomes a
trial at `/operator/trials`: planned before the change, measured against its baseline and a comparison machine,
decided once it has started, and printed as a one-page case study that stays marked unreviewed until the partner's
review is recorded. The monthly publication lists the month's trial decisions.

**End-to-end walk (dev, then the production build, against the local stack with disposable `r6-seed` data):**
- Suggestions for Duke: the "celcius" spelling fix and a Doritos stock check at Perkins first, then Monster closer at
  Wilkinson (score 79, #1 by count) and Liquid Death at Edens Quad (54, #2), scored on 70% of the weights (no
  distance, trend or sales evidence), then the thin ones to collect. Decisions were recorded and read back with a
  newline collapsed; an empty reason was blocked.
- "Plan a trial" from the accepted Monster decision opened the plan form with its product and machine. A start in
  the past was refused by the database; tomorrow's start saved as a planned trial that says nothing is measured yet.
  A deferred decision can't become a trial.
- A backdated trial with daily sales reproduced the spec's worked example: $60 → $67 at Wilkinson against $54 → $57
  at Perkins, adjusted +$4.00 a day, no missing data. Its outcome (Expand, with the operating cost) and the partner
  review were recorded once each; the review stayed disabled until ticked. Printing hides the nav, list and buttons.
- November's publication draft listed a trial decided that month (Celsius at Wilkinson: Reverse) without its reason
  or who made it.
- The fictional org saw no Duke trials or decisions, and an account with no org was refused with nothing loaded.
- All 13 operator pages were axe clean with no overflow at 320 or 390. A student Celsius search returned 23.

**Found and fixed along the way:**
- Reading a trial's sales only up to its end made the last day look uncovered (coverage runs from an import's first
  sale to its last), which inflated revenue per day to $72.15. Evidence is now read a week either side.
- Following "Plan a trial" showed no form: the page read the URL before Next updated it on a client navigation. It
  now uses `useSearchParams`.
- Thin candidates were scored and moved the others' scale; "searchs" and "0 sessions … searched" wording; two
  notes under AA contrast.

**Kept limited on purpose:**
- The weights and the review threshold are starting values to check against trial outcomes, not fitted ones.
- Revenue scenarios are possible gross sales before displacement, and hidden without a price.
- One comparison machine stands in for everything else that changed; the case study says so and claims no cause or
  profit.
- Revenue is claimed only when a sales feed covered every day of both periods at both machines. With no feed yet,
  real trials will run on the local gap and find rates.

**Needs you before any of this is live:**
- Apply the migrations from `20261213000000` through `20261223000100` to the hosted project, schema before code. The
  new ones in R6 are `20261222000100` (decisions) and `20261223000100` (trials), in that order (`docs/rollout.md`).
- Choose a partner machine and a comparison machine for a first real trial, and agree with the partner how their
  name and numbers may appear before any case study leaves the team.
- Carried from R5: the pilot feed (D04), rotating the database password, the exam periods, hosted backups, uptime
  and 5xx alerts, and gating Sources, Health, Placement, Suggestions and Trials to a founder role.

### R5 handoff (2026-12-18)

**What works now (local only, nothing deployed):** an operator imports one kind of data at a time (a planogram,
a stock count, sales or service records) from a CSV or a Nayax pull. Columns like "Qty" or "Units" are never
guessed, a machine matched only by name is offered and never assumed, and "Check the import" is the database's own
dry run. The import then writes all of it or none of it. The same file twice is refused; an overlapping export adds
only new sales and holds any that changed. Machines get their ids from the database, a pin at 0,0 is refused, and a
product keeps every slot it's in. A verified feed can run on a schedule, one run at a time, with bounded retries and
alerts the operator sees on the Integrations page; nothing is scheduled yet because no feed is verified.
`/operator/supply` shows, per machine and product, how long it was in stock, sold out or unknown, the searches made
at that building and how many came while it was out, and what sold. A feed that stops shows as unknown, and a
period without sales data says so, never zero.

**End-to-end walk on the production build, against the local stack:**
- The cron route refused a missing or wrong secret (401). A due feed imported its counts and held a machine it
  couldn't match by ID as an alert; called again, it wasn't due. On dev it was also run on an unchanged file
  (unchanged), a stale one (imported, late-update alert) and a missing one (failed, missing-file alert).
- A planogram file added two slots to a matched machine; the same file again was refused with its first import time.
- Supply and sales for the fictional org: Celsius in stock 159 h of 159 h known, 4 searches, none while out, 1
  refill, 4 units for $10.00; Doritos 1 stockout and its one search counted while out. Duke's operator saw only
  Duke's rows, and an account with no org was refused with nothing loaded.
- Every operator page, Supply and sales included, was axe clean with no overflow at 320 or 390, and the nav marked
  the current page. A student Celsius search still returned 22.

**Found and fixed along the way:**
- A longitude's minus sign was stripped by the CSV number cleaner, which would have pinned western machines in the
  wrong hemisphere (`normCoord`).
- After an import the page kept its old machine list, so it couldn't offer the machine it had just created.
- "Add product" named a unique key the slot migration replaces, so it would have failed on one side of the deploy.
  It now finds or adds the slot-less listing.
- The supply page first cut evidence at the window's end, which hid every file imported within the hour.
- Two note colours were below AA contrast.

**Kept limited on purpose:**
- No feed is scheduled and no host cron exists until a feed is verified (D04).
- A sales row that changed since it was imported is held, not applied; there's no correction review yet.
- Sales without a transaction ID count as units but not revenue.
- Sales coverage is each import's first to last sale, so quiet ends of an export count as not covered.
- Restocking compared with peak demand, and depletion forecasts, wait for real refill histories.
- Nayax's transaction ID field name is unverified against a live account.

**Needs you before any of this is live:**
- Apply the migrations from `20261213000000` through `20261221000100` to the hosted project, schema before code. The
  new ones in R5 are `20261220000100` (import ledger; Postgres 15+; deploy the code right after it, see
  `docs/rollout.md`) and `20261221000100` (connector runs).
- Ask Duke Vending for a pilot feed (D04). Once one is verified, set the connector config, its secret and
  `CRON_SECRET` at the host and add the cron.
- Rotate the database password, enter the exam periods, check the hosted backups, add uptime and 5xx alerts, and
  gate Sources, Health and Placement to a founder role (all carried from R4).

### R4 handoff (2026-12-18)

**What works now (local only, nothing deployed):** operators can ask where a product should go.
`/operator/placement` shows which buildings a product reaches within a chosen distance and ranks new sites by
buildings newly reached. It can also weigh them by product-seeking sessions or local requests, and it says what it
can't know (doors, hours, a free slot, the operator's agreement). After a search that finds nothing, a student sees
similar items nearest first, and the dashboard says what people did next within five minutes: corrected the
spelling, picked an alternative, asked for it, or gave up. "How Far People Go" counts searches by the distance to
the nearest usable machine, in feet. "Searched Together" lists pairs but won't call one a placement case without
5+ sessions on 3+ days. "What's Growing" compares a period with the one before only when both have enough
searches and no gap. Every operator page shares one nav, carries the period and building where it applies, and
says plainly when it's loading, denied, failed, partial, empty or stale. The demand report downloads as an
aggregate CSV with its scope. `/operator/publication` turns a finished month into an immutable draft that a named
person has to review before it can be downloaded.

**End-to-end walk on the production build, against the local stack:**
- A student at Wilkinson searched Red Bull, saw Celsius here, Monster at Kilgo and Rockstar, and picked Celsius.
  The stored events were one no-result search with its origin and id, three offers with feet bands, and the
  selection. A Celsius search returned 22, and the directions click stored its band.
- With tracking blocked, the same search still returned 22 results.
- The dashboard at 7 days carried `?days=7` and said why it couldn't compare periods (no earlier searches, a
  218-hour gap). The report's CSV read 41 searches, complete. Placement, Health, Sources, Inventory,
  Integrations, Student reports and Field check each loaded with their nav entry marked.
- An October draft showed Changes as not compared, with why. The CSV stayed locked until it was reviewed, then
  downloaded. A non-member was refused and nothing loaded.
- Axe was clean on every operator page and the demo, with no overflow at 320 or 390. The home page has the known
  Leaflet marker target-size. The only console errors were axe-core's own font fetch, one per check.

**Found and fixed along the way:**
- A feet band refused by an older database would have lost the whole event (`821875c`).
- The report and dashboard read events twice in development, and the dashboard re-read when the catalog
  arrived. A newer read now always wins over a slower older one (O01).
- Text on several new cards was below AA contrast (H04, O04).
- A scrolling table's hidden header text widened the page on phones (O04).

**Kept limited on purpose:**
- Exam periods are empty until someone enters them from the registrar's calendar, so What's Growing can't flag them.
- Trial decisions have nowhere to be recorded until X01; the publication says none are recorded.
- The CSV covers the printed report's sections, not every dashboard card.
- Placement doesn't know doors, hours, free slots or what an operator will agree to, and says so.
- Pairs are exploratory: lift from a few sessions means little, and the card says so.
- The main results keep the "best" sort when a student picks a building. The "nearest" sort is an option (U01),
  and alternatives always sort by distance.
- Sources, Health and Placement still open to any signed-in operator.

**Needs you before any of this is live:**
- Apply the migrations from `20261213000000` through `20261219000100` (listed under "Missing prerequisites" below) to the hosted project, schema
  before code. The new ones in R4 are `20261218000100` (feet bands) and `20261219000100` (snapshots).
- Rotate the database password.
- Enter the exam periods in `lib/hours.js`.
- Check the hosted backups. Add an uptime check and a 5xx alert at the host.
- Gate Sources, Health and Placement to a founder role before outside operators join.

### R3 launch evidence (2026-12-14)

**What works now (local only, nothing deployed):** every report surface (dashboard, printable report, demo)
counts by the spec's §11 definitions in Duke time, says its window and data cutoff, and reads past 1,000 rows.
A student can say which building they're in; their searches count as that building's demand rather than the
first result's, and the report says where those searches led. Each QR variation has its own file and manifest
entry, and `/operator/sources` shows what each landing source produced and where a building's demand came from.
The dashboard counts confirmed finds by week, splits search volume by kind, and measures the local gap (nothing
usable within 250 m, and why). It also checks what a result said against what people then found: self-reports
on the dashboard, field checks on `/operator/health`. Five switches turn rollout pieces off without new code, a
script shadow-compares old and new readers, and a restore has been rehearsed (`docs/rollout.md`).
`/operator/health` shows lost and duplicate events, stock feed age, delay and held share, conflicts and
unresolved searches. A misbehaving feed can be held out of labels with its rows kept, cards date their item list
by the last field check, and `docs/incidents.md` says what to do.

**End-to-end walk on the production build, against the local stack:**
- A flyer landing, "Where are you?" set to Wilkinson, a Celsius search, then directions and "Found it", which
  came back with a receipt. A machine 4 QR request was recorded.
- The dashboard, Sources, Health, the printable report and the demo all loaded. Axe was clean on every page
  except the known Leaflet marker target-size on the map, with no overflow at 320 or 390.
- With tracking blocked and reports failing, search, the map and directions kept working. With the catalog API
  down, the dated saved survey took over.
- With all five switches off, each did what it says. With the import feed held, its row left the labels and
  stayed stored.

**Found and fixed along the way:**
- `?test=1` visits lost their test flag when storage was blocked (`2bdce79`).
- Operator, demo and report text was below AA contrast (`a4725ea`, `b23131e`).
- The login fields had no accessible names (`0d010bf`).
- The empty-state text claimed "not enough signal" when recommendations were switched off.
- The restore first rolled back on Supabase's storage tables; the procedure now leaves them out when empty.
- Not a defect: a console CSP error about Google Fonts came from axe-core's own stylesheet fetch during
  checks. The app's font loads fine.

**Kept limited on purpose:**
- The browser-side switches are rollout controls, not access controls.
- Sources and Health open to any signed-in operator; gate them to a founder role before outside operators join.
- Health reads the newest 1,000 stock rows in its period.
- The field-check rebuild doesn't know which feeds were held at the time.
- The `HEALTH_LIMITS` thresholds are guesses until there's a baseline.
- Request failures live only in the host's logs.
- The aggregate CSV (O03) covers the printed report's sections, not every dashboard card.

**Needs you before any of this is live:**
- Apply `20261213000000`–`0700` and `20261214000100`–`0300` to the hosted project, after confirming the
  org/audit migrations there.
- Rotate the database password.
- Check the hosted backups.
- Add an uptime check and a 5xx alert at the host.
- Print, do the two-phone scan, place the codes (A03), then fill in copies and dates in
  `public/qr/manifest.json`.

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
| Harness | `tests/baseline-defects.test.js` (removed in R5 once empty): 2 measurements + 20 `it.fails` reproductions (each verified to fail on its assertion, not a crash), each promoted to a real test when its fix landed; B12 and B14 were last |

## Defects (§03–04)

| ID | Rel | Status | Evidence (current code) | Test | Next action |
|---|---|---|---|---|---|
| B01 | R1 | done (local) | Was: finder resolved aliases, report used raw containment; 45/52 alias keys disagreed and all 6 §05 rows reproduced (Purple Doritos 11/0, Kit Kat 48/0, Dr Pepper 42/0, Energy drink 29/0, Hot Cheetos 0/40, Perkins 1/0). Now both go through `lib/matcher.js` | `tests/search-report-parity.test.js` (52 legacy aliases + 163 products + 52 buildings, set equality), `lib/matcher.test.js` | — |
| B02 | R1 | done (local) | Was: suggestions and /request read the static file even after the live catalog loaded. Now `SearchBar` uses `suggest(term, machines)` and `/request`, the dashboard and the report resolve against the active catalog via `lib/catalogClient.js`. Fallback check: `/api/machines` returns `source: live|unconfigured|error` (503); a valid empty live list stays empty; failure uses the survey dated 2026-02-24 with a visible notice, and only when `NEXT_PUBLIC_FALLBACK_CATALOG` is Duke-scoped | `lib/matcher.test.js` suggest, `lib/catalogClient.test.js`, `tests/api-machines.test.js`; browser: /request?machine=4 → Wilkinson; fallback notice shown with the DB unreachable | — |
| B03 | R1 | done (local) | Was: `getMachineCampus` defaulted unknown buildings to West (22/64 only via that default; the Ruby and Arts Annex sit on Campus Drive but were listed West), and the location callback replaced filtered results without updating the map. Now `lib/campus.js` derives `west`/`east`/`unknown` from coordinates (41/21/2), the seed script uses the same function, and `deriveView()` in `lib/search.js` produces the list and the map together from (catalog, query, campus, location). Cross-campus building prompt counts the search only once accepted; an `unknown` building switches the filter to Both | `lib/campus.test.js`, `tests/student-view.test.js` (East search → location → catalog refresh); browser: East + Celsius → 6 East results sorted by distance, 6 markers; Perkins → "is on West Campus" → accept → West + Perkins machine | Hosted `machines.campus` was seeded with the old rule; the app no longer reads it. Re-run `scripts/migrate-catalog.mjs` after authorization to correct it |
| B04 | R1 | done (local) | Was: `mapMachineRow` gave the machine the newest item `updated_at` and treated `available = null` as in stock. Now each item carries its own `stock` state (`previously_seen` for a manual entry with unknown time, `unknown` for no record), operator-disabled rows stay hidden but kept, and `lastUpdated` is never derived from edit times. Unknown copy is "Current stock unknown" (§08). The old test asserting edit-time freshness encoded the defect and was replaced, not loosened | `lib/catalog.test.js`, `src/utils/freshness.test.js` | Dated evidence arrives with the observations table (I01) and the resolver (C04) |
| B05 | R2 | done (local) | Was: `/request` awaited `trackEvent`, which swallowed errors, then said "sent to the operator". Now the request goes through `POST /api/submit`, is stored in `product_requests` with a receipt, and the page says "Request recorded" only after that. Offline, 429 and 500 keep the text and offer Try again with the same submission id; nothing claims operator delivery (`operator_seen_at` tracks that separately) | `tests/api-submit.test.js`, `lib/submissions.test.js`, `lib/analytics.test.js` (promoted) | — |
| B06 | R1 | done (local) | Was: `getSessionId()` read sessionStorage outside the try, so blocked storage rejected every tracking call; every location failure was logged as a denial. Now storage failures fall back to a per-page id, `trackEvent` never rejects, and `location_permission_denied` carries `denied`/`timeout`/`unavailable`/`unsupported`/`unknown` (closed set enforced by `/api/track`). A timeout no longer marks the button as denied | `lib/analytics.test.js` (B06 block), `tests/api-track.test.js` | Outcome stays in `query` (closed set), documented in the v2 contract |
| B07 | R3 | done (local) | Was: a search's building was its first result, so a miss had none and a building's report dropped it while counting searches that merely listed it first. Now searches carry an optional `origin_building` (picked under "Where are you?", never derived from location or the URL; migration `20261214000100`), and `scopeToBuilding` places searches by origin or requested building, keeps the views and directions they led to (wherever they went), and leaves older searches unplaced with a visible count | `lib/demandReport.test.js` (Wilkinson miss stays; French destination counted apart and not as French demand; unplaced and legacy stay out), `tests/api-track.test.js` (stored apart from the first result; a DB without the column keeps v2 fields), `tests/db/events.test.sql` (older rows null, coordinates refused, both install paths); browser: Wilkinson miss + Trinity first result + directions to French | — |
| B08 | R3 | done (local) | Was: funnel rate = machine views ÷ searches, so five views of one search counted five times and could pass 100%. Now `headline.engagement` counts distinct searches with a linked view or directions tap (v2 by `search_id`; legacy once per searching session), map taps apart; dashboard and demo show engaged, view and directions rates | `lib/demandReport.test.js` (§11 fixture: 50% no results, 50% engagement, 25% directions; one search + five views + two taps = one; map taps separate); local stack: 600 engaged of 2,400 = 25%, 50 map taps left out | — |
| B09 | R3 | done (local) | Was: raw `query` strings split one product; requests fed the hour chart and item totals labelled as searches; the PDF said "Unique students". Now products key on the matcher (unknown terms grouped ignoring case/spacing), requests are counted beside searches only (explicit demand, combined reach), and dashboard / PDF / demo say "Sessions (browser tabs)" | `lib/demandReport.test.js` (KitKat ×3 → one row; Takis Fuego spellings; requests out of hours and totals; explicit demand); local stack: KitKat 1,440 from three spellings | — |
| B10 | R3 | done (local) | Was: demo valued every miss at $2.50 × 100% while the report uses $2 × 15%, and its print view hid the synthetic banner. Now the generator uses `REPORT_DEFAULTS` with v2-linked events, the sample is regenerated ($1,342; 32% engagement) and the banner prints | `lib/demandReport.test.js` (demo config = defaults, generated with current definitions); browser: `/demo` in print media keeps "illustrative sample data… synthetic" | — |
| B11 | R3 | done (local) | Was: dashboard and report fetched all events in one request (cut at `max_rows` = 1000) and binned hours in the viewer's timezone. Now `fetchReportEvents` pages by (timestamp, id) until an empty page and skips test traffic; hours are America/New_York | `lib/demandReport.test.js` (2,500 rows, 400-row server cap, exact multiple, DB without `is_test`; UTC machine across DST and standard time); local stack: 3,350 events read in five requests, totals match SQL | — |
| B12 | R5 | done (local) | Was: `guessMapping` mapped "qty" to units sold, sales were appended again on replay, a duplicate slot kept the first and `source: 'csv'` was hardcoded. Now an import has a mode; "qty", "count", "units" and similar headers are never mapped and the page names them; there's one row per machine, product and slot; sales carry their import, row identity, digest, currency and price basis; an exact replay is refused and overlaps are counted; the provider is recorded | `lib/integrations/csv.test.js` ("qty" unmapped in every mode), `commit.test.js` (two slots kept; same file, same digest; Nayax provider), `tests/db/imports.test.sql` | — |
| B13 | R1 | done (local) | Was: the `lib/supabase.js` wrapper had no `rpc`, so `getOperatorOrgId`/`logAudit` threw a swallowed TypeError: no org scope, no audit rows. Now the wrapper delegates `rpc`; `resolveOperatorOrg` returns ok / legacy (RPC missing = pre-cutover) / none / error, and the inventory editor and imports refuse to load or write on none/error instead of falling back to unscoped queries. `logAudit` reports `{ ok }` | `lib/org.test.js`; `tests/db/permissions.test.sql`: operator A's `log_audit` persists a row with actor + org, anon and non-members write nothing | Hosted audit/org migrations unverified |
| B14 | R5 | done (local) | Was: a new machine's id was the client's max + 1, and names matched with no org scope. Now `machines.id` comes from a sequence (an explicit id still moves it past); an external id matches only in the operator's org and provider; a name match is offered, never assumed; `import_batch` refuses another org's machine | `commit.test.js` (cross-org; no id sent), `catalogAdmin.test.js`, `tests/db/imports.test.sql` (sequence; explicit id; another org's machine 42501; the same external id in two orgs is two machines) | — |

## Work items by release (§26)

| ID | Rel | Status | Depends on | Files | Tests / evidence | Risk / blocker | Next action |
|---|---|---|---|---|---|---|---|
| Q01 | R0 | done (local) | — | `package.json`, `eslint.config.mjs`, `vitest.config.js` | baseline table above | — | keep green |
| R0 fixtures + checklist | R0 | done (local) | — | `tests/baseline-defects.test.js` (removed in R5), this file | 20 expected-fail, all promoted by R5 | — | — |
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
| E04 | R3 | done (local) | E01 | `lib/demandReport.js` (§11: searches, volume by kind with legacy as its own series, no-result rate, engagement, products, explicit demand / combined reach, confirmed finds by campus week with answer and find rates and access apart, local gap by reason with unknowns, reliability from self-reports (shown state vs later answer, coverage) and, apart, from field checks (`lib/health.js`, on `/operator/health`: the label rebuilt from evidence that had arrived before each check vs what the checker saw), campus hours, `formatRate` → "Insufficient data"), `src/components/FindsCard.js` on `/operator` and `/demo`, used by `/operator/report` and the `/demo` generator; print shows window, machines covered, Duke time and data cutoff | `lib/demandReport.test.js` (§11 fixture, volume, confirmed finds, local gap), `tests/student-view.test.js` (gap reasons and bands from real distances), `tests/db/events.test.sql`, `lib/health.test.js` (field checks); browser: `/demo` 732 confirmed finds, 45% answered, 81% found; axe clean at 390 and 1280 | Local gap classified on the device (`lib/search.js` `localGapFields`, migration `20261214000200`); browser: Wilkinson → Celsius `none`, rare Doritos `distance` 500 m–1 km, a category nothing, East filter ignored. Reliability: views and directions record `shown_state` (migration `20261214000300`); browser: "Reported available" → directions (`available`) → "Sold out" shows 1 contradicted of 1 answered. Field checks: a real check on machine 8 marked Diet Coke seen after an import "sold out", and Health showed 1 contradicted of 1. A held feed still counts in that rebuild (`ponytail:` note). No CSV download exists yet; O03's aggregate CSV must reuse these definitions |
| A01 | R3 | done (local) | E01 | `lib/qrManifest.js`, `scripts/make-qr.mjs` (one PNG + SVG and one manifest entry per variation, `--out` for drafts), `public/qr/manifest.json` (legacy `?src=flyer` recorded as shared), `docs/distribution.md` | `lib/qrManifest.test.js` (first-party only, `src` required, slugs, machine IDs checked, a printed id can't change destination, no duplicate URLs); generated two codes to scratch and decoded both; browser: `/request?machine=4&src=machine_4` records one `app_opened` (source, route), none on reload, one per fresh tab, still recorded with storage blocked | Spec says the old flyer code lacks `src`: it has `?src=flyer`, but every flyer and placement shares it. Codes for real placements wait for your placement list; printing and the two-phone scan are human (§25) |
| A02 | R3 | done (local) | A01 | `lib/sourceReport.js` (per-source landing tabs, searching, directions, requests, prompted responses, finds, share with a find, copies, days up and finds per poster-day inside the window; tabs with no landing kept apart), `app/operator/sources/` (linked from the dashboard), `docs/distribution.md` | `lib/sourceReport.test.js`; browser: seeded flyer / perkins_board_a / direct sessions read back as seeded, 7–90 day periods, no overflow at 390, axe clean | Any signed-in operator can open it (`ponytail:` note): gate to a founder role before outside operators join. Copies and days need the manifest filled in after printing |
| A04 | R3 | done (local) | A02, B07 | `lib/sourceReport.js` (`sourceMix`: a building's searches and requests by landing source, sources under 5 tabs folded together), `app/operator/report/page.js` ("Where this demand came from" on a building's report) | `lib/sourceReport.test.js` (sticker requests vs direct searches; small groups folded; a sticker tab that never says where it is isn't placed by its link); browser: seeded Wilkinson shows searches 100% direct, requests 100% `machine_4`, fleet view has no mix, axe clean | — |
| A03 | R3 | todo (human) | A01, A02 | `public/qr/manifest.json` fields (`creative`, `approved`, `copies`, `posted`, `removed`) | | | Hold copy constant across the first placements, then rotate two headlines on comparable boards and days; needs real placements and approval |
| B07–B11 | R3 | done (local) | E01–E04 | | | | Hosted needs migrations `20261214000100`–`0300` with the others |
| Q02 | R3 | done (local) | migrations through `20261214000300` | Five rollout switches, each off with `0`: `MUNCHR_CROWD_WRITES` (`app/api/submit/route.js`), `MUNCHR_EVIDENCE_LABELS` (`lib/catalog.js`), `NEXT_PUBLIC_ANALYTICS_V2` (`lib/analytics.js`), `NEXT_PUBLIC_IMPORTS` (`lib/integrations/commit.js`), `NEXT_PUBLIC_RECOMMENDATIONS` (`lib/demandReport.js`); `docs/rollout.md` (switches, schema order, never-rules); shadow-compare `lib/shadow.js` + `scripts/shadow-compare.mjs` (read-only, local unless `--remote`); restore procedure + `scripts/db-fingerprint.sql` | Q02 blocks in `tests/api-submit.test.js`, `lib/catalog.test.js`, `lib/analytics.test.js`, `lib/integrations/commit.test.js`, `lib/demandReport.test.js`, `lib/submissions.test.js`; browser with all five off: 0 of 2,506 evidence rows served and "Current stock unknown" shown, events in the original shape with `is_test` stored with no event id, a report answered 503 with the paused message and stored nothing, "Recommendations are switched off for now", CSV import "paused" with no machine written; `lib/shadow.test.js`; shadow-compare on the local stack: 60 events, numbers equal on both readers except confirmed finds 1 vs 0, labels 2,503 unchanged and 1 previously seen → conflict; a hosted URL is refused (exit 1); restore rehearsed on the disposable stack: data-only backup, reset from 17 migrations, restore, all 13 fingerprinted tables identical, migration history and sequences match, new search/report and a fresh operator sign-in work, dashboard numbers unchanged | Browser switches are rollout controls, not access controls (RLS still governs writes) | Owner: check hosted backups in the dashboard; a hosted restore or shadow-compare needs a go-ahead |
| Q03 | R3 | done (local) | Q02 switches | Held feeds: `MUNCHR_HELD_SOURCES` in `lib/catalog.js` (rows kept, labels fall back to other sources on read). Dated item list: `assortmentLabel` in `lib/stockState.js`, on every card in `app/page.js`. Health: `lib/health.js` (lost events, duplicates, feed age, median delay and held share per source, conflicts, unresolved searches; request failures pointed to host logs) on `/operator/health`; runbook and incident note template in `docs/incidents.md` | `lib/catalog.test.js` (Q03 held feeds), `lib/stockState.test.js` (campus-time dates); local stack: an import sold-out row left the served evidence with `import` held (row still stored), machine 8 card read "Item list checked in person Dec 3" and "Recent reports disagree" from student reports, no overflow at 320, axe clean; `lib/health.test.js`; `/operator/health` on the local stack: 60 events, 0 duplicates, 0 of 2 live items in conflict, 3 of 19 searches unresolved (watch), import and student feeds listed, all taps inside the data's first hour so lost events reads insufficient; axe clean at 1280 and 320, no overflow; `lib/catalog.test.js` (evidence view missing or timing out still serves machines and usual items); browser: tracking blocked + reports 500 → 64 markers, 39 results, directions open, report says not saved; catalog API 503 → dated saved survey, search and directions work | | Owner: an uptime check and a log alert on 5xx at the host (account settings, needs a human); tune `HEALTH_LIMITS` once there's a baseline |
| G01–G02 | R4 | done (local) | S01 | `lib/coverage.js`: building points (mean of each building's machines), great-circle feet via `src/utils/distance.js`, coverage at a limit, gain and distance saved per placement, ranked eligible candidates, greedy placements recomputed after each; `coverageRange` (an "open at" Duke time: carriers known closed never count, unchecked hours only in the upper bound); `siteChecks` / `siteVerdict` (holds and chills drinks from the field-checked machine type, doors, hours, free slot and operator agreement, which stay open because the catalog can't know them). `/operator/placement`, labelled "Geographic coverage": product, limit, campus, machine type and open-at controls; summary, ranked table, chosen site before → after with the newly covered buildings and its checks, and a map that repeats the lists | `lib/coverage.test.js` reproduces the §15 table on the bundled catalog: 52 points; Monster 11 / 42 / #57 +6 (Wilkinson, Teer, LSRC, Tel-Com, Reuben Cooke, Old Chemistry), Doritos Spicy Sweet Chili 11 / 46 / #40 +3, Fairlife Core Power 3 / 24 / #32 +17, Celsius 22 / 50 / #55 +1, Diet Coke 39 / 51 / best +0; each example ranks first by the distance-saved tie-break; cumulative gains never exceed the gap; site checks and the hours range have their own cases. `lib/hours.test.js` reads a picked time as Duke time in winter and summer. Browser (dev, local stack): Monster 42 of 52, #57 first at +6, 42 → 48 naming the same six; Fairlife 24 of 52, #32 +17; 10 pm open-at gives 0–42 with the range explained; East 18 of 18 from 2 carriers; a drink-type filter with no typed machines says so; an unknown product asks for a listed name; a 503 catalog shows "Couldn't load the catalog" and Try again recovers; axe clean at 1280 and 390, no overflow at 320 or 390 | | Field-checked machine types and hours are mostly missing, so most checks read "Not checked" until the field pass (F01) fills them |
| G03 | R4 | done (local) | G01, E04 | `placementDemand` in `lib/demandReport.js` (shares the report's product key): product-seeking sessions by `origin_building`, or local requests, one definition at a time, with weeks and unlocated demand. `lib/coverage.js` weights: coverage carries demand reached, ranking puts newly reached demand first, greedy placements stop when no demand is left; `demandOutside` estimates new sites only for persistent demand (2+ weeks) that no suitable existing machine can reach, and lists demand from buildings without a machine as not placed. `/operator/placement` adds the mode (geographic, sessions, requests) and period, says when there's too little located demand (under 5) and ranks by buildings then | `lib/demandReport.test.js`: retried events and repeat searches count once, a building filter isn't an origin, other products and building-less demand stay out, weeks counted; requests by place. `lib/coverage.test.js`: weights reorder a tie, overlapping demand counts once across placements, and new sites need persistence and no suitable machine in reach. Browser (dev, local stack): five real student sessions searching Monster from Wilkinson give "0 of 5 located"; #57 +5 → "0 → 5 of 5"; at 2,000 ft "5 of 5"; Doritos Flamin Hot Cool Ranch shows the under-5 state and ranks by buildings; Celsius shows its 2 unlocated sessions; a failed demand read says so, keeps the geographic ranking and Try again recovers; axe clean | | The outside-the-network card only appears once machine types are field-checked (a failed fit check is what rules sites out), so it's proven by unit test, not yet seen in the browser |
| H01 | R4 | done (local) | E01 | `lib/recovery.js` `searchRecovery`: a five-minute window after each no-result search within the tab; explicit follow-ups by `search_id` first (request, alternative, campus filter then view or directions), then inferred by time (request, correction by the matcher's own correction or a near spelling via its exported `editDistance`, substitution); the failure (term, campus, origin, gap) and the outcome (with destination) kept apart. `computeDemandReport` returns the summary and probable corrections for alias review; the dashboard and demo show it on "Did People Find It?"; the demo generator adds substitution follow-ups | `lib/recovery.test.js` has one case per row of the spec's pattern table plus the window edge, other sessions, plain retries, explicit over inferred, inferred requests and once-only counting; `lib/demandReport.test.js` checks the report summary and corrections, and that the demo sample classifies every miss once. Browser (dev, local stack), four real student sessions: Celcius → tapped "Celsius" → directions = correction (inferred) to Bryan Center; Oreos on an East filter → widened → directions = geographic (explicit); Prime → Monster = substitution (inferred); Liquid Death → `/request` in the same tab = request (inferred). Dashboard: "9 of 11 within 5 minutes; 2 linked, 7 inferred", "Celcius → Celsius (2)" for alias review; axe clean | | The no-results view has no request button, so a request after a miss can only be inferred until one passes the `search_id` (H02 may add it) |
| H02 | R4 | done (local) | E01, H01 | `lib/alternatives.js` `alternativesFor`: same-kind products by `getProductLabel`, diet or zero-sugar kept, unknown kinds get none, the searched product and sold-out or disputed carriers left out, nearest usable machine from location or chosen building. `app/page.js` shows them after exact matches when none is usable, with building, distance, doors and the stock label (no health claims); choosing one revises the same search so later directions stay linked. `alternative_shown` (one per offer, with rank) is allowed by `/api/track`; `alternative_selected` carries the product and rank. `computeDemandReport` `alternatives`: offers, average position, choices and selection rate per product; shown on "Did People Find It?" on the dashboard and demo | `lib/alternatives.test.js` (kind, nearest first, distance, doors, stock; never the searched or sold-out product; diet kept; unknown kind; no starting point); `tests/api-track.test.js` stores both events with product and rank; `lib/analytics.test.js` wrapper; `lib/demandReport.test.js` per-product offers, rank, choices and rate, a duplicate offer once, a choice without an offer and the "Next closest" choice not counted. Browser (dev, local stack): two real sold-out reports on Doritos Flamin Hot Cool Ranch, then a search from Wilkinson shows both sold-out cards first, then Cheetos, Cheetos Cheddar Jalapeno and Doritos Cool Ranch; Red Bull (not sold) offers Celsius, Monster (Kilgo Quad, 0.2 mi), Rockstar Energy with ranks and bands logged; taking Monster keeps the search id through directions; dashboard "1 of 3 searches", Monster 2 offered, avg. 2.0, 50%; demo 153 of 787; axe clean, no overflow at 320 | | After a choice the results list the product's machines in the usual order, so the offered machine isn't necessarily first. Impressions are logged once per search, so a later location fix that re-ranks the list isn't logged again |
| H03 | R4 | done (local) | E01, E04 | `supabase/migrations/20261218000100_distance_feet_bands.sql` (feet bands; metre rows stay valid). `distanceBand` in feet (`lib/analytics.js`); `/api/track` accepts both sets and keeps an event without its band if the database predates the change. `nearestBand` (`lib/search.js`); `app/page.js` measures from one starting point (picked building, else shared location) for the search's nearest band, each view or directions band and the alternatives. `computeDemandReport` `distance`: eligible linked searches by nearest band, with directions, rate from 10 searches, older and no-start rows apart, sliced by kind or Duke hour, and directions by the chosen machine's band. `src/components/DistanceCard.js` on the dashboard and demo; the demo generator adds bands | `tests/db/events.test.sql` (feet bands stored, a metre row still valid, an exact distance refused; legacy upgrade and clean install); `lib/analytics.test.js` (each boundary in the band above); `tests/api-track.test.js` (feet and metre stored, free text refused, an older database keeps the event); `tests/student-view.test.js` (nearest band from any start; the E04 bands in feet from the fixture's distances); `lib/demandReport.test.js` (eligibility, linking, unknown and older apart, the 10-search rule, category and hour slices, chosen-machine bands with a repeat counted once). Browser (dev, local stack with the migration applied): from Wilkinson a Celsius search stores `under_250ft`; with location shared at Bryan Center a Monster search stores `under_250ft` and directions to the third result (0.2 mi) `1000_2000ft`; the dashboard keeps 8 metre-band rows apart, shows "Too few" under 10, filters by kind and hour; the demo's rate falls from 26% under 250 ft to 3% past 2,000 ft; axe clean, no overflow at 320 | | Hosted migration needed before this code ships (listed below). The demo's bands are synthetic |
| H04 | R4 | done (local) | E01, H01 | `computeDemandReport` `affinity`: sessions' product sets (product key merges spellings; corrected misspellings out; H01 replacement pairs out), unordered pairs once per session, lift = joint share ÷ product of shares, support = 5+ sessions on 3+ campus days (`REPORT_DEFAULTS.minPairSessions` / `minPairDays`). "Searched Together" card (exploratory, lift and "too little support") on the dashboard and demo. The shared `BarList` note grey was darkened to meet AA (found by this card's axe run) | `lib/demandReport.test.js`: 13 sessions; Celsius + Doritos Nacho Cheese 7 sessions on 4 days, lift 13/9, supported; Cheetos + Monster 2 on 1 day not supported; "kitkat"/"Kit Kat" one product; "Celcius" → Celsius makes no pair; Red Bull → Monster (replacement) makes no pair; a repeat search counts once; a category search isn't a product. Browser (dev, local stack): two real pairs, both "too little support"; demo pairs at lift 1.0 (its synthetic sessions have no affinity); axe clean on both, labels wrap, no overflow at 320 | | The demo's sessions are random across a year, so it shows no affinity rather than an invented one |
| O01 | R4 | done (local) | E04 | `src/components/OperatorNav.js`: one nav on every signed-in operator page, grouped by the §17 views that exist (Overview, Reports, Geography, Machine performance, Inventory and integrations), current page marked, period (and building for the report) carried in links. `lib/operatorView.js` `viewState` (denied, error, loading, partial, empty, stale after 15 min, ready) and `readScope` / `scopeHref` (`?days=7&building=…`). Dashboard and report: org checked before reading (a non-member no longer sees an empty dashboard that passes for no demand), retry, partial read kept and flagged (printed on the report; nav and buttons don't print), stale prompt, URL scope that survives reload, newest read wins, the printed cutoff is the read time. Health and Sources: same states with a working retry. `fetchReportEvents` keeps the pages it read when a later one fails (`incomplete`) | `lib/operatorView.test.js` (state order; legacy org allowed; partial beats empty; stale at 15 min + 1 ms; scope parse, fallback and round-trip with `&`); `lib/demandReport.test.js` (a failed second page keeps 1,000 rows, flagged; a failed first page is an error). Browser (dev, local stack): 7 days → `/operator?days=7` → Demand report `?days=7` → Wilkinson → reload keeps both; a signed-in non-member gets "can't see" on dashboard, report, Health and Sources with zero event reads; a 500 shows "Couldn't load", Try again recovers 41 searches; a failed second page shows "124 events before a read failed" and prints without the nav or button; empty period distinct; 16 minutes on a fake clock shows "Last loaded 16 minutes ago", Refresh clears it; axe clean (dashboard, report, Health, Sources); no overflow at 320 | | The views §17 lists as Demand, Consumer behavior and Recommendations are still sections of the dashboard. Placement keeps its own 30/90-day period; Inventory, Field check and Student reports keep their own states |
| O02 | R4 | done (local) | E04, O01 | `emergingDemand` and `DEMAND_SLICES` in `lib/demandReport.js` (same search dedup, product key and building-lookup rule as the report). The dashboard keeps 7/14/30, reads twice the period and computes the report from the current period only; "What's Growing" (`src/components/EmergingCard.js`) shows counts and per-100 shares side by side, change per 100, "new", the suppressed count, slices, exam notes and an inadequate-evidence notice that withholds changes. `EXAM_PERIODS` in `lib/hours.js` (empty: see Human work). Demo runs the same function | `lib/demandReport.test.js` (35 before and 52 now; Celsius change = 1500/52 − 500/35; Monster new; a duplicated search id counted once; building lookups out; Takis under 5 in both hidden and counted; weekend and evening slices; thin, launch gap of 75 h and incomplete read each make it inadequate; exam periods noted as current, both or left out). Browser (dev, local stack): 14 days reads from 28 days back while Total Searches stays 41; local data is called inadequate (nothing before, 554 h with no events: the stack's start); demo top change Gatorade +1.3 per 100, late-night slice Alani +2.8; axe clean on both; no overflow at 320 | | Exam dates need a person (Human work). The demo has none, so it never claims a real campus date |
| O03 | R4 | done (local) | E04, O01 | One layer: dashboard, item detail, printed report, demo and CSV all read `computeDemandReport` (O02's comparison is `emergingDemand` beside it, same rules). Paging is ordered by timestamp then id until an empty page (B11); a part-read is kept and flagged (O01). `lib/reportCsv.js`: aggregate CSV with scope and completeness rows first, the printed report's sections, rare unresolved terms folded, formula-safe cells, no sources or campaigns; "Download CSV" on the report page with the page's scope | `lib/reportCsv.test.js` (scope and `complete`, figures equal to the report object, one-off terms folded, `=1+1` neutralised, quoting round-trips through `parseCsv`, no source or campaign text); `lib/demandReport.test.js` (2,500 events through `fetchReportEvents`, past the 1,000-row page, give 2,500 searches and 1,250 + 1,250 in the CSV). Browser (dev, local stack): the 14-day fleet CSV shows 41 searches like the page and is complete; Wilkinson gives 22 with destinations; a failed second page downloads `complete = no` with 124 events read | | Database-side aggregation isn't needed at pilot volume; paging covers it |
| O04 | R4 | done (local) | O03 | `supabase/migrations/20261219000100_report_snapshots.sql` (table; read by org members; written only by `save_report_snapshot` / `review_report_snapshot`, which stamp org and actor; a trigger refuses any other change by any role, only draft → reviewed). `lib/publication.js` (`monthWindow`, `monthlyPublication`, `publicationScope`); `foldRareTerms` shared with the CSV; `explainEvidence` shared with the dashboard card; `fetchReportEvents` takes `until`. `/operator/publication`: pick a finished month, make a draft, read it, tick and mark reviewed, print (drafts carry a do-not-share banner), CSV only once reviewed | `tests/db/publication.test.sql` (org and actor stamped; month must start on the 1st; no direct insert, edit or removal; reviewed once, by name; other org can't see or review; anon can't read or save; the owner can't edit, re-date or remove), legacy upgrade and clean install; `lib/publication.test.js` (November bounds across the clock change; only the month counted; sections present; one-off text, source and campaign kept out; incomplete stated; CSV from the stored snapshot equals the live report's); `lib/demandReport.test.js` (`until`). Browser (dev, local stack with the migration and disposable Oct–Nov events): November draft shows Celsius 5 → 16 (+10.9 per 100), Monster new, Liquid Death 3 requests, one folded request, no seeded source or campaign; CSV and review locked until ticked; printed draft keeps the banner without the nav, list or buttons; reviewed by name; CSV identical on a second read; a newer draft is a new row; a non-member can't make one; axe clean; no overflow at 320 or 390 | | Hosted migration needed. Trial decisions listed since X01 |
| B12, B14 | R5 | done (local) | D01–D03 | see Defects | see Defects | — | — |
| D01 | R5 | done (local) | I01 | `lib/integrations/csv.js` (`IMPORT_MODES`: assortment, stock, sales, refill; `ambiguousHeaders`; `parseWhen` reads zoneless times in a chosen zone; `normCoord` keeps a longitude's minus sign), `nayax.js` (`nayaxRecords`; a planogram entry no longer marks availability), `app/operator/integrations/page.js`, `lib/catalog.js` (a product in two slots lists once; a planned slot reads stock unknown), `lib/catalogAdmin.js` (a hand-added product is the slot-less listing; no ON CONFLICT key, so it works on either side of the migration) | `csv.test.js`, `nayax.test.js`, `commit.test.js` (a complete count sums its slots, a partial one is a sighting and flagged, zero kept; refill change vs count after service; sales need currency and basis), `lib/catalog.test.js`, `catalogAdmin.test.js`. Browser (dev, local stack, fictional org): "Qty" named and left unmapped; planogram keeps two Celsius slots; stock file gives a count of 3 from two slots, a partial sighting and a zero count; adding Celsius by hand twice gives one slot-less listing beside the slots | Real exports unseen; Nayax's `TransactionID` field name unverified | — |
| D02 | R5 | done (local) | D01 | `supabase/migrations/20261220000100_import_ledger.sql` (`import_batch`: org from the sign-in; validates; dry run or commit in one transaction; machine id sequence; coordinates check; slot-aware unique index), `lib/integrations/commit.js` (`resolveMachines`, `buildBatch`, `importBatch`), inventory page creates machines without an id | `tests/db/imports.test.sql` (dry run writes nothing; missing or 0,0 coordinates or a future row roll the whole batch back; another org's machine refused; anon refused; direct writes refused), legacy upgrade and clean install. Browser: the check is the database's own dry run; a name-only match is offered and defaults to leaving its rows out; a machine without coordinates can't be new; a hand-added 0,0 machine is refused and a real one gets id 71 from the sequence; axe clean; no overflow at 320 or 390 | Hosted migration needed (Postgres 15+) | — |
| D03 | R5 | done (local), corrections held | D02 | `imports` (mode, file digest, schema version, actor, counts, held rows; unique per org, source, mode and digest), `sales` (import, source row id, identity, row digest; unique per org, source and row id), import observations dedupe on `import:<provider>:<key>` | `tests/db/imports.test.sql` (exact replay 23505; overlapping export: 1 new, 1 overlap, 1 changed and held; external id matched on re-import). Browser: a replay is refused with its first import time; an overlapping sales file gives 1 new, 1 already here, 1 held | A changed row is held, not applied; applying a reviewed correction isn't built. Source-side reversals arrive as their own negative rows. Sales without a transaction id stay out of revenue until a reconciliation rule is reviewed (V02) | build correction review when a real feed needs it |
| D04 | R5 | human | — | — | — | The operator, route and management system are unverified | see Human work |
| D05 | R5 | done (local, fixtures) | D02 | `supabase/migrations/20261221000100_connector_runs.sql` (`connector_runs`: one running run per connector by a partial unique index; a run stuck past 30 minutes is abandoned and can't finish late; org members read, only the server writes; the import moves into server-only `import_batch_for(org, actor, …)`, `import_batch()` unchanged for operators), `lib/integrations/schedule.js` (`parseConnectors`: verified flag, cadence of 15 minutes or more, https only, secrets named only as `MUNCHR_SECRET_*`; `isDue`; `pullFeed`; `runConnector`: bounded retries, ID-only machine matching, alerts), `app/api/cron/connectors/route.js` (`CRON_SECRET`, `NEXT_PUBLIC_IMPORTS`), integrations page lists recent runs and alerts | `lib/integrations/schedule.test.js` (config problems named; never runs unverified; cadence; overlap does nothing; retries 100 then 200 ms and stops at three; a missing file isn't retried; unchanged isn't a failure but stale data alerts; changed rows alert; a validation error isn't retried; a 9 am count still expires on its own schedule while runs fail), `tests/db/connectors.test.sql` (second start refused; stale run abandoned and its late finish ignored; org and actor stamped; another org's machine and unknown orgs refused; operators can't start, finish, write runs or pick an org; anon refused), legacy upgrade and clean install. Local stack, fixture feed on 127.0.0.1 and a fictional org: no or wrong secret 401; first run imported Celsius 3 (two slots) and Doritos 5 and held FV-9 as unmapped without creating it; second call not due; same file `unchanged`; a stale file imported with `late_update`; a missing file failed with `missing_file`; a 5-minute cadence and an unverified feed didn't run; the runs show on the fictional org's page and not on Duke's; axe clean; no overflow at 320 or 390 | No feed is verified and no host cron exists, on purpose. Retries were checked with fixtures, not a real outage | Turn on a connector only after D04 (docs/rollout.md) |
| V01 | R5 | done (local); depletion deferred | D01 | `lib/supply.js`: `stockTimeline` (verified, report, inferred, gap; only observations known by `asOf`, never the catalog), `stockouts` (first zero to next positive, bounded by checks; unresolved starts, ends and gaps flagged), `exposure` (searches while verified out; possible ones apart; rate over known exposure), `salesAdjustedStock` (count + refills + removals − each sale once; reconciled to the next count; flags sales gap, negative, stale, no count), `salesCoverage`; `/operator/supply` | `lib/supply.test.js`: the known refill (Dec 2 07:00, +8) reproduced; the unknown stretch between it and the next zero is a gap; a replayed transaction counted once; a late file doesn't change the default history; a feed that stops is a gap, never zero; a missing sales feed is never zero sales; negative and stale flagged; checked that the as-of filter and the replay dedupe each break a test when removed. Browser (dev, local stack, fictional org): a refill file imported with "Units" left for the operator and the change-or-count choice required; Celsius in stock 159 h of 159 h known; Doritos 1 stockout and its one search counted as verified unavailable (100% of known); the 7-day view shows "No sales data", not 0; Duke sees only Duke rows; axe clean; no overflow at 320 or 390 | Restocking compared with peak demand and finds before and after refills isn't built (needs real refills); depletion and allocation wait for reliable histories, as the spec says | Revisit with a verified feed |
| V02 | R5 | done (local) | V01 | `demandVsSales` in `lib/supply.js` (per org, machine, product and explicit window; units, revenue only with a transaction id, currency and basis, in-stock hours, local intent, unavailable searches, refills, stockouts, sales coverage); `/operator/supply` (in Machine performance); `docs/analytics-events.md` | `lib/supply.test.js` (join by machine, product and window; the same search twice is one; another building's and another product's searches left out; family searches count; a machine with no sales data shows no units, not zero) and the browser walk above | Sales coverage is each import's first to last sale, so quiet ends of an export aren't counted as covered. No building rollup is shown (rows share one window, so any later rollup is at a compatible grain) | — |
| R01–R03 | R6 | done (local) | E04, G01 | `lib/actions.js` (`candidateActions`, `FACTORS`, `scoreFactors`, `scaleCohort`, `distanceSensitivity`, `revenueScenarios`, `REVIEW`, `LIMIT_FT`), `lib/demandReport.js` (count-only baseline replaces the request boost and two-machine rule), `lib/catalog.js` (`readCatalog`), `lib/supply.js` (`fetchSupplyEvidence`), `supabase/migrations/20261222000100_action_decisions.sql` (`record_action_decision`; rows never edited or removed), `app/operator/suggestions/page.js` | `lib/actions.test.js` (spec score 71 on 55% of the weights; the 1,277 ft reason; checked that removing the request exclusion, the day threshold, the stock check, the sales grouping, the local-only rule or uncarried products each breaks a test), `lib/demandReport.test.js` (count-only baseline), `tests/db/decisions.test.sql` (org and actor stamped, another org's machine refused, reason cleaned, no edit, delete or truncate, other org and anon), legacy upgrade and clean install. Browser: see the R6 handoff | Weights and threshold are starting values; no distance, trend or sales evidence locally, so coverage shows 70% | validate against trial outcomes |
| X01–X03 | R6 | done (local) | R01 | `supabase/migrations/20261223000100_trials.sql` (`trials`, `plan_trial`, `record_trial_outcome`, `review_trial_case`, `clean_note`; plan immutable, outcome and review once each), `lib/trials.js` (`trialResult`, `measure`, `adjustedChange`, `evidenceWindow`, `trialTally`), `app/operator/trials/page.js`, `lib/publication.js` (month's trial decisions) | `lib/trials.test.js` (spec worked example +$4; revenue only with full coverage, transaction ids and one currency; raw change without a comparison; running and not-started trials; local gap and find rates with the 5-response floor; evidence window covers the last day; checked that a flipped sign, an unconditional revenue claim, no search dedupe, counting untracked sales, no thin floor or measuring a running trial to its end each breaks a test), `lib/publication.test.js` (only the month's outcomes, no reason or name), `tests/db/trials.test.sql` (plan checks, start not before today, accepted decision only, outcome after the start and once, review after the outcome and once, no edit or removal, other org, no org, anon), legacy upgrade and clean install. Browser: see the R6 handoff | No sales feed yet, so real trials use service outcomes; one comparison machine per trial | first real trial needs a partner (handoff) |
| F02 | R7 | done (local, fixture) | F01 | `lib/photoAssist.js` (`proposeChecks`, `reviewMetrics`, `fixtureDetection`, `preparePhoto`), `lib/fieldAudit.js` (`detail = 'photo_assist'`), `app/operator/audit/page.js` (+ `audit.css`; photo panel behind `NEXT_PUBLIC_PHOTO_ASSIST=fixture`, undo of the last save), `next.config.js` (`img-src blob:`) | `lib/photoAssist.test.js` (only clear exact or alias matches proposed; never a count, removal or one flavor of several; glare, low confidence and partial names held back; opaque proposes nothing; metrics; mutations verified), `lib/fieldAudit.test.js`, `tests/csp.test.js`; browser walk in the R7 handoff (EXIF and GPS stripped, provenance, metrics and undo read back from the DB) | No detector service is authorized; the fixture doesn't read the photo | field test once a detector is authorized |
| F03 | R7 | done (local) | S01 | `lib/favorites.js` (`toggleFavorite`, `resetFavorites`, `shareUrl`, `linkTarget`, `resolveTarget`), `app/page.js`, `app/privacy/page.js` | `lib/favorites.test.js` (alias-only rename guard verified by mutation); browser walk in the R7 handoff | Saved items live on one device and browser | — |
| F04 | R7 | done (local) | C04, F03 | `lib/watches.js` (`toggleWatch`, `credibleReturn`, `checkWatches`, `dismissAlert`), `app/page.js` | `lib/watches.test.js` (one report isn't credible, once per return, older positives ignored, re-arm; each verified by mutation); browser walk in the R7 handoff | In-app only until consented notifications exist | browser notifications later, with consent |
| F05 | R7 | done | — | `docs/adr/0002-stay-on-the-web.md` | Decision record: keep the responsive website; reconsider native only with evidence of repeat need and a capability the website can't provide adequately | — | revisit when a condition is met |

## Human work (§24–25) — not engineering, tracked separately

| Item | Owner | Status |
|---|---|---|
| Contact Duke Vending (dukevending@duke.edu / 919-684-8363); confirm Canteen vs Pepsi responsibilities | Sarthak | not started (per this repo) |
| Review + send the §24 draft email | Sarthak | not started |
| Duke I&E / LAUNCH introductions; recruit 5–10 testers | Sarthak | not started |
| Field verification of Perkins, Wilkinson, Fitzpatrick, a gym, one residential area | Sarthak + volunteers | not started |
| Verify machine #4 identity before printing `/request?machine=4` QR | Sarthak | not started |
| Confirm Arts Annex (#64) is truly empty vs uninspected | Sarthak | not started |
| Posting approvals per Duke policy; print + two-phone QR scan check | Sarthak | not started (A01 and R3 are done locally) |
| Rotate the hosted database password (it was pasted into a chat session on 2026-12-13) | Sarthak | not started |
| Once a feed is verified: set `MUNCHR_CONNECTORS`, its `MUNCHR_SECRET_*` and `CRON_SECRET` at the host and add the cron (`docs/rollout.md`, D05) | Sarthak | not started |
| D04: ask Duke Vending for a small pilot feed (read-only API, scheduled file or weekly product list for 5–10 machines); verify the operator, route and system separately for food and drinks | Sarthak | not started |
| Field-check hours, entry and payment at enough machines to turn on `NEXT_PUBLIC_FILTERS` | Sarthak + volunteers | not started |
| Check hosted backups (Supabase dashboard → Database → Backups); add an uptime check and a 5xx log alert at the host (Q03) | Sarthak | not started |
| Placements: choose boards, print, scan with two phones, then record copies and dates in `public/qr/manifest.json` (A01–A03) | Sarthak | not started |
| Screen-reader pass on a real phone (VoiceOver, TalkBack) over search, report and request | Sarthak + a tester | not started |
| Enter Duke's exam periods for the pilot terms in `EXAM_PERIODS` (`lib/hours.js`) from the registrar's published calendar (O02) | Sarthak | not started |
| F02 field test: time one route with the manual checklist and a comparable route with photo assist, have another person check discrepancies, and keep it only if it saves reviewer time without more incorrect listings (needs an authorized detector first) | Sarthak + a second reviewer | not started |
| Decide on a detector service for photo assist: authorization, where photos go and when they're deleted, and the disclosure to reviewers | Sarthak | not started |
| First real trial (X01–X03): pick the trial and comparison machines with the operator, agree how the partner's name and numbers may appear, and have the partner review the case study before it's shared | Sarthak + operator | not started |

## Missing prerequisites (config, data, operations)

- Hosted Supabase migrations: all 24 applied and recorded in `supabase_migrations.schema_migrations` on 2026-12-19 (the 20 from `20260618000000` in one transaction, after a rolled-back dry run on the real data). Row counts before and after matched (64 machines, 163 products, 2,504 inventory rows, 2,219 events, 1 operator), all in the Duke org. Backup and fingerprint from just before: `~/munchr-backups/2026-12-19-before-go-live/` on Sarthak's machine.
- No provider credentials, sample exports, telemetry samples or machine photos exist. Integrations stay fixture-only.
- `MUNCHR_ORG_ID` is not set (tenant cutover not done). A non-Duke deployment must also set `NEXT_PUBLIC_FALLBACK_CATALOG=none` so it never shows the bundled Duke survey.
- Hosted schema check attempted 2026-12-13: direct Postgres host is IPv6-only (unreachable from this network) and a read-only REST check was declined by the session's permission policy. Applied-migration state remains **unverified**; run the checks in `security/MULTI_TENANCY_ROLLOUT.md` from a machine with access before any cutover.
- `npm audit` advisories (8) need triage; no dependency churn without a decision.
- No observed-at dates exist for the manual survey. Backfilled sightings keep an unknown observation time.
- The eight `20261213*` migrations (`…0000` to `…0700`) `20261214000100_origin_building`, `20261214000200_local_gap`, `20261214000300_shown_state`, `20261218000100_distance_feet_bands`, `20261219000100_report_snapshots`, `20261220000100_import_ledger` (needs Postgres 15+), `20261221000100_connector_runs`, `20261222000100_action_decisions` and `20261223000100_trials` are verified only on a disposable local Postgres 17 and a disposable local Supabase stack (CLI 2.109.1). Applying them to the hosted project needs your authorization, and should follow the org/audit migrations (their state there is unverified).
- `npm run test:db` needs a Postgres server install (Homebrew `postgresql@17` here; the PATH `initdb` is libpq's and has no server).
