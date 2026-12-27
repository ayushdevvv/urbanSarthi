import { useEffect, useMemo } from 'react';
import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useApp } from '../../context/AppContext.jsx';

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
      map.setView(points[0], zoom <= 5 ? zoom : zoom, { animate: true });
    } else {
      map.setView(fallbackCenter, zoom, { animate: true });
    }
  }, [map, key, zoom, fallbackCenter[0], fallbackCenter[1]]); // key changes whenever locations or route geometry change
  return null;
}

export default function CityMap({ markers = [], route = [], routeOptions = [], zoom = 12, className = '' }) {
  const { city } = useApp();
  const fallbackCenter = [city.latitude, city.longitude];
  const routeCoords = useMemo(() => (route || []).filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]), [route]);
  const markerPositions = markers.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]);
  const alternativeCoords = (routeOptions || []).flatMap((item) => (item.coordinates || []).filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)]));
  const viewportPoints = alternativeCoords.length ? [...alternativeCoords, ...markerPositions] : routeCoords.length > 1 ? routeCoords : markerPositions;
  return <div className={`leaflet-map ${className}`}>
    <MapContainer center={fallbackCenter} zoom={zoom} scrollWheelZoom={false} className="leaflet-canvas">
      <MapViewport points={viewportPoints} fallbackCenter={fallbackCenter} zoom={zoom} />
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {(routeOptions || []).filter((item) => !item.selected && Array.isArray(item.coordinates) && item.coordinates.length > 1).map((item, index) => <Polyline key={item.id ?? `alt-route-${index}`} positions={item.coordinates.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)])} pathOptions={{ color: item.color || '#397ac4', weight: 5, opacity: 0.9, dashArray: '8 6', lineCap: 'round', lineJoin: 'round' }} />)}
      {(routeOptions || []).filter((item) => item.selected && Array.isArray(item.coordinates) && item.coordinates.length > 1).map((item, index) => <Polyline key={item.id ?? `selected-route-${index}`} positions={item.coordinates.filter((point) => point?.lat != null && point?.lng != null && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))).map((point) => [Number(point.lat), Number(point.lng)])} pathOptions={{ color: item.color || '#1f8a62', weight: 7, opacity: 1, lineCap: 'round', lineJoin: 'round' }} />)}
      {!(routeOptions || []).some((item) => item.selected && (item.coordinates || []).length > 1) && routeCoords.length > 1 && <Polyline positions={routeCoords} pathOptions={{ color: '#1f8a62', weight: 7, opacity: 1, lineCap: 'round', lineJoin: 'round' }} />}
      {markers.map((marker, index) => <Marker key={marker.id ?? `${marker.lat}-${marker.lng}-${index}`} position={[Number(marker.lat), Number(marker.lng)]} icon={dotIcon(marker.kind || 'normal')}><Popup><b>{marker.title || 'Location'}</b>{marker.description && <div>{marker.description}</div>}</Popup></Marker>)}
    </MapContainer>
    
  </div>;
}
