'use client';

// O01: one navigation for the signed-in operator pages: five sections, and inside a section with more than one
// page, a row of tabs for them. Links that understand a period or building carry it.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { scopeHref } from '../../lib/operatorView';

export const SECTIONS = [
  ['Overview', [['Dashboard', '/operator']]],
  ['Reports', [['Demand report', '/operator/report'], ['Monthly publication', '/operator/publication']]],
  ['Decisions', [['Suggestions', '/operator/suggestions'], ['Trials', '/operator/trials'], ['Placement', '/operator/placement']]],
  ['Machines', [['Student reports', '/operator/reports'], ['Field check', '/operator/audit'], ['Supply and sales', '/operator/supply'], ['Inventory', '/operator/inventory']]],
  ['Data', [['Health', '/operator/health'], ['Sources', '/operator/sources'], ['Integrations', '/operator/integrations']]],
];
// What each scoped view reads from the scope; every other link goes plain.
const CARRIES = { '/operator': ({ days }) => ({ days }), '/operator/report': (s) => s };

export default function OperatorNav({ current, scope }) {
  const href = (path) => (scope && CARRIES[path] ? scopeHref(path, CARRIES[path](scope)) : path);
  const [, pages] = SECTIONS.find(([, list]) => list.some(([, p]) => p === current)) || [];
  // On a phone the tabs are one sideways-scrolling row: start it with the current page in view. (The row is
  // position: relative, so offsetLeft is measured from it.)
  const ref = useRef(null);
  useEffect(() => {
    const row = ref.current, here = row?.querySelector('[aria-current="page"]');
    if (here && row.scrollWidth > row.clientWidth) row.scrollLeft = here.offsetLeft - (row.clientWidth - here.offsetWidth) / 2;
  }, [current]);
  return (
    <nav className="operator-nav no-print" aria-label="Operator pages">
      <ul className="operator-sections">
        {SECTIONS.map(([name, list]) => (
          <li key={name}>
            <Link href={href(list[0][1])} aria-current={list === pages ? (list.length === 1 ? 'page' : 'true') : undefined}>{name}</Link>
          </li>
        ))}
      </ul>
      {pages?.length > 1 && (
        <ul className="operator-tabs" ref={ref}>
          {pages.map(([label, path]) => (
            <li key={path}><Link href={href(path)} aria-current={path === current ? 'page' : undefined}>{label}</Link></li>
          ))}
        </ul>
      )}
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
