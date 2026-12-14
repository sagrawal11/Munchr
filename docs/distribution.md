# Distribution: QR codes and placements

Every printed code, chat link or machine sticker is its own variation, so its visits show up as its own
source (spec §12, A01). A visit records `app_opened` with `query` = `src`, `campaign` = `c`, `placement` = `p`
and the landing route; see `docs/analytics-events.md`.

## Make a code

```
node scripts/make-qr.mjs perkins_board_a '/?src=perkins_board_a'
node scripts/make-qr.mjs quad_chat '/?src=quad_chat&c=fall'
node scripts/make-qr.mjs machine_4 '/request?machine=4&src=machine_4'
```

Each run writes `public/qr/<id>.png` (1400px) and `public/qr/<id>.svg` and adds an entry to
`public/qr/manifest.json`. The script refuses:

- anything off www.munchr.app, or without a `src` slug (its visits would arrive untagged)
- `c=` or `p=` values tracking would drop (lowercase letters, digits, `_` and `-`, up to 40)
- a machine ID that isn't in the catalog; for one that is, it prints the machine to check against the live
  catalog before printing
- an existing id with a new destination (a code on a wall can't change, so make a new id) and two ids with the
  same URL (they'd be indistinguishable)

Running the same id and path again regenerates the same files and leaves the manifest alone.

`munchr-flyer-qr.*` (`?src=flyer`) is the one code on every flyer made before 2026-12-14. It stays so those
flyers keep working, but it can't tell placements apart.

## After printing

Fill in the entry by hand: `creative` (which headline or design), `approved` (date permission was given, no
names), `copies`, `posted` and `removed` (dates). A03 needs these to compare placements on equal days.

## Sources page (A02)

`/operator/sources` lists every landing source in the period (7 to 90 days) with what its tabs did. A tab is
credited to the `src` it opened with (`app_opened`); everything it does after that counts for that source.

| Column | Meaning |
|---|---|
| Landing sessions | Tabs that opened with this source |
| Searching, Directions | Of those, tabs with at least one search, or one directions tap |
| Requests, Prompted responses, Finds | Raw counts of product requests, "Did you find it?" answers and "found" answers, as sent (an undo isn't subtracted) |
| Sessions with a find | Share of landing tabs with at least one find, shown with its count |
| Copies, Days up | From the manifest, counted inside the period only. Missing copies or posting date = no poster-days |
| Finds per poster-day | Finds ÷ (copies × days each copy was up). "Insufficient data" when there are no poster-days |

Tabs with no recorded landing (before the event contract, or tracking blocked) are counted apart, never guessed.
A visit is only recorded once the page loads, so scans that never loaded can't be counted.

## Campaign bias in a building's report (A04)

A building's printable report (`/operator/report`, pick the building) shows where its searches and its requests
came from, by the link or code each tab opened with. A sticker on a machine draws its own crowd: if most of a
building's requests come from its own sticker, that's the sticker's audience as much as the building's demand.
A tab counts for a building only because it said where it was or asked for that building, never because of the
link it opened. Sources with fewer than 5 tabs are folded into "Smaller sources".

## Print check (human, §12)

Put "Created by Sarthak Agrawal" and a readable web address on the piece. Scan every final printed code on two
phones and confirm the destination, that the parameters survive, and that one source event is recorded. Repeat
on /request, after a redirect, on reload, with storage restricted and in a fresh tab.

Checked locally on 2026-12-14 (desktop browser, not phones): `/request?machine=4&src=machine_4` opens the
Wilkinson request with one `app_opened` (source `machine_4`, route `/request`). A reload adds nothing, a fresh
tab counts as a new session, and blocked storage still records the visit and keeps `?test=1` as test traffic.
