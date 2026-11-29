import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Reports } from "../src/components/Reports";
import { setLang } from "../src/i18n";

const summary = {
  as_of: "2026-11-22T10:00:00+05:30",
  range: { since: "2026-11-20", until: "2026-11-22", granularity: "day" },
  filters: { category: null, area: null },
  totals: { reports: 5, flagged: 1 },
  by_status: { awaiting_review: 1, open: 2, in_progress: 1, resolved: 1, out_of_scope: 0, rejected: 0 },
  by_category: [{ category: "pothole", count: 4 }, { category: "waterlogging", count: 1 }],
  volume: [
    { bucket: "2026-11-20", total: 2, by_category: { pothole: 2 } },
    { bucket: "2026-11-21", total: 0, by_category: {} },
    { bucket: "2026-11-22", total: 3, by_category: { pothole: 2, waterlogging: 1 } },
  ],
  areas: [{ code: "southwest", name: "South West", count: 5, open: 3 }],
  photo_check: { checked: 4, unchecked: 1, accepted: 3, needs_review: 1, flagged: 1 },
  resolution: [{ category: "pothole", resolved: 1, median_hours: 12, p90_hours: 12, target_hours: 72, within_target: 1 }],
  backlog: [{ bucket: "0-2", count: 2 }, { bucket: "3-7", count: 1 }, { bucket: "8-30", count: 0 }, { bucket: "30+", count: 0 }],
  top_priorities: [],
};

afterEach(() => {
  setLang("en");
  vi.unstubAllGlobals();
});

function stub(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true, status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body, text: async () => JSON.stringify(body),
  })));
}

describe("reports page", () => {
  it("shows the scope, headline numbers and an honest empty list", async () => {
    stub(summary);
    render(<Reports />);
    expect(await screen.findByText("Reports received")).toBeTruthy();
    expect(screen.getByText("Reports over time")).toBeTruthy();
    expect(screen.getByText("No open repair tasks.")).toBeTruthy();
    expect(screen.getByText(/Data as of/)).toBeTruthy();
  });

  it("can show every chart as a table", async () => {
    stub(summary);
    render(<Reports />);
    fireEvent.click(await screen.findByText("Show as tables"));
    expect(screen.getAllByRole("table").length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText("Show charts")).toBeTruthy();
  });

  it("moves granularity unit out of x-axis, supports Total trend toggle, and inspects buckets on hover/focus", async () => {
    stub(summary);
    const { container } = render(<Reports />);
    await screen.findByText("Reports over time");

    const volumeSvg = container.querySelector("svg.chart")!;
    expect(volumeSvg).toBeTruthy();
    expect(volumeSvg.textContent).not.toContain("per day");
    expect(screen.getByText("per day")).toBeTruthy();
    expect(screen.getByText(/Reports received per day, stacked by category\./)).toBeTruthy();

    // Hover and keyboard-focus inspection
    const bucketTargets = container.querySelectorAll(".chart-focus-target");
    expect(bucketTargets.length).toBe(3);

    fireEvent.focus(bucketTargets[0]);
    const inspector = container.querySelector(".volume-inspector")!;
    expect(inspector.textContent).toMatch(/20.*Nov|Nov.*20/);
    expect(inspector.textContent).toContain("Total: 2");
    expect(inspector.textContent).toContain("Pothole: 2");

    fireEvent.keyDown(bucketTargets[0], { key: "ArrowRight" });
    expect(inspector.textContent).toMatch(/21.*Nov|Nov.*21/);
    expect(inspector.textContent).toContain("Total: 0");
    expect(inspector.textContent).toContain("No reports");

    fireEvent.mouseEnter(bucketTargets[2]);
    expect(inspector.textContent).toMatch(/22.*Nov|Nov.*22/);
    expect(inspector.textContent).toContain("Total: 3");
    expect(inspector.textContent).toContain("Waterlogging: 1");

    // Toggle Total trend line chart
    const trendBtn = screen.getByRole("button", { name: "Total trend" });
    const stackedBtn = screen.getByRole("button", { name: "By category" });
    expect(stackedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(trendBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(trendBtn);
    expect(trendBtn.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("path.chart-line")).toBeTruthy();
    expect(container.querySelectorAll("circle.chart-dot").length).toBe(3);
  });

  it("shows weekly date ranges in inspector when granularity is week", async () => {
    stub({
      ...summary,
      range: { since: "2026-10-01", until: "2026-11-22", granularity: "week" },
      volume: [
        { bucket: "2026-11-16", total: 4, by_category: { pothole: 4 } },
      ],
    });
    const { container } = render(<Reports />);
    await screen.findByText("per week");

    const target = container.querySelector(".chart-focus-target")!;
    fireEvent.mouseEnter(target);
    const inspector = container.querySelector(".volume-inspector")!;
    expect(inspector.textContent).toMatch(/(16.*Nov|Nov.*16).*–.*(22.*Nov|Nov.*22)/);
    expect(inspector.textContent).toContain("Total: 4");
  });

  it("renders status donut with total in center, no slices for zero counts, and empty state when total is zero", async () => {
    stub(summary);
    const { container, unmount } = render(<Reports />);
    await screen.findByText("By status");

    const statusPanel = screen.getByRole("heading", { name: "By status" }).closest(".report-panel")!;
    expect(statusPanel.querySelector(".donut-total")?.textContent).toBe("5");
    // 4 non-zero statuses -> 4 slices; 2 zero-count statuses stay in legend without slices
    expect(statusPanel.querySelectorAll(".donut-slice").length).toBe(4);
    const legendRows = statusPanel.querySelectorAll(".donut-legend-row");
    expect(legendRows.length).toBe(6);
    const zeroRows = statusPanel.querySelectorAll(".donut-legend-row.zero");
    expect(zeroRows.length).toBe(2);
    expect(zeroRows[0].textContent).toContain("0%");

    unmount();
    stub({
      ...summary,
      totals: { reports: 0, flagged: 0 },
      by_status: { awaiting_review: 0, open: 0, in_progress: 0, resolved: 0, out_of_scope: 0, rejected: 0 },
      by_category: [],
      resolution: [],
    });
    const emptyRender = render(<Reports />);
    await emptyRender.findByText("By status");
    const emptyStatusPanel = screen.getByRole("heading", { name: "By status" }).closest(".report-panel")!;
    expect(emptyStatusPanel.querySelector(".donut-svg")).toBeNull();
    expect(emptyStatusPanel.textContent).toContain("No reports in this period.");
  });

  it("sorts categories, allows long labels, and hides bars for zero counts", async () => {
    stub({
      ...summary,
      by_category: [
        { category: "waterlogging", count: 0 },
        { category: "pothole", count: 2 },
        { category: "electric_pole_fallen", count: 5 },
      ],
    });
    const { container } = render(<Reports />);
    await screen.findByText("Fallen Electric Pole / Live Wires");

    const catPanel = screen.getByRole("heading", { name: "By category" }).closest(".report-panel")!;
    const labels = Array.from(catPanel.querySelectorAll(".hb-label")).map((el) => el.textContent);
    expect(labels).toEqual([
      "Fallen Electric Pole / Live Wires",
      "Pothole",
      "Waterlogging",
    ]);
    // Only 2 non-zero categories should have a filled bar inside .hb-track
    expect(catPanel.querySelectorAll(".hb-track i").length).toBe(2);

    // Switch By category to Pie chart view
    fireEvent.click(screen.getByRole("button", { name: "Pie" }));
    expect(catPanel.querySelector(".donut-svg")).toBeTruthy();
    expect(catPanel.querySelectorAll(".donut-slice").length).toBe(2);
    expect(catPanel.querySelector(".donut-total")?.textContent).toBe("7");

    // Backlog renders a vertical bar graph with no filled bar on its two zero-count buckets (8-30, 30+)
    const backlogPanel = screen.getByRole("heading", { name: "Open backlog by age" }).closest(".report-panel")!;
    expect(backlogPanel.textContent).toContain("Current snapshot");
    expect(backlogPanel.textContent).toContain("Ignores the date range.");
    expect(backlogPanel.querySelectorAll(".vbar-fill").length).toBe(2);

    // Photo checks renders as a donut chart in chart mode with flagged count badge
    const photoPanel = screen.getByRole("heading", { name: "Photo checks" }).closest(".report-panel")!;
    expect(photoPanel.querySelector(".donut-svg")).toBeTruthy();
    expect(photoPanel.querySelectorAll(".donut-slice").length).toBe(3);
    expect(photoPanel.textContent).toContain("1 Currently flagged");
    expect(container.querySelectorAll(".report-panel").length).toBeGreaterThanOrEqual(5);
  });

  it("distinguishes no verified repairs from zero-hour resolution time", async () => {
    stub({ ...summary, resolution: [] });
    const { unmount } = render(<Reports />);
    expect(await screen.findByText("No verified repairs in this period.")).toBeTruthy();
    expect(screen.getByText("No verified repairs")).toBeTruthy();

    unmount();
    stub({
      ...summary,
      resolution: [{ category: "pothole", resolved: 1, median_hours: 0, p90_hours: 0, target_hours: 72, within_target: 1 }],
    });
    render(<Reports />);
    const resPanel = (await screen.findByRole("heading", { name: "Time to resolve" })).closest(".report-panel")!;
    expect(resPanel.textContent).toContain("0.0 h");
    expect(resPanel.textContent).toContain("P90 0.0 h · 1/1 within target");
    expect(screen.queryByText("No verified repairs in this period.")).toBeNull();
  });
});
