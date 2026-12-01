import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { walkthroughStorageKey, WALKTHROUGH_STOPS } from "../src/components/CitizenWalkthrough";
import { setLang } from "../src/i18n";
import { setSession } from "../src/services";

function reply(data: unknown, status = 200) {
  return {
    ok: status < 400,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

/** Stub the API by path; anything unlisted answers an empty object. */
function stubApi(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const match = Object.keys(routes).find((path) => url.includes(path));
      return reply(match ? routes[match] : {});
    }),
  );
}

function renderApp(path = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  setLang("en");
});

describe("citizen walkthrough", () => {
  it("remembers a dismissal per citizen, supports replay, and keeps the step on language change", async () => {
    stubApi({});
    const citizen = { id: "walkthrough-one", name: "Walkthrough user", role: "citizen" } as const;
    setSession("citizen-token", citizen);
    const first = renderApp();
    let guide = within(await screen.findByRole("dialog", { name: "Welcome to NagarSaathi" }));
    fireEvent.click(guide.getByRole("button", { name: "Skip walkthrough" }));
    expect(localStorage.getItem(walkthroughStorageKey(citizen.id))).toBe("seen");
    first.unmount();

    const second = renderApp();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Account menu.*Walkthrough user/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "View walkthrough" }));
    guide = within(await screen.findByRole("dialog", { name: "Welcome to NagarSaathi" }));
    fireEvent.click(guide.getByRole("button", { name: "Next" }));
    guide = within(await screen.findByRole("dialog", { name: "Find complaints near you" }));
    fireEvent.click(guide.getByRole("button", { name: "ಕನ್ನಡ" }));
    guide = within(await screen.findByRole("dialog", { name: "ನಿಮ್ಮ ಹತ್ತಿರದ ದೂರುಗಳನ್ನು ಹುಡುಕಿ" }));
    expect(guide.getByText(`ಹಂತ 2 / ${WALKTHROUGH_STOPS.length}`)).toBeVisible();
    fireEvent.click(guide.getByRole("button", { name: "English" }));

    for (let index = 2; index < WALKTHROUGH_STOPS.length; index++) {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Next" }));
    }
    guide = within(await screen.findByRole("dialog", { name: "Track your complaints" }));
    fireEvent.click(guide.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    second.unmount();

    setSession("another-citizen-token", { ...citizen, id: "walkthrough-two" });
    renderApp();
    expect(await screen.findByRole("dialog", { name: "Welcome to NagarSaathi" })).toBeVisible();
  });

  it.each(["admin", "operator"] as const)("does not show the guide or account menu entry to a %s", (role) => {
    stubApi({});
    setSession(`${role}-token`, { id: role, name: "Staff user", role });
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: /Account menu.*Staff user/ }));
    expect(screen.queryByRole("menuitem", { name: "View walkthrough" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("complaint photo check", () => {
  it("blocks a marked AI photo before submission and uses the replacement upload", async () => {
    setSession("citizen-token", {
      id: "citizen",
      name: "Citizen",
      email: "citizen@example.com",
      role: "citizen",
    });
    const NativeURL = URL;
    class PreviewURL extends NativeURL {
      static createObjectURL = vi.fn(() => "blob:photo-preview");
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal("URL", PreviewURL);
    const receipt = { id: "real-photo", state: "ready", expires_at: "2099-01-01T00:00:00Z" };
    let finishCheck: () => void;
    const aiCheck = new Promise<ReturnType<typeof reply>>((resolve) => {
      finishCheck = () => resolve(reply({ code: "ai_generated_photo" }, 422));
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/v1/uploads") {
        return (init?.body as File).name === "ai.png"
          ? aiCheck
          : reply({ ...receipt, state: "uploaded" }, 201);
      }
      if (path === "/api/v1/uploads/real-photo/complete") return reply(receipt);
      if (path === "/api/v1/reports") return reply({ public_reference: "TEST-REPORT" }, 201);
      return reply({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderApp("/report");
    fireEvent.change(screen.getByRole("textbox", { name: /Description/ }), {
      target: { value: "Pothole at the junction" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const picker = container.querySelector('input[type="file"]')!;
    const choose = (name: string) => fireEvent.change(picker, {
      target: { files: [new File(["test"], name, { type: "image/png" })] },
    });

    choose("ai.png");
    expect(screen.getByRole("status")).toHaveTextContent(/Checking the photo/);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    finishCheck!();
    expect(await screen.findByText(/This photo appears to be AI-generated/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/v1/reports")).toBe(false);

    choose("real.png");
    await screen.findByText(/Photo uploaded/);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit Complaint" }));
    await waitFor(() => {
      const submit = fetchMock.mock.calls.find(([url]) => url === "/api/v1/reports");
      expect(JSON.parse(submit?.[1]?.body as string)).toMatchObject({ media_ids: ["real-photo"] });
    });
  });
});

describe("dashboard", () => {
  it("shows the API's real counts instead of the list total", async () => {
    stubApi({
      "/api/v1/auth/options": { google_client_id: null, demo_enabled: false },
      "/api/v1/metrics": {
        reports: { total: 6, admitted: 0, rejected: 0, pending: 6, suspicious: 4 },
        issues: { total: 0, resolved: 0, active: 0 },
        categories: { pothole: 3, waterlogging: 1 },
      },
      "/api/v1/complaints": { items: [], total: 0 },
    });
    renderApp();
    const tile = (await screen.findByText("Pothole reports")).closest("button")!;
    await vi.waitFor(() => expect(tile).toHaveTextContent("3"));
    const waterlogging = screen.getByText("Waterlogging reports").closest("button")!;
    expect(waterlogging).toHaveTextContent("1");
  });

  it("invites signed-out visitors to sign in instead of showing an auth error", async () => {
    stubApi({
      "/api/v1/auth/options": { google_client_id: null, demo_enabled: false },
      "/api/v1/metrics": {
        reports: { total: 10 },
        issues: {},
        categories: { pothole: 5 },
        stages: { awaiting_review: 7, out_of_scope: 3 },
      },
    });
    renderApp();
    expect(await screen.findByText(/Sign in to see the reports/)).toBeInTheDocument();
    expect(screen.queryByText(/bearer/i)).not.toBeInTheDocument();
    // Public counters still load without an account.
    const tile = screen.getByText("Pothole reports").closest("button")!;
    await vi.waitFor(() => expect(tile).toHaveTextContent("5"));
  });

  it("counts each stage the same way the list filters it", async () => {
    stubApi({
      "/api/v1/auth/options": { google_client_id: null, demo_enabled: false },
      "/api/v1/metrics": {
        reports: { total: 10 },
        issues: {},
        categories: {},
        stages: { awaiting_review: 7, out_of_scope: 3 },
      },
    });
    renderApp();
    const underReview = (await screen.findAllByText("Under review"))
      .map((el) => el.closest("button"))
      .find((b) => b?.closest(".status-items"))!;
    await vi.waitFor(() => expect(underReview).toHaveTextContent("7"));
    const outOfScope = screen
      .getAllByText("Out of scope")
      .map((el) => el.closest("button"))
      .find((b) => b?.closest(".status-items"))!;
    expect(outOfScope).toHaveTextContent("3");
  });

  it("reports a backend failure instead of showing invented complaints", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    renderApp();
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((alert) => /offline/.test(alert.textContent ?? ""))).toBe(true);
    expect(screen.queryByText(/Silk Board/)).not.toBeInTheDocument();
  });
});

describe("sign-in dialog", () => {
  async function openDialog() {
    renderApp();
    const [signIn] = await screen.findAllByRole("button", { name: /^Sign In$/ });
    fireEvent.click(signIn);
  }

  it("offers demo accounts only when the server enables demo mode", async () => {
    stubApi({
      "/api/v1/auth/options": { google_client_id: "client.apps.googleusercontent.com", demo_enabled: true },
      "/api/v1/complaints": { items: [], total: 0 },
    });
    await openDialog();
    expect(await screen.findByRole("button", { name: "Demo Accounts" })).toBeInTheDocument();
  });

  it("hides demo accounts and says so when Google is not configured", async () => {
    stubApi({
      "/api/v1/auth/options": { google_client_id: null, demo_enabled: false, phone_auth_enabled: false },
      "/api/v1/complaints": { items: [], total: 0 },
    });
    await openDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Google Sign In" }));
    expect(await screen.findByText(/Google sign-in is not configured/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Demo Accounts" })).not.toBeInTheDocument();
  });
});
