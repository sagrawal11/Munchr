'use client';

// O01: one navigation for the signed-in operator pages, grouped by the question each answers (build plan §17), and
// one status line for whatever state a view is in. Links that understand a period or building carry it.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { scopeHref } from '../../lib/operatorView';

const GROUPS = [
  ['Overview', [['Dashboard', '/operator']]],
  ['Reports', [['Demand report', '/operator/report'], ['Monthly publication', '/operator/publication']]],
  ['Geography', [['Placement', '/operator/placement']]],
  ['Decisions', [['Suggestions', '/operator/suggestions'], ['Trials', '/operator/trials']]],
  ['Machine performance', [['Student reports', '/operator/reports'], ['Field check', '/operator/audit'], ['Supply and sales', '/operator/supply'], ['Health', '/operator/health']]],
  ['Inventory and integrations', [['Inventory', '/operator/inventory'], ['Sources', '/operator/sources'], ['Integrations', '/operator/integrations']]],
];
// What each scoped view reads from the scope; every other link goes plain.
const CARRIES = { '/operator': ({ days }) => ({ days }), '/operator/report': (s) => s };

export default function OperatorNav({ current, scope }) {
  // On a phone the nav is one sideways-scrolling row: start it with the current page in view. (The nav is
  // position: relative, so offsetLeft is measured from it.)
  const ref = useRef(null);
  useEffect(() => {
    const nav = ref.current, here = nav?.querySelector('[aria-current="page"]');
    if (here && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = here.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
  }, [current]);
  return (
    <nav ref={ref} className="operator-nav no-print" aria-label="Operator pages">
      {GROUPS.map(([group, links], i) => (
        <div key={group} className="operator-nav-group">
          <span className="operator-nav-label" id={`operator-nav-${i}`}>{group}</span>
          <ul aria-labelledby={`operator-nav-${i}`}>
            {links.map(([label, path]) => (
              <li key={path}>
                <Link href={scope && CARRIES[path] ? scopeHref(path, CARRIES[path](scope)) : path} aria-current={path === current ? 'page' : undefined}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

// Re-renders once a minute, so a view can notice its data going stale.
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const ALERT = new Set(['denied', 'error', 'partial']);
// state: viewState()'s answer. what: the view's noun ("events"). count: rows read before a partial failure.
export function ViewStatus({ state, what = 'data', count = 0, fetchedAt, now, onRetry, emptyText }) {
  if (state === 'ready') return null;
  const mins = Math.max(1, Math.round((now - fetchedAt) / 60000));
  const text = {
    loading: `Loading ${what}…`,
    denied: `This account can't see this organization's ${what}. Nothing was loaded. Ask an admin to add you, or sign in with another account.`,
    error: `Couldn't load the ${what}. Nothing is shown rather than a guess.`,
    partial: `Only part of the period loaded: ${count.toLocaleString()} ${what} before a read failed. Every figure below undercounts.`,
    empty: emptyText || `No ${what} in this period yet.`,
    stale: `Last loaded ${mins} minute${mins === 1 ? '' : 's'} ago.`,
  }[state];
  const action = { error: 'Try again', partial: 'Try again', stale: 'Refresh' }[state];
  return (
    <div className={`view-status view-status-${state}${state === 'partial' ? '' : ' no-print'}`} role={ALERT.has(state) ? 'alert' : 'status'}>
      {text}
      {action && onRetry && <> <button type="button" className="link-btn" onClick={onRetry}>{action}</button></>}
    </div>
  );
}
