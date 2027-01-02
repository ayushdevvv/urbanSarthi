import { useEffect, useMemo, useRef } from 'react';
import { MapContainer, Marker, Popup, TileLayer, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useApp } from '../../context/AppContext.jsx';

const dotIcon = (kind = 'normal') => L.divIcon({
  className: `map-pin map-pin-${kind}`, html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9],
});

function MapViewport({ points, fallbackCenter, zoom }) {
  const map = useMap();
  const key = points.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join('|');
  const fit = useRef(null);
  fit.current = (animate) => {
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [34, 34], maxZoom: 15, animate });
    } else if (points.length === 1) {
      map.setView(points[0], zoom, { animate });
    } else {
      map.setView(fallbackCenter, zoom, { animate });
    }
  };
  const touched = useRef(false);       // the person has moved or zoomed the map themselves
  useEffect(() => { touched.current = false; fit.current(true); }, [map, key, zoom, fallbackCenter[0], fallbackCenter[1]]); // key changes whenever locations or route geometry change
  // The box grows when the list beside it fills up. Without this, Leaflet leaves the new part grey.
  useEffect(() => {
    const box = map.getContainer();
    const mark = () => { touched.current = true; };
    const events = ['pointerdown', 'wheel', 'keydown'];
    events.forEach((name) => box.addEventListener(name, mark, { passive: true }));
    let size = `${box.clientWidth}x${box.clientHeight}`;
    const watch = new ResizeObserver(() => {
      const next = `${box.clientWidth}x${box.clientHeight}`;
      if (next === size || !box.clientWidth || !box.clientHeight) return;
      size = next;
      map.invalidateSize({ animate: false });
      if (!touched.current) fit.current(false);
    });
    watch.observe(box);
    return () => { watch.disconnect(); events.forEach((name) => box.removeEventListener(name, mark)); };
  }, [map]);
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
      {markers.map((marker, index) => <Marker key={marker.id ?? `${marker.lat}-${marker.lng}-${index}`} position={[Number(marker.lat), Number(marker.lng)]} icon={dotIcon(marker.kind || 'normal')} title={marker.title || 'Location'} alt={marker.title || 'Location'}><Popup><b>{marker.title || 'Location'}</b>{marker.description && <div>{marker.description}</div>}</Popup></Marker>)}
    </MapContainer>
    
  </div>;
}
