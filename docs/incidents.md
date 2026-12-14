# Incidents (Q03)

What to do when `/operator/health` says "Act now", when students say a label was wrong, or when part of the app is
down. The switches named here are in [rollout.md](rollout.md).

## First, always

- **Keep the facts.** Don't delete, overwrite or "fix up" rows in `observations`, `analytics_events`,
  `product_requests` or `audit_log`. Hold, switch off or supersede instead, so what happened can still be read
  back later. The database has no delete policy on observations for this reason.
- **Keep search, map and directions up.** They work without tracking, reports or live labels: checked with
  tracking blocked, reports failing, the evidence view missing and the catalog API down (the saved, dated
  survey takes over). Switch the failing piece off rather than the app.
- **Start the note** (template below) when you start, not after. Times in Duke time.

## By signal

| Signal | Likely cause | Do |
|---|---|---|
| Lost events | `/api/track` failing (database down, a migration missing, rate limits) or sends blocked | Read the host's function logs for `Track route error` and `Supabase insert error`. A missing column is handled by the route; a missing table or permission isn't. Reports for the affected hours are low, so say so on any report shared from them. |
| Duplicate events | Something in the app sends the same event twice | Find the event type and page in the data, fix the code, ship. The duplicates stay; reports dedupe searches by search id. |
| A feed held, stale or delayed | An import or integration sending bad or late rows | If its rows are implausible (held share high, or students and field checks contradict it), set `MUNCHR_HELD_SOURCES` to that feed and redeploy. Labels fall back to the other sources on the next read; the rows stay for review. Fix the feed, then remove it from the list. |
| Conflicting reports | Real disagreement, a mislabeled slot, or one person reporting wrongly | A field check settles an item. If one source is wrong across many items, hold it as above. |
| Unresolved searches | Names or aliases the catalog doesn't know | Add the product or alias; past searches keep what they were recorded as. |
| Public labels wrong everywhere | A bug in evidence or labels | Set `MUNCHR_EVIDENCE_LABELS=0`. Items read "Previously seen here. Current stock unknown" under the machine's dated item list until it's fixed. |
| Bad reports flooding in | Abuse or a broken prompt | Set `MUNCHR_CROWD_WRITES=0`. Students are told reports are paused; nothing is stored meanwhile. |
| Request failures | Host or database outage | Not stored in Munchr. Check the host's status and logs for 5xx from `/api/track`, `/api/submit` and `/api/machines`. |

If data has to be put back, use the restore in [rollout.md](rollout.md#restore) on a new target and compare
fingerprints. Never restore over the live database.

## Incident note

Copy this into `docs/incidents/YYYY-MM-DD-short-name.md` (create the folder on the first one). Facts only; no
student names, emails, device details or free text from reports.

```
# <What broke, in a few words> (<date>)

- Noticed: <when, Duke time> by <signal or person>
- Affected: <which pages, feeds, machines or reports; from when to when>
- Students saw: <what the app showed them>
- Done: <switches set and when, with who set them>
- Data: <rows held, superseded or missing; nothing deleted>
- Reports affected: <which numbers and date range, and whether anyone was sent them>
- Cause: <what actually went wrong, once known>
- Fixed: <change and when it shipped; when switches went back>
- Follow-up: <what would catch it sooner or stop it>
```
