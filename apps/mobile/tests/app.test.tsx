import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(), exitApp: vi.fn() } }));
vi.mock("@capacitor/camera", () => ({ Camera: {}, CameraResultType: {}, CameraSource: {} }));
vi.mock("@capacitor/geolocation", () => ({
  Geolocation: {
    getCurrentPosition: vi.fn().mockRejectedValue(new Error("no gps in tests")),
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
  },
}));
// Leaflet needs a real browser layout; a placeholder is enough for these screens.
vi.mock("../src/components/MapView", () => ({ MapView: () => <div data-testid="map" /> }));

import { App } from "../src/App";
import { apiUrl, request, RequestError, setApiBase } from "../src/api";
import { setLang } from "../src/i18n";
import { signIn, signOut } from "../src/session";
import { CompleteTask } from "../src/screens/worker/CompleteTask";
import type { TaskDetail } from "../src/screens/worker/types";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  localStorage.clear();
  signOut();
  setLang("en");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("uses a server address saved on the device", () => {
    setApiBase("http://192.168.1.20:8000/");
    expect(apiUrl("/api/v1/work")).toBe("http://192.168.1.20:8000/api/v1/work");
    setApiBase("");
    expect(apiUrl("/api/v1/work")).toBe("/api/v1/work");
  });

  it("sends the session token and surfaces the API's error code", async () => {
    signIn("tok-1", { id: "u1", name: "Ravi", role: "operator" });
    const fetchMock = vi.fn().mockResolvedValue(json({ code: "ai_generated_photo", message: "AI photo" }, 422));
    vi.stubGlobal("fetch", fetchMock);
    const error = await request("/api/v1/reports").catch((e) => e);
    expect(error).toBeInstanceOf(RequestError);
    expect(error.code).toBe("ai_generated_photo");
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer tok-1");
  });

  it("signs out when the server rejects the session", async () => {
    signIn("expired", { id: "u1", name: "Ravi", role: "citizen" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ message: "expired" }, 401)));
    await request("/api/v1/auth/me").catch(() => {});
    expect(localStorage.getItem("nagarsaathi.mobile.session")).toBeNull();
  });

  it("reports a network failure as offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const error = await request("/api/v1/auth/options").catch((e) => e);
    expect(error.code).toBe("offline");
  });
});

describe("role-based app", () => {
  it("shows worker tabs to a field worker and citizen tabs to a citizen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/api/v1/auth/me")) return Promise.resolve(json({ id: "w1", name: "Ravi", role: "operator" }));
        if (url.includes("/api/v1/work")) return Promise.resolve(json([]));
        return Promise.resolve(json({}));
      }),
    );
    signIn("tok", { id: "w1", name: "Ravi", role: "operator" });
    const { unmount } = render(<App />);
    expect(await screen.findByText("No tasks assigned to you right now.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Completed/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Nearby/ })).not.toBeInTheDocument();
    unmount();

    signIn("tok2", { id: "c1", name: "Asha", role: "citizen" });
    render(<App />);
    expect(screen.getByRole("button", { name: /Nearby/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tasks/ })).not.toBeInTheDocument();
  });

  it("shows the sign-in screen with demo accounts when signed out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({ demo_enabled: true, phone_auth_enabled: false, supabase_url: null, supabase_publishable_key: null }),
      ),
    );
    render(<App />);
    expect(await screen.findByRole("button", { name: /Demo field worker/ })).toBeInTheDocument();
    expect(screen.getByText("Phone sign-in isn't set up on this server yet.")).toBeInTheDocument();
  });
});

describe("completing a task", () => {
  const detail: TaskDetail = {
    issue: {
      id: "issue-1",
      public_reference: "NS-1",
      category: "pothole",
      area_code: "south",
      status: "in_progress",
      row_version: 4,
      point: { latitude: 12.9, longitude: 77.6 },
      report_count: 1,
    },
    reports: [],
    repairs: [],
    events: [],
    checklist: [
      { code: "pothole_filled", label: "Pothole filled and compacted", required: true },
      { code: "site_safe", label: "Site was barricaded while working", required: false },
    ],
  };

  it("blocks submission until the required checklist items are ticked", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<CompleteTask detail={detail} onBack={() => {}} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Submit for verification" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Tick all the required items.");
    fireEvent.click(screen.getByLabelText(/Pothole filled/));
    fireEvent.click(screen.getByRole("button", { name: "Submit for verification" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add at least one photo.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("translates checklist items into Kannada", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<CompleteTask detail={detail} onBack={() => {}} onDone={() => {}} />);
    act(() => setLang("kn"));
    await waitFor(() => expect(screen.getByText("ಗುಂಡಿ ತುಂಬಿಸಿ ಗಟ್ಟಿಗೊಳಿಸಲಾಗಿದೆ")).toBeInTheDocument());
  });
});
