'use client';

import React, { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Circle } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { calculateDistance } from '../utils/distance';
import { groupProductsByCategory } from '../data/productCategories';
import { formatFreshness } from '../utils/freshness';
import { whereLine, distanceLabel, factsLine } from '../../lib/machineFacts';

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: '/leaflet/marker-icon-2x.png',
  iconUrl: '/leaflet/marker-icon.png',
  shadowUrl: '/leaflet/marker-shadow.png',
});

// Refits when the set of machines shown changes, not when the same list is re-derived (the page clock ticks every
// minute), so a student panning the map isn't pulled back.
function MapUpdater({ visibleMachines, userLocation }) {
  const map = useMap();
  const shown = visibleMachines.map(m => m.id).join();
  useEffect(() => {
    if (!map) return;
    const timer = setTimeout(() => {
      if (map && map.getContainer() && visibleMachines.length > 0) {
        const points = [...visibleMachines.map(m => m.location)];
        if (userLocation) points.push([userLocation.latitude, userLocation.longitude]);
        if (points.length > 0 && map._container) {
          map.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 18 });
        }
      }
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the ids shown, see above
  }, [shown, userLocation, map]);
  return null;
}

function UserLocationMarker({ position }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !position) return;
    try {
      if (map.getContainer()) map.flyTo(position, map.getZoom());
    } catch {}
  }, [position, map]);
  if (!position) return null;
  return (
    <Circle
      center={position}
      radius={4}
      pathOptions={{ color: 'green', fillColor: 'green', fillOpacity: 0.65 }}
    />
  );
}


function CategorySummary({ products }) {
  const grouped = groupProductsByCategory(products);
  return (
    <div className="category-summary">
      {Object.entries(grouped).map(([category, items]) => (
        <div key={category} className="category-item">
          <span className="category-name">{category}</span>
          <span className="category-count">({items.length})</span>
        </div>
      ))}
    </div>
  );
}

// stockLines(machine): the same per-product stock labels the result cards show for the current search ([] = none).
export default function VendingMap({ visibleMachines, inlineMachine, userLocation, onMachineClick, onDirections, stockLines = () => [] }) {
  const dukeCenter = [36.0014, -78.9382];
  const markers = inlineMachine ? [inlineMachine] : visibleMachines;

  return (
    <MapContainer
      center={dukeCenter}
      zoom={16}
      scrollWheelZoom={true}
      style={{ height: '100%', width: '100%' }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {markers.map(machine => (
        <Marker key={machine.id} position={machine.location}>
          <Popup>
            <div
              className="machine-popup clickable-popup"
              onClick={() => onMachineClick(machine)}
              style={{ cursor: 'pointer' }}
            >
              <h3>{machine.name}</h3>
              <p>{whereLine(machine)}</p>
              {userLocation && (
                <p>{distanceLabel(calculateDistance(userLocation.latitude, userLocation.longitude, machine.location[0], machine.location[1]))}</p>
              )}
              <p className="popup-facts">{factsLine(machine, Date.now())}</p>
              {stockLines(machine).length
                ? stockLines(machine).map(line => <p key={line} className="popup-freshness">{line}</p>)
                : <p className="popup-freshness">{formatFreshness(machine.lastUpdated)}</p>}
              <div className="popup-products">
                <p><strong>Available Categories:</strong></p>
                <CategorySummary products={machine.products} />
              </div>
              <div className="popup-click-hint">
                <p><em>Click to view all products →</em></p>
              </div>
              {onDirections && (
                <button
                  className="popup-directions-btn"
                  onClick={(e) => { e.stopPropagation(); onDirections(machine); }}
                >
                  Get Directions
                </button>
              )}
            </div>
          </Popup>
        </Marker>
      ))}

      {userLocation && (
        <UserLocationMarker position={[userLocation.latitude, userLocation.longitude]} />
      )}

      {/* One map for the whole visit: remounting it mid-zoom threw from Leaflet's transition handler. */}
      <MapUpdater visibleMachines={markers} userLocation={userLocation} />
    </MapContainer>
  );
}
