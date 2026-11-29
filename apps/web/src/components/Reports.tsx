import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Clock, Layers } from "lucide-react";
import { request } from "../services";
import { useI18n } from "../i18n";

// A category always keeps the same colour slot, so filtering never repaints the survivors.
const CATEGORY_ORDER = [
  "pothole",
  "waterlogging",
  "both",
  "electric_pole_fallen",
  "garbage_accumulation",
  "sewage_overflow",
  "streetlight_failure",
  "other_civic_issue",
];
const slot = (category: string) => {
  const i = CATEGORY_ORDER.indexOf(category);
  return `var(--series-${(i < 0 ? 7 : i) + 1})`;
};

const STATUS_COLORS: Record<string, string> = {
  awaiting_review: "#d97706",
  open: "#2a78d6",
  in_progress: "#6250d6",
  resolved: "#1baf7a",
  out_of_scope: "#6b787b",
  rejected: "#c24136",
};

type Summary = {
  as_of: string;
  range: { since: string; until: string; granularity: "day" | "week" };
  filters: { category: string | null; area: string | null };
  totals: { reports: number; flagged: number };
  by_status: Record<string, number>;
  by_category: { category: string; count: number }[];
  volume: { bucket: string; total: number; by_category: Record<string, number> }[];
  areas: { code: string; name: string; count: number; open: number }[];
  photo_check: { checked: number; unchecked: number; accepted: number; needs_review: number; flagged: number };
  resolution: {
    category: string;
    resolved: number;
    median_hours: number;
    p90_hours: number;
    target_hours: number;
    within_target: number;
  }[];
  backlog: { bucket: string; count: number }[];
  top_priorities: {
    id: string;
    reference: string;
    category: string;
    status: string;
    area: string;
    first_accepted_at: string;
    reports: number;
    score: number | null;
    band: string | null;
  }[];
};

const isoDay = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const daysAgo = (n: number) => isoDay(new Date(Date.now() - n * 86400000));

function niceMax(value: number) {
  if (value <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= value) return m * pow;
  return value;
}

function hoursText(h: number) {
  return h >= 48 ? `${(h / 24).toFixed(1)} d` : `${h.toFixed(1)} h`;
}

type Bar = {
  key: string;
  label: string;
  value: number;
  color: string;
  valueText?: string;
  subtext?: string;
  note?: string;
};

/** Horizontal bars as plain HTML so labels keep a readable size in narrow panels. */
function HBars({ rows, unit = "" }: { rows: Bar[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="hbars">
      {rows.map((r) => {
        const displayValue = r.valueText ?? `${r.value}${unit}`;
        const pct = r.value > 0 ? Math.max(3, (r.value / max) * 100) : 0;
        return (
          <li key={r.key} title={`${r.label}: ${displayValue}${r.note ? " · " + r.note : ""}`}>
            <div className="hb-label-wrap">
              <span className="hb-label">{r.label}</span>
              {r.subtext && <small className="hb-subtext">{r.subtext}</small>}
            </div>
            <div className="hb-bar-cell">
              <span className="hb-track" aria-hidden="true">
                {r.value > 0 && (
                  <i style={{ width: `${pct}%`, background: r.color }} />
                )}
              </span>
              <span className="hb-value">{displayValue}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function pickDateTicks(length: number, maxTicks = 6): number[] {
  if (length <= 0) return [];
  if (length <= maxTicks) return Array.from({ length }, (_, i) => i);
  const step = (length - 1) / (maxTicks - 1);
  const minGap = Math.max(2, Math.round(step * 0.65));
  const ticks = [0];
  for (let k = 1; k < maxTicks - 1; k++) {
    const idx = Math.round(k * step);
    if (idx > ticks[ticks.length - 1] && length - 1 - idx >= minGap) {
      ticks.push(idx);
    }
  }
  ticks.push(length - 1);
  return ticks;
}

function yTicksFor(max: number): number[] {
  if (max <= 5) {
    return Array.from({ length: max + 1 }, (_, i) => i);
  }
  return Array.from(new Set([0, Math.round(max * 0.25), Math.round(max * 0.5), Math.round(max * 0.75), max]));
}

function formatBucketRange(
  bucket: string,
  granularity: "day" | "week",
  until: string,
  locale?: string,
): string {
  const start = new Date(bucket + "T00:00:00");
  if (granularity !== "week") {
    return start.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  }
  const endCandidate = new Date(start.getTime() + 6 * 86400000);
  const untilDate = new Date(until + "T00:00:00");
  const end = endCandidate <= untilDate ? endCandidate : untilDate;
  if (end <= start) {
    return start.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  }
  const sameYear = start.getFullYear() === end.getFullYear();
  const startText = start.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  const endText = end.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  return `${startText} – ${endText}`;
}

function VolumeChart({
  data,
  granularity,
  until,
  mode,
  locale,
  label,
  t,
}: {
  data: Summary["volume"];
  granularity: "day" | "week";
  until: string;
  mode: "stacked" | "trend";
  locale?: string;
  label: (cat: string) => string;
  t: (k: string, v?: any) => string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const bucketRefs = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    setActiveIndex(null);
  }, [data, mode]);

  const W = 720;
  const H = 220;
  const left = 52;
  const right = 16;
  const bottom = 30;
  const top = 12;
  const plotW = W - left - right;
  const plotH = H - bottom - top;
  const rawMax = Math.max(1, ...data.map((d) => d.total));
  const max = rawMax <= 5 ? Math.max(4, rawMax) : niceMax(rawMax);
  const step = plotW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(30, step * 0.62));
  const xTickSet = new Set(pickDateTicks(data.length, 9));
  const fmt = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString(locale, { day: "numeric", month: "short" });
  const ticks = yTicksFor(max);

  const points = data.map((d, i) => ({
    x: left + i * step + step / 2,
    y: top + plotH - (d.total / max) * plotH,
    total: d.total,
  }));
  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length >= 2
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${(top + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(top + plotH).toFixed(1)} Z`
      : "";

  const active = activeIndex !== null ? data[activeIndex] ?? null : null;
  const activeCategories = active
    ? CATEGORY_ORDER.concat(Object.keys(active.by_category).filter((c) => !CATEGORY_ORDER.includes(c))).filter(
        (c) => (active.by_category[c] ?? 0) > 0,
      )
    : [];

  return (
    <div className="chart-wrap">
      <div className="volume-inspector" role="status" aria-live="polite">
        {active ? (
          <>
            <span className="inspector-date">{formatBucketRange(active.bucket, granularity, until, locale)}</span>
            <strong className="inspector-total">
              {t("reports.total")}: {active.total}
            </strong>
            {activeCategories.length > 0 ? (
              <span className="inspector-cats">
                {activeCategories.map((c) => (
                  <span key={c} className="inspector-cat">
                    <i style={{ background: slot(c) }} />
                    {label(c)}: {active.by_category[c]}
                  </span>
                ))}
              </span>
            ) : (
              <span className="inspector-muted">{t("reports.noReportsInBucket")}</span>
            )}
          </>
        ) : (
          <span className="inspector-muted">{t("reports.volumeInspectHint")}</span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t("reports.volume")}>
        <text
          x={14}
          y={top + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 14 ${top + plotH / 2})`}
          className="chart-axis-title"
        >
          {t("reports.reportsCount")}
        </text>
        {ticks.map((v) => {
          const y = top + plotH - (v / max) * plotH;
          return (
            <g key={v}>
              <line x1={left} x2={W - right} y1={y} y2={y} className={v === 0 ? "chart-axis-line" : "chart-grid"} />
              <text x={left - 10} y={y + 4} textAnchor="end" className="chart-axis">
                {v}
              </text>
            </g>
          );
        })}
        <line x1={left} x2={left} y1={top} y2={top + plotH} className="chart-axis-line" />

        {activeIndex !== null && data[activeIndex] && (
          <rect
            x={left + activeIndex * step}
            y={top}
            width={step}
            height={plotH}
            className="chart-hover-band"
          />
        )}

        {mode === "stacked" ? (
          data.map((d, i) => {
            const x = left + i * step + (step - barW) / 2;
            let y = top + plotH;
            const orderedCats = CATEGORY_ORDER.concat(
              Object.keys(d.by_category).filter((c) => !CATEGORY_ORDER.includes(c)),
            ).filter((c) => (d.by_category[c] ?? 0) > 0);
            return (
              <g key={d.bucket} className={activeIndex === i ? "chart-col active" : "chart-col"}>
                {orderedCats.map((c) => {
                  const h = (d.by_category[c] / max) * plotH;
                  y -= h;
                  return (
                    <rect
                      key={c}
                      x={x}
                      y={y}
                      width={barW}
                      height={Math.max(0, h)}
                      rx={2.5}
                      fill={slot(c)}
                      className="chart-seg"
                    />
                  );
                })}
              </g>
            );
          })
        ) : (
          <g>
            {areaPath && <path d={areaPath} className="chart-area" />}
            {linePath && <path d={linePath} className="chart-line" />}
            {points.map((p, i) => {
              const showDot = p.total > 0 || data.length <= 14 || activeIndex === i;
              if (!showDot) return null;
              return (
                <circle
                  key={data[i].bucket}
                  cx={p.x}
                  cy={p.y}
                  r={activeIndex === i ? 5 : 3.5}
                  className={activeIndex === i ? "chart-dot active" : "chart-dot"}
                />
              );
            })}
          </g>
        )}

        {data.map((d, i) => {
          const colX = left + i * step;
          const cx = colX + step / 2;
          const isFirst = i === 0;
          const isLast = i === data.length - 1 && data.length > 1;
          const anchor = isFirst ? "start" : isLast ? "end" : "middle";
          const labelX = isFirst ? Math.max(left, cx - barW / 2) : isLast ? Math.min(W - right, cx + barW / 2) : cx;
          const rangeLabel = formatBucketRange(d.bucket, granularity, until, locale);
          const breakdownText = Object.entries(d.by_category)
            .filter(([, n]) => n > 0)
            .map(([c, n]) => `${label(c)}: ${n}`)
            .join(", ");
          const ariaLabel = breakdownText
            ? `${rangeLabel}, ${t("reports.total")}: ${d.total} (${breakdownText})`
            : `${rangeLabel}, ${t("reports.total")}: ${d.total}`;

          return (
            <g key={d.bucket}>
              {xTickSet.has(i) && (
                <text x={labelX} y={H - 8} textAnchor={anchor} className="chart-axis">
                  {fmt(d.bucket)}
                </text>
              )}
              <g
                ref={(el) => {
                  bucketRefs.current[i] = el;
                }}
                tabIndex={0}
                role="button"
                aria-label={ariaLabel}
                className="chart-focus-target"
                onMouseEnter={() => setActiveIndex(i)}
                onMouseLeave={() => setActiveIndex((cur) => (cur === i ? null : cur))}
                onFocus={() => setActiveIndex(i)}
                onBlur={() => setActiveIndex((cur) => (cur === i ? null : cur))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    const next = Math.min(data.length - 1, i + 1);
                    setActiveIndex(next);
                    bucketRefs.current[next]?.focus();
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    const prev = Math.max(0, i - 1);
                    setActiveIndex(prev);
                    bucketRefs.current[prev]?.focus();
                  } else if (e.key === "Escape") {
                    setActiveIndex(null);
                  }
                }}
              >
                <title>{ariaLabel}</title>
                <rect x={colX} y={top} width={step} height={plotH} fill="transparent" />
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type DonutItem = { key: string; label: string; value: number; color: string };

function DonutChart({
  title,
  items,
  centerLabel,
  emptyText,
}: {
  title: string;
  items: DonutItem[];
  centerLabel: string;
  emptyText: string;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const total = items.reduce((sum, item) => sum + item.value, 0);

  if (total === 0) {
    return (
      <div className="report-empty-state" role="status">
        {emptyText}
      </div>
    );
  }

  const cx = 95;
  const cy = 95;
  const r = 64;
  const strokeW = 34;
  const circumference = 2 * Math.PI * r;
  const nonZero = items.filter((item) => item.value > 0);
  let offset = 0;
  let angleAcc = -Math.PI / 2;
  const slices = nonZero.map((item) => {
    const frac = item.value / total;
    const rawLen = frac * circumference;
    const gap = nonZero.length > 1 ? Math.min(2, rawLen * 0.15) : 0;
    const dashLen = Math.max(0.5, rawLen - gap);
    const midAngle = angleAcc + frac * Math.PI;
    angleAcc += frac * 2 * Math.PI;
    const slice = {
      ...item,
      pct: Math.round(frac * 100),
      dashArray: `${dashLen} ${circumference - dashLen}`,
      dashOffset: -offset,
      labelX: cx + r * Math.cos(midAngle),
      labelY: cy + r * Math.sin(midAngle),
    };
    offset += rawLen;
    return slice;
  });

  const activeItem = activeKey ? slices.find((s) => s.key === activeKey) ?? null : null;

  return (
    <div className="donut-layout">
      <svg viewBox="0 0 190 190" className="donut-svg" role="img" aria-label={`${title}: ${total}`}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--rule-soft)" strokeWidth={strokeW} />
        <g transform={`rotate(-90 ${cx} ${cy})`}>
          {slices.map((s) => (
            <circle
              key={s.key}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={activeKey === s.key ? strokeW + 3 : strokeW}
              strokeDasharray={s.dashArray}
              strokeDashoffset={s.dashOffset}
              className={activeKey && activeKey !== s.key ? "donut-slice dimmed" : "donut-slice"}
              onMouseEnter={() => setActiveKey(s.key)}
              onMouseLeave={() => setActiveKey(null)}
            >
              <title>{`${s.label}: ${s.value} (${s.pct}%)`}</title>
            </circle>
          ))}
        </g>
        {slices.map((s) =>
          s.pct >= 8 ? (
            <text
              key={`${s.key}-pct`}
              x={s.labelX}
              y={s.labelY + 4}
              textAnchor="middle"
              className="donut-slice-pct"
              pointerEvents="none"
            >
              {s.pct}%
            </text>
          ) : null,
        )}
        <text x={cx} y={cy - 2} textAnchor="middle" className="donut-total">
          {activeItem ? activeItem.value : total}
        </text>
        <text x={cx} y={cy + 16} textAnchor="middle" className="donut-sub">
          {activeItem ? `${activeItem.pct}%` : centerLabel}
        </text>
      </svg>

      <ul className="donut-legend">
        {items.map((item) => {
          const pct = Math.round((item.value / total) * 100);
          const isZero = item.value === 0;
          const isActive = activeKey === item.key;
          return (
            <li
              key={item.key}
              className={`donut-legend-row${isZero ? " zero" : ""}${isActive ? " active" : ""}`}
              onMouseEnter={() => !isZero && setActiveKey(item.key)}
              onMouseLeave={() => setActiveKey(null)}
            >
              <i
                className={isZero ? "swatch empty" : "swatch"}
                style={{ background: isZero ? "transparent" : item.color, borderColor: item.color }}
              />
              <span className="donut-legend-label">{item.label}</span>
              <span className="donut-legend-metric">
                <strong>{item.value}</strong> · {pct}%
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Vertical column bar graph for compact categorical distributions like age buckets. */
function ColumnChart({ title, rows }: { title: string; rows: Bar[] }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const W = 380;
  const H = 192;
  const left = 32;
  const right = 12;
  const top = 22;
  const bottom = 30;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const max = niceMax(Math.max(1, ...rows.map((r) => r.value)));
  const ticks = yTicksFor(max);
  const step = plotW / Math.max(1, rows.length);
  const barW = Math.min(46, step * 0.56);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart vbar-chart" role="img" aria-label={title}>
      {ticks.map((v) => {
        const y = top + plotH - (v / max) * plotH;
        return (
          <g key={v}>
            <line x1={left} x2={W - right} y1={y} y2={y} className="chart-grid" />
            <text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis">
              {v}
            </text>
          </g>
        );
      })}
      {rows.map((r, i) => {
        const colX = left + i * step;
        const x = colX + (step - barW) / 2;
        const h = r.value > 0 ? Math.max(4, (r.value / max) * plotH) : 0;
        const y = top + plotH - h;
        const isActive = hovered === r.key;
        return (
          <g
            key={r.key}
            className={isActive ? "vbar-col active" : "vbar-col"}
            onMouseEnter={() => setHovered(r.key)}
            onMouseLeave={() => setHovered(null)}
          >
            <title>{`${r.label}: ${r.value}`}</title>
            {isActive && <rect x={colX + 2} y={top} width={step - 4} height={plotH} rx={6} className="chart-hover-band" />}
            {r.value > 0 && (
              <rect x={x} y={y} width={barW} height={h} rx={5} fill={r.color} className="vbar-fill" />
            )}
            <text
              x={x + barW / 2}
              y={r.value > 0 ? y - 6 : top + plotH - 6}
              textAnchor="middle"
              className={r.value > 0 ? "vbar-val" : "vbar-val zero"}
            >
              {r.value}
            </text>
            <text x={x + barW / 2} y={H - 9} textAnchor="middle" className="chart-axis">
              {r.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Panel({
  title,
  badge,
  actions,
  note,
  children,
  wide,
}: {
  title: string;
  badge?: ReactNode;
  actions?: ReactNode;
  note?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={"card report-panel" + (wide ? " wide" : "")}>
      <div className="report-panel-head">
        <div className="report-panel-title-row">
          <h2>{title}</h2>
          {badge && <span className="report-badge">{badge}</span>}
        </div>
        {actions && <div className="report-panel-actions">{actions}</div>}
      </div>
      {note && <p className="report-note">{note}</p>}
      {children}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="audit-table-wrap">
      <table className="audit-table">
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function csvCell(v: unknown) {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function Reports() {
  const { t, locale } = useI18n();
  const [filters, setFilters] = useState({ since: daysAgo(29), until: daysAgo(0), category: "", area: "" });
  const [applied, setApplied] = useState(filters);
  const [data, setData] = useState<Summary | null>(null);
  const [areaOptions, setAreaOptions] = useState<{ code: string; name: string }[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [asTable, setAsTable] = useState(false);
  const [volumeMode, setVolumeMode] = useState<"stacked" | "trend">("stacked");
  const [categoryView, setCategoryView] = useState<"bars" | "pie">("bars");

  const label = (key: string) => {
    const text = t(`issue.${key}`);
    return text === `issue.${key}` ? key.replace(/_/g, " ") : text;
  };
  const statusText = (key: string) => {
    const text = t(`status.${key}`);
    return text === `status.${key}` ? key : text;
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(applied)) if (v) params.set(k, v);
    request(`/api/v1/analytics/summary?${params}`)
      .then((d: Summary) => {
        if (!active) return;
        setData(d);
        if (!applied.area) setAreaOptions(d.areas.filter((a) => a.code !== "unassigned"));
      })
      .catch((e) => active && setError(e?.message || t("reports.error")))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [applied]);

  const categoryRows = useMemo<Bar[]>(
    () =>
      [...(data?.by_category ?? [])]
        .sort((a, b) => b.count - a.count || label(a.category).localeCompare(label(b.category)))
        .map((c) => ({ key: c.category, label: label(c.category), value: c.count, color: slot(c.category) })),
    [data, t],
  );
  const categoryCounts = useMemo(
    () => new Map((data?.by_category ?? []).map((c) => [c.category, c.count])),
    [data],
  );

  const exportCsv = () => {
    if (!data) return;
    const rows: unknown[][] = [
      ["section", "name", "value", "extra"],
      ["range", data.range.since, data.range.until, data.range.granularity],
      ...data.volume.flatMap((v) =>
        Object.entries(v.by_category).map(([c, n]) => ["volume", v.bucket, n, c]),
      ),
      ...Object.entries(data.by_status).map(([s, n]) => ["status", s, n, ""]),
      ...data.by_category.map((c) => ["category", c.category, c.count, ""]),
      ...data.areas.map((a) => ["area", a.name, a.count, `open ${a.open}`]),
      ...data.backlog.map((b) => ["backlog_days", b.bucket, b.count, ""]),
      ...data.resolution.map((r) => ["resolution_hours", r.category, r.median_hours, `p90 ${r.p90_hours}; resolved ${r.resolved}; within target ${r.within_target}`]),
      ...data.top_priorities.map((p) => ["top_priority", p.reference, p.score ?? "", `${p.category}; ${p.area}; ${p.status}`]),
    ];
    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `nagarsaathi-report-${data.range.since}_${data.range.until}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const open = data ? (data.by_status.open ?? 0) + (data.by_status.in_progress ?? 0) : 0;
  const median = data && data.resolution.length
    ? [...data.resolution].sort((a, b) => b.resolved - a.resolved)[0]
    : null;
  const backlogColors = ["#86b6ef", "#3987e5", "#256abf", "#104281"];
  const backlogTotal = data ? data.backlog.reduce((sum, b) => sum + b.count, 0) : 0;
  const photo = data?.photo_check;
  const volumeUnit = data ? t("reports.granularity." + data.range.granularity) : "";
  const volumeLegendCategories = data
    ? CATEGORY_ORDER.concat(
        data.by_category.map((b) => b.category).filter((c) => !CATEGORY_ORDER.includes(c)),
      ).filter((c) => (categoryCounts.get(c) ?? 0) > 0)
    : [];

  return (
    <div className="reports-page">
      <div className="page-heading">
        <h1>{t("page.Reports.h")}</h1>
        <p>{t("page.Reports.p")}</p>
      </div>

      <form
        className="card audit-filters no-print"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filters);
        }}
      >
        <label>
          <span className="field-label">{t("audit.filter.from")}</span>
          <input type="date" value={filters.since} max={filters.until} onChange={(e) => setFilters({ ...filters, since: e.target.value })} />
        </label>
        <label>
          <span className="field-label">{t("audit.filter.to")}</span>
          <input type="date" value={filters.until} min={filters.since} onChange={(e) => setFilters({ ...filters, until: e.target.value })} />
        </label>
        <label>
          <span className="field-label">{t("reports.filter.category")}</span>
          <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
            <option value="">{t("reports.filter.all")}</option>
            {CATEGORY_ORDER.map((c) => (
              <option key={c} value={c}>{label(c)}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">{t("reports.filter.area")}</span>
          <select value={filters.area} onChange={(e) => setFilters({ ...filters, area: e.target.value })}>
            <option value="">{t("reports.filter.all")}</option>
            {areaOptions.map((a) => (
              <option key={a.code} value={a.code}>{a.name}</option>
            ))}
          </select>
        </label>
        <button className="primary" type="submit">{t("audit.apply")}</button>
        <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? t("reports.showCharts") : t("reports.showTables")}
        </button>
        <button type="button" onClick={exportCsv} disabled={!data}>{t("audit.export")}</button>
        <button type="button" onClick={() => window.print()}>{t("reports.print")}</button>
      </form>

      {error && <p role="alert">{error}</p>}
      {loading && !data && <p>{t("reports.loading")}</p>}

      {data && (
        <div className={loading ? "reports-body busy" : "reports-body"}>
          <p className="report-note">
            {t("reports.scope", {
              since: new Date(data.range.since + "T00:00:00").toLocaleDateString(locale),
              until: new Date(data.range.until + "T00:00:00").toLocaleDateString(locale),
              time: new Date(data.as_of).toLocaleString(locale),
            })}
          </p>

          <div className="stat-row">
            <div className="stat-tile"><span>{t("reports.stat.total")}</span><strong>{data.totals.reports}</strong></div>
            <div className="stat-tile"><span>{t("reports.stat.open")}</span><strong>{open}</strong></div>
            <div className="stat-tile"><span>{t("status.resolved")}</span><strong>{data.by_status.resolved ?? 0}</strong></div>
            <div className="stat-tile">
              <span>{t("reports.stat.flagged")}</span>
              <strong>{data.totals.flagged}</strong>
              <small>{data.totals.reports ? Math.round((data.totals.flagged / data.totals.reports) * 100) : 0}%</small>
            </div>
            <div className="stat-tile">
              <span>{t("reports.stat.median")}</span>
              <strong>{median ? hoursText(median.median_hours) : "—"}</strong>
              <small>{median ? label(median.category) : t("reports.noVerifiedRepairsShort")}</small>
            </div>
          </div>

          {data.totals.reports === 0 && <p className="audit-empty">{t("reports.empty")}</p>}

          <div className="report-grid">
            <Panel
              title={t("reports.volume")}
              badge={volumeUnit}
              note={t(volumeMode === "trend" ? "reports.volumeTrendNote" : "reports.volumeNote", { unit: volumeUnit })}
              actions={
                !asTable && (
                  <div className="chart-mode-toggle no-print" role="group" aria-label={t("reports.volume")}>
                    <button
                      type="button"
                      className={volumeMode === "stacked" ? "active" : ""}
                      aria-pressed={volumeMode === "stacked"}
                      onClick={() => setVolumeMode("stacked")}
                    >
                      {t("reports.mode.stacked")}
                    </button>
                    <button
                      type="button"
                      className={volumeMode === "trend" ? "active" : ""}
                      aria-pressed={volumeMode === "trend"}
                      onClick={() => setVolumeMode("trend")}
                    >
                      {t("reports.mode.trend")}
                    </button>
                  </div>
                )
              }
              wide
            >
              {asTable ? (
                <Table
                  head={[t("audit.col.when"), t("reports.total"), ...CATEGORY_ORDER.map(label)]}
                  rows={data.volume.map((v) => [v.bucket, v.total, ...CATEGORY_ORDER.map((c) => v.by_category[c] ?? 0)])}
                />
              ) : (
                <>
                  <VolumeChart
                    data={data.volume}
                    granularity={data.range.granularity}
                    until={data.range.until}
                    mode={volumeMode}
                    locale={locale}
                    label={label}
                    t={t}
                  />
                  {volumeMode === "stacked" && volumeLegendCategories.length > 0 && (
                    <ul className="legend">
                      {volumeLegendCategories.map((c) => (
                        <li key={c}>
                          <i style={{ background: slot(c) }} />
                          {label(c)} ({categoryCounts.get(c) ?? 0})
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </Panel>

            <Panel title={t("reports.byStatus")} note={t("reports.byStatusNote")}>
              {asTable ? (
                <Table head={[t("audit.col.action"), t("reports.total")]} rows={Object.entries(data.by_status).map(([s, n]) => [statusText(s), n])} />
              ) : (
                <DonutChart
                  title={t("reports.byStatus")}
                  centerLabel={t("reports.totalReports")}
                  emptyText={t("reports.noStatusData")}
                  items={Object.entries(data.by_status).map(([s, n]) => ({
                    key: s,
                    label: statusText(s),
                    value: n,
                    color: STATUS_COLORS[s] ?? "#2576e8",
                  }))}
                />
              )}
            </Panel>

            <Panel
              title={t("reports.byCategory")}
              actions={
                !asTable && categoryRows.length > 0 && (
                  <div className="chart-mode-toggle no-print" role="group" aria-label={t("reports.byCategory")}>
                    <button
                      type="button"
                      className={categoryView === "bars" ? "active" : ""}
                      aria-pressed={categoryView === "bars"}
                      onClick={() => setCategoryView("bars")}
                    >
                      {t("reports.view.bars")}
                    </button>
                    <button
                      type="button"
                      className={categoryView === "pie" ? "active" : ""}
                      aria-pressed={categoryView === "pie"}
                      onClick={() => setCategoryView("pie")}
                    >
                      {t("reports.view.pie")}
                    </button>
                  </div>
                )
              }
            >
              {asTable ? (
                <Table head={[t("reports.filter.category"), t("reports.total")]} rows={categoryRows.map((r) => [r.label, r.value])} />
              ) : categoryRows.length === 0 ? (
                <div className="report-empty-state" role="status">
                  {t("reports.noCategoryData")}
                </div>
              ) : categoryView === "pie" ? (
                <DonutChart
                  title={t("reports.byCategory")}
                  centerLabel={t("reports.total")}
                  emptyText={t("reports.noCategoryData")}
                  items={categoryRows}
                />
              ) : (
                <HBars rows={categoryRows} />
              )}
            </Panel>

            {data.resolution.length === 0 && !asTable ? (
              <section className="card report-panel report-summary-card">
                <div className="report-summary-icon" aria-hidden="true">
                  <Clock size={22} />
                </div>
                <div className="report-summary-body">
                  <h2>{t("reports.resolution")}</h2>
                  <p className="report-note" role="status">{t("reports.noneResolved")}</p>
                </div>
              </section>
            ) : (
              <Panel title={t("reports.resolution")} note={t("reports.resolutionNote")}>
                {data.resolution.length === 0 ? (
                  <div className="report-empty-state" role="status">
                    {t("reports.noneResolved")}
                  </div>
                ) : asTable ? (
                  <Table
                    head={[t("reports.filter.category"), t("status.resolved"), t("reports.median"), "P90", t("reports.target"), t("reports.withinTarget")]}
                    rows={data.resolution.map((r) => [label(r.category), r.resolved, hoursText(r.median_hours), hoursText(r.p90_hours), hoursText(r.target_hours), `${r.within_target}/${r.resolved}`])}
                  />
                ) : (
                  <>
                    <HBars
                      unit=" h"
                      rows={data.resolution.map((r) => ({
                        key: r.category,
                        label: label(r.category),
                        value: r.median_hours,
                        valueText: hoursText(r.median_hours),
                        color: slot(r.category),
                        subtext: `P90 ${hoursText(r.p90_hours)} · ${r.within_target}/${r.resolved} ${t("reports.withinTarget")}`,
                      }))}
                    />
                    <p className="report-note report-card-foot">{t("reports.medianHint")}</p>
                  </>
                )}
              </Panel>
            )}

            {backlogTotal === 0 && !asTable ? (
              <section className="card report-panel report-summary-card">
                <div className="report-summary-icon" aria-hidden="true">
                  <Layers size={22} />
                </div>
                <div className="report-summary-body">
                  <div className="report-panel-title-row">
                    <h2>{t("reports.backlog")}</h2>
                    <span className="report-badge">{t("reports.currentSnapshot")}</span>
                  </div>
                  <p className="report-note">
                    {t("reports.backlogEmpty")}
                  </p>
                </div>
              </section>
            ) : (
              <Panel title={t("reports.backlog")} badge={t("reports.currentSnapshot")} note={t("reports.backlogNote")}>
                {asTable ? (
                  <Table head={[t("reports.age"), t("reports.total")]} rows={data.backlog.map((b) => [b.bucket, b.count])} />
                ) : (
                  <ColumnChart
                    title={t("reports.backlog")}
                    rows={data.backlog.map((b, i) => ({
                      key: b.bucket,
                      label: `${b.bucket} ${t("reports.days")}`,
                      value: b.count,
                      color: backlogColors[i] ?? "#256abf",
                    }))}
                  />
                )}
              </Panel>
            )}

            <Panel title={t("reports.hotspots")} note={t("reports.hotspotsNote")}>
              {asTable ? (
                <Table head={[t("reports.filter.area"), t("reports.total"), t("reports.stat.open")]} rows={data.areas.map((a) => [a.name, a.count, a.open])} />
              ) : data.areas.length === 0 ? (
                <div className="report-empty-state" role="status">
                  {t("reports.noStatusData")}
                </div>
              ) : (
                <HBars
                  rows={data.areas.map((a) => ({
                    key: a.code,
                    label: a.name,
                    value: a.count,
                    color: "#256abf",
                    subtext: `${a.open} ${t("reports.stat.open")}`,
                  }))}
                />
              )}
            </Panel>

            <Panel
              title={t("reports.photo")}
              badge={photo && photo.flagged > 0 ? `${photo.flagged} ${t("reports.photo.flagged")}` : undefined}
              note={t("reports.photoNote")}
            >
              {photo && (
                asTable ? (
                  <Table
                    head={[t("audit.col.action"), t("reports.total")]}
                    rows={[
                      [t("reports.photo.checked"), photo.checked],
                      [t("reports.photo.accepted"), photo.accepted],
                      [t("reports.photo.review"), photo.needs_review],
                      [t("reports.photo.waiting"), photo.unchecked],
                      [t("reports.photo.flagged"), photo.flagged],
                    ]}
                  />
                ) : (
                  <DonutChart
                    title={t("reports.photo")}
                    centerLabel={t("reports.total")}
                    emptyText={t("reports.noStatusData")}
                    items={[
                      { key: "accepted", label: t("reports.photo.accepted"), value: photo.accepted, color: "#1baf7a" },
                      { key: "review", label: t("reports.photo.review"), value: photo.needs_review, color: "#d97706" },
                      { key: "waiting", label: t("reports.photo.waiting"), value: photo.unchecked, color: "#94a3b8" },
                    ]}
                  />
                )
              )}
            </Panel>

            <Panel title={t("reports.top")} note={t("reports.topNote")} wide>
              {data.top_priorities.length === 0 ? (
                <p className="audit-empty">{t("reports.noneOpen")}</p>
              ) : (
                <Table
                  head={[t("audit.col.report"), t("reports.filter.category"), t("reports.filter.area"), t("audit.col.action"), t("reports.score"), t("reports.reportsCount")]}
                  rows={data.top_priorities.map((p) => [p.reference, label(p.category), p.area, statusText(p.status), p.score ?? "—", p.reports])}
                />
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
