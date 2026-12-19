# Munchr build plan
## A reliable vending finder for Duke
Sarthak Agrawal, December 2026. Product requirements, engineering backlog and campus pilot plan. Version 1.0 follows the supplied repository snapshot.

**First release.** A student can look up a snack, see how recently someone checked it, report what they found and choose another machine if necessary. The first release must work with no operator feed, no account and no location permission.

**Why this order matters.** The original catalog came from a single manual walk-through. Preserve that work as a record of what each machine has carried. A recent report about one product should never refresh an entire machine. Start outreach in parallel so the same system can accept operator evidence later.

## Reading and implementation order
| Read | Decision or deliverable |
| --- | --- |
| 02–04 | Inspect the existing app and reproduce the defects. |
| 05–09 | Fix search, model inventory, collect reports and help students find alternatives. |
| 10–12 | Link actions to searches, define metrics and measure the flyer campaign. |
| 13–14 | Import inventory safely and negotiate a small data pilot. |
| 15–20 | Build geographic, behavioral, sales and experiment analysis. |
| 21–23 | Add assisted field checks, privacy controls and release tests. |
| 24–26 | Run the Duke launch, assess commercial value and track delivery. |

**How to use this plan.** Sections 02–04 distinguish verified code behavior from risks. Later sections specify the intended build. Time windows, thresholds and targets are starting choices to validate at Duke. Section 26 assigns the work to releases. Use the matching Markdown edition with the Claude Code prompt.

## Three decisions for this week
- Keep the existing catalog searchable with explicit uncertainty. Collect item-level sightings and correct the highest-cost errors first.
- Ask Duke Vending for sample data from a few machines, including separate snack and beverage records if available.
- Print tagged flyers only after a physical scan, request and availability report reach the intended screens and appear correctly in a test report.

# 02. Start from the working app
**Baseline.** Munchr-master.zip, SHA-256 prefix 2009a0bce85be3ec. Its fallback catalog lists 64 entries, 52 distinct building names and 163 distinct product names. These counts describe the ZIP. The field audit must check whether an entry combines adjacent snack and beverage units.

| Existing area | What to retain and where to look |
| --- | --- |
| Student experience | Next.js App Router, React, Leaflet, optional geolocation, search and directions. Start at app/page.js and src/components. Preserve the mobile design and recognizable Munchr branding. |
| Catalog | src/data/vendingMachines.js is the static fallback. lib/catalog.js and app/api/machines/route.js read Supabase. Preserve existing machine IDs, descriptions, floor notes and URLs. |
| Intent | lib/analytics.js and app/api/track/route.js accept searches, suggestion taps, map activity, directions, campus changes, permission events, requests and visit sources. |
| Operators | app/operator has sign-in, analytics, inventory, integrations and printable reports. lib/demandReport.js calculates demand, coverage, estimates and recommendations. |
| Integration | lib/integrations contains CSV and Nayax readers plus commit logic. The migrations define inventory, sales, organizations and audit records. Deployment and working provider access remain unverified. |
| Public demo | app/demo uses precomputed synthetic data. Keep that dataset separate from campus events, including exports and tests. |

## First engineering task
Record the working branch, commit, lockfile, runtime versions, existing changes and baseline test results. Compare the current checkout with this snapshot. If code already solves a ticket, prove it with a test and retain it. Reconcile the event documentation with the actual call sites. Directions are wired despite the old reference calling them reserved.

**Evidence boundary.** No production traffic, provider credentials, deployed migration state, telemetry samples or machine photos were supplied. Avoid inferring those from route names or comments.

**Code ownership.** Keep matching, inventory resolution and metrics in separate pure modules with explicit inputs. Apply the same logic at every entry point. Keep provider-specific parsing outside the UI. Avoid rewriting working routes or maintaining a second parallel catalog.

# 03. Fix student-facing defects first
Reproduce each issue with a failing test. Keep the fixture after the repair. P0 means a defect can mislead a student or corrupt launch evidence. P1 denotes the next reliability improvement.

| ID | Evidence in the ZIP | Required behavior and regression check |
| --- | --- | --- |
| B01 P0 | The search engine resolves aliases and categories. The report uses string containment. | Share the matcher in §05. The same frozen catalog and intent return the same machine set in both paths. |
| B02 P0 | Search suggestions and /request resolve against the static file even after the main page loads a newer catalog. | Add a machine and product to a test feed only. Both must appear in suggestions, requests and results. A removed item cannot linger as a suggestion. |
| B03 P0 | A later location callback can restore unfiltered results. Campus classification also defaults unknown names to West. | Use stable campus IDs. Recompute map and list together after filters, location or catalog changes. Test an East search followed by location approval and a delayed refresh. |
| B04 P0 | A machine inherits its most recent available item’s update. A missing stock value can become available. | Use evidence per item. Updating Sprite must never refresh Diet Coke. A planogram, database edit or import timestamp cannot prove stock. |
| B05 P0 | /request shows success even when tracking fails. The route saves an event without proof of delivery to an operator. | Persist a request with a receipt. Simulate offline, 429 and 500 responses. Retain input, offer retry and acknowledge only a recorded request. |
| B06 P1 | Session storage is read before the tracking try block. Permission errors share one denial label. | Disable storage, deny location and simulate a timeout separately. Search and directions still work. Distinguish timeout, unsupported, denied and unknown. |

**Additional check.** A cross-campus building selection completes through a separate modal path. Count one search on acceptance. A cancelled suggestion must not become a successful search.

**Fallback check.** Distinguish a failed live request, a valid empty response and an unconfigured deployment. A valid empty list must not repopulate retired machines from the bundled catalog. On failure use an explicitly dated, in-scope fallback. Never show Duke data in another organization.

# 04. Repair reports and data integrity
These cases matter before any operator sees the dashboard. Some are design risks that need local tests to establish whether the deployed system is affected.

| ID | Issue and required test |
| --- | --- |
| B07 P0 | Search building means first result. Zero-result searches have none. Filter a report to Wilkinson and prove a Wilkinson miss stays there, with a French destination counted separately. Keep historical origin unknown. |
| B08 P0 | Machine views divided by all searches can exceed 100%. One search, five views and two directions taps must count as one engaged search. Map-only actions stay separate. |
| B09 P0 | Raw strings split equivalent products. Requests enter hourly and item totals labeled as searches. The PDF calls sessions students. Test spelling variants, one request after a miss and a building search. Reconcile every label in §11. |
| B10 P0 | The synthetic demo assumes 100% conversion at $2.50 while the real report defaults to 15% at $2. Align the model, regenerate the demo and keep its synthetic label visible in print. |
| B11 P0 | Dashboard and print views each fetch all events in a single query. Test more rows than the configured response limit. Use server aggregates or stable pagination. Apply Duke time across browsers and daylight saving changes. |
| B12 P0 | CSV conflates units sold and stock. The importer appends sales, keeps the first duplicate item and hardcodes CSV provenance. Test replay, conflicting slots, failed batches and Nayax attribution in §13. |
| B13 P0 | lib/supabase.js exposes auth and from on its wrapper. lib/org.js calls rpc and swallows failures. Pass the actual client or delegate rpc. Verify org resolution and a persisted audit row. Fail closed after cutover. |
| B14 P1 | Client-assigned next IDs and name matching can collide. Use database-safe allocation. Concurrent imports of identical external IDs must converge within one organization. Identical names across operators stay separate. |

**Release rule.** A deferred connector repair blocks enabling that connector. It need not delay a student pilot with imports disabled. Document the status of each defect separately.

**Counterexample.** Three identical requests from one tab can currently trigger a recommendation. Keep the three submissions available for diagnosing retries, but count at most one qualifying request. A building without attributed searches should show insufficient evidence instead of strong coverage.

# 05. Make product matching consistent
**S01.** Extract a pure shared matcher from app/page.js, src/data/productCategories.js and src/utils/productUtils.js. Pass in the current catalog. Use it for autocomplete, search, requests, inventory previews and report coverage.

## Regression fixtures from the bundled catalog
The old paths returned different counts on 45 of 52 alias keys. This measures a code disagreement on an alias list, not a student error rate.

| Submitted text | Finder | Old report | Expected treatment |
| --- | --- | --- | --- |
| Purple Doritos | 11 | 0 | Resolve to Doritos Spicy Sweet Chili. |
| Kit Kat | 48 | 0 | Use the KitKat product ID. |
| Dr Pepper | 42 | 0 | Surface the brand versus diet variant distinction. |
| Energy drink | 29 | 0 | Keep category intent distinct from a specific SKU. |
| Hot Cheetos | 0 | 40 | Review the misspelled alias and flavor. Ask which variety the student means. |
| Perkins | 1 | 0 | Count a building lookup only. |

**S02. Resolve intent.** Prefer an explicit suggestion ID. Normalize case, punctuation, whitespace and supported aliases. Separate product, family, category, building and unknown. A broad “coke” query can match variants for discovery. An exact Diet Coke request must never be fulfilled by Coke Zero. Offer uncertain corrections for confirmation and log the accepted correction.

**S03. Version meaning.** Store stable IDs, matched intent, matcher version, filter and result counts when the search happens. Use product IDs for new data. Keep uncertain historical mappings in an unresolved bucket. Preserve raw historical events under their retention policy.

**Done when** all existing aliases and canonical names run through both consumers with set equality. Independently assert curated expected results for known variants, stale names, ambiguous buildings, empty searches and typos. A new inventory sync must refresh suggestions without reloading.

**Typos to review first.** The alias for “bbq lays” resolves to “barbecue” while the bundled product is “Lays Barbeque.” Check the intended SKU and add a regression pair. Keep product IDs stable when labels change. Avoid silently merging distinct flavors just because their names overlap.

# 06. Separate assortment from availability
**I01.** Treat “usually carries” as a catalog fact and “seen at 8 pm” as an observation. Create new tables or equivalent structures through forward migrations. Preserve existing IDs and relationships.

| Record | Minimum fields and purpose |
| --- | --- |
| Building and machine | Stable building ID, campus, coordinates, floor and access notes. Store machine ID, organization, external ID, source, equipment type, status, payment methods and verified hours separately. |
| Assortment | Machine, product, optional slot, effective start and end, capacity, price, currency, source and confidence. Distinguish planned, previously seen, confirmed and retired. |
| Observation | ID, organization, machine, optional product or slot, kind, source, observed_at, received_at, optional remaining count, moderation state, expiry, deduplication key and superseded record. |
| Current view | One derived state per machine and product with winning evidence, as-of time, next expiry, reason and conflict flag. Derive machine outages independently. |
| Request and review | Request ID, canonical or reviewed text, desired building, optional machine, status, creation time, event link and review history. Never change stock because someone requested it. |

**I02. Backfill.** Treat manual entries as historical sightings with unknown observation time unless a real field date is known. Preserve operator-disabled rows for review. Allow unknown product quantities. Zero is a measured value. Exclude unlocated machines from distance ranking. Verify whether Arts Annex’s empty product array means uninspected or actually empty.

**I03. Constraints and retrieval.** Validate organization ownership and machine/product scope. Allow missing quantities when only presence is known. Reject negative counts, impossible times and quantities above known capacity pending review. Index by organization, machine, product and observation time. Keep the full observation history within the retention window. Expose only the public, derived fields.

**Acceptance.** Rebuilding the view twice at the same time gives the same state. A deployment, file upload or catalog rename never fabricates a recent shelf check.

**Illustrative record.** A student marks a drink found at machine #4. Store a product-scoped sighting with source student, no quantity and an expiry. The same student later reports that the card reader failed. That second observation affects payment guidance only.

# 07. Launch crowdsourced verification
**C01. First interaction.** Put “Did you find it?” on each product result, machine detail and the return from directions. Keep the last machine and product in the current tab so returning students see the correct question once. Make it dismissible. Require no login, email, geolocation or photo.

| Student action | What happens next |
| --- | --- |
| Found it | Record a positive sighting for this item. Show the approximate time and offer Undo. A find does not imply a purchase. |
| Sold out | Record temporary absence. Offer the closest other credible match and directions. Retain the usual listing. |
| Doesn’t carry it | Queue an assortment review. Show an uncertainty label while unresolved. A single report cannot delete a listing. |
| Can’t get in | Ask about the access restriction, then offer an alternative. Keep the item’s stock state intact. |
| Machine broken or payment issue | Record the equipment or payment method affected. Link to the verified service channel when known. Never collect card information. |
| New product or wrong price | Offer catalog suggestions or a bounded correction. Ask the operator to confirm a new item or price before publication. |

**C02. Submission contract.** Use a dedicated acknowledged write for reports and requests. Send a random submission ID, machine, product when applicable, outcome and optional search link. Derive organization and time on the server. Return a receipt, deduplicated status and safe refreshed state. Preserve input on failure. Retries reuse the same key.

**C03. Moderation.** Group repeat submissions by session, machine and item within a configurable window. Supersede a correction from the same session. Protect busy shared networks from blanket throttling. Flag bursts and contradictions. Give reviewers a queue, evidence timeline, accept/reject/resolve controls and an audit trail.

**Done when** a phone user can record a sighting in two taps from the result, recover from offline failure and undo a mistake without inflating a report count.

**Write test.** Submit the same report twice after a timeout. Return the same receipt. A second attempt from that session with a corrected answer should supersede the old one. An administrator can reverse a moderation error without discarding the underlying observation.

# 08. Resolve conflicting stock reports
**C04.** Put the rules in one deterministic function used by search, map, machine detail and analytics. Inject the clock. Store default durations in configuration so the pilot can calibrate them. These proposed windows are hypotheses.

| Evidence | Initial student-facing rule |
| --- | --- |
| Old survey or planogram alone | “Usually stocked here” or “Previously seen here.” Show “Current stock unknown.” Never claim live availability. |
| Recent operator count | Show “Operator reported 6 remaining, 2 hours ago” only when count semantics are verified. Expire after one expected update interval plus an agreed grace period. |
| One recent student sighting | “Reported available 25 minutes ago.” Start with a four-hour lifetime. Two distinct session reports in that window may be labeled “Reported twice.” |
| One recent sold-out report | “Reported sold out 20 minutes ago.” Rank below credible alternatives. Start with two hours and offer a recheck. |
| Conflicting current evidence | Show “Recent reports disagree.” Suppress precise counts and prioritize another verified option. Flag for review. |
| Operator retirement or outage | Remove a retired slot from active assortment or flag equipment unavailable. Explicit restoration requires a newer verified action. |

**Resolution order.** Resolve undo, duplicate and moderation status first. Compare observation times within scope. A newer verified refill or direct inspection clears older stock reports. A later contradictory student report reopens uncertainty. A planogram cannot clear a stockout. Keep machine restrictions separate. If only stale evidence remains, fall back to the known assortment or unknown.

**Expiry and caching.** Include as-of and expiry timestamps. Re-evaluate stale state on page focus and before display, even when a cached response survives expiry. After a successful report, refresh the affected item immediately. Record sync age separately from evidence age.

**Clock test.** An 8 am count of six followed by a 9 am sold-out report should show uncertainty at 9:05. A verified 9:20 refill resolves it. A delayed 7 am file changes history only. A 9:30 edit to a different product leaves the refill time untouched.

# 09. Make the student journey useful
**U01. Search results.** Keep the map and list synchronized. Each card should answer where, how far, access, payment, freshness and what to do next. Give a floor and landmark before directions. Offer a distance sort and a recently checked sort. Label straight-line distance accurately.

**U02. Access and payment.** Support open now, 24-hour access, residential restrictions, DukeCard entry, Food Points, debit/credit and cash as independently verified attributes. Model unknowns, weekly hours, campus time and exception dates. Separate entering the building from paying at the machine. Let students include unknowns without claiming they qualify.

## When the preferred result fails
| Situation | Action on screen |
| --- | --- |
| No matching item | Offer a corrected name, broaden campus, show alternatives and prefill “Request this near…” with a building selector. |
| Only distant or restricted matches | Keep the exact match visible. Offer a nearby substitute and an explicit local request, even if the product is sold elsewhere. |
| A stockout during the trip | Show the next closest suitable machine. Keep the original search attached when the student chooses another destination. |
| A shared link or machine QR | Open the intended product or machine directly. Validate stable IDs and retired locations. Show a useful fallback for old codes. |

**U03. Requests.** Reuse /request?machine=<id> and legacy optional building and campus parameters. Resolve the machine from the active catalog. Reject conflicting context. Allow a building-only request or campus-wide request when unknown. Confirm “Request recorded” after persistence. Track operator receipt separately.

**U04. Accessibility.** Test single-handed use on small screens, large text, keyboard navigation, screen-reader feedback, clear focus and non-color status labels. Never require manipulating a map. Preserve a working list if map tiles or location fail.

**Acceptance walk.** Search while location is disabled, find a usable machine, share it, report no stock and request the item at the desired building. Reopen the link and confirm the same machine appears.

**Example result copy.** “Usually stocked at Wilkinson. Someone reported it sold out 20 minutes ago. See the next closest machine.” Only use this message when the underlying report exists. A quiet machine should never look recently checked by default.

# 10. Connect each search to its outcome
**E01.** Version the event contract in docs/analytics-events.md. Extend the API allowlist, validation, database and tests together. Keep old events readable. Do not manufacture a search link for historic activity.

| Event or record | Contract and trigger |
| --- | --- |
| app_opened | Once per session on each supported entry flow using a shared guard. Store a validated source, campaign, placement and landing route. Separate direct, unknown and untagged. |
| search_performed or no_results_returned | Exactly one terminal event per submitted search. Include search_id, intent type, product or category ID, campus filter, selected origin and desired building if provided, result count, eligible count and nearest distance band. |
| product_clicked and filter changes | Attach suggestion selection, accepted corrections, campus, payment and access changes to the relevant interaction. Filter changes can revise results without counting a second search. |
| machine_clicked and directions_clicked | Send machine, destination building, rank, distance band and optional search_id. A direct directions tap can skip machine detail. Map browsing without search stays unlinked. |
| Product request or availability report | Store the receipt as the source of truth. Emit one analytics record per accepted action. Include requested location and link to the search if known. |
| Alternatives and follow-up | Record alternatives shown, selected product, intent type, outcome prompt shown, response or dismissal. Distinguish explicit alternatives from subsequent searches. |

**E02. Context.** Every event carries a unique event ID, schema version, random tab session, coarse device class and server timestamp. Server stamps organization. Keep origin, requested building, first result, selected destination and campaign placement in distinct fields. Use local distance bands without coordinates. Unknown remains null.

**E03. Integrity.** Debounce suggestions without counting keystrokes. Deduplicate retries by event ID and handle out-of-order events. Keep search usable when tracking fails. Check success for user-initiated writes. Tag internal testing separately and exclude synthetic rows from operational aggregates.

**One linked journey.** A student chooses a product suggestion, receives three results, gets directions without opening details and reports a find. Persist one search, one selection, one directions event and one response. The linked search counts as engaged with zero detail taps.

# 11. Define the numbers before charting
**E04.** Use the same definitions in cards, charts, PDFs, CSV downloads and demo fixtures. Use Duke local time, America/New_York, for daily and hourly bins. Store instants in UTC. Show the reporting window, coverage, timezone and data cutoff.

| Metric | Calculation and interpretation |
| --- | --- |
| Search volume | Distinct submitted search IDs across the two terminal streams. Report products, categories, buildings and unresolved terms separately. Retain legacy totals as a separate series where links are missing. |
| No-result rate | Searches returning zero in the selected scope divided by submitted searches in that same scope. A spelling error can be a miss without implying a stocking opportunity. |
| Local gap | Product searches with a known desired area and no eligible nearby match divided by product searches with adequate location and coverage data. Split distance, access, stockout and missing assortment. Show unknowns. |
| Search engagement | Distinct searches with at least one linked machine view or directions tap divided by submitted searches. Show each action’s rate separately. |
| Confirmed finds | Weekly distinct searches with a positive report. Report outcome responses divided by prompted searches, then finds divided by resolved product outcomes. Separate access failures. |
| Explicit demand | Distinct session, product and desired-location combinations in the period. Preserve raw requests separately. A miss plus request counts once for combined reach. |
| Reliability | Compare the state shown before a visit with a later usable response. Report contradictions, agreements and response coverage. Distinguish self-reports from independent field audits. |

**Validation fixture.** Four submitted product searches yield two misses. One successful search opens five machines, the other goes directly to directions. One miss prompts a request. Expect 50% no results, 50% engagement, 25% directions and one request. Searches remain four.

**Reporting guardrail.** Show sample size and excluded unknowns beside every rate. An empty denominator displays “Insufficient data.” A session is a tab-level estimate. Do not label it a student, purchase or returning visitor.

# 12. Measure distribution separately
**A01. Founder dashboard.** Use source tracking already in app/page.js. Replace the existing flyer’s untagged QR with distinct, first-party URLs. Its current destination lacks src. The repo’s scripts/make-qr.mjs accepts a URL but reuses the output filename. Give every variation its own file and manifest entry.

| Example destination | Intended measurement |
| --- | --- |
| /?src=perkins_board_a | Sessions from one placement near Perkins ePrint. |
| /?src=wilkinson_board_b | A separate placement and message test where approved. |
| /?src=quad_chat | Residence community link. A forwarded link keeps the campaign source. |
| /request?machine=4&src=machine_4 | Machine request landing. Verify that ID 4 still maps to the correct equipment before printing. |

**A02. Metrics.** For each source, show landing sessions, sessions searching, directions, requests, prompted responses, finds, printed copies and days displayed. Compare the percentage of landing sessions with a find and finds per active poster-day. A recorded visit cannot measure scans that never loaded the page.

**A03. Campaign test.** Hold the copy constant across the first placements. Then rotate two headlines through comparable boards on equivalent days. Record placement, approval, creative, dates and removal. Review response rates and direct traffic before attributing differences to the message.

**A04. Separate campaign bias from demand.** A flyer by a machine attracts its own audience. Compare local request counts with local searches and the share from each source. Suppress tiny groups. Never infer a person’s physical location from a URL.

**Print check.** Add “Created by Sarthak Agrawal” and a readable web address. Scan every final printed QR on two phones. Confirm the correct destination, preserved parameters and one source event. Repeat on /request, after a redirect, on reload, with storage restricted and after opening a fresh tab.

**Launch decision.** Keep a placement if it produces verified useful trips consistently. If visits are high and searches low, inspect the landing experience. If directions are high and reported failures are high, audit that area’s inventory and access before expanding promotion.

# 13. Make inventory imports safe
**D01. Keep the existing CSV preview and Nayax adapter.** Add separate ingestion modes for assortment, availability snapshots, sales transactions and replenishment events. Require the operator to resolve ambiguous columns such as “qty.” Never derive remaining units from a sales column.

| Input | Normalization and handling |
| --- | --- |
| Planogram | Record products assigned to slots and effective date. Change normal assortment only. Missing availability remains unknown, including Nayax planogram entries currently marked true. |
| Stock snapshot | Map provider, external machine, slot, SKU, remaining units, optional capacity and observed time with zone. Zero is valid. Sum distinct slots only when their coverage is known. Flag incomplete totals. |
| Sales | Require a valid product and machine mapping, sold_at, units, currency and price basis for revenue. Prefer source transaction IDs. Quarantine unresolved or ambiguous duplicates. |
| Refill or removal | Persist effective time and whether the value is a delta or verified post-service count. Omitted rows in a partial file never mean deletion or zero. |

**D02. Pipeline.** Authenticate, scope to organization, stage, normalize, validate, preview differences, commit atomically, refresh derived state and audit. Match by organization, provider and external ID. Show a human mapping step for name-only matches. Do not guess across adjacent machines. Use a database sequence for new machine IDs while retaining existing IDs.

**D03. Retry safety.** Store import identity, source-specific row identity, file digest, schema version and counts. Reject exact replays. Detect overlaps across exports. Use a source ledger for corrections, reversals and reprocessing. A provider with no stable transaction key needs a reviewed reconciliation rule before revenue reporting.

**Acceptance.** Reimport a file and then an overlapping file. Only new sales contribute. A late snapshot cannot overwrite newer stock. A failure after staging leaves the published catalog intact. Two slots for one product survive ingestion. Missing coordinates never create a map pin at zero. Preview redactions and rollback are tested with fictional organizations.

# 14. Get better data without delaying launch
**D04. Ask for a small pilot.** [Duke Vending](https://www.dukestores.duke.edu/index.php/vending/) names Canteen as a food vending supplier. You remember Canteen and Pepsi branding. Record those as field clues until the responsible operator, route and management system are verified separately for food and drinks.

[Canteen’s SmartService overview](https://www.canteen.com/vending/) describes six-hour updates on sales and service. Duke-specific coverage, inventory accuracy and permission to share those records are open questions. A payment reader or logo alone does not identify an inventory provider.

| Preferred input | Ask for and verify |
| --- | --- |
| Read-only API or approved feed | Confirm scope, equipment IDs, freshness, slot meanings, estimated versus sensed units, update cadence, terms and permission to display public statuses. |
| Scheduled file | Start with a redacted sample for 5–10 machines. Accept an approved delivery channel such as a secure folder or SFTP. Agree on full versus partial semantics. |
| Weekly product list | Obtain machine ID, building, assigned product and effective date. Maintain the usual assortment while students verify current availability. |
| No data access | Ask for operator contacts, permissible QR placement, machine identifiers and the restocking schedule. Continue manual checks and crowdsourcing. |

**D05. Schedule only verified connectors.** Implement fixtures and configuration first. Poll at the permitted source cadence. Prevent overlap, use bounded retries and alert on missing files, late updates, unexpected row changes or unmapped inventory. Keep the last valid snapshot with its original timestamp. Expire claims independently of job success.

**Evidence before enabling.** Compare a sample export with a physical walk-through. Confirm three cases with the operator, including a sold-out slot and a refill. Document rights, revocation, storage and contact ownership. No customer, payment or personally identifiable transaction data is needed.

**If access stalls**, give the partner a sample discrepancy report and a limited pilot proposal after the first student feedback cycle. Preserve a usable service indefinitely without a feed.

**Fallback staffing.** Assign small routes to volunteers who already visit those buildings. Start with stale listings that receive directions taps and recent contradictions. A four-machine route per volunteer would take 16 volunteers for all 64 entries. Recheck lower-traffic sites on a rotating basis.

# 15. Simulate better product placement
**G01. Start with the offline coverage prototype.** Reimplement its calculation as a tested pure function in the operator app. It can run before student traffic exists. Label this mode “Geographic coverage.” Add a separate mode weighted by observed demand only when evidence exists.

## Reproducible catalog example
Use 52 building points, each the mean of that building’s machine coordinates. Calculate great-circle distances in feet. With a 1,000-foot limit, count a building only when the best available distance changes from above the limit to at or below it. Use exact catalog labels for this fixture.

| Product | Machines | Buildings in range | Example new placement | Gain |
| --- | --- | --- | --- | --- |
| Monster | 11 | 42 | Fitzpatrick Center, #57 | +6 |
| Doritos Spicy Sweet Chili | 11 | 46 | Law School, #40 | +3 |
| Fairlife Core Power | 3 | 24 | Blackwell, #32 | +17 |
| Celsius | 22 | 50 | Admissions, #55 | +1 |
| Diet Coke | 39 | 51 | Best eligible candidate | 0 |

Exclude existing carriers and machines with no listed items as candidates in this fixture. Break ties by total distance saved across buildings. The example ignores access and machine type. A residence hall can appear geographically attractive while serving few eligible visitors.

**G02. Production controls.** Choose product, date, opening hours, distance threshold, machine type and campus. Show map and accessible ranked list, before/after coverage, affected buildings and uncertainty. Check beverage compatibility, restricted doors, refrigeration, competing slots, operator agreements and unknowns before recommending any site.

**G03. Demand weighting.** Weight newly covered origin buildings by distinct local requests or product-seeking sessions, using one declared definition at a time. Report unlocated demand. Recompute marginal gains after each additional placement so overlapping gains count once. Estimate new machine sites only when persistent demand remains outside the existing network.

**Fixture test.** At 1,000 feet, adding Monster at #57 newly covers Wilkinson, Teer, Levine Science Research Center, Tel-Com, Reuben Cooke and Old Chemistry. At a different limit recompute the baseline first. For cumulative placements, assert that the number of newly covered buildings never exceeds the original gap.

# 16. Understand what happens after a miss
**H01. Search recovery.** Begin a short analysis window after a miss, initially five minutes within the same session. Link explicit follow-up actions by search_id first. Mark time-based associations as inferred. Keep the original failure and the eventual outcome separately.

| Pattern | Classification and use |
| --- | --- |
| Diet Cok → Diet Coke | Probable correction. Review the alias. Avoid treating Diet Cok as a new product request. |
| Miss → remove campus filter → directions | Geographic recovery. Retain the original gap and final destination. |
| Red Bull → offered Monster → directions | Explicit alternative pursued. Report the offer set and selection separately from a later purchase. |
| Red Bull → independent Celsius search | Possible substitution. Keep separate from explicit selections. |
| Miss → request → leave | Explicit local request plus one unresolved attempt. Never count two people. |
| No later event | No observed recovery. The student might have found something elsewhere. |

**H02. Alternatives.** Show exact matches first. Offer up to three compatible suggestions with distance, access and evidence age. Preserve dietary preferences where known. Avoid unverified allergy or nutritional claims. Log impressions, choice and subsequent actions. Show selection rate per offered alternative, alongside offer count and display rank.

**H03. Distance sensitivity.** Define non-overlapping feet bands using 250, 500, 1,000 and 2,000 as boundaries. Keep unknown separate. Divide distinct searches with linked directions by eligible searches in each nearest-distance band. Show sample size and filter by category or hour. Distinguish distance to a selected machine from distance to the nearest result. A click cannot establish distance walked.

**H04. Product affinity.** Count distinct co-search sessions once per unordered pair. Remove aliases, corrections and likely replacements. Divide the observed joint share by the product of each item’s session share to calculate lift. Require support across multiple days and a minimum count before suggesting joint placement. Label co-search patterns as exploratory.

**Acceptance.** A corrected spelling followed by a successful search contributes one recovery and zero substitute pairs. Selecting an offered alternative contributes one explicit choice, even if it generates a new search. Keep impression and follow-up data so a highly ranked offer is not mistaken for an unbiased preference.

# 17. Design the operator dashboard
**O01.** Expand the current operator navigation incrementally. Reuse layout, date controls and drilldowns. Each view should support empty, loading, partial, stale, permission-denied and retry states. Carry scope through drilldowns, print views and exports.

| View | Question and interaction |
| --- | --- |
| Overview | What changed and what needs attention? Surface response coverage, overdue checks, local gaps, data health and the next three actions. |
| Demand | Which products, families and categories have growing interest? Drill down by product, hour, origin, request and no-result reason. |
| Geography | Where would one placement improve access? Compare locations and preview the impact from §15. |
| Consumer behavior | Which misses recover? Inspect explicit substitutions, inferred paths, distance bands and product affinity. |
| Machine performance | Which machines disappoint students? Review stock gaps, equipment reports, evidence freshness, revenue and the moderation queue. |
| Recommendations and experiments | Inspect the evidence, accept, defer or reject a suggestion, then launch and track a trial. |
| Reports | Generate building, campus and operator summaries. Include scope, cutoff, definitions, exclusions and assumptions on screen and in print. |
| Inventory and integrations | Keep direct edits, reconciliation, source health and import history. Give staff a verified refill and correction workflow. |

**O02. Emerging demand.** Retain the 7-, 14- and 30-day controls. Add a comparable prior window, weekday/time slices, exam-period annotations and changes per 100 qualifying searches. Display raw counts and relative shares together. Mark a zero baseline “new.” Suppress small groups and show inadequate evidence when a launch or missing data skews the comparison.

**O03. Consistency.** Use one tested aggregation layer for dashboard, item detail, printable report, demo generation and aggregate CSV. Paginate with a stable timestamp and ID ordering or aggregate in the database. Report incomplete data explicitly. Validate with a fixture exceeding the API page limit.

**O04. Monthly publication.** Generate a dated draft containing the top searches, unmet local requests, high-interest sites, peak hours, changes, limitations and trial decisions. Save an immutable aggregate snapshot for reproducible exports. Require human review before sharing. Keep the founder’s campaign data out of operator exports.

# 18. Measure stockouts and sales
**V01.** Preserve observed inventory states over time. Distinguish an isolated report, a verified count, an inferred interval and a gap in monitoring. Calculate intervals from the evidence available at the time. A catalog update today must never rewrite last month’s supply history.

| Analysis | Calculation and decision |
| --- | --- |
| Frequency and duration | Count observed transitions into zero stock. Display elapsed time from first observed zero to next confirmed positive, bounded by checks. Flag unresolved starts, ends and gaps. |
| Unavailable demand | Count distinct applicable searches during verified unavailable intervals. Show possible gaps separately. Divide by searches with known stock exposure. |
| Restocking and recovery | Compare refill timing with peak demand. Compare confirmed finds and directions for similar hours before and after refills. Identify prolonged waits. |
| Sales-adjusted stock | Start with a verified count, add verified refills, subtract valid sales and apply recorded adjustments. Flag gaps, unexplained negative balances and stale estimates. Reconcile to the next count. |
| Depletion and allocation | Only after reliable histories, model sales per in-stock hour by weekday. Backtest against a simple recent-rate baseline. Suppress predictions with inadequate evidence. Test an extra slot where shortages recur. |

**V02. Demand versus sales.** Join by organization, machine, product and explicit time window after resolving IDs. Roll up to a building only at compatible grains. Display units, revenue, in-stock hours, local intent and missing coverage. Aggregate sales cannot link a transaction to a particular search session.

**How to act.** High demand with low sales calls for checking stock, pricing, access and visibility. High demand with strong sales suggests protecting supply. High sales with low search activity can reflect habitual or impulse purchases. Only consider replacing a weak item when availability and sales were measured reliably.

**Acceptance.** Reproduce one known refill, one unknown interval and one replayed transaction. A missing feed must never turn a machine into a zero-sales or zero-stock observation.

# 19. Rank actions and explain the evidence
**R01.** Replace the fixed request boost and two-machine rule with candidate actions tied to a product, place, time range and reason. Keep a simple count-based baseline for comparison. Prioritize fixing uncertain inventory and spelling problems before suggesting a new slot.

## Illustrative scoring model
| Factor | Starting weight | Signal to calculate |
| --- | --- | --- |
| Local gap | 30% | Unique relevant sessions lacking an eligible option, excluding requests already counted below. |
| Local requests | 25% | Distinct session, product and desired-building requests. |
| Additional coverage | 15% | Marginal geographic or demand-weighted benefit. Label the chosen version. |
| Distance sensitivity | 10% | Association between distance and lower engagement, adjusted for sparse bands. |
| Trend | 10% | Change in share across comparable periods. |
| Comparable sales | 10% | In-stock sales rate at similar eligible machines, when available. |

**R02. Calculation.** Scale each supported factor to 0–1 within a comparable cohort. Compute 100 times the weighted mean of available factors. Show coverage of weights and model version. Keep sales-free comparisons separate. Require local evidence, disclose missing factors, and mark thin samples “collect more evidence.” Start with five distinct sessions across three days as a review threshold, then validate. Never interpret the score as a probability.

**R03. Explain and act.** For every suggestion display source counts, counterevidence, access, nearest alternative, freshness, uncertainty and a trial action. Support add, rotate, expand, refill earlier, adjust slots, investigate a new site and schedule a seasonal change. Record operator decisions and reasons.

**Revenue scenarios.** Estimate possible gross sales as eligible unresolved sessions × assumed conversion × price. At $2.50 and 1,000 such sessions, 5%, 15% and 30% imply $125, $375 and $750. These are scenarios before displacement. Use one configurable assumption set in demo and production. Hide revenue when scope or pricing is unclear.

**Score test.** With local gap 0.8 and request evidence 0.6 as the only two eligible inputs, the score is 100 × (30 × 0.8 + 25 × 0.6) / 55 ≈ 71. The evidence covers 55% of weights. Show both numbers and avoid ranking this beside a complete six-factor score.

# 20. Prove a stocking decision helped
**X01.** Turn each accepted recommendation into an experiment record. Store the hypothesis, owner, scope, product added, displaced product, placement, start and end, baseline, comparison machine, primary metric, guardrails and planned review date before making the change.

## Example trial at Fitzpatrick
A Monster placement is a geographic hypothesis from the ZIP. Before proposing it, verify local requests, machine compatibility, current assortment, access and operator willingness. Pick an available equivalent product if those checks fail.

| Stage | Action |
| --- | --- |
| Prepare | Agree on a primary measure such as total machine revenue per open day. Match a comparison machine on traffic, hours, inventory and pre-trial trend. Document other planned changes. |
| Baseline | Aim for four comparable weeks if volumes allow. Verify sales completeness and record stockouts, holidays, exams, price changes and nearby alternatives. |
| Run | Change one decision. Record the actual installation and slot capacity. Review weekly for outages, missing feeds, lost capacity and unexpected substitutions. |
| Analyze | Compare before/after changes against the comparison machine. Inspect category and nearby-machine totals for displaced demand. Include observation days, uncertainty and limitations. |
| Decide | Record expand, continue, revise, reverse or inconclusive. Save the reason. Reverse the change if the operator’s agreed guardrails fail. |

**X02. Worked example.** If trial revenue goes from $60 to $67 per open day while a comparable machine moves from $54 to $57, the adjusted change is ($67 − $60) − ($57 − $54) = $4 per open day. This fictional comparison is sensitive to traffic differences. It cannot by itself prove causality or profit.

**Without sales access**, use local gaps and confirmed-find rates as service outcomes. Report how many students responded and whether exposure changed. Do not claim incremental revenue. Track all trials, including failed or inconclusive ones, when evaluating recommendation quality.

**X03. Case study output.** Generate a one-page summary with prediction, actual change, baseline, comparison, missing data, total and category results, operational cost, caveats and operator decision. Require partner review before including their name or numbers in a public pitch.

# 21. Extend verification and retention
**F01. Field audit.** Start with a phone-friendly checklist that works without photos. Identify the physical asset from its label, record the building, floor, landmark, equipment type, visible service contact, verified payment methods, access and visible assortment. Separate multiple cabinets at one stop. Mark opaque slots unknown. Track the check time per product.

**F02. Assisted photography.** No historic training images are assumed. For an optional internal tool, capture a new photo of an authorized machine face. Exclude people, badges and payment screens. Remove location metadata, use restricted temporary storage and disclose any external processing. Keep manual entry available.

| Step | Review requirement |
| --- | --- |
| Detect | Identify visible slots, likely package, price and readable selection label. Mark glare, occlusion, uncertain flavor and opaque machines. |
| Compare | Match against canonical candidates. Show the old and proposed inventory side by side, including unrecognized items. Never infer units behind the front package. |
| Commit | A reviewer accepts or edits each change. Write sourced observations, preserve prior state and support undo. Delete temporary media on the agreed schedule. |
| Evaluate | Use independent hand checks across machine types. Track false additions, false removals, missed items, review time and cost before inviting public submissions. |

**F03. Favorites and sharing.** Save favorites locally with clear remove and reset controls. Keep them separate from analytics identity. Share stable product, machine and building URLs without location or session parameters. Resolve renamed and retired IDs.

**F04. Restock alerts.** Begin with an in-app watch list. Trigger only on a new credible positive following a known absence. Send once per transition. Add optional browser notifications later with explicit consent, revocation, quiet hours, endpoint protection, deletion and revised disclosures. No mandatory signup.

**F05. Native app decision.** Keep the responsive web experience as the default. Reconsider native distribution only after evidence of repeat need and a capability the website cannot provide adequately.

**Field test.** Time one route using the manual checklist. Repeat a comparable route with assisted photos. Have another person verify discrepancies. Keep the new workflow only if it saves reviewer time without increasing incorrect public listings.

# 22. Protect students and operator data
**P01.** Preserve anonymous, account-free search. Give the student a building picker before asking for location. When permitted, compute proximity in the browser. An inferred area for analytics needs separate clear disclosure and choice. Avoid raw coordinates, contact details, movement trails and persistent identifiers in events, URLs, logs and exports.

**P02. Minimize collection.** Prefer known IDs and enumerated responses. Limit free text, discourage personal details, redact before persistence, and keep unreviewed strings out of public results. Define retention and deletion jobs before launch. A proposed pilot default is 30 days for sanitized unresolved text and 90 days for event-level analytics, followed by anonymous aggregates. Align final windows with operator agreements and public copy.

**P03. Aggregate responsibly.** Start with a minimum of ten distinct sessions for shared public cells. Suppress rare cross-filters and totals that reveal hidden cells. Keep internal moderation separate from public reports. Never publish small dorm/time combinations. Review privacy, terms and operator disclosures whenever source data, consent or recipients change.

## Enforce scope in the database and API
| Boundary | Required local verification |
| --- | --- |
| Anonymous | Read approved published catalog fields only. Validate reports and requests through scoped server writes. Reconcile legacy anonymous insert policies with the new validated write path. |
| Operator | Verify membership server-side and in row-level policies. Check machine ownership for each write, report and import. Filter all operator views by authorized organization, including preview queries. |
| Founder and jobs | Keep privileged credentials server-side. Use minimal job permissions, redacted logs and scoped audit records. Limit founder analytics separately. |
| Deployment | Verify migration state, organization assignment, public deployment mapping and role tests before another operator. A missing organization after cutover must fail safely. |

**P04. Trust checks.** Document hosting and map-provider behavior accurately. Test the public response shape, denial of cross-organization writes and private reads, moderator actions and audit persistence. Keep production exports and credentials out of fixtures and source control.

# 23. Test and release in small increments
**Q01. Baseline.** Use the checkout’s compatible Node and npm versions and lockfile. Run npm ci in a clean environment, then npm test, npm run lint and npm run build as supported. Record actual results. If lint is interactive or misconfigured, establish a working equivalent and document it. Never disable checks to get a green result.

| Test layer | Minimum evidence for release |
| --- | --- |
| Unit | All alias fixtures, category boundaries, exact products, conflict/expiry clock tests, distance units, deduplication, rates, scoring, slots and ingestion semantics. |
| Database | Fresh install and upgrade from a legacy fixture. Compare row counts and keys. Test two fictional organizations, a nonmember and anonymous access. Exercise rollback, retries and audit persistence. |
| API | Validate IDs, ranges, source and ownership. Test duplicate submissions, expired evidence, delay, unavailable services, stale cache and failed confirmation. |
| Browser | Mobile and desktop, keyboard, screen reader labels, denied location, disabled storage, delayed live catalog, deep link, no results, directions, back navigation, undo and retry. |
| Reports | Reconcile full and building scopes. Use a large fixture, dates spanning daylight saving, missing evidence and no-sales mode. Inspect printed pages and synthetic labels. |
| Field | Verify machine identity, floor instructions and displayed claims with a human visit. Scan physical QR proofs. Document mismatches and corrections. |

**Q02. Rollout.** Separate controls for crowd writes, public evidence labels, analytics v2, imports and experimental recommendations. Introduce additive columns and backfill before switching readers. Shadow-compare old and new outputs. Rehearse a restore on disposable data. Never replace a live database with a demo catalog.

**Q03. Recovery.** Monitor request failure, duplicate rate, inventory lag, report conflicts, unresolved mappings and missing events. On implausible stock, disable the affected feed and recompute from trusted history. If public labels fail, revert to dated usual assortment. Keep search, map and directions usable. Preserve facts and write an incident note.

# 24. Start the Duke partnership now
**Sarthak’s first conversation.** Contact Duke Vending at dukevending@duke.edu or 919-684-8363. Ask who controls the snack and beverage assortments, who can approve a small trial and how to reach the local account manager. Confirm Canteen and Pepsi responsibilities separately.

## Draft email for review
**Subject — Duke student building a campus vending finder**

Hi Duke Vending team,

I’m Sarthak Agrawal, a Duke student. I built [Munchr](https://www.munchr.app), a free website that helps students find a snack or drink in a nearby vending machine. It started when I went looking for a Diet Coke during finals and ended up walking down Science Drive.

I visited machines across campus and wrote down what I saw. That gave me 64 listings across 52 buildings, but there’s a limit to how long a one-time survey stays accurate. I’m adding a way for students to report what they find.

Could we talk for 15–20 minutes about how product selections change and whether a small pilot would be possible? Even a periodically updated list of products at a few machines would help. In return, I’d be happy to share an aggregate summary of what students request in those buildings.

Thanks,  
Sarthak Agrawal

## Use the meeting to secure one next step
- Ask when selections change, what data is already exported, and what would justify adding or replacing a product. Show a labeled synthetic example and one coverage simulation.
- Propose a four-week verification pilot at 5–10 machines. Ask permission for machine-specific QR codes. Agree on public fields, a contact and a review date. Leave payment and customer records out.
- Follow up once after a working week, allowing for winter break. If routing stalls, contact [Duke University Stores](https://www.dukestores.duke.edu/) at dukeuniversitystores@duke.edu. Record the outcome and continue field verification.

**Meeting record.** Capture the decision maker, responsible operator per machine, allowed data, update schedule, promised next step and follow-up date. Ask how success affects a budget or stocking decision. Avoid proposing a price until you know what improvement they value.

# 25. Run the launch as a field test
**Before returning.** Arrange introductions through [Duke I&E mentorship](https://entrepreneurship.duke.edu/startup-support/mentorship/) or ask [LAUNCH](https://entrepreneurship.duke.edu/startup-support/launch-early-stage-founders/) at amy.linnane@duke.edu about retail operations expertise. Recruit 5–10 testers through [Quad and House Councils](https://students.duke.edu/living/housing/student-leadership/councils/), engineering groups and friends. Assign small voluntary recheck routes. Keep operator work independent.

**First week back.** Verify a mix of study, engineering, gym and residential sites. Start with Perkins, Wilkinson, Fitzpatrick, a gym and one residential area after confirming access. Observe ten students using Munchr unaided, including someone with location disabled. Ask what happened on their last unsuccessful snack trip. Fix the largest causes of wasted walks.

**Distribution.** Follow [Duke’s posting policy](https://students.duke.edu/belonging/space-finder/events-and-activities-policy/). Identify the responsible person, use designated boards, check building rules and remove non-event flyers after one week. [Duke Libraries](https://library.duke.edu/using/policies/advertising-and-posting-flyers) lists boards by Perkins ePrint, the Link corridor and Bostock’s Multimedia Project Studio. Obtain permission before putting anything on equipment.

**Message to share.** “I built Munchr after hunting for a Diet Coke during finals. Search for a snack, see where it’s usually stocked and tell us what you find. It’s free and there’s no signup. Try munchr.app.” Use the tagged link for each group. Keep access account-free and focus on the student’s next trip.

**Weeks two to four.** Review source performance and bad trips weekly. Initial stretch goals are 1,000 sessions, 1,500 submitted searches, 250 directions actions, 75 requests, 100 confirmations, 20 interviews, five institutional conversations and one pilot candidate. These are planning targets. Track confirmed finds, response coverage and discrepancies first.

**Months two and three.** Share a monthly, privacy-reviewed report with partners. Pitch a verified story to student government or The Chronicle when enough evidence exists. Run one trial, report uncertainty and ask who owns the budget. Explore campus licensing and operator-wide offerings before sponsored placements or another university. Expand only with repeatable inventory updates, measured benefit and tested organization isolation.

## What would justify expansion?
Repeat a second stocking decision with the same partner and document how many staff minutes inventory upkeep requires. If the value is primarily student convenience, test a university license. If operations improve measurably, explore an operator rollout across sites or a branded finder. Defer sponsorships until disclosures and ranking independence are clear.

# 26. Delivery checklist and decision gates
Use these releases in order unless a dependency is already verified. The student pilot can launch after R3 with unready integrations disabled. Human outreach begins immediately. Every ID refers to the preceding sections.

| Release | Work and exit evidence |
| --- | --- |
| R0. Baseline | §02, Q01. Reproduce B01–B14 or document which have already changed. Create fixtures, a traceability checklist and local verification instructions. |
| R1. Truthful catalog | S01–03, I01–03, F01, B01–04, B06, B13, P01–04. Preserve IDs, show unknown stock honestly, fix catalog and scope inconsistencies, and prove safe fallback and permissions. |
| R2. Crowd pilot | C01–04, U01–04, B05, E01–03. Demonstrate report, undo, correction, moderated conflict, directions, local request, retry and expiry end to end. Keep advanced filters hidden until verified. |
| R3. Launch evidence | E04, A01–04, B07–11, Q02–03. Reconcile reports, instrument sources and test the printed journey. Start the controlled launch in §25. |
| R4. New analysis | G01–03, H01–04, O01–04. Reproduce catalog coverage, recoveries, behavior and trends. Demonstrate unknown and small-sample states. |
| R5. Operator data | B12, B14, D01–05, V01–02. Test replay, mapping, reconciliation, schedules and downtime using fixtures. Enable real feeds only with authorization and field validation. |
| R6. Decisions | R01–03, X01–03. Explain a sales-free recommendation, simulate a trial and support validated revenue comparisons when data exists. |
| R7. Extensions | F02–05. Use the earlier manual field checklist as the baseline. Add reviewed photo assistance, favorites and consent-based alerts separately. Record the native-app decision. |

**Close each release** with changed files, migrations, tests, screenshots where relevant, limitations, recovery steps and the next runnable task. Record trial partners and external permissions separately. Keep the build moving on local fixtures whenever access is pending.

**Handoff format.** For every work ID, track status, owner, implementation path, test name, evidence, open dependency and next action. A mocked integration can be locally verified while its production connection remains pending. Never close an entire release on the strength of a working UI alone.

