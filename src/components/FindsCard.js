// "Did people find it?" (§11 confirmed finds), used by both /operator and /demo. Data: report.finds and
// report.headline.volume from lib/demandReport.js.
import { formatRate } from '../../lib/demandReport';

export default function FindsCard({ finds, volume, localGap, reliability, recovery, alternatives }) {
  const weeks = finds.weekly.slice(-6);
  const followed = recovery.misses - recovery.byKind.none;
  const k = recovery.byKind;
  return (
    <div className="analytics-card span-2">
      <h2>Did people find it?</h2>
      <p className="card-subtitle">
        Answers to &ldquo;Did you find it?&rdquo; as sent. A confirmed find is a search with at least one &ldquo;found&rdquo;.
      </p>
      <dl className="finds-grid">
        <div><dt>Confirmed finds</dt><dd>{finds.confirmed.toLocaleString()} searches</dd></div>
        <div><dt>Answered the prompt</dt><dd>{formatRate(finds.responseRate)} <span>({finds.responded} of {finds.prompted} prompted)</span></dd></div>
        <div><dt>Found it</dt><dd>{formatRate(finds.findRate)} <span>({finds.found} of {finds.resolved} product answers)</span></dd></div>
        <div><dt>Couldn&apos;t get in</dt><dd>{finds.accessFailures.toLocaleString()} <span>(counted apart)</span></dd></div>
        <div><dt>What we showed held up</dt><dd>{formatRate(reliability.agreementRate)} <span>({reliability.agreements} agreed, {reliability.contradictions} contradicted; {reliability.answered} of {reliability.claims} trips answered)</span></dd></div>
        <div><dt>After a no-result search</dt><dd>{formatRate(recovery.misses ? followed / recovery.misses : null)} did something next <span>({followed} of {recovery.misses} within 5 minutes; {recovery.explicit} linked to the search, {recovery.inferred} inferred from timing)</span></dd></div>
        <div><dt>Took an offered alternative</dt><dd>{formatRate(alternatives.searches ? alternatives.chosen / alternatives.searches : null)} <span>({alternatives.chosen} of {alternatives.searches} searches offered one)</span></dd></div>
        <div><dt>Nothing usable within 250 m</dt><dd>{formatRate(localGap.rate)} <span>({localGap.gaps} of {localGap.searches} product searches from a chosen building)</span></dd></div>
      </dl>
      {localGap.searches > 0 && (
        <p className="card-subtitle finds-weeks">
          Why: {localGap.byReason.distance} only further away · {localGap.byReason.access} not open to everyone ·{' '}
          {localGap.byReason.stockout} sold out · {localGap.byReason.assortment} not stocked.{' '}
          {localGap.unknown.toLocaleString()} product searches had no building chosen.
        </p>
      )}
      {recovery.misses > 0 && (
        <p className="card-subtitle finds-weeks">
          After a miss: {k.request} asked for it · {k.geographic} found it on another campus · {k.alternative} took an offered
          alternative · {k.correction} fixed the spelling (inferred) · {k.substitution} searched for something else (possible
          substitution, inferred) · {k.none} nothing more seen (they may have found something elsewhere).
          {recovery.corrections.length > 0 && ` Spellings to review as aliases: ${recovery.corrections.map(c => `${c.from} → ${c.to} (${c.count})`).join(', ')}.`}
        </p>
      )}
      {alternatives.items.length > 0 && (
        <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Alternatives offered (scrolls sideways)">
          <table className="finds-table num-cols">
            <caption>Alternatives offered when nothing usable matched. A choice isn&apos;t a purchase.</caption>
            <thead><tr><th scope="col">Alternative</th><th scope="col">Offered</th><th scope="col">Avg. position</th><th scope="col">Chosen</th><th scope="col">Selection rate</th></tr></thead>
            <tbody>
              {alternatives.items.map(a => (
                <tr key={a.product}>
                  <th scope="row">{a.product}</th><td>{a.offers.toLocaleString()}</td><td>{a.avgRank.toFixed(1)}</td>
                  <td>{a.chosen.toLocaleString()}</td><td>{formatRate(a.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {weeks.length > 0 && (
        <p className="card-subtitle finds-weeks">
          By week (from Monday): {weeks.map(w => `${w.week}: ${w.confirmed}`).join(' · ')}
        </p>
      )}
      <p className="card-subtitle finds-weeks">
        Searches: {volume.products.toLocaleString()} products · {volume.categories.toLocaleString()} categories ·{' '}
        {volume.buildings.toLocaleString()} building lookups · {volume.unresolved.toLocaleString()} unresolved
        {volume.legacy > 0 && ` · ${volume.legacy.toLocaleString()} older searches with no search id`}
      </p>
    </div>
  );
}
