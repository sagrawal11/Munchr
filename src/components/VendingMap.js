'use client';

import React, { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Tooltip, ZoomControl, CircleMarker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Sunflower pins: 36×44 artwork with the tip at (18, 42). Smaller when zoomed out to both campuses so 64 machines
// don't pile up; the selected one larger, with its building named above it.
const pin = (url, w) => L.icon({ iconUrl: url, iconSize: [w, Math.round(w * 44 / 36)], iconAnchor: [w / 2, Math.round(w * 42 / 36)] });
const FAR = pin('/brand/pin.svg', 24);
const NEAR = pin('/brand/pin.svg', 34);
const SELECTED = pin('/brand/pin.svg', 44);
const SPREAD_ZOOM = 16; // below this the campus is in view and pins shrink
const pinName = (m) => [m.building, m.floor].filter(Boolean).join(', ');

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
          // Top room for a pin's height; bottom room for the sheet's 24px overlap.
          map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [20, 48], paddingBottomRight: [24, 36], maxZoom: 17 });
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
  return <CircleMarker center={position} radius={7} interactive={false}
    pathOptions={{ color: '#FFFFFF', weight: 3, fillColor: '#254F80', fillOpacity: 1 }} />;
}

// Tapping a pin opens that machine in the sheet below (no popup in between).
function Pins({ markers, selectedId, onMachineClick }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  return markers.map(machine => {
    const selected = machine.id === selectedId;
    return (
      <Marker key={machine.id} position={machine.location} keyboard title={pinName(machine)} alt={pinName(machine)}
        icon={selected ? SELECTED : zoom < SPREAD_ZOOM ? FAR : NEAR} zIndexOffset={selected ? 1000 : 0}
        eventHandlers={{ click: () => onMachineClick(machine) }}>
        {selected && <Tooltip permanent direction="top" offset={[0, -52]} className="fd-pin-label">{machine.building}</Tooltip>}
      </Marker>
    );
  });
}

export default function VendingMap({ visibleMachines, inlineMachine, userLocation, onMachineClick }) {
  const dukeCenter = [36.0014, -78.9382];
  const markers = inlineMachine ? [inlineMachine] : visibleMachines;

  return (
    <MapContainer center={dukeCenter} zoom={16} zoomSnap={0.25} scrollWheelZoom={true} zoomControl={false} style={{ height: '100%', width: '100%' }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ZoomControl position="bottomright" />
      <Pins markers={markers} selectedId={inlineMachine?.id} onMachineClick={onMachineClick} />
      {userLocation && <UserLocationMarker position={[userLocation.latitude, userLocation.longitude]} />}
      {/* One map for the whole visit: remounting it mid-zoom threw from Leaflet's transition handler. */}
      <MapUpdater visibleMachines={markers} userLocation={userLocation} />
    </MapContainer>
  );
}
