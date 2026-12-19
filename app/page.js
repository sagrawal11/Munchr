'use client';

import React, { useState, useRef, useEffect } from 'react';
import dynamic from 'next/dynamic';
import SearchBar from '../src/components/SearchBar';
import ProductImage from '../src/components/ProductImage';
import Modal from '../src/components/Modal';
import VendingMachineItemCard from '../src/components/VendingMachineItemCard';
import VendingMachineCard from '../src/components/VendingMachineCard';
import ReportPrompt from '../src/components/ReportPrompt';
import { groupProductsByCategory } from '../src/data/productCategories';
import { VendingMachineSearch, deriveView, keepPlaces, localGapFields, nearestBand } from '../lib/search';
import { calculateDistance } from '../src/utils/distance';
import { normalizeText, productId } from '../lib/matcher';
import { getMachineCampus } from '../lib/campus';
import { initialCatalog, loadCatalog, catalogNotice } from '../lib/catalogClient';
import { stockLabel, itemStock, shownState, assortmentLabel } from '../lib/stockState';
import { whereLine, distanceLabel, factsLine, accessLine, FILTERS } from '../lib/machineFacts';
import { alternativesFor } from '../lib/alternatives';
import { readFavorites, toggleFavorite, resetFavorites, isFavorite, shareUrl, linkTarget, resolveTarget } from '../lib/favorites';
import { readWatches, toggleWatch, checkWatches, dismissAlert, saveWatches, isWatched } from '../lib/watches';

// U02 filters stay hidden until the hours/entry/payment data behind them has been field-verified (R2).
const FILTERS_ON = process.env.NEXT_PUBLIC_FILTERS === '1';
import { directionsUrl } from '../src/utils/directions';
import { formatFreshness } from '../src/utils/freshness';
import { track, locationOutcome, trackAppOpenedOnce, distanceBand, newId } from '../lib/analytics';
import '../src/styles/MainPage.css';

const VendingMap = dynamic(() => import('../src/components/VendingMap'), { ssr: false });
const KIND_LABEL = { product: 'Product', machine: 'Machine', building: 'Building' };
// Saved items (F03) live in this browser's localStorage; a browser that blocks it just keeps nothing.
const store = () => { try { return window.localStorage; } catch { return null; } };


// ============== MAIN COMPONENT ==============

export default function MainPage() {
  // The submitted search ({ term, pick } or null while browsing). pick = the suggestion the student
  // tapped (stable id). Everything shown below is derived from it in one place (deriveView).
  const [query, setQuery] = useState(null);
  const [userLocation, setUserLocation] = useState(null);
  const [locationPermission, setLocationPermission] = useState('prompt');
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const [campusFilter, setCampusFilter] = useState('both');
  const [sort, setSort] = useState('best'); // best | nearest | recent (U01)
  const [filters, setFilters] = useState({ ids: [], includeUnknown: true }); // U02
  const toggleFilter = (id) => setFilters(f => ({ ...f, ids: f.ids.includes(id) ? f.ids.filter(x => x !== id) : [...f.ids, id] }));
  const [clearTrigger, setClearTrigger] = useState(0);
  const searchInputRef = useRef(null);
  const [inlineMachineProducts, setInlineMachineProducts] = useState(null);
  const [inlineExpandedCategories, setInlineExpandedCategories] = useState({});
  const [contentAnimKey, setContentAnimKey] = useState(0);
  const closedModal = { open: false, campus: '', building: '', term: '', pick: undefined };
  const [campusMismatchModal, setCampusMismatchModal] = useState(closedModal);
  // Catalog: live when the database answers; otherwise the dated survey (lib/catalogClient.js).
  const [catalog, setCatalog] = useState(initialCatalog);
  // Evidence returned with a report's receipt, layered over the catalog so the label changes right away.
  const [freshEvidence, setFreshEvidence] = useState({}); // { machineId: { productSlug: evidence[] } }
  const machines = React.useMemo(() => catalog.machines.map(m => (freshEvidence[m.id]
    ? { ...m, evidence: { ...(m.evidence || {}), ...freshEvidence[m.id] } } : m)), [catalog, freshEvidence]);
  // Reports need the live database behind them; the bundled survey can't store one.
  const canReport = catalog.source === 'live';

  const searchEngine = React.useMemo(() => new VendingMachineSearch(machines), [machines]);
  // Where the person says they are (optional, B07). Sent with searches so a miss counts for that building;
  // never taken from location or the link they arrived by.
  const [origin, setOrigin] = useState('');
  const buildingNames = React.useMemo(() => [...new Set(machines.map(m => m.building).filter(Boolean))].sort(), [machines]);
  // Stock labels expire (a sold-out report lasts hours, not forever), so re-resolve them when the tab
  // regains focus and once a minute, even if the catalog response was cached.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(id); window.removeEventListener('focus', tick); };
  }, []);
  // Map and list recompute together whenever the query, catalog, campus filter or location changes,
  // so a late location fix or catalog refresh can never bring back unfiltered results (B03).
  const view = React.useMemo(
    () => deriveView({ machines, query, campusFilter, userLocation, engine: searchEngine, now, sort, filters: FILTERS_ON ? filters : null }),
    [machines, query, campusFilter, userLocation, searchEngine, now, sort, filters],
  );
  // Within one search, cards keep their places while labels update, so a report (or a label expiring) never
  // moves a card from under the student's thumb. The next search, campus or location ranks with the new evidence.
  const placement = useRef({ key: null, ids: [] });
  const searchResults = React.useMemo(() => {
    const key = `${query?.searchId}|${query?.term}|${campusFilter}|${sort}|${filters.ids.join()},${filters.includeUnknown}|${userLocation ? `${userLocation.latitude},${userLocation.longitude}` : ''}`;
    if (placement.current.key !== key) placement.current = { key, ids: view.results.map(r => r.machine.id) };
    return keepPlaces(view.results, placement.current.ids);
  }, [view, query, campusFilter, userLocation, sort, filters]);
  const searchPerformed = view.searched;
  const searchTerm = query?.term || '';
  const searchIntent = view.intent;
  const visibleMachines = view.visibleMachines;

  useEffect(() => { trackAppOpenedOnce(); }, []);

  // Where distances are measured from (H03): the building the person chose, else their shared location.
  const start = React.useMemo(() => (origin ? machines.find(m => m.building === origin && m.location)?.location : null)
    || (userLocation ? [userLocation.latitude, userLocation.longitude] : null), [origin, machines, userLocation]);

  // H02: when no exact match is usable (none, or all reported sold out or disputed), up to three products of the same
  // kind, from where the person is (location, else the building they chose). Spelling help and filters come first.
  const alternatives = React.useMemo(() => {
    const type = searchIntent?.type;
    if (!searchPerformed || !['product', 'family', 'unknown'].includes(type)) return [];
    if (searchIntent.corrections?.length || view.hiddenByFilters > 0) return [];
    if (searchResults.some(r => !(r.stockRank >= 2))) return [];
    const inCampus = machines.filter(m => campusFilter === 'both' || getMachineCampus(m) === campusFilter);
    return alternativesFor(searchTerm, inCampus, { from: start, now, exclude: searchResults.flatMap(r => r.products || []) });
  }, [searchPerformed, searchIntent, view.hiddenByFilters, searchResults, start, machines, campusFilter, searchTerm, now]);
  // Impressions once per search (ponytail: a later location fix re-ranks the list without logging the new set).
  const altLink = (a, i) => ({ search_id: query?.searchId, result_rank: i + 1, ...(a.miles != null ? { distance_band: distanceBand(a.miles) } : {}) });
  const altShownFor = useRef(null);
  useEffect(() => {
    if (!alternatives.length || !query?.searchId || altShownFor.current === query.searchId) return;
    altShownFor.current = query.searchId;
    alternatives.forEach((a, i) => track.alternativeShown(a.product, a.machine, i + 1, altLink(a, i)));
  }, [alternatives, query?.searchId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Choosing one revises the current search (same search_id), so later directions stay linked to the miss.
  const chooseAlternative = (a, i) => {
    track.alternativeChosen(String(a.machine.id), a.machine.building, { query: a.product, product_id: productId(a.product), ...altLink(a, i) });
    setQuery({ term: a.product, pick: { type: 'product', id: productId(a.product) }, searchId: query.searchId });
    showResults();
  };
  const renderAlternatives = () => alternatives.length > 0 && (
    <div className="alternatives" role="group" aria-labelledby="alternatives-title">
      <p id="alternatives-title" className="alternatives-title">Similar items{alternatives[0].miles != null ? ', nearest first' : ''}:</p>
      <ul>
        {alternatives.map((a, i) => (
          <li key={a.product}>
            <button type="button" className="clarify-option" onClick={() => chooseAlternative(a, i)}>{a.product}</button>
            <span className="alternative-facts">
              {[a.machine.building, a.miles != null && distanceLabel(a.miles), accessLine(a.machine), stockLabel(a.stock, now)].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) setCatalog(c); });
    return () => { cancelled = true; };
  }, []);

  const getUserLocation = React.useCallback(() => {
    // Every failure leaves search and directions working; only the outcome label differs.
    const fail = (outcome) => {
      setLocationPermission(outcome === 'denied' ? 'denied' : 'prompt');
      setIsLoadingLocation(false);
      track.locationDenied(outcome);
      alert({
        denied: 'Location permission denied. Enable location services to see nearby vending machines.',
        unsupported: 'Geolocation is not supported by your browser.',
        unavailable: 'Location information is unavailable.',
        timeout: 'The request to get your location timed out. Try again.',
      }[outcome] || 'Could not get your location.');
    };
    if (!navigator.geolocation) { fail('unsupported'); return; }
    setIsLoadingLocation(true);
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setUserLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude });
          setLocationPermission('granted');
          setIsLoadingLocation(false);
          track.locationEnabled();
        },
        (error) => fail(locationOutcome(error)),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    } catch {
      fail('unknown');
    }
  }, []);

  useEffect(() => {
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'geolocation' })
        .then(status => {
          setLocationPermission(status.state);
          if (status.state === 'granted') getUserLocation();
        })
        .catch(() => {});
    }
  }, [getUserLocation]);

  // One terminal analytics event per submitted search (typing and re-renders never count). Later clicks,
  // directions and filter changes carry its search_id; eligible = results not reported sold out or disputed.
  const recordSearch = (term, pick, v, campus, searchId) => {
    // With a chosen building, why there's no usable match nearby (E04 local gap); with any starting point, the band
    // to the nearest usable match (H03). Both judged on the whole campus.
    const wide = start ? deriveView({ machines, query: { term, pick }, engine: searchEngine, now }) : null;
    const band = wide && v.intent?.type !== 'building' ? nearestBand(wide, start) : null;
    const gap = { ...(origin && wide ? localGapFields(wide, origin, machines) : {}), ...(band ? { distance_band: band } : {}) };
    if (v.results.length === 0) {
      track.noResults(term, campus, v.intent, { search_id: searchId, origin_building: origin || null, ...gap });
    } else {
      const eligible = v.results.filter(r => !(r.stockRank >= 2)).length;
      // building_id = the first result's building; origin_building = where they said they were. Never mix them (B07).
      track.search(term, normalizeText(term), v.results.length, campus, v.results[0]?.machine?.building || null, v.intent, { search_id: searchId, eligible_count: eligible, origin_building: origin || null, ...gap });
    }
  };

  // Link a click to the search it came from (E01). Map browsing without a search, or a machine that isn't
  // one of the results, stays unlinked.
  const searchLink = (machine) => {
    const i = query?.searchId ? searchResults.findIndex(r => r.machine.id === machine.id) : -1;
    if (i < 0) return {};
    const m = searchResults[i].machine;
    const miles = start && m.location ? calculateDistance(start[0], start[1], m.location[0], m.location[1]) : null;
    return { search_id: query.searchId, result_rank: i + 1, distance_band: distanceBand(miles), shown_state: shownState(searchResults[i].stock) };
  };

  const showResults = () => {
    setContentAnimKey(prev => prev + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearch = (term, pick) => {
    if (!term.trim()) { clearSearch(); return; }
    setInlineMachineProducts(null);
    setLinkNote('');

    const next = deriveView({ machines, query: { term, pick }, campusFilter, userLocation, engine: searchEngine });

    // A building that only exists on the other campus: ask first, and count the search only if accepted.
    if (next.intent.type === 'building' && next.results.length === 0 && next.hiddenByCampus > 0) {
      const first = searchEngine.search(term, null, pick).results[0].machine;
      setCampusMismatchModal({ open: true, campus: getMachineCampus(first), building: first.building, term, pick });
      return;
    }

    const searchId = newId();
    // A product picked from the suggestions (not a correction or clarification button).
    if (pick?.type === 'product' && !pick.via) track.productClicked(term, campusFilter, { search_id: searchId });
    setQuery({ term, pick, searchId });
    showResults();
    recordSearch(term, pick, next, campusFilter, searchId);
  };

  const acceptCampusMismatch = () => {
    const { campus, term, pick } = campusMismatchModal;
    const nextFilter = campus === 'unknown' ? 'both' : campus;
    setCampusFilter(nextFilter);
    setCampusMismatchModal(closedModal);
    const searchId = newId();
    setQuery({ term, pick, searchId });
    showResults();
    recordSearch(term, pick, deriveView({ machines, query: { term, pick }, campusFilter: nextFilter, userLocation, engine: searchEngine }), nextFilter, searchId);
  };

  const handleCampusFilterChange = (newFilter) => {
    setCampusFilter(newFilter);
    // Revises the current results; it doesn't count as a second search.
    track.campusFilter(newFilter, query?.searchId ? { search_id: query.searchId } : {});
  };

  const clearSearch = () => {
    setLinkNote('');
    setQuery(null);
    setInlineMachineProducts(null);
    setClearTrigger(prev => prev + 1);
    showResults();
  };

  const handleMachineClick = (machine) => {
    setInlineMachineProducts({ machine });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    track.machineClicked(String(machine.id), machine.building, campusFilter, searchLink(machine));
  };

  // Products a machine matched in the current search (what "Did you find it?" asks about).
  const matchedProducts = (machine) =>
    view.results.find(r => r.machine.id === machine.id && r.searchType === 'product')?.products || [];

  // High-intent conversion signal: fire directions_clicked, then open Maps. The trip is kept in this tab so the
  // student is asked once about this machine and product when they come back (C01).
  const handleDirections = (machine) => {
    track.directionsClicked(String(machine.id), machine.building, searchLink(machine));
    try {
      sessionStorage.setItem('munchr_trip', JSON.stringify({ machineId: machine.id, products: matchedProducts(machine), searchId: query?.searchId || null }));
    } catch { /* storage blocked: no return prompt */ }
    if (typeof window !== 'undefined') {
      window.open(directionsUrl(machine), '_blank', 'noopener,noreferrer');
    }
  };

  const onReceipt = (machine, product, evidence) => {
    setNow(Date.now());
    if (!product) return;
    setFreshEvidence(prev => ({ ...prev, [machine.id]: { ...prev[machine.id], [productId(product)]: evidence } }));
  };
  // The next credible option after a stockout or a machine problem: the closest other current result that
  // has the product and isn't reported sold out or disputed.
  const alternative = (machine, product) => searchResults.find(r => r.machine.id !== machine.id &&
    (!product || r.products.includes(product)) && !(r.stockRank >= 2))?.machine || null;
  const prompt = (machine, products, extra = {}) => canReport && (
    <ReportPrompt key={`${machine.id}:${query?.searchId || ''}:${extra.title || ''}`} machine={machine} products={products}
      searchId={query?.searchId || null} onReceipt={onReceipt} alternative={alternative} onDirections={handleDirections} {...extra} />
  );

  // Back from directions: ask once about that trip (sessionStorage), when the tab is visible again.
  const [trip, setTrip] = useState(null);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const saved = JSON.parse(sessionStorage.getItem('munchr_trip') || 'null');
        if (!saved) return;
        sessionStorage.removeItem('munchr_trip');
        setTrip(saved);
        track.promptShown(String(saved.machineId), saved.searchId ? { search_id: saved.searchId } : {});
      } catch { /* storage blocked */ }
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  const tripMachine = trip && machines.find(m => m.id === trip.machineId);

  // F03: what's saved on this device, and a shared link opened once the catalog is in. A link or a saved item runs
  // an ordinary search (or opens the machine), counted like one the student typed.
  const [favorites, setFavorites] = useState([]);
  const [linkNote, setLinkNote] = useState('');
  const [shareNote, setShareNote] = useState(null);
  useEffect(() => { setFavorites(readFavorites(store())); }, []);
  const catalogReady = catalog.source === 'live' || catalog.source === 'fallback';
  const openTarget = (t) => (t.kind === 'machine' ? handleMachineClick(t.machine) : handleSearch(t.label));
  const linkHandled = useRef(false);
  useEffect(() => {
    if (linkHandled.current || !catalogReady) return;
    linkHandled.current = true;
    const target = linkTarget(new URLSearchParams(window.location.search));
    if (!target) return;
    window.history.replaceState(null, '', '/');
    const t = resolveTarget(target, machines);
    if (t.status === 'retired') { setLinkNote(`That link's ${t.kind} isn't listed any more.`); return; }
    openTarget(t);
    if (t.status === 'renamed') setLinkNote(`That link's ${t.kind} is now listed as ${t.label}.`);
  }, [catalogReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // F04: restock watches on this device, checked against the catalog each time it loads (and after a report).
  const [watches, setWatches] = useState([]);
  const applyWatches = (list) => {
    const next = catalogReady ? checkWatches(list, machines, Date.now()).list : list;
    saveWatches(store(), next);
    setWatches(next);
  };
  useEffect(() => { applyWatches(readWatches(store())); }, [catalogReady, machines]); // eslint-disable-line react-hooks/exhaustive-deps
  const watchButton = (machine, product, stock) => {
    const on = isWatched(watches, machine.id, product);
    return (
      <button type="button" className="link-action watch-btn" aria-pressed={on}
        onClick={() => applyWatches(toggleWatch(store(), { machineId: machine.id, product, label: machine.name, absentAsOf: stock.asOf }))}>
        {on ? 'Watching for a restock' : 'Watch for a restock'}
      </button>
    );
  };

  const saveShare = (item) => {
    const saved = isFavorite(favorites, item.kind, item.id);
    const key = `${item.kind}:${item.id}`;
    const share = async () => {
      const url = shareUrl(window.location.origin, item);
      try {
        if (navigator.share) { await navigator.share({ title: item.label, url }); return; }
        await navigator.clipboard.writeText(url);
        setShareNote({ key, text: 'Link copied.' });
      } catch (e) {
        if (e?.name !== 'AbortError') setShareNote({ key, text: `Copy this link: ${url}` });
      }
    };
    return (
      <div className="link-actions">
        <button type="button" className="link-action" aria-pressed={saved} onClick={() => setFavorites(toggleFavorite(store(), item))}>
          <span aria-hidden="true">{saved ? '★' : '☆'}</span> {saved ? 'Saved' : 'Save'}
        </button>
        <button type="button" className="link-action" onClick={share}>Share link</button>
        <span role="status" className="link-note">{shareNote?.key === key ? shareNote.text : ''}</span>
      </div>
    );
  };

  const productStock = (machine, product) => {
    const s = itemStock(machine, product, now);
    return { state: s.state, text: stockLabel(s, now) };
  };
  // The same labels for the map popups: the products this machine matched in the current search.
  const stockLines = (machine) => {
    const r = searchResults.find(x => x.machine.id === machine.id && x.searchType === 'product');
    return r ? r.products.map(p => `${p}: ${stockLabel(r.stock?.[p] || { state: 'unknown' }, now)}`) : [];
  };

  // Where it is + Get Directions, shown on a machine's detail view.
  const renderMachineActions = (machine) => (
    <>
      <p className="card-where">{whereLine(machine)}</p>
      <p className="card-facts">{factsLine(machine, now)}</p>
      <div className="machine-actions">
        <button className="directions-btn" onClick={() => handleDirections(machine)}>
          Get Directions
        </button>
      </div>
      {saveShare({ kind: 'machine', id: String(machine.id), label: machine.name })}
    </>
  );

  const renderGroupedProductList = (machine) => {
    const grouped = groupProductsByCategory(machine.products || []);
    return (
      <div className="grouped-products">
        {Object.entries(grouped).map(([category, products]) => {
          const key = `${machine.id}-${category}`;
          const isExpanded = inlineExpandedCategories[key] !== false;
          return (
            <div key={category} className="product-category">
              <div
                className="category-header"
                onClick={() => setInlineExpandedCategories(prev => ({ ...prev, [key]: !isExpanded }))}
                style={{ cursor: 'pointer' }}
              >
                <h5>{category} ({products.length})</h5>
                <span className="dropdown-icon">{isExpanded ? '▼' : '►'}</span>
              </div>
              {isExpanded && (
                <div className="category-products">
                  {products.map((product, idx) => (
                    <VendingMachineItemCard key={product + idx} product={product} machine={machine} stock={productStock(machine, product)} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderSearchResults = () => {
    if (inlineMachineProducts?.machine) {
      const products = inlineMachineProducts.machine.products || [];
      return (
        <div className="results-list">
          <div className="inline-header-row">
            <button className="inline-back-btn" onClick={() => setInlineMachineProducts(null)} aria-label="Back">
              <span className="inline-back-chevron">&#8249;</span>
            </button>
            <span className="inline-machine-name">{inlineMachineProducts.machine.name}</span>
          </div>
          {renderMachineActions(inlineMachineProducts.machine)}
          {prompt(inlineMachineProducts.machine, matchedProducts(inlineMachineProducts.machine))}
          {products.length === 0
            ? <div style={{ color: '#64748b', textAlign: 'center', margin: '2rem 0' }}>No products found for this machine.</div>
            : renderGroupedProductList(inlineMachineProducts.machine)
          }
        </div>
      );
    }

    if (searchPerformed && searchResults.length === 0) {
      // Never guess a flavor or silently apply a typo fix: offer the options and let the student pick.
      const options = searchIntent?.type === 'ambiguous' ? searchIntent.candidates : searchIntent?.corrections || [];
      return (
        <div className="no-results">
          {searchIntent?.type === 'ambiguous'
            ? <p>Which one do you mean?</p>
            : view.hiddenByFilters > 0
              ? <p>{view.hiddenByFilters} match{view.hiddenByFilters === 1 ? '' : 'es'} hidden by your filters.{' '}
                  <button type="button" className="clarify-option" onClick={() => setFilters({ ids: [], includeUnknown: true })}>Clear filters</button></p>
              : <p>No results found{options.length ? '.' : '. Try a different search term.'}</p>}
          {options.length > 0 && (
            <div className="clarify-options" role="group" aria-label={searchIntent?.type === 'ambiguous' ? 'Choose a variety' : 'Did you mean'}>
              {searchIntent?.type !== 'ambiguous' && <span>Did you mean </span>}
              {options.map(o => (
                <button key={o.type + o.id} type="button" className="clarify-option" onClick={() => handleSearch(o.value, { type: o.type, id: o.id, via: searchIntent?.type === 'ambiguous' ? 'clarification' : 'correction' })}>
                  {o.value}
                </button>
              ))}
            </div>
          )}
          {renderAlternatives()}
        </div>
      );
    }

    if (searchResults.length > 0 && searchResults[0].searchType === 'location') {
      const buildingGroups = {};
      searchResults.forEach(r => {
        const b = r.machine.building;
        if (!buildingGroups[b]) buildingGroups[b] = [];
        buildingGroups[b].push(r.machine);
      });
      const buildings = Object.keys(buildingGroups);

      if (buildings.length === 1 && buildingGroups[buildings[0]].length > 1) {
        return (
          <div className="results-list">
            <h2 style={{ textAlign: 'center', marginBottom: '1rem' }}>Which machine in {buildings[0]}?</h2>
            {buildingGroups[buildings[0]].map(machine => (
              <VendingMachineCard key={machine.id} machine={machine} onClick={() => handleMachineClick(machine)} />
            ))}
          </div>
        );
      }

      if (buildings.length === 1 && buildingGroups[buildings[0]].length === 1) {
        const machine = buildingGroups[buildings[0]][0];
        return (
          <div className="results-list">
            <div className="inline-header-row">
              <button className="inline-back-btn" onClick={clearSearch} aria-label="Back">
                <span className="inline-back-chevron">&#8249;</span>
              </button>
              <span className="inline-machine-name">{machine.name}</span>
            </div>
            {renderMachineActions(machine)}
            {prompt(machine, [])}
            {renderGroupedProductList(machine)}
          </div>
        );
      }

      const allItems = [];
      searchResults.forEach(r => r.products.forEach(product => allItems.push({ product, machine: r.machine })));
      return (
        <div className="results-list">
          {allItems.map((item, idx) => (
            <VendingMachineItemCard key={item.product + idx} product={item.product} machine={item.machine} />
          ))}
        </div>
      );
    }

    if (searchResults.length > 0) {
      return (
        <div className="results-list">
          {searchResults.map((result, index) => (
            <div key={index} className="result-item">
              <div className="result-content">
                <div className="result-header">
                  <h4>{result.machine.name}</h4>
                  <div className="result-badges">
                    {result.distance !== undefined && <span className="distance-badge">{distanceLabel(result.distance)}</span>}
                  </div>
                </div>
                <p className="card-where">{whereLine(result.machine)}</p>
                <p className="card-facts">{factsLine(result.machine, now)}</p>
                <p className="card-facts">{assortmentLabel(result.machine.verifiedAt, now)}</p>
                {result.unverified?.length > 0 && <p className="card-unverified">Not verified: {result.unverified.join(', ')}</p>}
                {result.searchType === 'product' && (
                  <ul className="found-products" aria-label="Matching products">
                    {result.products.map(p => (
                      <li key={p}>
                        <strong>{p}</strong>{' '}
                        <span className={`stock-label stock-${result.stock?.[p]?.state || 'unknown'}`}>
                          {stockLabel(result.stock?.[p] || { state: 'unknown' }, now)}
                        </span>
                        {result.stock?.[p]?.state === 'sold_out' && result.stock[p].asOf && watchButton(result.machine, p, result.stock[p])}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="machine-actions">
                  {result.searchType !== 'product' && <span className="freshness-label">{formatFreshness(result.machine.lastUpdated)}</span>}
                  <button className="directions-btn" onClick={() => handleDirections(result.machine)}>
                    Get Directions
                  </button>
                </div>
                {result.searchType === 'product' && prompt(result.machine, result.products)}
              </div>
            </div>
          ))}
          {renderAlternatives()}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="main-page">
      <div className="page-container">
        <div className="content-container">
          <div className="container main-content">
            <div key={contentAnimKey} className="main-content-inner" style={{ animation: 'slideUp 0.6s ease-out' }}>
              <div className="search-section">
                <h2>Find Snacks & Drinks</h2>
                {catalogNotice(catalog) && <p className="catalog-notice" role="status">{catalogNotice(catalog)}</p>}
                {linkNote && <p className="catalog-notice" role="status">{linkNote}</p>}
                {tripMachine && canReport && (
                  <div className="trip-prompt">
                    {prompt(tripMachine, trip.products, {
                      title: `Back from ${tripMachine.building}? ${trip.products.length === 1 ? `Did you find ${trip.products[0]}?` : 'Did you find it?'}`,
                      searchId: trip.searchId, onDismiss: () => setTrip(null),
                    })}
                  </div>
                )}
                <div className="search-container">
                  <SearchBar onSearch={handleSearch} inputRef={searchInputRef} clearTrigger={clearTrigger} machines={machines} />
                  <div className="campus-filter">
                    <select value={campusFilter} onChange={e => handleCampusFilterChange(e.target.value)} className="campus-select" aria-label="Campus">
                      <option value="both">Both Campuses</option>
                      <option value="west">West Campus</option>
                      <option value="east">East Campus</option>
                    </select>
                  </div>
                  <button className="clear-button" onClick={clearSearch}>Reset</button>
                </div>
                <div className="origin-pick">
                  <label htmlFor="origin-pick">Where are you? <span className="origin-optional">(optional)</span></label>
                  <select id="origin-pick" value={origin} onChange={e => setOrigin(e.target.value)}>
                    <option value="">Not saying</option>
                    {buildingNames.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                {FILTERS_ON && (
                  <details className="filters">
                    <summary>Filters{filters.ids.length ? ` (${filters.ids.length} on)` : ''}</summary>
                    <fieldset>
                      <legend>Only show machines where</legend>
                      {FILTERS.map(f => (
                        <label key={f.id} className="filter-option">
                          <input type="checkbox" checked={filters.ids.includes(f.id)} onChange={() => toggleFilter(f.id)} /> {f.label}
                        </label>
                      ))}
                    </fieldset>
                    <label className="filter-option">
                      <input type="checkbox" checked={filters.includeUnknown} onChange={e => setFilters(f => ({ ...f, includeUnknown: e.target.checked }))} />
                      {' '}Include machines not verified yet (marked on the card)
                    </label>
                    {view.hiddenByFilters > 0 && <p className="filters-hidden" role="status">{view.hiddenByFilters} hidden by filters</p>}
                  </details>
                )}

                <div className="location-section">
                  <button
                    className={`location-button ${locationPermission === 'granted' ? 'active' : ''}`}
                    onClick={getUserLocation}
                    disabled={isLoadingLocation}
                  >
                    {isLoadingLocation ? 'Getting location...' :
                      locationPermission === 'granted' ? 'Update My Location' : 'Enable Location Services (optional)'}
                    <div className="location-info-icon">
                      i
                      <div className="location-tooltip">
                        Used to show your distance from vending machines and sort results by proximity. Your location is never stored or shared.
                      </div>
                    </div>
                  </button>
                  {userLocation && (
                    <p className="location-status">Location services enabled. *Location may not be 100% accurate*</p>
                  )}
                </div>

                {/* Announced to screen readers whenever the result list changes (U04). */}
                <p className="sr-only" role="status">
                  {searchPerformed ? `${searchResults.length || 'No'} result${searchResults.length === 1 ? '' : 's'} for ${query.term}${view.hiddenByFilters ? `, ${view.hiddenByFilters} hidden by filters` : ''}` : ''}
                </p>
                {searchPerformed && (
                  <div className="search-results">
                    <div className="search-results-header">
                      {searchResults.length > 0 && searchResults[0].searchType === 'product' && (
                        <div className="product-header">
                          <ProductImage productName={searchTerm} size="large" className="search-product-image" />
                          <div className="product-header-text">
                            <h3>{searchTerm}</h3>
                            <p className="product-subtitle">
                              Found in {searchResults.length} vending machine{searchResults.length !== 1 ? 's' : ''}
                            </p>
                            {searchIntent?.type === 'product' && saveShare({ kind: 'product', id: searchIntent.primaryProductId, label: searchIntent.label })}
                          </div>
                          {searchResults.length > 1 && (
                            <label className="sort-control">
                              <span>Sort</span>
                              <select value={sort} onChange={e => setSort(e.target.value)}>
                                <option value="best">Best match</option>
                                <option value="nearest" disabled={!userLocation}>{userLocation ? 'Nearest' : 'Nearest (turn on location)'}</option>
                                <option value="recent">Recently checked</option>
                              </select>
                            </label>
                          )}
                        </div>
                      )}
                      {searchIntent?.type === 'building' && searchIntent.buildingIds?.length === 1 && searchResults.length > 0 && (
                        <div className="building-header">
                          <h3>{searchResults[0].machine.building}</h3>
                          {saveShare({ kind: 'building', id: searchIntent.buildingIds[0], label: searchResults[0].machine.building })}
                        </div>
                      )}
                    </div>
                    {renderSearchResults()}
                  </div>
                )}
                {!searchPerformed && (
                  <div className="search-results">{renderSearchResults()}</div>
                )}
                {!searchPerformed && !inlineMachineProducts && watches.length > 0 && (
                  <section className="saved-list" aria-labelledby="watch-title">
                    <h3 id="watch-title">Restock watch</h3>
                    <div role="status">
                      {watches.filter(w => catalogReady && w.pending && !w.gone).map(w => {
                        const machine = machines.find(m => String(m.id) === String(w.machineId));
                        return (
                          <p key={`${w.machineId}:${w.product}`} className="restock-alert">
                            <strong>Back in stock:</strong> {w.product} at {w.label} ({stockLabel(itemStock(machine, w.product, now), now).toLowerCase()}).{' '}
                            <button type="button" className="link-action" onClick={() => { applyWatches(dismissAlert(watches, w.machineId, w.product)); handleMachineClick(machine); }}>Show</button>{' '}
                            <button type="button" className="link-action" aria-label={`Dismiss ${w.product} at ${w.label}`} onClick={() => applyWatches(dismissAlert(watches, w.machineId, w.product))}>Dismiss</button>
                          </p>
                        );
                      })}
                    </div>
                    <ul>
                      {watches.map(w => {
                        const machine = machines.find(m => String(m.id) === String(w.machineId));
                        return (
                          <li key={`${w.machineId}:${w.product}`}>
                            <span className="saved-gone">{w.product} at {w.label}: {w.gone ? 'no longer listed' : !catalogReady ? 'checking…' : stockLabel(itemStock(machine, w.product, now), now)}</span>
                            <button type="button" className="saved-remove" aria-label={`Stop watching ${w.product} at ${w.label}`}
                              onClick={() => applyWatches(toggleWatch(store(), w))}>Stop watching</button>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="saved-note">Checked each time Munchr opens on this device. It tells you here only when an operator check or two separate reports say it&apos;s back; nothing is sent anywhere and there are no notifications.</p>
                  </section>
                )}
                {!searchPerformed && !inlineMachineProducts && favorites.length > 0 && (
                  <section className="saved-list" aria-labelledby="saved-title">
                    <h3 id="saved-title">Saved on this device</h3>
                    <ul>
                      {favorites.map(f => {
                        const t = catalogReady ? resolveTarget(f, machines) : { ...f, status: 'ok' };
                        return (
                          <li key={f.kind + f.id}>
                            {t.status === 'retired'
                              ? <span className="saved-gone">{f.label}: no longer listed</span>
                              : <button type="button" className="saved-open" disabled={!catalogReady} onClick={() => openTarget(t)}>
                                  {t.label} <span className="saved-kind">{KIND_LABEL[f.kind]}</span>
                                </button>}
                            <button type="button" className="saved-remove" aria-label={`Remove ${f.label} from saved`} onClick={() => setFavorites(toggleFavorite(store(), f))}>Remove</button>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="saved-note">Kept in this browser only, never with your searches. Clearing the browser&apos;s data removes them.</p>
                    <button type="button" className="saved-reset" onClick={() => { if (window.confirm('Remove everything saved on this device?')) setFavorites(resetFavorites(store())); }}>Clear all saved</button>
                  </section>
                )}
              </div>
            </div>

            <div className="map-section">
              <h2>
                {searchPerformed && searchTerm ? `Vending Machines with "${searchTerm}"` : 'Campus Vending Machine Map'}
              </h2>
              <div className="map-container">
                <VendingMap
                  visibleMachines={visibleMachines}
                  inlineMachine={inlineMachineProducts?.machine || null}
                  userLocation={userLocation}
                  onMachineClick={handleMachineClick}
                  onDirections={handleDirections}
                  stockLines={stockLines}
                />
              </div>
            </div>
          </div>

          <Modal isOpen={campusMismatchModal.open} onClose={() => setCampusMismatchModal(closedModal)}>
            <div style={{ textAlign: 'center', padding: '1.5rem 1rem' }}>
              <h2 style={{ marginBottom: '1rem' }}>Building on Different Campus</h2>
              <p style={{ marginBottom: '1.5rem' }}>
                {campusMismatchModal.campus === 'unknown'
                  ? <>The building <strong>{campusMismatchModal.building}</strong> isn&apos;t on {campusFilter.charAt(0).toUpperCase() + campusFilter.slice(1)} Campus.<br /></>
                  : <>The building <strong>{campusMismatchModal.building}</strong> is on{' '}
                    <strong>{campusMismatchModal.campus.charAt(0).toUpperCase() + campusMismatchModal.campus.slice(1)} Campus</strong>.<br /></>}
                Would you like to view its items?
              </p>
              <div className="modal-btn-row" style={{ display: 'flex', justifyContent: 'center', gap: 16, marginTop: 24 }}>
                <button
                  className="modal-btn-blue"
                  onClick={acceptCampusMismatch}
                  style={{ minWidth: 120, height: 48, fontSize: 16, fontWeight: 600, borderRadius: 12, border: 'none', color: 'white', background: 'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)', boxShadow: '0 4px 15px rgba(59,130,246,0.18)', cursor: 'pointer' }}
                >
                  Yes, show items
                </button>
                <button
                  className="clear-button"
                  onClick={() => setCampusMismatchModal(closedModal)}
                  style={{ minWidth: 120, height: 48, fontSize: 16, fontWeight: 600, borderRadius: 12, border: '2px solid #f87171', background: '#f87171', color: 'white', boxShadow: '0 4px 15px rgba(248,113,113,0.18)', cursor: 'pointer' }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </Modal>
        </div>
      </div>

    </div>
  );
}
