// "Did people find it?" (§11 confirmed finds), used by both /operator and /demo. Data: report.finds and
// report.headline.volume from lib/demandReport.js.
import { formatRate } from '../../lib/demandReport';

export default function FindsCard({ finds, volume, localGap, reliability }) {
  const weeks = finds.weekly.slice(-6);
  return (
    <div className="analytics-card span-2">
      <h2>Did People Find It?</h2>
      <p className="card-subtitle">
        Answers to &ldquo;Did you find it?&rdquo; as sent. A confirmed find is a search with at least one &ldquo;found&rdquo;.
      </p>
      <dl className="finds-grid">
        <div><dt>Confirmed finds</dt><dd>{finds.confirmed.toLocaleString()} searches</dd></div>
        <div><dt>Answered the prompt</dt><dd>{formatRate(finds.responseRate)} <span>({finds.responded} of {finds.prompted} prompted)</span></dd></div>
        <div><dt>Found it</dt><dd>{formatRate(finds.findRate)} <span>({finds.found} of {finds.resolved} product answers)</span></dd></div>
        <div><dt>Couldn&apos;t get in</dt><dd>{finds.accessFailures.toLocaleString()} <span>(counted apart)</span></dd></div>
        <div><dt>What we showed held up</dt><dd>{formatRate(reliability.agreementRate)} <span>({reliability.agreements} agreed, {reliability.contradictions} contradicted; {reliability.answered} of {reliability.claims} trips answered)</span></dd></div>
        <div><dt>Nothing usable within 250 m</dt><dd>{formatRate(localGap.rate)} <span>({localGap.gaps} of {localGap.searches} product searches from a chosen building)</span></dd></div>
      </dl>
      {localGap.searches > 0 && (
        <p className="card-subtitle finds-weeks">
          Why: {localGap.byReason.distance} only further away · {localGap.byReason.access} not open to everyone ·{' '}
          {localGap.byReason.stockout} sold out · {localGap.byReason.assortment} not stocked.{' '}
          {localGap.unknown.toLocaleString()} product searches had no building chosen.
        </p>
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
