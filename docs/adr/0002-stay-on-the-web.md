# ADR 0002 — Keep Munchr a responsive website, not a native app (F05)

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Students use Munchr to answer one question at the moment they want a snack or a drink: where is it, and is it
there? They come from a link, a QR placement or a search, usually without an account. Operators use the same site
for the dashboard, imports and the field check.

A native app would add store review, two release pipelines, install friction before the first answer, and a
persistent device identity that the privacy commitments (P01, P02) avoid. It's only worth that if the website
can't do something students repeatedly need.

Everything built so far works in a mobile browser:

| Need | How the website covers it |
| --- | --- |
| Find nearby machines | Building picker first; browser geolocation only when the student asks |
| Keep favorites, share an item (F03) | localStorage on the device; stable `/?product=`, `/?machine=`, `/?building=` links |
| Know when a sold-out item is back (F04) | An in-app alert the next time the student opens Munchr |
| Photograph a machine in the field check (F02) | `<input type="file" capture>` and an in-browser re-encode |
| Work on a bad connection | Not built yet; a service worker can cache the shell and last catalog |

The one real gap is a notification that reaches a student who isn't on the page. Web Push covers it on Android
and desktop browsers, and on iPhone once the site is added to the home screen (iOS 16.4 and later). Browser
notifications are deferred anyway: they need explicit consent, revocation, quiet hours, endpoint protection and
revised disclosures first.

## Decision

Keep the responsive website as the only student and operator client. Don't start a native app.

Reconsider only when both are true:

1. **Repeat need is shown.** Evidence that students come back to Munchr for the same thing week after week, from
   an opt-in survey or interviews, or an aggregate repeat-use measure that passes a privacy review. The app
   deliberately keeps no persistent student identifier, so this can't come from the existing analytics.
2. **The website can't do it adequately.** A specific capability students need, tried on the web first, that the
   browser can't provide well enough. Restock notifications through Web Push are the likely candidate; they get
   built and measured on the web before anyone weighs a native app for them.

## Consequences

- One codebase and one deploy for students and operators; every change ships to everyone at once.
- Student search stays account-free and doesn't need an install.
- Restock alerts reach a student only when they open Munchr, until consented Web Push is built.
- Revisit this record when either condition above is met, or when a partner's contract requires a store listing.
