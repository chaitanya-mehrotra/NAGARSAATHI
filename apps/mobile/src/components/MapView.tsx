import { useEffect } from "react";
import L from "leaflet";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";

export interface LatLng {
  latitude: number;
  longitude: number;
}

const pinIcon = (tone: "issue" | "me") =>
  L.divIcon({
    className: `map-pin map-pin-${tone}`,
    html: "<span></span>",
    iconSize: [28, 28],
    iconAnchor: [14, 28],
  });

function Recenter({ center }: { center: LatLng }) {
  const map = useMap();
  useEffect(() => {
    map.setView([center.latitude, center.longitude], map.getZoom(), { animate: true });
  }, [center.latitude, center.longitude, map]);
  return null;
}

function TapToPlace({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({
    click(event) {
      onPick({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    },
  });
  return null;
}

/** OpenStreetMap view with an issue pin, an optional "you are here" pin, and tap-to-place. */
export function MapView({
  center,
  pin,
  me,
  onPick,
  height = 220,
  zoom = 16,
}: {
  center: LatLng;
  pin?: LatLng | null;
  me?: LatLng | null;
  onPick?: (p: LatLng) => void;
  height?: number;
  zoom?: number;
}) {
  return (
    <div className="map" style={{ height }}>
      <MapContainer
        center={[center.latitude, center.longitude]}
        zoom={zoom}
        scrollWheelZoom={false}
        attributionControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
        <Recenter center={center} />
        {onPick && <TapToPlace onPick={onPick} />}
        {pin && (
          <Marker
            position={[pin.latitude, pin.longitude]}
            icon={pinIcon("issue")}
            draggable={!!onPick}
            eventHandlers={
              onPick
                ? {
                    dragend(event) {
                      const p = (event.target as L.Marker).getLatLng();
                      onPick({ latitude: p.lat, longitude: p.lng });
                    },
                  }
                : undefined
            }
          />
        )}
        {me && <Marker position={[me.latitude, me.longitude]} icon={pinIcon("me")} />}
      </MapContainer>
      <span className="map-credit">© OpenStreetMap</span>
    </div>
  );
}
