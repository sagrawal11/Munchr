'use client';

import React, { useState, useRef, useEffect } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import SearchBar from '../src/components/SearchBar';
import ProductImage from '../src/components/ProductImage';
import Modal from '../src/components/Modal';
import ReportPrompt from '../src/components/ReportPrompt';
import Icon from '../src/components/Icon';
import { groupProductsByCategory } from '../src/data/productCategories';
import { VendingMachineSearch, deriveView, keepPlaces, localGapFields, nearestBand, nearestBuilding } from '../lib/search';
import { calculateDistance } from '../src/utils/distance';
import { getProductImage } from '../src/utils/productImages';
import { normalizeText, productId } from '../lib/matcher';
import { getMachineCampus } from '../lib/campus';
import { initialCatalog, loadCatalog, catalogNotice } from '../lib/catalogClient';
import { stockLabel, itemStock, shownState, assortmentLabel } from '../lib/stockState';
import { distanceLabel, factsLine, accessLine, FILTERS } from '../lib/machineFacts';
import { alternativesFor } from '../lib/alternatives';
import { readFavorites, toggleFavorite, resetFavorites, isFavorite, shareUrl, linkTarget, resolveTarget } from '../lib/favorites';
import { readWatches, toggleWatch, checkWatches, dismissAlert, saveWatches, isWatched } from '../lib/watches';
import { directionsUrl } from '../src/utils/directions';
import { formatFreshness } from '../src/utils/freshness';
import { track, locationOutcome, trackAppOpenedOnce, distanceBand, newId } from '../lib/analytics';
import '../src/styles/sunflower.css';
import '../src/styles/finder.css';

// U02 filters stay hidden until the hours/entry/payment data behind them has been field-verified (R2).
const FILTERS_ON = process.env.NEXT_PUBLIC_FILTERS === '1';

const VendingMap = dynamic(() => import('../src/components/VendingMap'), { ssr: false });
const KIND_LABEL = { product: 'Product', machine: 'Machine', building: 'Building' };
// Saved items (F03) live in this browser's localStorage; a browser that blocks it just keeps nothing.
const store = () => { try { return window.localStorage; } catch { return null; } };
const LOCATION_ERRORS = {
  denied: 'Location is off for this site. You can still search, or choose a building.',
  unsupported: "This browser can't share location. You can choose a building instead.",
  unavailable: "Your location isn't available right now. Try again, or choose a building.",
  timeout: 'Finding your location took too long. Try again, or choose a building.',
};
const DEFAULT_IMAGE = '/images/products/default-product.jpg';
const TILES = 4; // product tiles before "+N"
// Floor and landmark: the building is the heading above it.
const placeLine = (m) => [m.floor, m.notes].map(s => (s || '').trim()).filter(Boolean).join(' · ');
// Only real evidence earns a label in a machine's full list; "unknown" is said once under the tiles.
const hasEvidence = (state) => !['unknown', 'previously_seen'].includes(state);


// ============== MAIN COMPONENT ==============

export default function MainPage() {
  // The submitted search ({ term, pick } or null while browsing). pick = the suggestion the student
  // tapped (stable id). Everything shown below is derived from it in one place (deriveView).
  const [query, setQuery] = useState(null);
  const [userLocation, setUserLocation] = useState(null);
  const [isLoadingLocation, setIsLoadingLocation] = useState(false);
  const [locError, setLocError] = useState('');
  const [campusFilter, setCampusFilter] = useState('both');
  const [sort, setSort] = useState('best'); // best | nearest | recent (U01)
  const [filters, setFilters] = useState({ ids: [], includeUnknown: true }); // U02
  const toggleFilter = (id) => setFilters(f => ({ ...f, ids: f.ids.includes(id) ? f.ids.filter(x => x !== id) : [...f.ids, id] }));
  const [clearTrigger, setClearTrigger] = useState(0);
  const searchInputRef = useRef(null);
  const [inlineMachineProducts, setInlineMachineProducts] = useState(null);
  const [showAll, setShowAll] = useState(false); // a machine's full product list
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
  // Where the student is (B07), from the location control: a building they choose, or, when they share their location,
  // the nearest machine building (computed here; never the coordinates). That building is sent with searches so a miss
  // counts for it (privacy page: "Approximate context"). Never taken from the link they arrived by.
  const [origin, setOrigin] = useState('');
  const [picking, setPicking] = useState(false);
  const buildingNames = React.useMemo(() => [...new Set(machines.map(m => m.building).filter(Boolean))].sort(), [machines]);
  const sharedBuildings = React.useMemo(() => {
    const seen = new Set(), shared = new Set();
    machines.forEach(m => (seen.has(m.building) ? shared.add(m.building) : seen.add(m.building)));
    return shared;
  }, [machines]);
  const gpsBuilding = React.useMemo(() => nearestBuilding(machines, userLocation), [machines, userLocation]);
  const originBuilding = origin || gpsBuilding || null;
  // Stock labels expire (a sold-out report lasts hours, not forever), so re-resolve them when the tab
  // regains focus and once a minute, even if the catalog response was cached.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(id); window.removeEventListener('focus', tick); };
  }, []);

  // Where distances are measured from (H03): the building the person chose, else their shared location.
  const start = React.useMemo(() => (origin ? machines.find(m => m.building === origin && m.location)?.location : null)
    || (userLocation ? [userLocation.latitude, userLocation.longitude] : null), [origin, machines, userLocation]);
  const from = React.useMemo(() => (start ? { latitude: start[0], longitude: start[1] } : null), [start]);

  // Map and list recompute together whenever the query, catalog, campus filter or starting point changes,
  // so a late location fix or catalog refresh can never bring back unfiltered results (B03).
  const view = React.useMemo(
    () => deriveView({ machines, query, campusFilter, userLocation: from, engine: searchEngine, now, sort, filters: FILTERS_ON ? filters : null }),
    [machines, query, campusFilter, from, searchEngine, now, sort, filters],
  );
  // Within one search, cards keep their places while labels update, so a report (or a label expiring) never
  // moves a card from under the student's thumb. The next search, campus or location ranks with the new evidence.
  const placement = useRef({ key: null, ids: [] });
  const searchResults = React.useMemo(() => {
    const key = `${query?.searchId}|${query?.term}|${campusFilter}|${sort}|${filters.ids.join()},${filters.includeUnknown}|${start ? start.join() : ''}`;
    if (placement.current.key !== key) placement.current = { key, ids: view.results.map(r => r.machine.id) };
    return keepPlaces(view.results, placement.current.ids);
  }, [view, query, campusFilter, start, sort, filters]);
  const searchPerformed = view.searched;
  const searchTerm = query?.term || '';
  const searchIntent = view.intent;
  const visibleMachines = view.visibleMachines;

  useEffect(() => { trackAppOpenedOnce(); }, []);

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
  // No match: the map shows where the similar items are instead of an empty map.
  const mapMachines = searchPerformed && searchResults.length === 0
    ? [...new Map(alternatives.map(a => [a.machine.id, a.machine])).values()] : visibleMachines;
  const renderAlternatives = () => alternatives.length > 0 && (
    <section className="fd-alternatives" aria-labelledby="alternatives-title">
      <h3 id="alternatives-title" className="fd-label">Similar items{alternatives[0].miles != null ? ', nearest first' : ''}:</h3>
      <ul className="fd-plain">
        {alternatives.map((a, i) => (
          <li key={a.product} className="fd-alt">
            {tile(a.product)}
            <div>
              <button type="button" className="fd-alt-name" onClick={() => chooseAlternative(a, i)}>{a.product}</button>
              <p className="fd-small">
                {[a.machine.building, a.miles != null && distanceLabel(a.miles), accessLine(a.machine), stockLabel(a.stock, now)].filter(Boolean).join(' · ')}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) setCatalog(c); });
    return () => { cancelled = true; };
  }, []);

  const getUserLocation = React.useCallback(() => {
    // Every failure leaves search and directions working; only the outcome label differs.
    const fail = (outcome) => {
      setIsLoadingLocation(false);
      track.locationDenied(outcome);
      setLocError(LOCATION_ERRORS[outcome] || "Couldn't get your location. Try again, or choose a building.");
    };
    if (!navigator.geolocation) { fail('unsupported'); return; }
    setIsLoadingLocation(true);
    setLocError('');
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setUserLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy });
          setOrigin(''); // the shared location takes over from a chosen building
          setPicking(false);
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
        .then(status => { if (status.state === 'granted') getUserLocation(); })
        .catch(() => {});
    }
  }, [getUserLocation]);

  // One terminal analytics event per submitted search (typing and re-renders never count). Later clicks,
  // directions and filter changes carry its search_id; eligible = results not reported sold out or disputed.
  const recordSearch = (term, pick, v, campus, searchId) => {
    // With a building, why there's no usable match nearby (E04 local gap); with any starting point, the band
    // to the nearest usable match (H03). Both judged on the whole campus.
    const wide = start ? deriveView({ machines, query: { term, pick }, engine: searchEngine, now }) : null;
    const band = wide && v.intent?.type !== 'building' ? nearestBand(wide, start) : null;
    const gap = { ...(originBuilding && wide ? localGapFields(wide, originBuilding, machines) : {}), ...(band ? { distance_band: band } : {}) };
    if (v.results.length === 0) {
      track.noResults(term, campus, v.intent, { search_id: searchId, origin_building: originBuilding, ...gap });
    } else {
      const eligible = v.results.filter(r => !(r.stockRank >= 2)).length;
      // building_id = the first result's building; origin_building = where the student is. Never mix them (B07).
      track.search(term, normalizeText(term), v.results.length, campus, v.results[0]?.machine?.building || null, v.intent, { search_id: searchId, eligible_count: eligible, origin_building: originBuilding, ...gap });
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
    setShowAll(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearch = (term, pick) => {
    if (!term.trim()) { clearSearch(); return; }
    setInlineMachineProducts(null);
    setLinkNote('');

    const next = deriveView({ machines, query: { term, pick }, campusFilter, userLocation: from, engine: searchEngine });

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
    recordSearch(term, pick, deriveView({ machines, query: { term, pick }, campusFilter: nextFilter, userLocation: from, engine: searchEngine }), nextFilter, searchId);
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
    setShowAll(false);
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
      <button type="button" className="fd-link" aria-pressed={on}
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
      <div className="fd-save-row">
        <button type="button" className="mn-secondary fd-btn" aria-pressed={saved} onClick={() => setFavorites(toggleFavorite(store(), item))}>
          <Icon name="save" size={20} /> {saved ? 'Saved' : 'Save'}
        </button>
        <button type="button" className="mn-secondary fd-btn" onClick={share}><Icon name="share" size={20} /> Share link</button>
        <span role="status" className="fd-small fd-note">{shareNote?.key === key ? shareNote.text : ''}</span>
      </div>
    );
  };

  const productStock = (machine, product) => {
    const s = itemStock(machine, product, now);
    return { state: s.state, asOf: s.asOf, text: stockLabel(s, now) };
  };
  const status = (s) => <span className={`fd-status fd-${s.state || 'unknown'}`}>{s.text}</span>;
  const directions = (machine, primary) => (
    <button type="button" className={primary ? 'mn-primary fd-go' : 'mn-secondary fd-btn'} onClick={() => handleDirections(machine)}>
      <Icon name="go" size={20} /> Directions
    </button>
  );
  // A product picture with its name for screen readers, or the name itself when there's no picture.
  function tile(name) {
    return getProductImage(name) === DEFAULT_IMAGE
      ? <div className="fd-tile fd-tile-text">{name}</div>
      : <div className="fd-tile"><ProductImage productName={name} size="medium" /><span className="sr-only">{name}</span></div>;
  }

  // A row in a results list: the building leads and opens the machine (the list's way to what a pin does).
  const resultRow = (result, heading = result.machine.building) => {
    const m = result.machine;
    const product = result.searchType === 'product';
    return (
      <article key={m.id} className="fd-result">
        <button type="button" className="fd-result-name" onClick={() => handleMachineClick(m)}>
          <span>{heading}</span><Icon name="next" />
        </button>
        {placeLine(m) && <p className="fd-where">{placeLine(m)}</p>}
        {heading === m.building && sharedBuildings.has(m.building) && <p className="fd-small">{m.name}</p>}
        {product && (
          <ul className="fd-plain fd-match" aria-label="Matching products">
            {result.products.map(p => (
              <li key={p}>
                <strong>{p}</strong>{' '}{status({ state: result.stock?.[p]?.state, text: stockLabel(result.stock?.[p] || { state: 'unknown' }, now) })}
                {result.stock?.[p]?.state === 'sold_out' && result.stock[p].asOf && watchButton(m, p, result.stock[p])}
              </li>
            ))}
          </ul>
        )}
        <p className="fd-small fd-facts">
          {[result.distance !== undefined && distanceLabel(result.distance), factsLine(m, now),
            product ? assortmentLabel(m.verifiedAt, now) : formatFreshness(m.lastUpdated)].filter(Boolean).join(' · ')}
        </p>
        {result.unverified?.length > 0 && <p className="fd-small">Not verified: {result.unverified.join(', ')}</p>}
        <div className="fd-actions">{directions(m, false)}</div>
      </article>
    );
  };

  // A selected machine: where it is, what's verified, what it usually carries, then Directions (always on screen).
  const machineView = (m, { onBack, backLabel, saveItem }) => {
    const matched = matchedProducts(m);
    const products = m.products || [];
    const shown = [...matched, ...products.filter(p => !matched.includes(p))].slice(0, TILES);
    const grouped = groupProductsByCategory(products);
    const miles = start && m.location ? calculateDistance(start[0], start[1], m.location[0], m.location[1]) : null;
    return (
      <div className="fd-machine">
        <button type="button" className="fd-back" onClick={onBack}><Icon name="back" size={18} /> {backLabel}</button>
        <h2 className="fd-title">{m.building}</h2>
        {placeLine(m) && <p className="fd-where">{placeLine(m)}</p>}
        {sharedBuildings.has(m.building) && <p className="fd-small">{m.name}</p>}
        <p className="fd-small fd-facts">{[miles != null && distanceLabel(miles), factsLine(m, now)].filter(Boolean).join(' · ')}</p>
        {saveShare(saveItem)}
        {matched.length > 0 && (
          <ul className="fd-plain fd-match" aria-label="Matching products">
            {matched.map(p => {
              const s = productStock(m, p);
              return <li key={p}><strong>{p}</strong> {status(s)}{s.state === 'sold_out' && s.asOf && watchButton(m, p, s)}</li>;
            })}
          </ul>
        )}
        {products.length === 0 ? <p className="fd-small fd-gap">No products listed for this machine yet.</p> : (
          <section className="fd-carries" aria-labelledby="carries-title">
            <div className="fd-row">
              <h3 id="carries-title" className="fd-label">Usually carries</h3>
              <button type="button" className="fd-link" aria-expanded={showAll} aria-controls="all-products" onClick={() => setShowAll(v => !v)}>
                {showAll ? 'Hide list' : `View all ${products.length}`}
              </button>
            </div>
            <ul className="fd-plain fd-tiles">
              {shown.map(p => <li key={p}>{tile(p)}</li>)}
              {products.length > TILES && (
                <li><button type="button" className="fd-tile fd-more" tabIndex={-1} aria-hidden="true" onClick={() => setShowAll(v => !v)}>
                  {showAll ? '–' : `+${products.length - TILES}`}
                </button></li>
              )}
            </ul>
            <p className="fd-small">{assortmentLabel(m.verifiedAt, now)}. Current stock unknown unless marked.</p>
            <div id="all-products" hidden={!showAll}>
              {Object.entries(grouped).map(([category, items]) => (
                <div key={category} className="fd-group">
                  <h4 className="fd-label">{category} ({items.length})</h4>
                  <ul className="fd-plain fd-inventory">
                    {items.map(p => {
                      const s = productStock(m, p);
                      return <li key={p}>{p}{hasEvidence(s.state) && <> {status(s)}</>}{s.state === 'sold_out' && s.asOf && watchButton(m, p, s)}</li>;
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {prompt(m, matched)}
        <div className="fd-sticky-go">{directions(m, true)}</div>
      </div>
    );
  };

  // B07 + H03, folded into one control: share your location, or choose a building. Never asked up front.
  const buildingPicker = () => picking && (
    <label className="fd-field">
      <span className="fd-label">Choose a building</span>
      <select value={origin} onChange={e => { setOrigin(e.target.value); setPicking(false); }}>
        <option value="">None</option>
        {buildingNames.map(b => <option key={b} value={b}>{b}</option>)}
      </select>
    </label>
  );
  const locationControl = (compact) => {
    if (origin) {
      return (
        <div className="fd-location">
          <p className="fd-small">Distances from <strong>{origin}</strong>.{' '}
            <button type="button" className="fd-link" aria-expanded={picking} onClick={() => setPicking(v => !v)}>Change</button></p>
          {buildingPicker()}
        </div>
      );
    }
    if (userLocation) {
      return (
        <div className="fd-location">
          <p className="fd-small">Using your location. Distances are straight-line.{' '}
            <button type="button" className="fd-link" onClick={getUserLocation} disabled={isLoadingLocation}>{isLoadingLocation ? 'Updating…' : 'Update'}</button></p>
        </div>
      );
    }
    if (compact) {
      return (
        <div className="fd-location">
          <p className="fd-small">To sort by distance,{' '}
            <button type="button" className="fd-link" onClick={getUserLocation} disabled={isLoadingLocation}>{isLoadingLocation ? 'getting your location…' : 'use my location'}</button>
            {' '}or{' '}
            <button type="button" className="fd-link" aria-expanded={picking} onClick={() => setPicking(v => !v)}>choose a building</button>.</p>
          {buildingPicker()}
        </div>
      );
    }
    return (
      <div className="fd-location">
        <button type="button" className="mn-secondary fd-wide" onClick={getUserLocation} disabled={isLoadingLocation}>
          <Icon name="locate" size={20} /> {isLoadingLocation ? 'Getting your location…' : 'Use my location (optional)'}
        </button>
        <p className="fd-small">Shows how far each machine is and sorts by distance. Your exact location is never stored or shared.</p>
        {!picking && <button type="button" className="fd-link" onClick={() => setPicking(true)}>No GPS? Choose a building</button>}
        {buildingPicker()}
      </div>
    );
  };

  const renderFilters = () => FILTERS_ON && (
    <details className="fd-filters">
      <summary>Filters{filters.ids.length ? ` (${filters.ids.length} on)` : ''}</summary>
      <fieldset>
        <legend>Only show machines where</legend>
        {FILTERS.map(f => (
          <label key={f.id} className="fd-check">
            <input type="checkbox" checked={filters.ids.includes(f.id)} onChange={() => toggleFilter(f.id)} /> {f.label}
          </label>
        ))}
      </fieldset>
      <label className="fd-check">
        <input type="checkbox" checked={filters.includeUnknown} onChange={e => setFilters(f => ({ ...f, includeUnknown: e.target.checked }))} />
        {' '}Include machines not verified yet (marked on the card)
      </label>
      {view.hiddenByFilters > 0 && <p className="fd-small" role="status">{view.hiddenByFilters} hidden by filters</p>}
    </details>
  );

  const renderSheet = () => {
    if (inlineMachineProducts?.machine) {
      const m = inlineMachineProducts.machine;
      return machineView(m, {
        onBack: () => { setInlineMachineProducts(null); setShowAll(false); },
        backLabel: searchPerformed ? 'Back to results' : 'Back',
        saveItem: { kind: 'machine', id: String(m.id), label: m.name },
      });
    }

    if (searchPerformed && searchResults.length === 0) {
      // Never guess a flavor or silently apply a typo fix: offer the options and let the student pick.
      const ambiguous = searchIntent?.type === 'ambiguous';
      const options = ambiguous ? searchIntent.candidates : searchIntent?.corrections || [];
      return (
        <div className="fd-none">
          {ambiguous
            ? <h2 className="fd-title fd-title-sm">Which one do you mean?</h2>
            : view.hiddenByFilters > 0
              ? <p>{view.hiddenByFilters} match{view.hiddenByFilters === 1 ? '' : 'es'} hidden by your filters.{' '}
                  <button type="button" className="fd-link" onClick={() => setFilters({ ids: [], includeUnknown: true })}>Clear filters</button></p>
              : <><h2 className="fd-title fd-title-sm">No results found</h2>{!options.length && <p className="fd-where">Try a different search term.</p>}</>}
          {options.length > 0 && (
            <div className="fd-chips" role="group" aria-label={ambiguous ? 'Choose a variety' : 'Did you mean'}>
              {!ambiguous && <span className="fd-where">Did you mean</span>}
              {options.map(o => (
                <button key={o.type + o.id} type="button" className="mn-secondary fd-chip" onClick={() => handleSearch(o.value, { type: o.type, id: o.id, via: ambiguous ? 'clarification' : 'correction' })}>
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
      const buildings = [...new Set(searchResults.map(r => r.machine.building))];
      const buildingSave = searchIntent?.type === 'building' && searchIntent.buildingIds?.length === 1
        ? { kind: 'building', id: searchIntent.buildingIds[0], label: buildings[0] } : null;
      if (buildings.length === 1 && searchResults.length === 1) {
        const m = searchResults[0].machine;
        return machineView(m, { onBack: clearSearch, backLabel: 'Back', saveItem: buildingSave || { kind: 'machine', id: String(m.id), label: m.name } });
      }
      if (buildings.length === 1) {
        return (
          <div className="fd-results">
            <h2 className="fd-title">Which machine in {buildings[0]}?</h2>
            {buildingSave && saveShare(buildingSave)}
            {searchResults.map(r => resultRow(r, r.machine.name))}
          </div>
        );
      }
      return <div className="fd-results">{searchResults.map(r => resultRow(r))}</div>;
    }

    if (searchResults.length > 0) {
      return (
        <div className="fd-results">
          {searchResults[0].searchType === 'product' && (
            <div className="fd-product-head">
              {tile(searchTerm)}
              <div>
                <h2 className="fd-title">{searchTerm}</h2>
                <p className="fd-where">Found in {searchResults.length} vending machine{searchResults.length !== 1 ? 's' : ''}</p>
              </div>
            </div>
          )}
          {searchIntent?.type === 'product' && saveShare({ kind: 'product', id: searchIntent.primaryProductId, label: searchIntent.label })}
          {searchResults.length > 1 && (
            <label className="fd-field fd-sort">
              <span className="fd-small">Sort</span>
              <select value={sort} onChange={e => setSort(e.target.value)}>
                <option value="best">Best match</option>
                <option value="nearest" disabled={!start}>{start ? 'Nearest' : 'Nearest (set your location)'}</option>
                <option value="recent">Recently checked</option>
              </select>
            </label>
          )}
          {locationControl(true)}
          {renderFilters()}
          <div className="fd-list">{searchResults.map(r => resultRow(r))}</div>
          {renderAlternatives()}
        </div>
      );
    }

    // Start: no search yet.
    return (
      <div className="fd-start">
        <h2 className="fd-title fd-title-sm">Find snacks and drinks</h2>
        <p className="fd-where">Search above, or pick a pin on the map.</p>
        {locationControl(false)}
        {renderFilters()}
        {watches.length > 0 && (
          <section className="fd-saved" aria-labelledby="watch-title">
            <h3 id="watch-title" className="fd-label">Restock watch</h3>
            <div role="status">
              {watches.filter(w => catalogReady && w.pending && !w.gone).map(w => {
                const machine = machines.find(m => String(m.id) === String(w.machineId));
                return (
                  <p key={`${w.machineId}:${w.product}`} className="fd-alert">
                    <strong>Back in stock:</strong> {w.product} at {w.label} ({stockLabel(itemStock(machine, w.product, now), now).toLowerCase()}).{' '}
                    <button type="button" className="fd-link" onClick={() => { applyWatches(dismissAlert(watches, w.machineId, w.product)); handleMachineClick(machine); }}>Show</button>{' '}
                    <button type="button" className="fd-link" aria-label={`Dismiss ${w.product} at ${w.label}`} onClick={() => applyWatches(dismissAlert(watches, w.machineId, w.product))}>Dismiss</button>
                  </p>
                );
              })}
            </div>
            <ul className="fd-plain">
              {watches.map(w => {
                const machine = machines.find(m => String(m.id) === String(w.machineId));
                return (
                  <li key={`${w.machineId}:${w.product}`} className="fd-saved-item">
                    <span>{w.product} at {w.label}: <span className="fd-small">{w.gone ? 'no longer listed' : !catalogReady ? 'checking…' : stockLabel(itemStock(machine, w.product, now), now)}</span></span>
                    <button type="button" className="fd-link" aria-label={`Stop watching ${w.product} at ${w.label}`}
                      onClick={() => applyWatches(toggleWatch(store(), w))}>Stop watching</button>
                  </li>
                );
              })}
            </ul>
            <p className="fd-small">Checked each time Munchr opens on this device. It tells you here only when an operator check or two separate reports say it&apos;s back; nothing is sent anywhere and there are no notifications.</p>
          </section>
        )}
        {favorites.length > 0 && (
          <section className="fd-saved" aria-labelledby="saved-title">
            <h3 id="saved-title" className="fd-label">Saved on this device</h3>
            <ul className="fd-plain">
              {favorites.map(f => {
                const t = catalogReady ? resolveTarget(f, machines) : { ...f, status: 'ok' };
                return (
                  <li key={f.kind + f.id} className="fd-saved-item">
                    {t.status === 'retired'
                      ? <span className="fd-small">{f.label}: no longer listed</span>
                      : <button type="button" className="fd-saved-open" disabled={!catalogReady} onClick={() => openTarget(t)}>
                          {t.label} <span className="fd-small">{KIND_LABEL[f.kind]}</span>
                        </button>}
                    <button type="button" className="fd-link" aria-label={`Remove ${f.label} from saved`} onClick={() => setFavorites(toggleFavorite(store(), f))}>Remove</button>
                  </li>
                );
              })}
            </ul>
            <p className="fd-small">Kept in this browser only, never with your searches. Clearing the browser&apos;s data removes them.</p>
            <button type="button" className="fd-link" onClick={() => { if (window.confirm('Remove everything saved on this device?')) setFavorites(resetFavorites(store())); }}>Clear all saved</button>
          </section>
        )}
      </div>
    );
  };

  const campusName = (c) => `${c.charAt(0).toUpperCase()}${c.slice(1)} Campus`;

  return (
    <div className="mn-ui mn-finder">
      <header className="fd-top">
        <div className="fd-top-row">
          <Link href="/" className="fd-home" aria-label="Munchr home" onClick={e => { e.preventDefault(); clearSearch(); }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static wordmark; next/image adds nothing here */}
            <img className="fd-wordmark" src="/brand/munchr-wordmark-dark.png" alt="" width="500" height="116" fetchPriority="high" />
          </Link>
          <label className="fd-campus">
            <select value={campusFilter} onChange={e => handleCampusFilterChange(e.target.value)} aria-label="Campus">
              <option value="both">Both campuses</option>
              <option value="west">West Campus</option>
              <option value="east">East Campus</option>
            </select>
            <Icon name="down" size={20} />
          </label>
        </div>
        <SearchBar onSearch={handleSearch} onClear={clearSearch} term={searchTerm} inputRef={searchInputRef} clearTrigger={clearTrigger} machines={machines} />
      </header>
      <h1 className="sr-only">Find snacks and drinks on campus</h1>

      <div className="fd-map">
        <VendingMap
          visibleMachines={mapMachines}
          inlineMachine={inlineMachineProducts?.machine || (searchResults.length === 1 && searchResults[0].searchType === 'location' ? searchResults[0].machine : null)}
          userLocation={userLocation}
          onMachineClick={handleMachineClick}
        />
        <button type="button" className="fd-locate" onClick={getUserLocation} disabled={isLoadingLocation}
          aria-label={userLocation ? 'Update my location' : 'Use my location (optional)'}>
          <Icon name="locate" />
        </button>
      </div>

      <main className="fd-sheet">
        {catalogNotice(catalog) && <p className="fd-notice" role="status">{catalogNotice(catalog)}</p>}
        {linkNote && <p className="fd-notice" role="status">{linkNote}</p>}
        {locError && <p className="fd-notice" role="status">{locError}</p>}
        {tripMachine && canReport && (
          <div className="fd-trip">
            {prompt(tripMachine, trip.products, {
              title: `Back from ${tripMachine.building}? ${trip.products.length === 1 ? `Did you find ${trip.products[0]}?` : 'Did you find it?'}`,
              searchId: trip.searchId, onDismiss: () => setTrip(null),
            })}
          </div>
        )}
        {/* Announced to screen readers whenever the result list changes (U04). */}
        <p className="sr-only" role="status">
          {searchPerformed ? `${searchResults.length || 'No'} result${searchResults.length === 1 ? '' : 's'} for ${query.term}${view.hiddenByFilters ? `, ${view.hiddenByFilters} hidden by filters` : ''}` : ''}
        </p>
        {renderSheet()}
      </main>

      <Modal isOpen={campusMismatchModal.open} onClose={() => setCampusMismatchModal(closedModal)}>
        <h2 className="fd-title fd-title-sm">That building is on {campusMismatchModal.campus === 'unknown' ? 'another campus' : campusName(campusMismatchModal.campus)}</h2>
        <p className="fd-where">
          {campusMismatchModal.campus === 'unknown'
            ? <><strong>{campusMismatchModal.building}</strong> isn&apos;t on {campusName(campusFilter)}. </>
            : <><strong>{campusMismatchModal.building}</strong> is on {campusName(campusMismatchModal.campus)}. </>}
          Would you like to view its items?
        </p>
        <div className="fd-modal-actions">
          <button type="button" className="mn-primary" onClick={acceptCampusMismatch}>Yes, show items</button>
          <button type="button" className="mn-secondary" onClick={() => setCampusMismatchModal(closedModal)}>Cancel</button>
        </div>
      </Modal>
    </div>
  );
}
