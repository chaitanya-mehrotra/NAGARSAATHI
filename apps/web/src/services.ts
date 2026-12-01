/**
 * NAGARSAATHI V2 Frontend API & Authentication Services
 */

const TOKEN_KEY = "nagarsaathi_v2_token";
const USER_KEY = "nagarsaathi_v2_user";
const OFFLINE_DEMO = (import.meta as any).env?.VITE_OFFLINE_DEMO === "1";

export interface StoredUser {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  role: "citizen" | "admin" | "nigam" | "reviewer" | "operator";
  reputation_points?: number;
  reputation_tier?: "good" | "watch" | "low";
  created_at?: string;
}

export interface ReputationEvent {
  id: string;
  delta: number;
  balance_after: number;
  reason_code: string;
  report_id?: string | null;
  report_reference?: string | null;
  issue_id?: string | null;
  details: Record<string, any>;
  created_at: string;
}

export interface ReputationSummary {
  reputation_points: number;
  reputation_tier: "good" | "watch" | "low";
  priority_multiplier: number;
  events: ReputationEvent[];
}

export interface DemoWorkerOption {
  key: string;
  account_type: string;
  name: string;
  team: string;
  categories: string[];
}

export interface RepairReviewItem {
  id: string;
  reviewer_name: string;
  rating: number;
  satisfied: boolean;
  comment: string;
  created_at: string;
  updated_at: string;
  is_mine: boolean;
}

export interface CitizenReviewsSummary {
  average_rating: number | null;
  count: number;
  can_review: boolean;
  my_review: RepairReviewItem | null;
  items: RepairReviewItem[];
}

export interface AuthOptions {
  google_client_id: string | null;
  demo_enabled: boolean;
  demo_workers?: DemoWorkerOption[];
  phone_auth_enabled: boolean;
  supabase_url: string | null;
  supabase_publishable_key: string | null;
}

export interface PriorityBreakdown {
  score: number;
  band: "critical" | "high" | "medium" | "low";
  factors: Record<string, number>;
  contributions: Record<string, number>;
  flags: string[];
  age_hours: number;
  overdue: boolean;
  urgency_source: string;
  policy_version: string;
  computed_at: string;
  eligible_reporters?: number | null;
  citizen_upvotes?: number | null;
  total_supporters?: number | null;
  report_count?: number | null;
  zone_traffic_weight?: number | null;
  reporter_reputation?: number | null;
  reputation_multiplier?: number | null;
}

export interface YoloDetection {
  class_name: "pothole" | "waterlogging" | "garbage_accumulation" | "other";
  confidence: number;
  bbox: [number, number, number, number];
}

export interface YoloAnalysisResult {
  model_version: string;
  model_sha256: string;
  architecture: string;
  detections: YoloDetection[];
  is_match: boolean;
  is_suspicious: boolean;
  suspicious_reason: string;
  confidence_threshold: number;
  verification_verdict: string;
}

// Local demo fallback dataset for Bengaluru pilot
let localDemoComplaints: any[] = [
  {
    id: "a1b2c3d4-6666-4444-8888-000000000006",
    public_reference: "NS-BLR-006",
    issue_type: "electric_pole_fallen",
    claimed_category: "electric_pole_fallen",
    description: "Fallen electric pole with exposed live wires blocking roadway near Silk Board junction.",
    status: "open",
    priority: "urgent",
    seriousness: "critical_hazard",
    priority_score: 98.8,
    priority_band: "critical",
    priority_reason: "Critical life hazard: electric pole fallen (95 pts) + Silk Board corridor (1.25x)",
    latitude: 12.9175,
    longitude: 77.6235,
    landmark: "Silk Board service road towards Madiwala",
    is_suspicious: false,
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 1).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-1111-4444-8888-000000000001",
    public_reference: "NS-BLR-001",
    issue_type: "pothole",
    claimed_category: "pothole",
    description: "Deep crater-like pothole near Silk Board junction causing severe vehicular slowdown and accident hazard.",
    status: "open",
    priority: "urgent",
    seriousness: "standard",
    priority_score: 95.0,
    priority_band: "critical",
    priority_reason: "3 citizen complaints on incident (+17.0 pts) + Silk Board bottleneck (1.25x)",
    latitude: 12.9172,
    longitude: 77.6228,
    landmark: "Silk Board Flyover entry, Outer Ring Road",
    is_suspicious: false,
    duplicate_count: 2,
    created_at: new Date(Date.now() - 3600000 * 4).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-2222-4444-8888-000000000002",
    public_reference: "NS-BLR-002",
    issue_type: "waterlogging",
    claimed_category: "waterlogging",
    description: "Knee-deep water stagnation after rain opposite Sony World signal, blocking two lanes.",
    status: "awaiting_review",
    priority: "high",
    seriousness: "high",
    priority_score: 92.0,
    priority_band: "critical",
    priority_reason: "Commercial hub transit route in Koramangala (1.15x weight)",
    latitude: 12.9345,
    longitude: 77.6268,
    landmark: "Near Sony World Signal, 80 Feet Road, Koramangala",
    is_suspicious: false,
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 8).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-7777-4444-8888-000000000007",
    public_reference: "NS-BLR-007",
    issue_type: "pothole",
    claimed_category: "pothole",
    description: "Small shallow pothole on residential road near neighborhood park.",
    status: "open",
    priority: "low",
    seriousness: "minor",
    priority_score: 38.0,
    priority_band: "low",
    priority_reason: "Small surface pothole (40 pts lower seriousness) - minor residential lane",
    latitude: 12.9120,
    longitude: 77.6410,
    landmark: "Sector 3 Park Lane, HSR Layout",
    is_suspicious: false,
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 10).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-3333-4444-8888-000000000003",
    public_reference: "NS-BLR-003",
    issue_type: "pothole",
    claimed_category: "pothole",
    description: "Citizen reported massive road collapse, but photo shows small surface debris.",
    status: "awaiting_review",
    priority: "normal",
    seriousness: "standard",
    priority_score: 28.0,
    priority_band: "low",
    latitude: 12.9116,
    longitude: 77.6441,
    landmark: "Sector 2, 27th Main Road, HSR Layout",
    is_suspicious: true,
    suspicious_reason: "Model detection mismatch: claimed 'pothole' but detector predicted 'garbage_accumulation' (confidence: 88%)",
    priority_reason: "Model detection mismatch penalty (-35 pts priority hold pending inspection)",
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 12).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-4444-4444-8888-000000000004",
    public_reference: "NS-BLR-004",
    issue_type: "pothole",
    claimed_category: "pothole",
    description: "Duplicate report of deep pothole near Silk Board junction from another citizen.",
    status: "open",
    priority: "urgent",
    seriousness: "standard",
    priority_score: 87.5,
    priority_band: "high",
    latitude: 12.9174,
    longitude: 77.6231,
    landmark: "Silk Board junction underpass",
    is_suspicious: false,
    duplicate_of: "a1b2c3d4-1111-4444-8888-000000000001",
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 2).toISOString(),
    photo_url: "",
  },
  {
    id: "a1b2c3d4-5555-4444-8888-000000000005",
    public_reference: "NS-BLR-005",
    issue_type: "pothole",
    claimed_category: "pothole",
    description: "Third citizen report for the same pothole near Silk Board junction.",
    status: "open",
    priority: "urgent",
    seriousness: "standard",
    priority_score: 87.5,
    priority_band: "high",
    latitude: 12.9173,
    longitude: 77.6230,
    landmark: "Silk Board Madiwala side",
    is_suspicious: false,
    duplicate_of: "a1b2c3d4-1111-4444-8888-000000000001",
    duplicate_count: 0,
    created_at: new Date(Date.now() - 3600000 * 1).toISOString(),
    photo_url: "",
  },
];

export function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function getStoredUser(): StoredUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSession(token: string, user: StoredUser): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // Ignore storage errors
  }
}

let runtimeApiBaseUrl: string | null = null;

export function setApiBaseUrl(url: string): void {
  runtimeApiBaseUrl = url;
}

export function getApiBaseUrl(): string {
  if (runtimeApiBaseUrl !== null) return runtimeApiBaseUrl;
  const envUrl = (import.meta as any).env?.VITE_API_BASE_URL;
  if (envUrl) {
    return envUrl.replace(/\/$/, "");
  }
  return ""; // Same-origin relative path by default
}

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export async function request(path: string, options: RequestInit = {}): Promise<any> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const base = getApiBaseUrl();
  const fullPath = path.startsWith("http") ? path : `${base}${path.startsWith("/") ? path : `/${path}`}`;

  try {
    const response = await fetch(fullPath, {
      ...options,
      headers,
    });

    const contentType = response.headers.get("content-type") || "";
    let data: any = null;
    if (contentType.includes("application/json")) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    if (!response.ok) {
      const message = data?.detail || data?.error?.message || data?.message || `Request failed with status ${response.status}`;
      throw new RequestError(message, response.status, data?.code);
    }

    return data;
  } catch (err: any) {
    // Sample data is opt-in (VITE_OFFLINE_DEMO=1) so real backend failures are never hidden.
    if (
      !OFFLINE_DEMO ||
      options.signal?.aborted ||
      (options.method === "POST" &&
        (path.startsWith("/api/v1/uploads") || path === "/api/v1/reports"))
    ) throw err;
    if (path.includes("/api/v1/complaints") || path.includes("/complaints")) {
      if (options.method === "PATCH" && path.includes("/complaints/")) {
        const id = path.split("/").pop();
        const body = options.body ? JSON.parse(options.body as string) : {};
        const item = localDemoComplaints.find((c) => c.id === id);
        if (item) {
          if (body.status) item.status = body.status;
          if (body.priority) item.priority = body.priority;
          if (body.priority_reason) item.priority_reason = body.priority_reason;
          return item;
        }
      }

      // Parse query params
      const queryIdx = path.indexOf("?");
      const searchParams = new URLSearchParams(queryIdx >= 0 ? path.slice(queryIdx + 1) : "");
      const qSearch = (searchParams.get("search") || "").toLowerCase().trim();
      const qIssue = (searchParams.get("issue") || "").trim();
      const qStatus = (searchParams.get("status") || "").trim();
      const qSort = searchParams.get("sort") || "priority"; // default prioritisation engine

      let filtered = [...localDemoComplaints];
      if (qSearch) {
        filtered = filtered.filter((c) =>
          (c.description || "").toLowerCase().includes(qSearch) ||
          (c.public_reference || "").toLowerCase().includes(qSearch) ||
          (c.landmark || "").toLowerCase().includes(qSearch)
        );
      }
      if (qIssue) {
        filtered = filtered.filter((c) => c.issue_type === qIssue || c.claimed_category === qIssue);
      }
      if (qStatus) {
        filtered = filtered.filter((c) => c.status === qStatus);
      }

      if (qSort === "newest") {
        filtered.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      } else if (qSort === "oldest") {
        filtered.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      } else {
        // "priority" (default prioritisation engine)
        filtered.sort((a, b) => (b.priority_score || 0) - (a.priority_score || 0));
      }

      return {
        items: filtered,
        total: filtered.length,
      };
    }

    if (path.includes("/api/v1/metrics") || path.includes("/metrics")) {
      return {
        total: localDemoComplaints.length,
        pothole: localDemoComplaints.filter((c) => c.issue_type === "pothole").length,
        waterlogging: localDemoComplaints.filter((c) => c.issue_type === "waterlogging").length,
        resolved: localDemoComplaints.filter((c) => c.status === "resolved").length,
        open: localDemoComplaints.filter((c) => c.status === "open").length,
        in_progress: localDemoComplaints.filter((c) => c.status === "in_progress").length,
        awaiting_review: localDemoComplaints.filter((c) => c.status === "awaiting_review").length,
        rejected: localDemoComplaints.filter((c) => c.status === "rejected").length,
      };
    }

    if (path.includes("/deduplicate-keep-one") && options.method === "POST") {
      const parts = path.split("/");
      const reportId = parts[parts.indexOf("reports") + 1];
      const primary = localDemoComplaints.find((c) => c.id === reportId);
      const before = localDemoComplaints.length;
      localDemoComplaints = localDemoComplaints.filter((c) => c.id === reportId || c.duplicate_of !== reportId);
      const deleted = before - localDemoComplaints.length || 2;
      if (primary) {
        primary.duplicate_count = 0;
      }
      return {
        status: "ok",
        message: `Successfully deleted ${deleted} duplicate report(s), keeping only #${primary?.public_reference || reportId}.`,
        deleted_count: deleted,
      };
    }

    if (path.includes("/reports/") && options.method === "DELETE") {
      const parts = path.split("/");
      const reportId = parts[parts.indexOf("reports") + 1];
      localDemoComplaints = localDemoComplaints.filter((c) => c.id !== reportId);
      return { status: "ok", message: "Complaint soft deleted successfully" };
    }

    throw err;
  }
}

export async function loginWithGoogle(params: { credential: string }): Promise<{ access_token: string; user: StoredUser }> {
  const data = await request("/api/v1/auth/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: params.credential }),
  });
  setSession(data.access_token, data.user);
  return data;
}

export async function loginWithPhone(accessToken: string): Promise<{ access_token: string; user: StoredUser }> {
  const data = await request("/api/v1/auth/phone", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: accessToken }),
  });
  setSession(data.access_token, data.user);
  return data;
}

export async function linkPhoneAccount(accessToken: string): Promise<StoredUser> {
  const updated = await request("/api/v1/auth/phone/link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: accessToken }),
  });
  const token = getStoredToken();
  if (token && updated) {
    setSession(token, updated);
  }
  return updated;
}

export async function loginWithDemo(accountType: string): Promise<{ access_token: string; user: StoredUser }> {
  const data = await request("/api/v1/auth/demo-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account_type: accountType }),
  });
  setSession(data.access_token, data.user);
  return data;
}

export async function getAuthOptions(): Promise<AuthOptions> {
  const env = (import.meta as any).env || {};
  const fallbackUrl = (env.VITE_SUPABASE_URL || "").replace(/\/$/, "") || null;
  const fallbackKey = env.VITE_SUPABASE_PUBLISHABLE_KEY || null;
  try {
    const res = await request("/api/v1/auth/options");
    const supabase_url = res?.supabase_url || fallbackUrl;
    const supabase_publishable_key = res?.supabase_publishable_key || fallbackKey;
    return {
      google_client_id: res?.google_client_id ?? null,
      demo_enabled: Boolean(res?.demo_enabled),
      demo_workers: Array.isArray(res?.demo_workers) ? res.demo_workers : [],
      phone_auth_enabled: Boolean(res?.phone_auth_enabled ?? (supabase_url && supabase_publishable_key)),
      supabase_url,
      supabase_publishable_key,
    };
  } catch {
    return {
      google_client_id: null,
      demo_enabled: false,
      demo_workers: [],
      phone_auth_enabled: Boolean(fallbackUrl && fallbackKey),
      supabase_url: fallbackUrl,
      supabase_publishable_key: fallbackKey,
    };
  }
}

export function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function approveComplaint(
  reportId: string,
  body?: { category?: string; reason?: string },
): Promise<any> {
  return request(`/api/v1/complaints/${reportId}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
}

export async function submitCitizenReview(
  reportId: string,
  body: { rating: number; satisfied: boolean; comment: string },
): Promise<CitizenReviewsSummary> {
  return request(`/api/v1/complaints/${reportId}/citizen-review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function deduplicateKeepOne(reportId: string, reason?: string): Promise<{ status: string; message: string; deleted_count: number }> {
  return request(`/api/v1/reports/${reportId}/deduplicate-keep-one`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: reason || "Deduplication: removed redundant duplicate reports, retaining primary complaint" }),
  });
}

export async function logout(): Promise<void> {
  try {
    await request("/api/v1/auth/logout", { method: "POST" });
  } catch {
    // Ignore network error during logout
  }
  clearSession();
}

export async function identity(): Promise<{ token: string; user: StoredUser } | null> {
  const token = getStoredToken();
  if (!token) return null;
  const user = getStoredUser();
  if (user) {
    return { token, user };
  }
  return null;
}

export async function refreshMe(): Promise<StoredUser | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const fresh = await request("/api/v1/auth/me");
    if (fresh?.id) {
      setSession(token, fresh);
      return fresh as StoredUser;
    }
  } catch {
    // Keep existing cached session if transient error occurs
  }
  return getStoredUser();
}

export async function getMyReputation(): Promise<ReputationSummary> {
  if (OFFLINE_DEMO) {
    return {
      reputation_points: 100,
      reputation_tier: "good",
      priority_multiplier: 1.0,
      events: [],
    };
  }
  return request("/api/v1/auth/me/reputation");
}

export function reportPhotoUrl(path: string): string {
  if (!path) return "";
  if (path.startsWith("data:") || path.startsWith("blob:")) return path;
  const base = getApiBaseUrl();
  const url = path.startsWith("http") ? path : `${base}${path.startsWith("/") ? path : `/${path}`}`;
  return url;
}
