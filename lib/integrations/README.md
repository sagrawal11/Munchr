# Munchr imports (D01–D03)

One path for every source. A file or API pull becomes **records**, records become one **batch**, and one database
function, `import_batch(p_batch, p_commit)`, checks it (dry run) or writes it. All of a batch is written or none of it.

```
CSV  ─ csvRecords(text, mapping) ─┐
                                  ├─ records ─ resolveMachines ─ buildBatch ─ importBatch ─ import_batch()
Nayax ─ nayaxRecords(catalog, mode)┘
```

## Modes

Each import is one kind of data (`IMPORT_MODES` in `csv.js`). Remaining units only ever come from a count, never
from sales.

| Mode | A row is | Writes |
|---|---|---|
| `assortment` | a product in a slot (planogram) | `machine_inventory`, status `planned`, source `import`, one row per (machine, product, slot) |
| `stock` | units left in a slot or product, counted at a time | `observations`: a `count` when every listed slot of the product was counted (or it has none), otherwise a `sighting` with no total |
| `sales` | one transaction or line | `sales` with `import_id`, `source_row_id`, `identity`, `row_digest`, `currency`, `price_basis` |
| `refill` | units added or removed at a service visit, or a count after it | `observations`: `refill` / `removal` with a `delta`, or a `count` |

Nayax offers `assortment` (machine products) and `sales` (last sales). Its prices are transaction totals, so its
price basis is `line`.

## What is never guessed

- **Ambiguous columns.** `qty`, `count`, `units`, `amount`, `total`, `level`, `value` and the like are never mapped
  automatically (`ambiguousHeaders`); the page names them and the operator picks a field.
- **Machines.** An external ID matches only within the operator's org and the same provider. A name match is offered
  as a choice, never assumed. A new machine needs real coordinates (not missing, not 0,0). The database allocates its
  id from a sequence.
- **Times.** A time with Z or an offset is exact. One without a zone is read in the time zone the operator picks
  (Duke time by default). Unreadable, future (more than five minutes ahead) or pre-2020 times hold the row.
- **Prices.** A price needs a currency and, for sales, whether it is per unit or the line total.
- **Refills.** The operator says whether the units are a change or a count after service.

Held rows are listed with a reason and written nowhere.

## Replays and overlaps

- The same file (or the same Nayax pull) twice is refused: `imports` is unique on (org, source, mode, SHA-256 of the
  file).
- Sales rows carry a stable identity: `t:<transaction id>`, or `r:<hash of the row>` when the export has no ID. A row
  already imported counts as overlap; one with the same identity but different content is held as "changed since it
  was first imported", never overwritten.
- Stock and refill rows dedupe on `import:<provider>:<key>`.

## Server side

`import_batch` (migration `20261220000100_import_ledger`) is `security definer`. It takes the org from the signed-in
operator, never from the batch; checks every machine id belongs to that org; and records counts on the `imports` row.
`authenticated` can't insert into `sales` or `imports` directly. `NEXT_PUBLIC_IMPORTS=0` pauses imports in the app
(Q02).

## Tests

`csv.test.js`, `commit.test.js`, `nayax.test.js`, and `tests/db/imports.test.sql` (dry run writes nothing; replay
refused; overlap and changed rows; missing or 0,0 coordinates roll the whole batch back; another org's machine
refused; anon refused; direct writes refused).
