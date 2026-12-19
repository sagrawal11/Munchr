'use client';

// G02 placement map: building points by coverage, machines that carry the product, and the chosen site. The ranked
// list and building list beside it say the same things in text, so nothing here is only shown by colour.
import { MapContainer, TileLayer, CircleMarker, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

const STYLE = {
  covered: { color: '#1d4ed8', fillColor: '#93c5fd', fillOpacity: 0.7, radius: 7, weight: 1 },
  newly: { color: '#166534', fillColor: '#22c55e', fillOpacity: 0.9, radius: 10, weight: 3 },
  uncovered: { color: '#475569', fillColor: '#ffffff', fillOpacity: 1, radius: 7, weight: 2, dashArray: '2 2' },
};

export default function CoverageMap({ points, carriers, site }) {
  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
  const bounds = [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
  return (
    <MapContainer bounds={bounds} boundsOptions={{ padding: [20, 20] }} scrollWheelZoom={false} style={{ height: '100%', width: '100%' }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {points.map(p => (
        <CircleMarker key={p.building} center={[p.lat, p.lng]} pathOptions={STYLE[p.status]} radius={STYLE[p.status].radius}>
          <Tooltip>{p.building}: {p.status === 'newly' ? 'newly covered' : p.status === 'covered' ? 'covered' : 'not covered'}</Tooltip>
        </CircleMarker>
      ))}
      {carriers.map(m => (
        <CircleMarker key={`c${m.id}`} center={m.location} radius={3} pathOptions={{ color: '#0f172a', fillColor: '#0f172a', fillOpacity: 1, weight: 1 }}>
          <Tooltip>#{m.id} {m.building} carries it</Tooltip>
        </CircleMarker>
      ))}
      {site && (
        <CircleMarker center={site.location} radius={13} pathOptions={{ color: '#b45309', fillOpacity: 0, weight: 3 }}>
          <Tooltip permanent direction="top">#{site.id} {site.building}</Tooltip>
        </CircleMarker>
      )}
    </MapContainer>
  );
}
