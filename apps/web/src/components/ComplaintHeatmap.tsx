import { useQuery } from "@tanstack/react-query";
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { GeoJSON, Popup, Tooltip } from "react-leaflet";
import { useI18n } from "../i18n";
import { request } from "../services";

type ServiceArea = Feature<Polygon | MultiPolygon, { id: string; code: string; name: string }>;

export interface HeatmapArea {
  boundary: ServiceArea;
  count: number;
}

export function useComplaintBoundaries(enabled: boolean) {
  return useQuery<FeatureCollection<ServiceArea["geometry"], ServiceArea["properties"]>>({
    queryKey: ["complaint-boundaries"],
    queryFn: async ({ signal }) => {
      const data = await request("/api/v1/config/boundaries", { signal });
      if (!Array.isArray(data?.features)) throw new Error("Invalid complaint boundaries");
      return data;
    },
    enabled,
    staleTime: 300_000,
    retry: false,
  });
}

const HEATMAP_BANDS = [
  { max: 0, label: "0", color: "#dbe3e9" },
  { max: 4, label: "1–4", color: "#fbd195" },
  { max: 14, label: "5–14", color: "#ed8d42" },
  { max: 29, label: "15–29", color: "#c04d27" },
  { max: Infinity, label: "30+", color: "#74261f" },
];

export function ComplaintHeatmapLayer({ areas }: { areas: HeatmapArea[] }) {
  const { t, lang } = useI18n();
  return areas.map(({ boundary, count }) => {
    const band = HEATMAP_BANDS.find(({ max }) => count <= max)!;
    const name = boundary.properties.name;
    const label = t(count === 1 ? "heatmap.singleComplaint" : "heatmap.areaCount", {
      area: name,
      count: count.toLocaleString(lang),
    });
    return (
      <GeoJSON
        key={boundary.properties.id}
        data={boundary}
        style={{
          color: count === 0 ? "#697680" : "#78341d",
          weight: 1.5,
          fillColor: band.color,
          fillOpacity: count === 0 ? 0.42 : 0.7,
        }}
      >
        <Tooltip sticky>{label}</Tooltip>
        <Popup autoPan={false}>{label}</Popup>
      </GeoJSON>
    );
  });
}

export function ComplaintHeatmapLegend({ areas }: { areas: HeatmapArea[] }) {
  const { t, lang } = useI18n();
  return (
    <>
      <p className="heatmap-legend-title">{t("heatmap.legend")}</p>
      <ul className="heatmap-bands">
        {HEATMAP_BANDS.map(({ label, color }) => (
          <li key={label}>
            <span style={{ backgroundColor: color }} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      {areas.every(({ count }) => count === 0) && <p role="status">{t("heatmap.empty")}</p>}
      <details className="heatmap-area-counts">
        <summary>{t("heatmap.areaCounts")}</summary>
        <ul>
          {areas.map(({ boundary, count }) => (
            <li key={boundary.properties.id}>
              <span>{boundary.properties.name}</span>
              <strong>{count.toLocaleString(lang)}</strong>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
