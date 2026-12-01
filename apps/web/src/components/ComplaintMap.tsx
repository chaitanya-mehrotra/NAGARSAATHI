import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { components } from "@nagarsaathi/contracts";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Maximize2 } from "lucide-react";
import { useI18n } from "../i18n";
import { request } from "../services";
import {
  ComplaintHeatmapLayer,
  ComplaintHeatmapLegend,
  type HeatmapArea,
  useComplaintBoundaries,
} from "./ComplaintHeatmap";

export interface MapRow {
  id: string | number;
  latitude: number;
  longitude: number;
  issue_type?: string;
  claimed_category?: string;
  description?: string;
  status?: string;
  public_reference?: string;
}

const DEFAULT_CENTER: [number, number] = [12.93, 77.63]; // Southeast Bengaluru pilot center

// Labels come from the shared i18n strings (issue.* / status.*).
const knownCategories = new Set([
  "electric_pole_fallen", "pothole", "waterlogging", "both", "garbage_accumulation",
  "sewage_overflow", "streetlight_failure", "other_civic_issue",
]);

// Leaflet swaps a marker's DOM whenever its icon object changes; reusing icons keeps
// pins (and their drop-in animation) stable across unrelated re-renders.
const pinIcons = new Map<string, L.DivIcon>();

function createPinIcon(type: string = "pothole", selected = false) {
  const key = `${type}:${selected}`;
  let icon = pinIcons.get(key);
  if (!icon) {
    icon = L.divIcon({
      className: "custom-leaflet-marker",
      html: `<span class="map-pin ${type}${selected ? " is-selected" : ""}"><span></span></span>`,
      iconSize: [30, 36],
      iconAnchor: [15, 36],
      popupAnchor: [0, -32],
    });
    pinIcons.set(key, icon);
  }
  return icon;
}

function MapController({
  rows,
  selected,
  fitTrigger,
  point,
  onPoint,
  locate,
  heatmapAreas,
}: {
  rows: MapRow[];
  selected?: MapRow | null;
  fitTrigger: number;
  point?: [number, number] | null;
  onPoint?: (coord: [number, number]) => void;
  locate?: [number, number] | null;
  heatmapAreas?: HeatmapArea[];
}) {
  const map = useMap();
  const lastFit = useRef(0);

  useMapEvents({
    click: (e) => onPoint?.([e.latlng.lat, e.latlng.lng]),
  });

  useEffect(() => {
    map.invalidateSize();
  }, [map]);

  useEffect(() => {
    if (selected && selected.latitude && selected.longitude) {
      map.flyTo(
        [selected.latitude, selected.longitude],
        Math.max(map.getZoom(), 15),
        { animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches }
      );
    }
  }, [selected, map]);

  useEffect(() => {
    if (fitTrigger === lastFit.current) return;
    lastFit.current = fitTrigger;
    const bounds = heatmapAreas
      ? L.geoJSON(heatmapAreas.map(({ boundary }) => boundary)).getBounds()
      : L.latLngBounds(rows
          .filter((r) => r.latitude && r.longitude)
          .map((r): [number, number] => [r.latitude, r.longitude]));
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    }
  }, [fitTrigger, rows, map, heatmapAreas]);

  useEffect(() => {
    if (locate) {
      map.setView(locate, 15);
    }
  }, [locate, map]);

  useEffect(() => {
    if (point) {
      map.panTo(point);
    }
  }, [point, map]);

  return null;
}

export interface ComplaintMapProps {
  rows?: MapRow[];
  selected?: MapRow | null;
  onSelect?: (row: MapRow) => void;
  onDetails?: (row: MapRow) => void;
  point?: [number, number] | null;
  onPoint?: (coord: [number, number]) => void;
  heatmap?: { viewerId: string; filters: string; refresh: number };
}

export default function ComplaintMap({
  rows = [],
  selected,
  onSelect,
  onDetails,
  point,
  onPoint,
  heatmap,
}: ComplaintMapProps) {
  const [fitTrigger, setFitTrigger] = useState(0);
  const [locate, setLocate] = useState<[number, number] | null>(null);
  const [error, setError] = useState("");
  const [mapMode, setMapMode] = useState<"map" | "heatmap">("map");
  const { t } = useI18n();
  const showHeatmap = !!heatmap && mapMode === "heatmap";
  const boundaries = useComplaintBoundaries(showHeatmap);
  const counts = useQuery<components["schemas"]["ComplaintAreaCount"][]>({
    queryKey: ["complaint-heatmap", heatmap?.viewerId, heatmap?.filters, heatmap?.refresh],
    queryFn: async ({ signal }) => {
      const data = await request(`/api/v1/complaints/heatmap?${heatmap?.filters ?? ""}`, { signal });
      if (!Array.isArray(data)) throw new Error("Invalid complaint heatmap counts");
      return data;
    },
    enabled: showHeatmap,
    retry: false,
  });
  const heatmapAreas = showHeatmap && boundaries.data && counts.data
    ? boundaries.data.features.flatMap((boundary) => {
        const result = counts.data.find(({ area_id }) => area_id === boundary.properties.id);
        return result ? [{ boundary, count: result.count }] : [];
      })
    : [];
  const heatmapError = boundaries.isError || counts.isError ||
    (boundaries.isSuccess && counts.isSuccess &&
      (heatmapAreas.length !== boundaries.data.features.length || heatmapAreas.length !== counts.data.length));
  const heatmapLoading = boundaries.isFetching || counts.isFetching;
  const fitLabel = t(showHeatmap ? "heatmap.fit" : "map.fit");

  const tileUrl =
    (import.meta as any).env?.VITE_TILE_URL ||
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const tileAttribution =
    (import.meta as any).env?.VITE_TILE_ATTRIBUTION ||
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

  function handleGps() {
    if (!navigator.geolocation) {
      setError(t("map.noGeo"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setLocate(coords);
        onPoint?.(coords);
        setError("");
      },
      () => {
        setError(t("map.geoFailed"));
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  }

  return (
    <div className="map-wrap" style={{ position: "relative", width: "100%", height: "100%", minHeight: "400px" }}>
      <MapContainer
        center={point || (rows[0] ? [rows[0].latitude, rows[0].longitude] : DEFAULT_CENTER)}
        zoom={13}
        scrollWheelZoom
        className="leaflet-map"
        style={{ width: "100%", height: "100%", minHeight: "400px", borderRadius: "12px" }}
      >
        <TileLayer url={tileUrl} attribution={tileAttribution} />
        <MapController
          rows={rows}
          selected={selected}
          fitTrigger={fitTrigger}
          point={point}
          onPoint={onPoint}
          locate={locate}
          heatmapAreas={showHeatmap ? heatmapAreas : undefined}
        />

        {/* Selected location marker during complaint intake */}
        {point && (
          <Marker position={point} icon={createPinIcon("selected")}>
            <Popup>
              <strong>{t("map.selected")}</strong>
              <br />
              {point[0].toFixed(5)}, {point[1].toFixed(5)}
            </Popup>
          </Marker>
        )}

        {/* Issue / Complaint markers */}
        {showHeatmap && !heatmapError && <ComplaintHeatmapLayer areas={heatmapAreas} />}
        {rows.map((row) => {
          if (!row.latitude || !row.longitude) return null;
          const cat = row.issue_type || row.claimed_category || "pothole";
          const st = row.status || "open";

          return (
            <Marker
              key={row.id}
              position={[row.latitude, row.longitude]}
              icon={createPinIcon(cat, selected?.id === row.id)}
              zIndexOffset={selected?.id === row.id ? 1000 : 0}
              eventHandlers={{
                click: () => onSelect?.(row),
              }}
            >
              <Popup>
                <div style={{ padding: "4px" }}>
                  <div style={{ fontWeight: 700, fontSize: "14px", marginBottom: "4px" }}>
                    {knownCategories.has(cat) ? t(`issue.${cat}`) : cat}
                  </div>
                  <div style={{ fontSize: "12px", color: "#666", marginBottom: "8px" }}>
                    {t("map.status")} <strong>{t(`status.${st}`)}</strong>
                  </div>
                  {row.description && (
                    <p style={{ fontSize: "12px", margin: "0 0 8px 0", maxWidth: "200px" }}>
                      {row.description.length > 80
                        ? `${row.description.slice(0, 80)}...`
                        : row.description}
                    </p>
                  )}
                  {onDetails && (
                    <button
                      className="primary"
                      style={{ fontSize: "11px", padding: "4px 8px" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDetails(row);
                      }}
                    >
                      {t("map.details")}
                    </button>
                  )}
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>

      {/* Map Action Controls Overlay */}
      <div className={heatmap ? "map-actions map-actions-with-mode" : "map-actions"}>
        {heatmap && (
          <div className="map-mode" role="group" aria-label={t("heatmap.mode")}>
            <button type="button" aria-pressed={!showHeatmap} onClick={() => setMapMode("map")}>
              {t("view.map")}
            </button>
            <button type="button" aria-pressed={showHeatmap} onClick={() => setMapMode("heatmap")}>
              {t("heatmap.toggle")}
            </button>
          </div>
        )}
        <button
          type="button"
          className="map-btn"
          title={fitLabel}
          aria-label={fitLabel}
          disabled={showHeatmap && heatmapAreas.length === 0}
          onClick={() => setFitTrigger((prev) => prev + 1)}
        >
          <Maximize2 size={16} />
        </button>
        <button
          type="button"
          className="map-btn"
          title={t("map.locate")}
          aria-label={t("map.locate")}
          onClick={handleGps}
        >
          <LocateFixed size={16} />
        </button>
      </div>
      {showHeatmap && (
        <section className="heatmap-panel" aria-label={t("heatmap.toggle")}>
          {heatmapLoading ? (
            <p role="status">{t("heatmap.loading")}</p>
          ) : heatmapError ? (
            <>
              <p role="alert">{t("heatmap.error")}</p>
              <button type="button" className="text-button" onClick={() => {
                void boundaries.refetch();
                void counts.refetch();
              }}>
                {t("common.retry")}
              </button>
            </>
          ) : heatmapAreas.length === 0 ? (
            <p role="status">{t("heatmap.noAreas")}</p>
          ) : (
            <ComplaintHeatmapLegend areas={heatmapAreas} />
          )}
        </section>
      )}

      {error && (
        <div
          role="alert"
          style={{
            position: "absolute",
            bottom: "12px",
            left: "12px",
            right: "12px",
            zIndex: 1000,
            background: "#fee2e2",
            color: "#b91c1c",
            padding: "8px 12px",
            borderRadius: "6px",
            fontSize: "12px",
            border: "1px solid #f87171",
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
