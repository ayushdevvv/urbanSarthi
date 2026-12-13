import { useEffect, useMemo } from 'react';
import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';

const cityCenters = {
  India: [22.5, 79],
  'Delhi NCR': [28.6139, 77.2090], 'New Delhi': [28.6139, 77.2090],
  'Rajiv Chowk': [28.6328, 77.2197], 'Akshardham': [28.6127, 77.2773], 'Connaught Place': [28.6315, 77.2167], 'ITO Crossing': [28.6289, 77.2410],
  Mumbai: [19.0760, 72.8777], Bengaluru: [12.9716, 77.5946], Chennai: [13.0827, 80.2707],
  Kolkata: [22.5726, 88.3639], Hyderabad: [17.3850, 78.4867], Pune: [18.5204, 73.8567],
  Lucknow: [26.8467, 80.9462], Ahmedabad: [23.0225, 72.5714], Jaipur: [26.9124, 75.7873],
  'New Delhi Railway Station': [28.6429, 77.2196], 'India Gate': [28.6129, 77.2295],
};
export const getLocationCoordinates = (label) => cityCenters[label] || cityCenters['Delhi NCR'];

const dotIcon = (kind = 'normal') => L.divIcon({
  className: `map-pin map-pin-${kind}`, html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9],
});

function MapViewport({ points, fallbackCenter, zoom }) {
  const map = useMap();
  const key = points.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join('|');
  useEffect(() => {
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [34, 34], maxZoom: 15, animate: true });
    } else if (points.length === 1) {
      map.setView(points[0], zoom <= 5 ? zoom : Math.max(zoom, 14), { animate: true });
    } else {
      map.setView(fallbackCenter, zoom, { animate: true });
    }
  }, [map, key, zoom, fallbackCenter[0], fallbackCenter[1]]); // key changes whenever locations or route geometry change
  return null;
}

export default function CityMap({ city = 'Delhi NCR', markers = [], route = [], routeOptions = [], zoom = 12, className = '' }) {
  const fallbackCenter = getLocationCoordinates(city);
  const routeCoords = useMemo(() => (route || []).filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]), [route]);
  const markerPositions = markers.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]);
  const alternativeCoords = (routeOptions || []).flatMap((item) => (item.coordinates || []).filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]));
  const viewportPoints = alternativeCoords.length ? [...alternativeCoords, ...markerPositions] : routeCoords.length > 1 ? routeCoords : markerPositions;
  return <div className={`leaflet-map ${className}`}>
    <MapContainer center={fallbackCenter} zoom={zoom} scrollWheelZoom className="leaflet-canvas">
      <MapViewport points={viewportPoints} fallbackCenter={fallbackCenter} zoom={zoom} />
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {(routeOptions || []).filter((item) => !item.selected && Array.isArray(item.coordinates) && item.coordinates.length > 1).map((item, index) => <Polyline key={item.id ?? `alt-route-${index}`} positions={item.coordinates.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)])} pathOptions={{ color: item.color || '#397ac4', weight: 5, opacity: 0.9, dashArray: '8 6', lineCap: 'round', lineJoin: 'round' }} />)}
      {(routeOptions || []).filter((item) => item.selected && Array.isArray(item.coordinates) && item.coordinates.length > 1).map((item, index) => <Polyline key={item.id ?? `selected-route-${index}`} positions={item.coordinates.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)])} pathOptions={{ color: item.color || '#1f8a62', weight: 7, opacity: 1, lineCap: 'round', lineJoin: 'round' }} />)}
      {!(routeOptions || []).some((item) => item.selected && (item.coordinates || []).length > 1) && routeCoords.length > 1 && <Polyline positions={routeCoords} pathOptions={{ color: '#1f8a62', weight: 7, opacity: 1, lineCap: 'round', lineJoin: 'round' }} />}
      {markers.map((marker, index) => <Marker key={marker.id ?? `${marker.lat}-${marker.lng}-${index}`} position={[Number(marker.lat), Number(marker.lng)]} icon={dotIcon(marker.kind || 'normal')}><Popup><b>{marker.title || 'Location'}</b>{marker.description && <div>{marker.description}</div>}</Popup></Marker>)}
    </MapContainer>
    <span className="map-attribution">Leaflet | © OpenStreetMap</span>
  </div>;
}
