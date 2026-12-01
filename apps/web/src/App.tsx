import React, { useState, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import type { components } from "@nagarsaathi/contracts";
import {
  LayoutDashboard,
  Map as MapIcon,
  FileText,
  Plus,
  Search,
  ArrowUpRight,
  ArrowRight,
  MapPin,
  Construction,
  Droplets,
  Check,
  CheckCheck,
  Info,
  ChevronRight,
  ChevronLeft,
  X,
  Upload,
  ShieldCheck,
  Menu,
  Clock,
  Copy,
  ExternalLink,
  RefreshCw,
  LoaderCircle,
  AlertTriangle,
  Trash2,
  ScrollText,
  BarChart3,
  PanelLeftClose,
  PanelLeftOpen,
  HardHat,
  Star,
  Users,
  Camera,
} from "lucide-react";
import { MAX_PHOTO_BYTES, normalizePhotoFile } from "./phoneMedia";
import ComplaintMap, { MapRow } from "./components/ComplaintMap";
import { useComplaintBoundaries } from "./components/ComplaintHeatmap";
import { IssueCounts, GroupingControls } from "./components/Grouping";
import { Splash } from "./components/Splash";
import { PhotoOriginNote } from "./components/PhotoOriginNote";
import { Reports } from "./components/Reports";
import { AccountMenu } from "./components/AccountMenu";
import { CitizenWalkthrough, WALKTHROUGH_STOPS, walkthroughStorageKey } from "./components/CitizenWalkthrough";
import { PhoneOtpFlow } from "./components/PhoneOtpFlow";
import { cardTitle, relativeDay, shortReference } from "./components/cardText";
import { AuditLog } from "./components/AuditLog";
import { ReportHistory } from "./components/History";
import { FieldWork } from "./components/FieldWork";
import { Workers } from "./components/Workers";
import { WorkerDashboard } from "./components/WorkerDashboard";
import { RepairReviews } from "./components/RepairReviews";
import {
  identity,
  request,
  RequestError,
  loginWithGoogle,
  loginWithDemo,
  getAuthOptions,
  logout,
  getStoredUser,
  getStoredToken,
  AuthOptions,
  StoredUser,
  DemoWorkerOption,
  CitizenReviewsSummary,
  approveComplaint,
  reportPhotoUrl,
  deduplicateKeepOne,
  refreshMe,
  getMyReputation,
  ReputationSummary,
  YoloAnalysisResult,
  PriorityBreakdown,
} from "./services";
import type { UploadReceipt } from "./api/client";
import { CountUp } from "./motion";
import { useI18n } from "./i18n";
import { nearbyLandmark } from "./geocode";
import "./style.css";
import "./design.css";

export const issueLabels: Record<string, string> = {
  electric_pole_fallen: "Fallen Electric Pole / Live Wires",
  pothole: "Pothole",
  waterlogging: "Waterlogging",
  both: "Both issues",
  garbage_accumulation: "Garbage Accumulation",
  sewage_overflow: "Sewage Overflow",
  streetlight_failure: "Streetlight Failure",
  other_civic_issue: "Other Civic Issue",
};

export const statusLabels: Record<string, string> = {
  awaiting_review: "Under review",
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  out_of_scope: "Out of scope",
  rejected: "Rejected",
};

// The stages a report can show, in lifecycle order (matches the API's display status).
const stages = Object.keys(statusLabels);

const FALLBACK_DEMO_WORKERS: DemoWorkerOption[] = [
  { key: "pothole_1", account_type: "worker:pothole_1", name: "Pothole Worker 1", team: "Roads & Potholes", categories: ["pothole", "both"] },
  { key: "pothole_2", account_type: "worker:pothole_2", name: "Pothole Worker 2", team: "Roads & Potholes", categories: ["pothole", "both"] },
  { key: "waterlogging_1", account_type: "worker:waterlogging_1", name: "Waterlogging Worker 1", team: "Drainage & Waterlogging", categories: ["waterlogging", "both"] },
  { key: "waterlogging_2", account_type: "worker:waterlogging_2", name: "Waterlogging Worker 2", team: "Drainage & Waterlogging", categories: ["waterlogging", "both"] },
  { key: "electrical", account_type: "worker:electrical", name: "Electrical & Poles Worker", team: "Electrical & Lighting", categories: ["electric_pole_fallen", "streetlight_failure"] },
  { key: "garbage", account_type: "worker:garbage", name: "Sanitation & Garbage Worker", team: "Solid Waste", categories: ["garbage_accumulation"] },
  { key: "civic", account_type: "worker:civic", name: "Sewage & Civic Worker", team: "Drainage & Civic", categories: ["sewage_overflow", "other_civic_issue"] },
];

const nav: [string, any][] = [
  ["Overview", LayoutDashboard],
  ["Report Issue", Plus],
  ["Complaint Map", MapIcon],
  ["My Reports", FileText],
];

const pagePaths: Record<string, string> = {
  Overview: "/",
  "Report Issue": "/report",
  "Complaint Map": "/map",
  "My Reports": "/my-reports",
  Workers: "/workers",
  "My Tasks": "/my-tasks",
  "Audit Log": "/audit",
  Reports: "/reports",
};

const fresh = () => ({
  issue_type: "pothole",
  seriousness: "standard" as "critical_hazard" | "standard" | "minor",
  description: "",
  file: null as File | null,
  fileOwner: null as string | null,
  latitude: 12.9172,
  longitude: 77.6228,
  landmark: "",
  // Once the citizen types in the landmark field, the map lookup stops overwriting it.
  landmarkEdited: false,
  confirmed: true,
  analysis: null as YoloAnalysisResult | null,
  forceMismatch: false,
});

/** Photos need the bearer token, which a plain <img src> cannot send: fetch and show a blob. */
function AuthImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = "";
    let active = true;
    setUrl("");
    setFailed(false);
    fetch(src, { headers: { Authorization: `Bearer ${getStoredToken()}` } })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);
  if (failed) return <p className="location-line">{t("photo.missing")}</p>;
  return url ? <img className={className} src={url} alt={alt} /> : null;
}

/** The API returns nested counts; the dashboard tiles read flat keys. */
function flattenMetrics(m: any): Record<string, number> {
  if (!m?.reports) return m;
  const reports = m.reports;
  const issues = m.issues ?? {};
  const categories = m.categories ?? {};
  return {
    total: reports.total ?? 0,
    pothole: categories.pothole ?? 0,
    waterlogging: categories.waterlogging ?? 0,
    suspicious: reports.suspicious ?? 0,
    // Stage counts use the same rule as the list's status filter, so they always agree.
    ...Object.fromEntries(stages.map((s) => [s, m.stages?.[s] ?? 0])),
  };
}

export function App() {
  // Each page has its own address, so refresh and the Back button keep you where you were.
  const location = useLocation();
  const navigate = useNavigate();
  const { t, lang, setLang, locale } = useI18n();
  const issueName = (k: string) => (issueLabels[k] ? t(`issue.${k}`) : k);
  const statusName = (k: string) => (statusLabels[k] ? t(`status.${k}`) : k);
  const page =Object.keys(pagePaths).find((p) => pagePaths[p] === location.pathname) ?? "Overview";
  const [mobile, setMobile] = useState<boolean>(false);
  // Desktop only: collapse the sidebar to an icon strip. The choice is remembered per browser.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("nagarsaathi.sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  const toggleNav = () => {
    if (window.matchMedia("(max-width: 740px)").matches) {
      setMobile((v) => !v);
      return;
    }
    setCollapsed((v) => {
      try {
        localStorage.setItem("nagarsaathi.sidebar", v ? "open" : "collapsed");
      } catch {
        // Not remembered; it still applies for this visit.
      }
      return !v;
    });
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggleNav();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [search, setSearch] = useState<string>("");
  const [complaintArea, setComplaintArea] = useState("");
  const [nearby, setNearby] = useState<{ latitude: number; longitude: number } | null>(null);
  const [radiusKm, setRadiusKm] = useState("2");
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const locationRequest = useRef(0);
  const [voting, setVoting] = useState(false);
  const [issue, setIssue] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [date, setDate] = useState<string>("");
  const [until, setUntil] = useState<string>("");
  const [sort, setSort] = useState<string>("priority");
  const [view, setView] = useState<"map" | "list">("map");
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [connection] = useState<string>("Live");
  const [selected, setSelected] = useState<any | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [toast, setToast] = useState<string>("");
  const [refresh, setRefresh] = useState<number>(0);
  const [offset, setOffset] = useState<number>(0);

  // Authentication State
  const [user, setUser] = useState<StoredUser | null>(getStoredUser);
  const isAdmin = user?.role === "admin";
  const isWorker = user?.role === "operator";
  const isNigam = user?.role === "nigam" || isAdmin;
  const navItems: [string, any][] = isAdmin
    ? [...nav, ["Workers", Users], ["Reports", BarChart3], ["Audit Log", ScrollText]]
    : isWorker
      ? [["My Tasks", HardHat], ...nav.filter(([p]) => p !== "Report Issue" && p !== "My Reports")]
      : nav;
  const [authModal, setAuthModal] = useState<boolean>(false);
  const citizenId = user?.role === "citizen" ? user.id : null;
  const [walkthrough, setWalkthrough] = useState<{ citizenId: string; index: number } | null>(null);
  const dismissedWalkthroughs = useRef(new Set<string>());
  const walkthroughReturnFocus = useRef<HTMLElement | null>(null);
  const [authTab, setAuthTab] = useState<"phone" | "login" | "demo">("phone");
  const [linkPhoneModal, setLinkPhoneModal] = useState<boolean>(false);
  const [reputationModal, setReputationModal] = useState<boolean>(false);
  const [reputationData, setReputationData] = useState<ReputationSummary | null>(null);
  const [reputationLoading, setReputationLoading] = useState<boolean>(false);
  const [reputationError, setReputationError] = useState<string>("");
  const [gsiAttempt, setGsiAttempt] = useState(0);
  const [authOptions, setAuthOptions] = useState<AuthOptions>({
    google_client_id: null,
    demo_enabled: false,
    phone_auth_enabled: false,
    supabase_url: null,
    supabase_publishable_key: null,
  });
  useEffect(() => {
    getAuthOptions().then(setAuthOptions);
  }, []);
  const [authError, setAuthError] = useState<string>("");
  const [authLoading, setAuthLoading] = useState<boolean>(false);

  // Admin Review and Soft-Delete State
  const [reviewForm, setReviewForm] = useState({
    status: "open",
    priority: "normal",
    priority_reason: "",
  });
  const [reviewSaving, setReviewSaving] = useState<boolean>(false);
  const [deleteModal, setDeleteModal] = useState<boolean>(false);
  const [deleteReason, setDeleteReason] = useState<string>("");
  const [deleteBusy, setDeleteBusy] = useState<boolean>(false);

  // Reporting Wizard State
  const [form, setForm] = useState(fresh);
  const [step, setStep] = useState<number>(1);
  const [formError, setFormError] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);
  const [preview, setPreview] = useState<string>("");
  const [photoCheck, setPhotoCheck] = useState<{
    file: File;
    userId: string;
    result: { receipt: UploadReceipt } | { error: unknown };
  } | null>(null);
  const [success, setSuccess] = useState<any | null>(null);
  const [landmarkLookup, setLandmarkLookup] = useState<"idle" | "looking" | "found" | "failed">("idle");
  const [suggestedLandmark, setSuggestedLandmark] = useState("");

  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const reload = () => setRefresh((x) => x + 1);

  const changePage = (p: string) => {
    if (pagePaths[p] !== location.pathname) navigate(pagePaths[p]);
    setMobile(false);
    setOffset(0);
  };

  useEffect(() => {
    if (!citizenId) {
      setWalkthrough(null);
      return;
    }
    if (authModal || dismissedWalkthroughs.current.has(citizenId)) return;
    try {
      if (localStorage.getItem(walkthroughStorageKey(citizenId)) === "seen") return;
    } catch {
      // The tour still works for the session if storage is unavailable.
    }
    setWalkthrough(current => current?.citizenId === citizenId ? current : { citizenId, index: 0 });
  }, [citizenId, authModal]);

  function openWalkthrough() {
    if (!citizenId) return;
    walkthroughReturnFocus.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    setWalkthrough({ citizenId, index: 0 });
  }

  function dismissWalkthrough() {
    if (!citizenId) return;
    dismissedWalkthroughs.current.add(citizenId);
    try {
      localStorage.setItem(walkthroughStorageKey(citizenId), "seen");
    } catch {
      // The in-memory dismissal still applies.
    }
    setWalkthrough(null);
    walkthroughReturnFocus.current?.focus();
    walkthroughReturnFocus.current = null;
  }

  function goToWalkthroughPage(destination: string) {
    if (destination === "Complaint Map") setView("map");
    if (destination === "My Reports") setView("list");
    changePage(destination);
  }

  function renderWalkthrough(slot: "top" | "nearby" | "map" | "report" | "photo" | "location") {
    if (!citizenId || walkthrough?.citizenId !== citizenId || authModal) return null;
    const { index } = walkthrough;
    const stop = WALKTHROUGH_STOPS[index];
    const destination = stop.page && stop.page !== page ? stop.page : undefined;
    const reportSlot = step !== 2 || success ? "report" : form.file ? "location" : "photo";
    const currentSlot = destination ? "top" : stop.key === "report" ? reportSlot : stop.slot;
    if (slot !== currentSlot) return null;

    let content = String(stop.key);
    if (stop.key === "report") {
      if (success) content = "sent";
      else if (step === 3) content = "submit";
      else if (step === 2) content = form.file ? "location" : "photo";
    }
    let description = t(`walkthrough.${content}.body`);
    if (destination) {
      description = t("walkthrough.navigate", { page: t(`nav.${destination}`) });
    } else if (stop.key === "nearby" && nearby) {
      description = t("walkthrough.nearby.radius");
    } else if ((stop.key === "pins" || stop.key === "heatmap") && view === "list") {
      description = t("walkthrough.showMap");
    } else if (stop.key === "pins" && !busy && !rows.some(row => row.latitude && row.longitude)) {
      description = t("walkthrough.noPins");
    } else if (stop.key === "track" && !busy && rows.length === 0) {
      description = t("walkthrough.track.empty");
    }

    return (
      <CitizenWalkthrough
        index={index}
        title={t(`walkthrough.${content}.title`)}
        description={description}
        destination={destination ? t(`nav.${destination}`) : undefined}
        onNavigate={() => { if (destination) goToWalkthroughPage(destination); }}
        onStep={(next) => {
          setWalkthrough({ citizenId, index: next });
          const nextPage = WALKTHROUGH_STOPS[next].page;
          if (nextPage) goToWalkthroughPage(nextPage);
        }}
        onDismiss={dismissWalkthrough}
      />
    );
  }

  const report = () => {
    if (!isNigam) return changePage("Report Issue");
    // Staff are usually already on Overview, so navigating alone does nothing visible:
    // switch to the list view and scroll the complaint list into view.
    changePage("Overview");
    setView("list");
    setTimeout(() => {
      document.getElementById("complaints")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };

  function notify(t: string) {
    setToast(t);
    setTimeout(() => setToast(""), 4000);
  }

  // Load session on startup and sync latest citizen reputation
  useEffect(() => {
    identity().then((sess) => {
      if (sess?.user) {
        setUser(sess.user);
        refreshMe().then((freshUser) => {
          if (freshUser) setUser(freshUser);
        });
      } else {
        setUser(null);
      }
    });
  }, []);

  const openReputationModal = () => {
    setReputationModal(true);
    setReputationLoading(true);
    setReputationError("");
    getMyReputation()
      .then((data) => {
        setReputationData(data);
        setUser((prev) =>
          prev
            ? {
                ...prev,
                reputation_points: data.reputation_points,
                reputation_tier: data.reputation_tier,
              }
            : prev
        );
      })
      .catch(() => setReputationError(t("reputation.error")))
      .finally(() => setReputationLoading(false));
  };

  // Update preview URL when photo changes
  useEffect(() => {
    if (!form.file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(form.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [form.file]);

  // Suggest a nearby landmark for the pin. Waits for the pin to settle, cancels stale lookups,
  // and never overwrites a landmark the citizen typed themselves.
  const onLocationStep = page === "Report Issue" && step === 2 && !success;
  useEffect(() => {
    if (!onLocationStep) return;
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    const controller = new AbortController();
    setLandmarkLookup("looking");
    const timer = setTimeout(() => {
      nearbyLandmark(lat, lng, lang, controller.signal)
        .then((name) => {
          setSuggestedLandmark(name ?? "");
          setLandmarkLookup(name ? "found" : "failed");
          if (name) setForm((f) => (f.landmarkEdited ? f : { ...f, landmark: name }));
        })
        .catch((e) => {
          if (e?.name !== "AbortError") setLandmarkLookup("failed");
        });
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [onLocationStep, form.latitude, form.longitude, lang]);

  const boundaries = useComplaintBoundaries(user?.role === "citizen");
  const complaintAreas = boundaries.data?.features.map(({ properties }) => properties) ?? [];
  const complaintFilters = new URLSearchParams({
    search,
    issue,
    status,
    since: date,
    until,
    mine: String(page === "My Reports"),
  });
  if (user?.role === "citizen" && complaintArea) complaintFilters.set("area", complaintArea);
  if (user?.role === "citizen" && nearby) {
    complaintFilters.set("latitude", String(nearby.latitude));
    complaintFilters.set("longitude", String(nearby.longitude));
    complaintFilters.set("radius_km", radiusKm);
  }
  const filterQuery = complaintFilters.toString();

  // Fetch complaints and metrics
  useEffect(() => {
    let active = true;
    setBusy(true);

    const params = new URLSearchParams(filterQuery);
    params.set("sort", sort);
    params.set("offset", String(offset));
    params.set("limit", "40");

    const timer = setTimeout(() => {
      // The counters are public; the list itself needs an account.
      const counters = request("/api/v1/metrics").then((m) => {
        if (active && m) setMetrics(flattenMetrics(m));
      });
      const list = user
        ? request(`/api/v1/complaints?${params.toString()}`).then((data) => {
            if (active) {
              setRows(data.items || []);
              setTotal(data.total ?? 0);
            }
          })
        : Promise.resolve().then(() => {
            if (active) {
              setRows([]);
              setTotal(null);
            }
          });
      Promise.all([counters, list])
        .then(() => active && setError(""))
        .catch((e) => active && setError(e.message))
        .finally(() => active && setBusy(false));
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [filterQuery, sort, offset, refresh, user]);

  // A different account (or none) must not see the previous one's list, drawer or draft report.
  const sessionKey = user?.id ?? null;
  const selectedFile = form.fileOwner === sessionKey ? form.file : null;
  const photoResult =
    photoCheck?.file === selectedFile && photoCheck.userId === sessionKey
      ? photoCheck.result
      : null;
  const readyPhoto = photoResult && "receipt" in photoResult ? photoResult.receipt : null;
  const photoError = photoResult && "error" in photoResult ? photoResult.error : null;
  const firstSession = useRef(true);
  useEffect(() => {
    if (firstSession.current) {
      firstSession.current = false;
      return;
    }
    setRows([]);
    setTotal(null);
    setSelected(null);
    setDetail(null);
    locationRequest.current += 1;
    setComplaintArea("");
    setNearby(null);
    setLocating(false);
    setLocationError("");
    setForm(fresh());
    setStep(1);
    setSuccess(null);
    setFormError("");
  }, [sessionKey]);

  useEffect(() => {
    setPhotoCheck(null);
    if (!selectedFile || !sessionKey) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const file = selectedFile;
    const userId = sessionKey;

    async function checkPhoto() {
      try {
        const upload: UploadReceipt = await request("/api/v1/uploads", {
          method: "POST",
          headers: { "Content-Type": file.type },
          body: file,
          signal,
        });
        if (signal.aborted) return;
        const receipt: UploadReceipt = await request(`/api/v1/uploads/${upload.id}/complete`, {
          method: "POST",
          signal,
        });
        if (!signal.aborted) setPhotoCheck({ file, userId, result: { receipt } });
      } catch (error) {
        if (!signal.aborted) setPhotoCheck({ file, userId, result: { error } });
      }
    }

    void checkPhoto();
    return () => controller.abort();
  }, [selectedFile, sessionKey]);

  // Escape closes the top-most dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteModal) setDeleteModal(false);
      else if (reputationModal) setReputationModal(false);
      else if (linkPhoneModal) setLinkPhoneModal(false);
      else if (authModal) setAuthModal(false);
      else if (detail) closeDetails();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteModal, reputationModal, linkPhoneModal, authModal, detail]);

  // Move keyboard focus into the drawer when it opens.
  useEffect(() => {
    if (detail) closeRef.current?.focus();
  }, [detail?.id]);

  // Sync review form when detail changes
  useEffect(() => {
    if (detail) {
      setReviewForm({
        status: detail.status || "open",
        priority: detail.priority || "normal",
        priority_reason: detail.priority_reason || "",
      });
    }
  }, [detail]);

  // Demo Login Handler
  async function handleDemoLogin(type: string) {
    setAuthError("");
    setAuthLoading(true);
    try {
      const res = await loginWithDemo(type);
      setUser(res.user);
      setDetail(null);
      setRows([]);
      if (res.user.role === "operator") {
        changePage("My Tasks");
      } else if (res.user.role === "admin" || res.user.role === "nigam") {
        changePage("Overview");
      }
      setAuthModal(false);
      notify(t("toast.signedInAs", { name: res.user.name }));
      reload();
    } catch (err: any) {
      setAuthError(err.message || t("err.demoLogin"));
    } finally {
      setAuthLoading(false);
    }
  }

  // Google Identity Services (GSI) API integration
  useEffect(() => {
    if (authModal && authTab === "login" && authOptions.google_client_id) {
      let cancelled = false;
      const initGsi = async () => {
        const gsi = (window as any).google?.accounts?.id;
        if (gsi) {
          try {
            // One-use server nonce: the Google token must carry it back to be accepted.
            const { nonce } = await request("/api/v1/auth/google/challenge", { method: "POST" });
            if (cancelled) return;
            gsi.initialize({
              client_id: authOptions.google_client_id,
              nonce,
              callback: handleGoogleCredentialResponse,
            });
            const slot = document.getElementById("gsi-button-slot");
            if (slot) {
              slot.innerHTML = "";
              gsi.renderButton(slot, {
                theme: "outline",
                size: "large",
                type: "standard",
                shape: "rectangular",
                text: "continue_with",
                width: 360,
                locale: lang,
              });
            }
          } catch (e) {
            console.warn("GSI init info:", e);
          }
        }
      };
      const t = setTimeout(initGsi, 120);
      return () => {
        cancelled = true;
        clearTimeout(t);
      };
    }
  }, [authModal, authTab, authOptions.google_client_id, gsiAttempt, lang]);

  async function handleGoogleCredentialResponse(response: any) {
    if (!response?.credential) return;
    setAuthError("");
    setAuthLoading(true);
    try {
      const res = await loginWithGoogle({ credential: response.credential });
      setUser(res.user);
      setAuthModal(false);
      notify(t("toast.signedInGoogle", { name: res.user.name }));
      reload();
    } catch (err: any) {
      setAuthError(err.message || t("err.googleLogin"));
    } finally {
      setAuthLoading(false);
      setGsiAttempt((n) => n + 1); // the used nonce is spent; fetch a new one
    }
  }

  // Admin Direct Duplicate Cleanup from List
  async function triggerDeduplicateForReport(report: any) {
    if (!window.confirm(t("confirm.dedup", { ref: report.public_reference || report.id.slice(0, 8) }))) {
      return;
    }
    try {
      const res = await deduplicateKeepOne(report.id);
      notify(res.message || t("toast.dedupDone"));
      reload();
    } catch (e: any) {
      notify(t("toast.dedupFailed", { msg: e.message }));
    }
  }

  // Logout Handler
  async function handleLogout() {
    await logout();
    setUser(null);
    setDetail(null);
    notify(t("toast.signedOut"));
    reload();
  }

  // File selection
  function openPhotoPicker() {
    if (!user) {
      setAuthModal(true);
      notify(t("photo.signIn"));
      return;
    }
    fileInput.current?.click();
  }

  function openCameraPicker() {
    if (!user) {
      setAuthModal(true);
      notify(t("photo.signIn"));
      return;
    }
    cameraInput.current?.click();
  }

  function chooseFile(file: File) {
    if (!user) {
      openPhotoPicker();
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setFormError(t("err.photoSize"));
      return;
    }
    if (["image/jpeg", "image/png"].includes(file.type)) {
      setFormError("");
      setForm((f) => ({ ...f, file, fileOwner: user.id, analysis: null }));
      return;
    }
    void normalizePhotoFile(file).then((normalized) => {
      if (!normalized) {
        setFormError(t("err.photoType"));
        return;
      }
      setFormError("");
      setForm((f) => ({ ...f, file: normalized, fileOwner: user.id, analysis: null }));
    });
  }

  function resetPhoto(message: string) {
    setForm((f) => ({ ...f, file: null, fileOwner: null, analysis: null }));
    setFormError(message);
    setStep(2);
  }

  // Wizard step navigation
  function nextStep() {
    if (step === 1) {
      if (form.description.trim().length < 5) {
        setFormError(t("err.desc"));
        return;
      }
      setFormError("");
      setStep(2);
    } else if (step === 2) {
      if (!form.file) {
        setFormError(t("err.photo"));
        return;
      }
      if (!readyPhoto) return;
      if (!form.latitude || !form.longitude) {
        setFormError(t("err.pin"));
        return;
      }
      const lat = Number(form.latitude);
      const lng = Number(form.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        setFormError(t("err.coords"));
        return;
      }
      setFormError("");
      setStep(3);
    }
  }

  // Submit Complaint
  async function submitComplaint() {
    if (!user) {
      setAuthModal(true);
      notify(t("toast.signInFirst"));
      return;
    }
    if (saving || !readyPhoto) return;
    if (Date.parse(readyPhoto.expires_at) <= Date.now()) {
      resetPhoto(t("err.photoExpired"));
      return;
    }
    setSaving(true);
    setFormError("");

    try {
      const idempotencyKey = crypto.randomUUID();
      const reportRes = await request("/api/v1/reports", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          description: form.description,
          claimed_category: form.issue_type,
          media_ids: [readyPhoto.id],
          location: {
            longitude: form.longitude,
            latitude: form.latitude,
            confirmed: form.confirmed,
          },
          location_source: "confirmed_pin",
          address_text: form.landmark.trim() || undefined,
          language_hint: lang,
        }),
      });

      setSuccess(reportRes);
      notify(t("toast.submitted"));
      setForm(fresh());
      setStep(1);
      setLandmarkLookup("idle");
      setSuggestedLandmark("");
      reload();
    } catch (err) {
      if (err instanceof RequestError && err.code === "ai_generated_photo") {
        resetPhoto(t("photo.aiBlocked"));
      } else if (err instanceof RequestError && err.status === 410) {
        resetPhoto(t("err.photoExpired"));
      } else {
        setFormError(err instanceof Error ? err.message : t("err.submit"));
      }
    } finally {
      setSaving(false);
    }
  }

  // Admin Save Review (priority & note only; complaint status is worker-driven)
  async function handleSaveReview() {
    if (!detail) return;
    setReviewSaving(true);
    try {
      const updated = await request(`/api/v1/complaints/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priority: reviewForm.priority,
          priority_reason: reviewForm.priority_reason,
        }),
      });
      setDetail((d: any) => ({ ...d, ...updated }));
      notify(t("toast.reviewSaved"));
      reload();
    } catch (e: any) {
      notify(t("toast.reviewFailed", { msg: e.message }));
    } finally {
      setReviewSaving(false);
    }
  }

  // Admin Approve & Auto-Assign to Matching Specialty Worker
  async function handleApproveComplaint() {
    if (!detail) return;
    setReviewSaving(true);
    try {
      const updated = await approveComplaint(detail.id, {
        reason: reviewForm.priority_reason || undefined,
      });
      setDetail((d: any) => ({ ...d, ...updated }));
      notify(t("admin.approvedToast"));
      reload();
    } catch (e: any) {
      notify(t("toast.reviewFailed", { msg: e.message }));
    } finally {
      setReviewSaving(false);
    }
  }

  // Admin Reject Unadmitted Report
  async function handleRejectComplaint() {
    if (!detail) return;
    setReviewSaving(true);
    try {
      const updated = await request(`/api/v1/complaints/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "rejected",
          priority: reviewForm.priority,
          priority_reason: reviewForm.priority_reason,
        }),
      });
      setDetail((d: any) => ({ ...d, ...updated }));
      notify(t("admin.rejectedToast"));
      reload();
    } catch (e: any) {
      notify(t("toast.reviewFailed", { msg: e.message }));
    } finally {
      setReviewSaving(false);
    }
  }

  // Admin Soft Delete
  async function handleSoftDelete() {
    if (!detail) return;
    if (!deleteReason.trim()) {
      notify(t("toast.reasonRequired"));
      return;
    }
    setDeleteBusy(true);
    try {
      await request(`/api/v1/reports/${detail.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: deleteReason }),
      });
      notify(t("toast.deleted"));
      setDeleteModal(false);
      setDeleteReason("");
      setDetail(null);
      reload();
    } catch (e: any) {
      notify(t("toast.deleteFailed", { msg: e.message }));
    } finally {
      setDeleteBusy(false);
    }
  }

  // Admin Deduplicate: Keep 1 & Delete All Duplicates
  async function handleDeduplicateKeepOne() {
    if (!detail) return;
    if (!window.confirm(t("confirm.dedup", { ref: detail.public_reference || detail.id }))) {
      return;
    }

    try {
      const res = await deduplicateKeepOne(detail.id);
      notify(res.message || t("toast.dedupDone"));
      const updated = await request(`/api/v1/complaints/${detail.id}`);
      setDetail(updated);
      reload();
    } catch (e: any) {
      notify(t("toast.dedupFailed", { msg: e.message }));
    }
  }

  const returnFocus = useRef<HTMLElement | null>(null);

  // Show the list row at once, then merge in the full record. Citizens may only fetch
  // their own reports' details, so for anyone else's the row is all there is.
  const openDetails = (r: any) => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setDetail(r);
    request(`/api/v1/complaints/${r.id}`)
      .then((full) => setDetail((d: any) => (d?.id === r.id ? { ...r, ...full } : d)))
      .catch(() => {});
  };

  const closeDetails = () => {
    setDetail(null);
    returnFocus.current?.focus();
  };

  const clearNearby = () => {
    locationRequest.current += 1;
    setNearby(null);
    setLocating(false);
    setLocationError("");
  };

  const findNearby = () => {
    if (!navigator.geolocation) {
      setLocationError(t("filter.locationFailed"));
      return;
    }
    const attempt = ++locationRequest.current;
    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (attempt !== locationRequest.current) return;
      setNearby({ latitude: coords.latitude, longitude: coords.longitude });
      setComplaintArea("");
      setOffset(0);
      setLocating(false);
    }, () => {
      if (attempt !== locationRequest.current) return;
      setLocating(false);
      setLocationError(t("filter.locationFailed"));
    }, { timeout: 10000, maximumAge: 60000 });
  };

  const voteForComplaint = async (id: string, upvoted: boolean) => {
    setVoting(true);
    try {
      const vote = await request(`/api/v1/complaints/${id}/upvote`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upvoted }),
      });
      setRows((current) => current.map((row) => row.id === id ? { ...row, ...vote } : row));
      setDetail((current: any) => current?.id === id ? { ...current, ...vote } : current);
      reload();
    } catch {
      notify(t("vote.failed"));
    } finally {
      setVoting(false);
    }
  };

  const filterActive = search || issue || status || date || until || complaintArea || nearby;
  const clearFilters = () => {
    setSearch("");
    setIssue("");
    setStatus("");
    setDate("");
    setUntil("");
    setComplaintArea("");
    clearNearby();
    setOffset(0);
  };

  const statIcons = [FileText, Construction, Droplets, CheckCheck];
  const statCards = [
    [t("stat.total"), "total", t("stat.total.sub"), ""],
    [t("stat.pothole"), "pothole", t("stat.pothole.sub"), "pothole"],
    [t("stat.waterlogging"), "waterlogging", t("stat.waterlogging.sub"), "waterlogging"],
    [t("stat.resolved"), "resolved", t("stat.resolved.sub"), "resolved"],
  ];

  return (
    <div className={"app" + (collapsed ? " sidebar-collapsed" : "")}>
      <Splash />

      {/* SIDEBAR */}
      <aside className={"sidebar " + (mobile ? "open" : "")}>
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            changePage("Overview");
          }}
        >
          <span className="brand-symbol">
            <MapPin size={24} />
          </span>
          <span className="brand-text">
            NagarSaathi<small>{t("brand.tagline")}</small>
          </span>
        </a>

        <div className={"workspace-label" + (isAdmin ? " admin" : "")}>
          {isAdmin
            ? t("workspace.admin")
            : isWorker
              ? t("workspace.worker")
              : isNigam
                ? t("workspace.nigam")
                : t("workspace.citizen")}
        </div>

        <nav
          className="side-nav"
          style={{ "--active": Math.max(0, navItems.findIndex(([p]) => p === page)) } as React.CSSProperties}
        >
          <span className="lane-marker" aria-hidden="true" />
          {navItems.map(([p, Icon]) => (
            <button
              key={p}
              className={"nav-item " + (page === p ? "active" : "")}
              aria-current={page === p ? "page" : undefined}
              title={collapsed ? t(`nav.${p}`) : undefined}
              onClick={() => changePage(p)}
            >
              <Icon size={18} />
              <span className="nav-label">{t(`nav.${p}`)}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="together">
            <span className="mini-icon">
              <ShieldCheck size={22} />
            </span>
            <h3>
              {t("side.title1")}
              <br />
              {t("side.title2")}
            </h3>
            <p>{t("side.body")}</p>
            <button onClick={report}>
              {isAdmin ? t("side.viewAll") : t("side.cta")}{" "}
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN CONTAINER */}
      <div className="main">
        {/* TOPBAR */}
        <header className="topbar">
          <div className="top-left">
            <button
              className="nav-toggle icon-button"
              onClick={toggleNav}
              aria-label={collapsed ? t("nav.expand") : t("nav.collapse")}
              title={(collapsed ? t("nav.expand") : t("nav.collapse")) + " (Ctrl+B)"}
            >
              <span className="nav-toggle-desktop">{collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</span>
              <span className="nav-toggle-mobile"><Menu size={20} /></span>
            </button>

            <div className="breadcrumb">
              {t("top.workspace")} <ChevronRight size={14} />
              <strong>{t(`nav.${page}`)}</strong>
            </div>
          </div>

          <div className="top-search search-box">
            <Search size={16} />
            <input
              aria-label={t("top.searchAll")}
              placeholder={t("top.searchPh")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (page === "Report Issue") changePage("Overview");
              }}
            />
          </div>

          <div className="top-actions">
            <div
              className={"connection " + (connection === "Live" ? "online" : "")}
            >
              <span />
              {connection === "Live" ? t("top.live") : connection}
            </div>

            <div className="lang-switch" role="group" aria-label={t("lang.label")}>
              {(["en", "kn"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  lang={l}
                  className={lang === l ? "active" : ""}
                  aria-pressed={lang === l}
                  onClick={() => setLang(l)}
                >
                  {l === "en" ? "EN" : t("lang.kn")}
                </button>
              ))}
            </div>

            {user ? (
              <AccountMenu
                user={user}
                onSignOut={handleLogout}
                onOpenReputation={user.role === "citizen" ? openReputationModal : undefined}
                onOpenWalkthrough={citizenId ? openWalkthrough : undefined}
                onLinkPhone={
                  user.role === "citizen" && !user.phone && authOptions.phone_auth_enabled
                    ? () => setLinkPhoneModal(true)
                    : undefined
                }
              />
            ) : (
              <button className="secondary" onClick={() => setAuthModal(true)}>
                {t("top.signIn")}
              </button>
            )}

            {!isNigam && !isWorker && (
              <button className="primary top-report" onClick={report} aria-label={t("top.report")}>
                <Plus size={17} />
                <span className="top-report-label">{t("top.report")}</span>
              </button>
            )}
          </div>
        </header>

        {/* MAIN BODY CONTENT */}
        <main>
          {renderWalkthrough("top")}
          {page === "Workers" ? (
            isAdmin ? <Workers /> : <p role="alert">{t("audit.denied")}</p>
          ) : page === "My Tasks" ? (
            isWorker ? <WorkerDashboard /> : <p role="alert">{t("audit.denied")}</p>
          ) : page === "Reports" ? (
            isAdmin ? <Reports /> : <p role="alert">{t("audit.denied")}</p>
          ) : page === "Audit Log" ? (
            isAdmin ? (
              <AuditLog onOpenReport={(id) => openDetails({ id })} />
            ) : (
              <p role="alert">{t("audit.denied")}</p>
            )
          ) : page === "Report Issue" ? (
            <>
              <div className="page-heading">
                <h1>{t("report.title")}</h1>
                <p>{t("report.subtitle")}</p>
              </div>

              {success && renderWalkthrough("report")}
              {success ? (
                <section className="success card">
                  <div className="success-icon">
                    <Check size={32} />
                  </div>
                  <h2>{t("success.title")}</h2>
                  <p>{t("success.body")}</p>
                  <div style={{ margin: "16px 0", fontSize: "16px" }}>
                    <strong>{success.public_reference || t("common.reportNo", { id: success.id })}</strong> ·{" "}
                    {t("success.status")}{" "}
                    <span className="status open">
                      <i /> {t("status.open")}
                    </span>
                  </div>
                  <div className="button-row">
                    <button className="primary" onClick={() => setSuccess(null)}>
                      {t("success.another")}
                    </button>
                    <button
                      className="secondary"
                      onClick={() => changePage("My Reports")}
                    >
                      {t("success.mine")}
                    </button>
                  </div>
                </section>
              ) : (
                <div className="report-layout">
                  <section className="report-card card">
                    <div className="steps">
                      {[t("steps.1"), t("steps.2"), t("steps.3")].map((x, i) => (
                        <div key={x} className={step >= i + 1 ? "current" : ""}>
                          <span>
                            {step > i + 1 ? <Check size={15} /> : i + 1}
                          </span>
                          {x}
                        </div>
                      ))}
                    </div>
                    {renderWalkthrough("report")}

                    {step === 1 ? (
                      <>
                        <div className="section-number">{t("steps.of", { n: 1 })}</div>
                        <h2>{t("s1.title")}</h2>
                        <p className="muted">{t("s1.sub")}</p>

                        <label className="field-label">
                          {t("s1.type")} <span>*</span>
                        </label>
                        <div className="issue-choices">
                          {[
                            { key: "electric_pole_fallen", icon: AlertTriangle },
                            { key: "pothole", icon: Construction },
                            { key: "waterlogging", icon: Droplets },
                            { key: "both", icon: MapPin },
                            { key: "garbage_accumulation", icon: Trash2 },
                            { key: "streetlight_failure", icon: ShieldCheck },
                          ].map(({ key, icon: Icon }) => ({
                            key,
                            icon: Icon,
                            label: t(`choice.${key}`),
                            desc: t(`choice.${key}.desc`),
                          })).map(({ key, label, desc, icon: Icon }) => (
                            <button
                              key={key}
                              type="button"
                              className={
                                "issue-choice " +
                                key +
                                (form.issue_type === key ? " chosen" : "")
                              }
                              onClick={() => {
                                const newSeriousness =
                                  key === "electric_pole_fallen"
                                    ? "critical_hazard"
                                    : form.seriousness;
                                const newAnalysis = null;
                                setForm({
                                  ...form,
                                  issue_type: key,
                                  seriousness: newSeriousness,
                                  analysis: newAnalysis,
                                });
                              }}
                            >
                              <Icon size={24} />
                              <strong>{label}</strong>
                              <small>{desc}</small>
                              {form.issue_type === key && (
                                <Check className="choice-check" size={17} />
                              )}
                            </button>
                          ))}
                        </div>

                        <label className="field-label">
                          {t("sev.label")} <span>*</span>
                        </label>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                            gap: "8px",
                            marginBottom: "16px",
                          }}
                        >
                          {["critical_hazard", "standard", "minor"].map((id) => ({
                            id,
                            label: t(`sev.${id}`),
                            desc: t(`sev.${id}.desc`),
                          })).map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              style={{
                                padding: "10px 12px",
                                textAlign: "left",
                                borderRadius: "8px",
                                border:
                                  form.seriousness === s.id
                                    ? "2px solid #2563eb"
                                    : "1px solid #cbd5e1",
                                background:
                                  form.seriousness === s.id ? "#eff6ff" : "#fff",
                                cursor: "pointer",
                              }}
                              onClick={() =>
                                setForm({
                                  ...form,
                                  seriousness: s.id as any,
                                })
                              }
                            >
                              <strong
                                style={{
                                  display: "block",
                                  fontSize: "13px",
                                  marginBottom: "2px",
                                }}
                              >
                                {s.label}
                              </strong>
                              <small
                                style={{
                                  display: "block",
                                  fontSize: "11px",
                                  color: "#64748b",
                                }}
                              >
                                {s.desc}
                              </small>
                            </button>
                          ))}
                        </div>

                        <label className="field-label" htmlFor="description">
                          {t("desc.label")} *
                        </label>
                        <textarea
                          id="description"
                          maxLength={500}
                          rows={6}
                          placeholder={t("desc.ph")}
                          value={form.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            const lower = val.toLowerCase();
                            let detectedIssue = form.issue_type;
                            let detectedSeriousness = form.seriousness;

                            if (
                              lower.includes("electric pole") ||
                              lower.includes("live wire") ||
                              lower.includes("sparking") ||
                              val.includes("ವಿದ್ಯುತ್ ಕಂಬ") ||
                              val.includes("ವಿದ್ಯುತ್ ತಂತಿ")
                            ) {
                              detectedIssue = "electric_pole_fallen";
                              detectedSeriousness = "critical_hazard";
                            } else if (
                              lower.includes("small") ||
                              lower.includes("minor") ||
                              lower.includes("shallow") ||
                              val.includes("ಸಣ್ಣ")
                            ) {
                              detectedSeriousness = "minor";
                            }

                            setForm({
                              ...form,
                              description: val,
                              issue_type: detectedIssue,
                              seriousness: detectedSeriousness,
                            });
                          }}
                        />
                        <div className="field-foot">
                          <span>{t("desc.hint")}</span>
                          <span>{form.description.trim().length}/500</span>
                        </div>
                      </>
                    ) : step === 2 ? (
                      <>
                        <div className="section-number">{t("steps.of", { n: 2 })}</div>
                        <h2>{t("s2.title")}</h2>
                        <p className="muted">{t("s2.sub")}</p>
                        {renderWalkthrough("photo")}

                        <input
                          ref={fileInput}
                          hidden
                          type="file"
                          accept="image/jpeg,image/png"
                          onChange={(e) => {
                            const file = e.currentTarget.files?.[0];
                            e.currentTarget.value = "";
                            if (file) chooseFile(file);
                          }}
                        />
                        <input
                          ref={cameraInput}
                          hidden
                          type="file"
                          accept="image/jpeg,image/png"
                          capture="environment"
                          onChange={(e) => {
                            const file = e.currentTarget.files?.[0];
                            e.currentTarget.value = "";
                            if (file) chooseFile(file);
                          }}
                        />

                        {preview ? (
                          <div className="photo-preview">
                            <img src={preview} alt={t("photo.alt")} />
                            <div className="button-row">
                              <button
                                type="button"
                                className="secondary"
                                onClick={openCameraPicker}
                              >
                                <Camera size={15} aria-hidden="true" /> {t("phone.takePhoto")}
                              </button>
                              <button
                                type="button"
                                className="secondary"
                                onClick={openPhotoPicker}
                              >
                                {t("photo.replace")}
                              </button>
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => resetPhoto("")}
                              >
                                {t("photo.remove")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="upload-zone"
                              onClick={openPhotoPicker}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                if (e.dataTransfer.files?.[0]) {
                                  chooseFile(e.dataTransfer.files[0]);
                                }
                              }}
                            >
                              <Upload size={28} />
                              <strong>{t("photo.upload")}</strong>
                              <span>{t("photo.types")}</span>
                            </button>
                            <div className="photo-capture-actions">
                              <button
                                type="button"
                                className="secondary"
                                onClick={openCameraPicker}
                              >
                                <Camera size={15} aria-hidden="true" /> {t("phone.takePhoto")}
                              </button>
                            </div>
                          </>
                        )}

                        {photoResult && "error" in photoResult ? (
                          <p className="error-box" role="alert">
                            {photoError instanceof RequestError && photoError.code === "ai_generated_photo"
                              ? t("photo.aiBlocked")
                              : photoError instanceof Error
                                ? photoError.message
                                : t("err.photoCheck")}
                          </p>
                        ) : form.file ? (
                          <p role="status" className="muted">
                            {t(readyPhoto ? "photo.checked" : "photo.checking")}
                          </p>
                        ) : null}

                        {renderWalkthrough("location")}
                        <div className="location-heading">
                          <label className="field-label">{t("loc.label")} *</label>
                          <span className="muted">{t("loc.hint")}</span>
                        </div>

                        <div className="picker-map">
                          <ComplaintMap
                            point={
                              form.latitude === null || form.longitude === null
                                ? null
                                : [form.latitude, form.longitude]
                            }
                            onPoint={(p) =>
                              setForm((f) => ({
                                ...f,
                                latitude: p[0],
                                longitude: p[1],
                                confirmed: true,
                              }))
                            }
                          />
                        </div>

                        <div className="coordinates">
                          <label>
                            {t("loc.lat")}
                            <input
                              type="number"
                              step="any"
                              value={form.latitude ?? ""}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  latitude: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                          <label>
                            {t("loc.lng")}
                            <input
                              type="number"
                              step="any"
                              value={form.longitude ?? ""}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  longitude: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                        </div>

                        <label className="field-label" htmlFor="landmark">
                          {t("landmark.label")} <small>{t("landmark.optional")}</small>
                        </label>
                        <input
                          id="landmark"
                          maxLength={150}
                          value={form.landmark}
                          onChange={(e) =>
                            setForm({ ...form, landmark: e.target.value, landmarkEdited: true })
                          }
                          placeholder={landmarkLookup === "looking" && !form.landmark ? t("landmark.looking") : t("landmark.ph")}
                          aria-describedby="landmark-hint"
                        />
                        <div id="landmark-hint" className="landmark-hint" aria-live="polite">
                          {landmarkLookup === "looking" ? (
                            <span>
                              <LoaderCircle size={13} className="spin" /> {t("landmark.looking")}
                            </span>
                          ) : form.landmarkEdited ? (
                            suggestedLandmark &&
                            suggestedLandmark !== form.landmark && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() =>
                                  setForm((f) => ({ ...f, landmark: suggestedLandmark, landmarkEdited: false }))
                                }
                              >
                                <MapPin size={13} /> {t("landmark.useSuggestion", { name: suggestedLandmark })}
                              </button>
                            )
                          ) : landmarkLookup === "found" ? (
                            <span>
                              <MapPin size={13} /> {t("landmark.auto")}
                            </span>
                          ) : landmarkLookup === "failed" ? (
                            <span>{t("landmark.failed")}</span>
                          ) : null}
                        </div>

                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={form.confirmed}
                            onChange={(e) =>
                              setForm({ ...form, confirmed: e.target.checked })
                            }
                          />
                          {t("loc.confirm")}
                        </label>
                      </>
                    ) : (
                      <>
                        <div className="section-number">{t("steps.of", { n: 3 })}</div>
                        <h2>{t("s3.title")}</h2>
                        <p className="muted">{t("s3.sub")}</p>

                        <div style={{ display: "flex", gap: "8px", alignItems: "center", marginBottom: "12px" }}>
                          <span className={"badge " + form.issue_type}>
                            {issueName(form.issue_type)}
                          </span>
                          {form.seriousness === "critical_hazard" ? (
                            <span
                              style={{
                                background: "#fee2e2",
                                color: "#991b1b",
                                fontWeight: 700,
                                fontSize: "11px",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                border: "1px solid #fca5a5",
                              }}
                            >
                              {t("sev.critical_hazard")}
                            </span>
                          ) : form.seriousness === "minor" ? (
                            <span
                              style={{
                                background: "#fef3c7",
                                color: "#92400e",
                                fontWeight: 700,
                                fontSize: "11px",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                border: "1px solid #fde68a",
                              }}
                            >
                              {t("sev.minor")}
                            </span>
                          ) : (
                            <span
                              style={{
                                background: "#eff6ff",
                                color: "#1e40af",
                                fontWeight: 700,
                                fontSize: "11px",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                border: "1px solid #bfdbfe",
                              }}
                            >
                              {t("sev.standard")}
                            </span>
                          )}
                          {form.analysis?.is_suspicious && (
                            <span
                              style={{
                                background: "#fffbeb",
                                color: "#b45309",
                                fontWeight: 700,
                                fontSize: "11px",
                                padding: "3px 8px",
                                borderRadius: "4px",
                                border: "1px solid #fde68a",
                              }}
                            >
                              {t("s3.suspicious")}
                            </span>
                          )}
                        </div>

                        <p className="review-description">{form.description}</p>

                        {preview && (
                          <div className="analysis-image">
                            <img src={preview} alt={t("s3.imgAlt")} />
                          </div>
                        )}

                        <p className="location-line">
                          <MapPin size={16} />
                          {form.latitude?.toFixed(6)}, {form.longitude?.toFixed(6)}
                          {form.landmark && " · " + form.landmark}
                        </p>

                        <div className="privacy-note">
                          <Info size={18} />
                          <span>{t("s3.note")}</span>
                        </div>
                      </>
                    )}

                    {formError && (
                      <p className="error-box" role="alert">
                        {formError}
                      </p>
                    )}

                    <div className="form-footer">
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          step === 1 ? changePage("Overview") : setStep(step - 1)
                        }
                      >
                        <ChevronLeft size={16} />
                        {step === 1 ? t("form.backOverview") : t("form.back")}
                      </button>

                      {step < 3 ? (
                        <button
                          type="button"
                          className="primary"
                          disabled={saving || (step === 2 && Boolean(form.file) && !readyPhoto)}
                          onClick={nextStep}
                        >
                          {t("form.continue")} <ArrowRight size={17} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="primary"
                          disabled={saving || !readyPhoto}
                          onClick={submitComplaint}
                        >
                          {saving ? (
                            <LoaderCircle size={17} className="spin" />
                          ) : (
                            <Plus size={17} />
                          )}{" "}
                          {saving ? t("form.submitting") : t("form.submit")}
                        </button>
                      )}
                    </div>
                  </section>

                  <aside className="report-help">
                    <div className="help-icon">
                      <ShieldCheck size={27} />
                    </div>
                    <h3>{t("help.title")}</h3>
                    <p>{t("help.body")}</p>
                    <div>
                      <Check size={16} />
                      {t("help.1")}
                    </div>
                    <div>
                      <Check size={16} />
                      {t("help.2")}
                    </div>
                    <div>
                      <Check size={16} />
                      {t("help.3")}
                    </div>
                    <hr />
                    <small>{t("help.foot")}</small>
                  </aside>
                </div>
              )}
            </>
          ) : (
            <>
              {/* PAGE HEADING */}
              <div className="page-heading">
                <div className="heading-row">
                  <h1>{t(`page.${page}.h`)}</h1>
                  <span className="region">
                    <MapPin size={15} /> {t("page.region")}
                  </span>
                </div>
                <p>{t(`page.${page}.p`)}</p>
              </div>

              {/* STAT METRIC CARDS */}
              {page === "Overview" && (
                <div className="ledger">
                  {statCards.map(([title, k, sub, filter], i) => {
                    const Icon = statIcons[i];
                    const active =
                      (issue === filter && filter && filter !== "resolved") ||
                      (filter === "resolved" && status === "resolved");
                    const value = metrics ? metrics[k] ?? total ?? 0 : total;
                    return (
                      <button
                        key={k}
                        className={"ledger-cell " + k + (active ? " active" : "")}
                        aria-pressed={!!active}
                        style={{ "--i": i } as React.CSSProperties}
                        onClick={() => {
                          // Clicking the active filter again clears it, like the stage buttons.
                          const next = active ? "" : filter;
                          setIssue(next === "resolved" ? "" : next);
                          setStatus(next === "resolved" ? "resolved" : "");
                        }}
                      >
                        <span className="ledger-label">
                          <Icon size={16} />
                          {title}
                        </span>
                        <strong className="ledger-value">
                          {value === null ? "…" : <CountUp value={value} />}
                        </strong>
                        <small>{metrics ? sub : t("stat.active")}</small>
                        <span className="lane-dash" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* MAIN WORKSPACE SECTION */}
              <section className="card workspace">
                <div className={"road-progress" + (busy ? " on" : "")} aria-hidden="true" />
                <div className="workspace-header">
                  <div>
                    <div className="panel-title">
                      <span className="section-icon">
                        <MapIcon size={19} />
                      </span>
                      <h2>{page === "My Reports" ? t("ws.mine") : t("ws.neighbourhood")}</h2>
                      {user && (
                        <span className="outline-badge">
                          {total === null
                            ? t("ws.loading")
                            : t(total === 1 ? "ws.count.one" : "ws.count.many", { n: total })}
                        </span>
                      )}
                    </div>
                    <p>
                      {!user || total === null
                        ? t("ws.blurb")
                        : t("ws.showing", { shown: rows.length, total })}
                    </p>
                  </div>
                  <button
                    className="text-button refresh"
                    onClick={reload}
                    disabled={busy}
                  >
                    <RefreshCw size={15} className={busy ? "spin" : ""} />
                    {t("ws.refresh")}
                  </button>
                </div>

                {/* FILTER BAR */}
                {renderWalkthrough("nearby")}
                <div className="filter-bar">
                  {user?.role === "citizen" && (
                    <div className="complaint-location-filters">
                      <select aria-label={t("filter.areaAria")} value={complaintArea} onChange={(e) => {
                        clearNearby();
                        setComplaintArea(e.target.value);
                        setOffset(0);
                      }}>
                        <option value="">{t("filter.allAreas")}</option>
                        {complaintAreas.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                      </select>
                      <button type="button" className="secondary" disabled={locating} aria-pressed={!!nearby}
                        onClick={nearby ? () => { clearNearby(); setOffset(0); } : findNearby}>
                        {t(locating ? "filter.locating" : nearby ? "filter.clearNearby" : "filter.nearby")}
                      </button>
                      {nearby && (
                        <select aria-label={t("filter.radius")} value={radiusKm} onChange={(e) => {
                          setRadiusKm(e.target.value);
                          setOffset(0);
                        }}>
                          {[1, 2, 5, 10, 15, 25].map((km) => <option key={km} value={km}>{t("filter.km", { km })}</option>)}
                        </select>
                      )}
                      {locationError && <span role="status">{locationError}</span>}
                    </div>
                  )}
                  <div className="search-box">
                    <Search size={17} />
                    <input
                      aria-label={t("filter.searchAria")}
                      placeholder={t("filter.searchPh")}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        className="icon-button"
                        onClick={() => setSearch("")}
                        aria-label={t("filter.clearSearch")}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <select
                    aria-label={t("filter.issueAria")}
                    value={issue}
                    onChange={(e) => setIssue(e.target.value)}
                  >
                    <option value="">{t("filter.allIssues")}</option>
                    {Object.keys(issueLabels).map((k) => (
                      <option value={k} key={k}>
                        {issueName(k)}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={t("filter.statusAria")}
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">{t("filter.allStatuses")}</option>
                    {Object.keys(statusLabels).map((k) => (
                      <option value={k} key={k}>
                        {statusName(k)}
                      </option>
                    ))}
                  </select>

                  <input
                    className="date-filter"
                    type="date"
                    title={t("filter.from")}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />

                  <input
                    className="date-filter"
                    type="date"
                    title={t("filter.through")}
                    value={until}
                    min={date}
                    onChange={(e) => setUntil(e.target.value)}
                  />

                  {filterActive && (
                    <button className="text-button" onClick={clearFilters}>
                      {t("filter.clear")}
                    </button>
                  )}
                </div>

                {/* MOBILE VIEW SWITCH */}
                <div className="mobile-switch">
                  <button
                    className={view === "map" ? "active" : ""}
                    onClick={() => setView("map")}
                  >
                    <MapIcon size={16} />
                    {t("view.map")}
                  </button>
                  <button
                    className={view === "list" ? "active" : ""}
                    onClick={() => setView("list")}
                  >
                    <FileText size={16} />
                    {t("view.list")}
                  </button>
                </div>

                {error && (
                  <div className="error-box" role="alert">
                    {error}
                    <button className="text-button" onClick={reload}>
                      {t("common.retry")}
                    </button>
                  </div>
                )}

                {/* MAP & COMPLAINT LIST SPLIT VIEW */}
                {renderWalkthrough("map")}
                <div className={"map-list view-" + view}>
                  <div className="main-map">
                    <ComplaintMap
                      rows={rows}
                      selected={selected}
                      onSelect={setSelected}
                      onDetails={openDetails}
                      heatmap={user ? { viewerId: user.id, filters: filterQuery, refresh } : undefined}
                    />
                    <div className="map-caption">
                      <span>
                        <span className="dot live" />
                        {t("map.caption")}
                      </span>
                      <small>{t("map.privacy")}</small>
                    </div>
                  </div>

                  <div className="complaint-list" id="complaints">
                    <div className="list-heading">
                      <h3>{page === "My Reports" ? t("list.mine") : t("list.recent")}</h3>
                      <select
                        aria-label={t("list.sortAria")}
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                      >
                        <option value="priority">{t("list.sortPriority")}</option>
                        <option value="newest">{t("list.sortNewest")}</option>
                        <option value="oldest">{t("list.sortOldest")}</option>
                      </select>
                    </div>

                    {!user ? (
                      <div className="list-empty">
                        <span className="empty-art">
                          <ShieldCheck size={30} />
                        </span>
                        <p>{t("list.signInPrompt")}</p>
                        <button className="primary" onClick={() => setAuthModal(true)}>
                          {t("session.signIn")}
                        </button>
                      </div>
                    ) : busy ? (
                      <div className="skeletons">
                        {[1, 2, 3].map((x) => (
                          <div className="skeleton" key={x} />
                        ))}
                      </div>
                    ) : rows.length ? (
                      rows.map((r, i) => {
                        const score: number | null | undefined = r.priority_score;
                        const band =
                          score == null
                            ? ""
                            : r.priority_band === "critical"
                            ? "critical"
                            : r.priority_band === "high"
                            ? "elevated"
                            : "routine";
                        return (
                          <button
                            key={r.id}
                            className={"complaint-row " + band + (selected?.id === r.id ? " selected" : "")}
                            style={{ "--i": Math.min(i, 12) } as React.CSSProperties}
                            onClick={() => {
                              setSelected(r);
                              openDetails(r);
                            }}
                          >
                            <div className="complaint-row-top">
                              <span className={"badge " + r.issue_type}>
                                {issueName(r.issue_type)}
                              </span>
                              <small title={new Date(r.created_at).toLocaleString(locale)}>
                                {relativeDay(r.created_at, locale)}
                              </small>
                            </div>
                            <h4>
                              {cardTitle(r.description, r.issue_type, issueName(r.issue_type), r.area_name, (area, category) =>
                                t("card.titleFallback", { area, category }),
                              )}
                            </h4>
                            <span className="reference" title={r.public_reference}>
                              {shortReference(r.public_reference) || t("common.reportNo", { id: r.id.slice(0, 8) })}
                            </span>

                            {(score != null || r.duplicate_count > 0 || r.is_suspicious || r.assigned_worker_name || r.review_avg != null) && (
                              <div className="row-flags">
                                {score != null && (
                                  <span
                                    className={"priority-text " + band}
                                    title={r.priority_reason || t("list.scoreTitle", { score: score.toFixed(1) })}
                                  >
                                    {t("card.priority", { n: score.toFixed(0) })}
                                  </span>
                                )}
                                {r.assigned_worker_name && (
                                  <span className="assigned-chip">
                                    <HardHat size={12} /> {t("admin.assignedWorkerChip", { name: r.assigned_worker_name })}
                                  </span>
                                )}
                                {r.review_avg != null && (
                                  <span className="assigned-chip" style={{ background: "#fff8e6", color: "#9a5200" }}>
                                    <Star size={11} fill="currentColor" /> {Number(r.review_avg).toFixed(1)}
                                  </span>
                                )}
                                {r.duplicate_count > 0 && (
                                  <span className="flag duplicate">
                                    {t(r.duplicate_count === 1 ? "list.dup.one" : "list.dup.many", { n: r.duplicate_count })}
                                  </span>
                                )}
                                {r.is_suspicious && (
                                  <span className="flag suspicious">
                                    <AlertTriangle size={12} /> {t("list.suspicious")}
                                  </span>
                                )}
                              </div>
                            )}

                            {isAdmin && r.duplicate_count > 0 && (
                              <div className="row-admin" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="danger-ghost"
                                  onClick={() => triggerDeduplicateForReport(r)}
                                >
                                  <Trash2 size={13} />
                                  {t(r.duplicate_count === 1 ? "list.deleteDup.one" : "list.deleteDup.many", {
                                    n: r.duplicate_count,
                                  })}
                                </button>
                              </div>
                            )}

                            <div className="complaint-row-bottom">
                              <span
                                className={"status " + (r.status || "open")}
                                title={r.status_hint ? t(`hint.${r.status_hint}`) : undefined}
                              >
                                <i />
                                {statusName(r.status || "open")}
                              </span>
                              {!!r.upvote_count && <small>{t("vote.count", { count: r.upvote_count })}</small>}
                            </div>
                          </button>
                        );
                      })
                    ) : (
                      <div className="list-empty">
                        <span className="empty-art">
                          <MapPin size={31} />
                          <span className="empty-check">
                            <Check size={12} />
                          </span>
                        </span>
                        <p>
                          {filterActive
                            ? t("list.noMatch")
                            : page === "My Reports"
                            ? t("list.noneMine")
                            : t("list.none")}
                        </p>
                        {filterActive && (
                          <button className="secondary" onClick={clearFilters}>
                            {t("filter.clear")}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* BOTTOM STATUS METRICS GRID */}
              {page === "Overview" && (
                <div className="bottom-grid">
                  <section className="card status-card">
                    <div className="panel-title">
                      <Clock size={18} />
                      <h3>{t("stages.title")}</h3>
                    </div>
                    <p>{t("stages.sub")}</p>
                    {(() => {
                      const sum = stages.reduce((n, k) => n + (metrics?.[k] ?? 0), 0);
                      return (
                        <>
                          <div className="lane-bar" aria-hidden="true">
                            {stages.map((k, i) => (
                              <span
                                key={k}
                                className={k}
                                style={{
                                  flexGrow: sum ? metrics?.[k] ?? 0 : 1,
                                  "--i": i,
                                } as React.CSSProperties}
                              />
                            ))}
                          </div>
                          <div className="status-items">
                            {stages.map((k) => (
                              <button
                                key={k}
                                className={status === k ? "active" : ""}
                                aria-pressed={status === k}
                                onClick={() => setStatus(status === k ? "" : k)}
                              >
                                <span className={"status " + k}>
                                  <i />
                                  {statusName(k)}
                                </span>
                                <strong>{metrics ? <CountUp value={metrics[k] ?? 0} /> : "—"}</strong>
                              </button>
                            ))}
                          </div>
                        </>
                      );
                    })()}
                  </section>

                  <section className="community-card">
                    <span className="community-icon">
                      <Construction size={28} />
                    </span>
                    <div>
                      <h3>{isAdmin ? t("community.adminTitle") : t("community.title")}</h3>
                      <p>{isAdmin ? t("community.adminBody") : t("community.body")}</p>
                      <button className="text-button" onClick={report}>
                        {isAdmin ? t("community.adminCta") : t("community.cta")}{" "}
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  </section>
                </div>
              )}

              {/* FOOTER */}
              <footer>
                <span>
                  <span className="footer-brand">NagarSaathi</span> {t("footer.built")}
                </span>
                <span>{t("footer.pilot")}</span>
              </footer>
            </>
          )}
        </main>
      </div>

      {/* TOAST ALERT */}
      {toast && (
        <div className="toast" role="status" key={toast}>
          <Check size={17} />
          {toast}
        </div>
      )}

      {/* COMPLAINT DETAILS DRAWER */}
      {detail && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && closeDetails()}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
            className="details-drawer"
          >
            <button
              ref={closeRef}
              className="close icon-button"
              onClick={closeDetails}
              aria-label={t("drawer.close")}
            >
              <X />
            </button>

            <div className="drawer-kicker">{t("drawer.kicker")}</div>
            <h2 id="dialog-title">
              {detail.public_reference || t("common.reportNo", { id: detail.id.slice(0, 8) })}
            </h2>

            {/* Suspicious Mismatch Warning Alert */}
            {detail.is_suspicious && (
              <div className="drawer-alert" role="note">
                <AlertTriangle size={20} />
                <div>
                  <strong>{t("drawer.suspicious")}</strong>
                  <span>{detail.suspicious_reason || t("drawer.suspiciousDefault")}</span>
                </div>
              </div>
            )}

            <div className="button-row">
              <span className={"badge " + detail.issue_type}>
                {issueName(detail.issue_type)}
              </span>
              <span className={"status " + (detail.status || "open")}>
                <i />
                {statusName(detail.status || "open")}
              </span>
              {detail.reporter_reputation != null && (
                <span className={`reputation-chip ${detail.reporter_reputation_tier || "good"}`}>
                  {t("reputation.reporterTrust", {
                    points: detail.reporter_reputation,
                    tier: t(`reputation.tier.${detail.reporter_reputation_tier || "good"}` as any),
                  })}
                </span>
              )}
            </div>

            <p className="review-description">{detail.description}</p>
            {(detail.can_upvote || (detail.upvote_count ?? 0) > 0) && (
              <div className="button-row">
                {detail.can_upvote && (
                  <button type="button" className="secondary" disabled={voting} aria-pressed={!!detail.upvoted}
                    onClick={() => void voteForComplaint(detail.id, !detail.upvoted)}>
                    {t(detail.upvoted ? "vote.remove" : "vote.add")}
                  </button>
                )}
                <span aria-live="polite">{t("vote.count", { count: detail.upvote_count ?? 0 })}</span>
              </div>
            )}

            {isNigam && detail.media?.length ? (
              detail.media.map((media: components["schemas"]["MediaSummary"]) => (
                <div key={media.id}>
                  <AuthImage
                    className="detail-photo"
                    src={reportPhotoUrl(media.content_url)}
                    alt={t("drawer.evidence")}
                  />
                  <PhotoOriginNote origin={media.photo_origin} />
                </div>
              ))
            ) : detail.photo_url && (
              <AuthImage
                className="detail-photo"
                src={reportPhotoUrl(detail.photo_url)}
                alt={t("drawer.evidence")}
              />
            )}

            {detail.latitude && detail.longitude && (
              <p className="location-line">
                <MapPin size={17} />
                {Number(detail.latitude).toFixed(6)}, {Number(detail.longitude).toFixed(6)}
              </p>
            )}

            <dl>
              <dt>{t("drawer.submitted")}</dt>
              <dd>{new Date(detail.created_at).toLocaleString(locale)}</dd>
            </dl>

            <ReportHistory reportId={detail.id} />

            {/* PRIORITY BREAKDOWN */}
            {(() => {
              const pb: PriorityBreakdown | null | undefined = detail.priority_breakdown;
              const score: number | null | undefined = pb?.score ?? detail.priority_score;
              const rawBand = pb?.band ?? detail.priority_band;
              const band =
                rawBand === "critical" ? "critical" : rawBand === "high" ? "elevated" : "routine";
              const factorLabels: Record<string, string> = {
                S: "Severity",
                A: "Age vs. target",
                R: t("reputation.supportFactor"),
                L: "Location exposure",
                U: "Urgency",
                reporter_reputation: t("reputation.priorityFactor"),
              };
              return (
                <section className="drawer-panel">
                  <div className="drawer-panel-head">
                    <h3>{t("drawer.priority")}</h3>
                    {score != null ? (
                      <span className={"score-chip " + band}>{score.toFixed(1)} / 100</span>
                    ) : (
                      <span className="score-chip routine">Pending</span>
                    )}
                  </div>
                  {pb ? (
                    <ul className="reason-list">
                      {Object.entries(pb.contributions).map(([key, pts]) => (
                        <li key={key}>
                          {factorLabels[key] || key}:{" "}
                          {pts.toFixed(1)} pts (factor {(pb.factors[key] ?? 0).toFixed(2)})
                        </li>
                      ))}
                      {pb.zone_traffic_weight && pb.zone_traffic_weight > 1.0 && (
                        <li>Traffic-heavy zone multiplier: {pb.zone_traffic_weight.toFixed(2)}x</li>
                      )}
                      {pb.reputation_multiplier != null && pb.reputation_multiplier < 1.0 && (
                        <li>
                          {t("reputation.priorityFactor")}: {pb.reputation_multiplier.toFixed(2)}x
                        </li>
                      )}
                      {pb.eligible_reporters != null && (
                        <li>
                          {pb.eligible_reporters} independent reporter{pb.eligible_reporters === 1 ? "" : "s"}
                          {pb.report_count ? ` (${pb.report_count} linked report${pb.report_count === 1 ? "" : "s"})` : ""}
                        </li>
                      )}
                      {pb.citizen_upvotes != null && (
                        <li>{t("vote.priorityCount", { count: pb.citizen_upvotes })}</li>
                      )}
                      {pb.total_supporters != null && (
                        <li>{t("reputation.supportersCount", { count: pb.total_supporters })}</li>
                      )}
                      {pb.reporter_reputation != null && (
                        <li>
                          {t("reputation.priorityFactor")}: {Math.round(pb.reporter_reputation)} / 100
                        </li>
                      )}
                      {pb.flags.map((flag) => (
                        <li key={flag}>{flag.replaceAll("_", " ")}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
                      Priority score is computed once the report is validated and linked to an issue.
                    </p>
                  )}
                </section>
              );
            })()}

            {/* ADMIN ONLY CONTROLS */}
            {isAdmin && (
              <>
                {detail.work?.issue_id ? (
                  <FieldWork
                    work={detail.work}
                    onChanged={() => {
                      openDetails(detail);
                      reload();
                    }}
                  />
                ) : (
                  detail.status !== "rejected" && (
                    <section className="drawer-panel">
                      <div className="drawer-panel-head">
                        <h3>
                          <ShieldCheck size={17} /> {t("drawer.review")}
                        </h3>
                      </div>
                      <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
                        {t("admin.statusLockedNote")}
                      </p>
                      <div className="drawer-actions">
                        <button className="primary" disabled={reviewSaving} onClick={handleApproveComplaint}>
                          <CheckCheck size={15} /> {t("admin.approveAssign")}
                        </button>
                        <button className="danger-ghost" disabled={reviewSaving} onClick={handleRejectComplaint}>
                          <X size={15} /> {t("admin.rejectReport")}
                        </button>
                      </div>
                    </section>
                  )
                )}

                <section className="drawer-panel">
                  <div className="drawer-panel-head">
                    <h3>
                      <ShieldCheck size={17} /> {t("drawer.priorityField")}
                    </h3>
                  </div>
                  <div className="field-grid">
                    <label>
                      {t("drawer.priorityField")}
                      <select
                        value={reviewForm.priority}
                        onChange={(e) => setReviewForm({ ...reviewForm, priority: e.target.value })}
                      >
                        {["low", "normal", "high", "urgent"].map((p) => (
                          <option key={p} value={p}>
                            {t(`priority.${p}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="field-full">
                    {t("drawer.note")}
                    <input
                      type="text"
                      placeholder={t("drawer.notePh")}
                      value={reviewForm.priority_reason}
                      onChange={(e) => setReviewForm({ ...reviewForm, priority_reason: e.target.value })}
                    />
                  </label>
                  <div className="drawer-actions">
                    <button className="primary" disabled={reviewSaving} onClick={handleSaveReview}>
                      {reviewSaving ? t("drawer.saving") : t("drawer.save")}
                    </button>
                    <button className="danger-ghost" onClick={() => setDeleteModal(true)}>
                      <Trash2 size={15} /> {t("drawer.delete")}
                    </button>
                  </div>
                </section>

                {detail.duplicate_count > 0 && (
                  <section className="drawer-panel">
                    <div className="drawer-panel-head">
                      <h3>{t("drawer.duplicates")}</h3>
                    </div>
                    <p>
                      {t(detail.duplicate_count === 1 ? "drawer.dup.one" : "drawer.dup.many", {
                        n: detail.duplicate_count,
                      })}
                    </p>
                    <button type="button" className="danger-ghost" onClick={handleDeduplicateKeepOne}>
                      <Trash2 size={15} />{" "}
                      {t(detail.duplicate_count === 1 ? "list.deleteDup.one" : "list.deleteDup.many", {
                        n: detail.duplicate_count,
                      })}
                    </button>
                  </section>
                )}
              </>
            )}

            {/* WORKER AFTER-PHOTOS & CITIZEN REVIEWS (VISIBLE TO CITIZENS AND ADMIN) */}
            {(detail.work || detail.citizen_reviews) && (
              <RepairReviews
                reportId={detail.id}
                work={detail.work}
                citizenReviews={detail.citizen_reviews}
                isStaff={isAdmin || isNigam}
                onSubmitted={(updated: CitizenReviewsSummary) => {
                  setDetail((d: any) => (d ? { ...d, citizen_reviews: updated } : d));
                  reload();
                }}
              />
            )}

            <div className="detail-actions">
              <button
                className="primary"
                onClick={() => {
                  changePage("Complaint Map");
                  setSelected(detail);
                  closeDetails();
                }}
              >
                <MapIcon size={16} />
                {t("drawer.showMap")}
              </button>

              <button
                className="secondary"
                onClick={() =>
                  navigator.clipboard
                    .writeText(String(detail.public_reference || detail.id))
                    .then(() => notify(t("toast.copied")))
                    .catch(() => notify(t("toast.noClipboard")))
                }
              >
                <Copy size={16} />
                {t("drawer.copy")}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* SOFT DELETE REASON MODAL */}
      {deleteModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && setDeleteModal(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            className="details-drawer"
            style={{ maxWidth: "420px" }}
          >
            <button
              className="close icon-button"
              onClick={() => setDeleteModal(false)}
            >
              <X />
            </button>
            <div className="drawer-kicker">{t("del.kicker")}</div>
            <h2>{t("del.title")}</h2>
            <p style={{ color: "var(--muted)", fontSize: "13px", marginBottom: "14px" }}>
              {t("del.body")}
            </p>
            <label style={{ display: "block", marginBottom: "12px" }}>
              {t("del.reason")}
              <textarea
                rows={3}
                placeholder={t("del.reasonPh")}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                style={{ width: "100%", marginTop: "6px" }}
              />
            </label>
            <div className="button-row" style={{ justifyContent: "flex-end", gap: "8px" }}>
              <button className="secondary" onClick={() => setDeleteModal(false)}>
                {t("del.cancel")}
              </button>
              <button
                className="primary"
                style={{ background: "#dc2626", borderColor: "#dc2626" }}
                disabled={deleteBusy || deleteReason.trim().length < 3}
                onClick={handleSoftDelete}
              >
                {deleteBusy ? t("del.deleting") : t("del.confirm")}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* AUTHENTICATION MODAL */}
      {authModal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && setAuthModal(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
            className="details-drawer"
            style={{ maxWidth: "440px" }}
          >
            <button
              className="close icon-button"
              onClick={() => setAuthModal(false)}
              aria-label={t("drawer.close")}
            >
              <X />
            </button>

            <div className="drawer-kicker">{t("auth.kicker")}</div>
            <h2 id="auth-title">{t("auth.title")}</h2>
            <p style={{ fontSize: "13px", color: "var(--muted)", marginBottom: "16px" }}>
              {t("auth.body")}
              {authOptions.demo_enabled ? t("auth.demoAvailable") : ""}
            </p>

            <div style={{ display: "flex", borderBottom: "1px solid #e2e8f0", marginBottom: "20px" }}>
              <button
                type="button"
                className="text-button"
                style={{
                  flex: 1,
                  padding: "10px 6px",
                  borderBottom: authTab === "phone" ? "2px solid #087e72" : "none",
                  fontWeight: authTab === "phone" ? 700 : 500,
                  color: authTab === "phone" ? "#087e72" : "#64748b",
                }}
                onClick={() => {
                  setAuthError("");
                  setAuthTab("phone");
                }}
              >
                {t("phone.tab")}
              </button>
              <button
                type="button"
                className="text-button"
                style={{
                  flex: 1,
                  padding: "10px 6px",
                  borderBottom: authTab === "login" ? "2px solid #087e72" : "none",
                  fontWeight: authTab === "login" ? 700 : 500,
                  color: authTab === "login" ? "#087e72" : "#64748b",
                }}
                onClick={() => {
                  setAuthError("");
                  setAuthTab("login");
                }}
              >
                {t("auth.googleTab")}
              </button>
              {authOptions.demo_enabled && <button
                type="button"
                className="text-button"
                style={{
                  flex: 1,
                  padding: "10px 6px",
                  borderBottom: authTab === "demo" ? "2px solid #087e72" : "none",
                  fontWeight: authTab === "demo" ? 700 : 500,
                  color: authTab === "demo" ? "#087e72" : "#64748b",
                }}
                onClick={() => {
                  setAuthError("");
                  setAuthTab("demo");
                }}
              >
                {t("auth.demoTab")}
              </button>}
            </div>

            {authError && (
              <div className="error-box" style={{ margin: "0 0 16px 0" }}>
                {authError}
              </div>
            )}

            {authTab === "phone" ? (
              <PhoneOtpFlow
                mode="login"
                supabaseUrl={authOptions.supabase_url}
                supabasePublishableKey={authOptions.supabase_publishable_key}
                onLoginSuccess={(res) => {
                  setUser(res.user);
                  setAuthModal(false);
                  notify(t("toast.signedInAs", { name: res.user.name }));
                  reload();
                }}
              />
            ) : authTab === "demo" && authOptions.demo_enabled ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <p style={{ fontSize: "12px", color: "var(--muted)", margin: 0 }}>
                  {t("auth.demoIntro")}
                </p>

                <button
                  type="button"
                  className="primary"
                  style={{
                    background: "#b45309",
                    borderColor: "#b45309",
                    justifyContent: "center",
                    padding: "12px",
                  }}
                  disabled={authLoading}
                  onClick={() => handleDemoLogin("admin")}
                >
                  <ShieldCheck size={18} />
                  <span>{t("auth.demoAdmin")}</span>
                </button>

                <button
                  type="button"
                  className="secondary"
                  style={{
                    justifyContent: "center",
                    padding: "12px",
                    fontWeight: 600,
                  }}
                  disabled={authLoading}
                  onClick={() => handleDemoLogin("citizen")}
                >
                  <span>{t("auth.demoCitizen")}</span>
                </button>

                <div style={{ borderTop: "1px solid var(--rule-soft)", paddingTop: "10px", marginTop: "4px" }}>
                  <p className="field-label" style={{ marginBottom: "8px" }}>
                    <HardHat size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                    {t("auth.demoWorkers")}
                  </p>
                  <div className="worker-demo-grid">
                    {(authOptions.demo_workers && authOptions.demo_workers.length > 0
                      ? authOptions.demo_workers
                      : FALLBACK_DEMO_WORKERS
                    ).map((w) => (
                      <button
                        key={w.key}
                        type="button"
                        className="secondary"
                        style={{
                          justifyContent: "flex-start",
                          textAlign: "left",
                          padding: "8px 10px",
                          display: "grid",
                          gap: 2,
                        }}
                        disabled={authLoading}
                        onClick={() => handleDemoLogin(w.account_type)}
                      >
                        <strong style={{ fontSize: "12px" }}>{w.name}</strong>
                        <span className="muted" style={{ fontSize: "11px" }}>
                          {w.team}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ fontSize: "12px", color: "var(--muted)", marginBottom: "14px" }}>
                  {t("auth.googleIntro")}
                </p>

                {/* Google Identity Services official button container */}
                <div
                  id="gsi-button-slot"
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    minHeight: "44px",
                    marginBottom: "16px",
                  }}
                />

                {!authOptions.google_client_id && (
                  <div className="error-box" style={{ margin: 0 }}>
                    {t("auth.googleMissing")}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* CITIZEN REPUTATION MODAL */}
      {reputationModal && user && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && setReputationModal(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="reputation-title"
            className="details-drawer"
            style={{ maxWidth: "520px" }}
          >
            <button
              className="close icon-button"
              onClick={() => setReputationModal(false)}
              aria-label={t("drawer.close")}
            >
              <X />
            </button>

            <div className="drawer-kicker">{t("reputation.title")}</div>
            <h2 id="reputation-title">{t("reputation.history")}</h2>
            <p className="muted" style={{ marginTop: 4, fontSize: "13px" }}>
              {t("reputation.explainer")}
            </p>

            {reputationLoading ? (
              <p className="muted">{t("reputation.loading")}</p>
            ) : reputationError ? (
              <div className="error-box">{reputationError}</div>
            ) : reputationData ? (
              <>
                <div className="reputation-summary">
                  <div>
                    <strong style={{ fontSize: "1.1rem" }}>
                      {t("reputation.points", { points: reputationData.reputation_points })}
                    </strong>
                    <div className="muted" style={{ fontSize: "13px" }}>
                      {t("reputation.priorityEffect", {
                        mult: reputationData.priority_multiplier.toFixed(2),
                      })}
                    </div>
                  </div>
                  <span className={`reputation-chip ${reputationData.reputation_tier}`}>
                    {t(`reputation.tier.${reputationData.reputation_tier}` as any)}
                  </span>
                </div>

                {reputationData.events.length === 0 ? (
                  <p className="muted">{t("reputation.empty")}</p>
                ) : (
                  <ul className="reputation-list">
                    {reputationData.events.map((ev) => (
                      <li key={ev.id} className="reputation-row">
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {t(`reputation.reason.${ev.reason_code}` as any)}
                          </div>
                          <div className="muted" style={{ fontSize: "12px" }}>
                            {ev.report_reference ? `${ev.report_reference} · ` : ""}
                            {new Date(ev.created_at).toLocaleString(locale)} ·{" "}
                            {t("reputation.points", { points: ev.balance_after })}
                          </div>
                        </div>
                        <span className={`reputation-delta ${ev.delta > 0 ? "pos" : "neg"}`}>
                          {ev.delta > 0 ? `+${ev.delta}` : ev.delta}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </section>
        </div>
      )}

      {/* LINK PHONE MODAL (for signed-in Google citizens) */}
      {linkPhoneModal && user && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => e.target === e.currentTarget && setLinkPhoneModal(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="link-phone-title"
            className="details-drawer"
            style={{ maxWidth: "440px" }}
          >
            <button
              className="close icon-button"
              onClick={() => setLinkPhoneModal(false)}
              aria-label={t("drawer.close")}
            >
              <X />
            </button>

            <div className="drawer-kicker">{t("auth.kicker")}</div>
            <h2 id="link-phone-title">{t("phone.linkTitle")}</h2>

            <PhoneOtpFlow
              mode="link"
              supabaseUrl={authOptions.supabase_url}
              supabasePublishableKey={authOptions.supabase_publishable_key}
              onLinkSuccess={(updatedUser) => {
                setUser(updatedUser);
                setLinkPhoneModal(false);
                notify(t("phone.linkedToast", { phone: updatedUser.phone || "" }));
              }}
            />
          </section>
        </div>
      )}
    </div>
  );
}
