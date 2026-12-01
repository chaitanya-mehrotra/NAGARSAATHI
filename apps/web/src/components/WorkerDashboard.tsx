import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCheck,
  ClipboardList,
  HardHat,
  ImagePlus,
  MapPin,
  Navigation,
  Play,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { newUuid, request } from "../services";
import {
  distanceMetres,
  FAR_FROM_ISSUE_METRES,
  MAX_PHOTO_BYTES,
  normalizePhotoFile,
  openDirections,
} from "../phoneMedia";
import { EvidencePhoto, type RepairRecord } from "./FieldWork";
import { PinMap } from "./PinMap";

interface WorkTask {
  id: string;
  public_reference: string;
  category: string;
  area_code: string;
  status: string;
  row_version: number;
  point: { longitude: number; latitude: number; confirmed: boolean };
  priority: { score: number; band: string } | null;
  area_name: string | null;
  headline: string | null;
  address: string | null;
  target_resolution_hours: number | null;
  due_at: string | null;
  last_action_at: string | null;
}

interface WorkerProfile {
  id: string;
  name: string;
  team: string | null;
  stats: {
    to_start: number;
    in_progress: number;
    awaiting_check: number;
    completed: number;
    completed_30d: number;
    sent_back: number;
    avg_turnaround_hours: number | null;
  };
}

interface ChecklistItem {
  code: string;
  label: string;
  required: boolean;
}

interface TaskDetail {
  issue: WorkTask;
  reports: {
    id: string;
    public_reference: string;
    description: string;
    claimed_category: string;
    address_text: string;
    received_at: string;
    latitude: number;
    longitude: number;
    photo_urls: string[];
  }[];
  checklist: ChecklistItem[];
  repairs: RepairRecord[];
}

const statusLabels = {
  assigned: "worker.stats.toStart",
  reopened: "work.status.reopened",
  in_progress: "worker.stats.inProgress",
  resolution_pending: "worker.stats.awaitingCheck",
  resolved: "worker.stats.completed",
} as const;

function TaskStatus({ status }: { status: string }) {
  const { t } = useI18n();
  const label = statusLabels[status as keyof typeof statusLabels];
  return <span className="worker-status" data-status={status}>{label ? t(label) : status}</span>;
}

/**
 * Web workspace for signed-in field workers (`operator` role):
 * lets workers view their assigned tasks, start work, and upload
 * 1-3 after-fix photos + mandatory GPS/map pin location + checklist + notes.
 */
export function WorkerDashboard() {
  const { t, locale } = useI18n();
  const [scope, setScope] = useState<"active" | "done">("active");
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [loadedDetail, setDetail] = useState<TaskDetail | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [listFailed, setListFailed] = useState(false);
  const [detailFailed, setDetailFailed] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // Proof submission form state
  const [files, setFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [location, setLocation] = useState<{ latitude: number; longitude: number; accuracy_m?: number } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsError, setGpsError] = useState("");

  const gpsRequest = useRef(0);
  const backButton = useRef<HTMLButtonElement>(null);
  const taskList = useRef<HTMLDivElement>(null);
  const proofCameraInput = useRef<HTMLInputElement>(null);
  const proofGalleryInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setFilePreviews(urls);
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [files]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingList(true);
    setListFailed(false);
    request(`/api/v1/work?scope=${scope}`, { signal: controller.signal })
      .then((data: WorkTask[]) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(data)) throw new Error("Expected a task list");
        setSelectedId((previous) => data.some((task) => task.id === previous) ? previous : data[0]?.id ?? "");
        setTasks(data);
        if (!data.length) setMobileDetail(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setListFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingList(false);
      });
    return () => controller.abort();
  }, [scope, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    request("/api/v1/work/me", { signal: controller.signal })
      .then((data: WorkerProfile) => {
        if (!controller.signal.aborted) setProfile(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [scope, refresh]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setLoadingDetail(true);
    setDetailFailed(false);
    request(`/api/v1/work/${selectedId}`, { signal: controller.signal })
      .then((data: TaskDetail) => {
        if (!controller.signal.aborted) setDetail(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDetailFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDetail(false);
      });
    return () => controller.abort();
  }, [selectedId, refresh]);

  useEffect(() => {
    setChecklist({});
    setFiles([]);
    setNotes("");
    setLocation(null);
    setGpsBusy(false);
    setGpsError("");
    return () => { gpsRequest.current += 1; };
  }, [selectedId]);

  useEffect(() => {
    if (mobileDetail && backButton.current?.getClientRects().length) backButton.current.focus();
  }, [mobileDetail]);

  function changeScope(next: typeof scope) {
    if (next === scope || busy) return;
    setError("");
    setMessage("");
    setMobileDetail(false);
    setSelectedId("");
    setTasks([]);
    setListFailed(false);
    setDetailFailed(false);
    setLoadingList(true);
    setScope(next);
  }

  function selectTask(id: string) {
    if (id !== selectedId) {
      setError("");
      setMessage("");
      setLoadingDetail(true);
      setDetailFailed(false);
      setSelectedId(id);
    }
    setMobileDetail(true);
  }

  function refreshTasks() {
    setLoadingList(true);
    setLoadingDetail(Boolean(selectedId));
    setRefresh((value) => value + 1);
  }

  const detail = loadedDetail?.issue.id === selectedId ? loadedDetail : null;

  async function handleStartWork() {
    if (!detail) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request(`/api/v1/work/${detail.issue.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: newUuid(),
          expected_version: detail.issue.row_version,
          action: "start",
          reason: "Started field repair from worker dashboard",
        }),
      });
      setMessage(t("worker.startedToast"));
      refreshTasks();
    } catch (err: any) {
      setError(err?.message || t("work.failed"));
    } finally {
      setBusy(false);
    }
  }

  function handleUseGps() {
    if (!navigator.geolocation) {
      setGpsError(t("worker.gpsError"));
      return;
    }
    setGpsBusy(true);
    setGpsError("");
    const id = ++gpsRequest.current;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (id !== gpsRequest.current) return;
        setLocation({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy_m: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : undefined,
        });
        setGpsBusy(false);
      },
      () => {
        if (id !== gpsRequest.current) return;
        setGpsError(t("worker.gpsError"));
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  async function addProofFiles(selected: FileList | null) {
    if (!selected?.length) return;
    setError("");
    const accepted: File[] = [];
    for (const raw of Array.from(selected)) {
      if (raw.size > MAX_PHOTO_BYTES) {
        setError(t("err.photoSize"));
        continue;
      }
      const normalized = await normalizePhotoFile(raw);
      if (!normalized) {
        setError(t("err.photoType"));
        continue;
      }
      accepted.push(normalized);
    }
    if (accepted.length) {
      setFiles((prev) => [...prev, ...accepted].slice(0, 3));
    }
  }

  async function handleSubmitProof(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    if (files.length === 0) {
      setError(t("worker.photoRequired"));
      return;
    }
    if (!location) {
      setError(t("worker.locationRequired"));
      return;
    }
    if (detail.checklist.some((item) => item.required && !checklist[item.code])) {
      setError(t("worker.checklistRequired"));
      return;
    }
    const cleanNote = notes.trim();
    if (cleanNote.length < 5) {
      setError(t("worker.noteRequired"));
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");
    try {
      const mediaIds: string[] = [];
      for (const file of files.slice(0, 3)) {
        const uploaded = await request("/api/v1/uploads?purpose=repair", {
          method: "POST",
          headers: { "Content-Type": file.type || "image/jpeg" },
          body: file,
        });
        await request(`/api/v1/uploads/${uploaded.id}/complete`, { method: "POST" });
        mediaIds.push(uploaded.id);
      }

      await request(`/api/v1/work/${detail.issue.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: newUuid(),
          expected_version: detail.issue.row_version,
          action: "submit_repair",
          reason: cleanNote,
          media_ids: mediaIds,
          checklist,
          location,
          captured_at: new Date().toISOString(),
        }),
      });
      setMessage(t("worker.proofSubmittedToast"));
      setFiles([]);
      setNotes("");
      setChecklist({});
      setLocation(null);
      setGpsError("");
      refreshTasks();
    } catch (err: any) {
      setError(err?.message || t("work.failed"));
    } finally {
      setBusy(false);
    }
  }

  const issue = detail?.issue ?? null;
  const canStart = issue?.status === "assigned" || issue?.status === "reopened";
  const canSubmitProof = issue?.status === "in_progress";
  const beforePhotos = [...new Set(detail?.reports.flatMap((report) => report.photo_urls) ?? [])];

  return (
    <section className="worker-workspace">
      <div className="page-heading worker-heading">
        <h1>
          <HardHat size={27} aria-hidden="true" />
          {t("worker.tasksTitle")}
        </h1>
        {profile && <p className="worker-identity">{profile.name}{profile.team && ` · ${profile.team}`}</p>}
        <p>{t("worker.tasksSubtitle")}</p>
      </div>

      {profile && (
        <dl className="worker-stats-row">
          <div className="card"><dt>{t("worker.stats.toStart")}</dt><dd>{profile.stats.to_start}</dd></div>
          <div className="card"><dt>{t("worker.stats.inProgress")}</dt><dd>{profile.stats.in_progress}</dd></div>
          <div className="card"><dt>{t("worker.stats.awaitingCheck")}</dt><dd>{profile.stats.awaiting_check}</dd></div>
          <div className="card"><dt>{t("worker.stats.completed")}</dt><dd>{profile.stats.completed}</dd></div>
        </dl>
      )}

      <div className="worker-tabs-bar">
        <div className="worker-tabs" role="group" aria-label={t("worker.taskViews")}>
          <button type="button" aria-pressed={scope === "active"} disabled={busy} onClick={() => changeScope("active")}>
            <ClipboardList size={16} aria-hidden="true" /> {t("worker.tab.active")}
          </button>
          <button type="button" aria-pressed={scope === "done"} disabled={busy} onClick={() => changeScope("done")}>
            <CheckCheck size={16} aria-hidden="true" /> {t("worker.tab.done")}
          </button>
        </div>
        <button type="button" className="worker-secondary" onClick={refreshTasks} disabled={busy || loadingList}>
          <RefreshCw size={15} aria-hidden="true" /> {t("worker.refresh")}
        </button>
      </div>

      {error && (
        <p className="worker-notice worker-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="worker-notice" role="status">
          {message}
        </p>
      )}

      <div className="worker-grid" data-mobile-detail={mobileDetail} data-has-tasks={!listFailed && tasks.length > 0}>
        <div className="worker-task-list" ref={taskList} aria-busy={loadingList}>
          {loadingList ? (
            <p className="card worker-empty" role="status">{t("audit.loading")}</p>
          ) : listFailed ? (
            <p className="card worker-empty" role="alert">{t("worker.listFailed")}</p>
          ) : tasks.length === 0 ? (
            <p className="card worker-empty" role="status">
              {scope === "active" ? t("worker.noTasks") : t("worker.noDoneTasks")}
            </p>
          ) : (
            tasks.map((item) => (
              <button
                key={item.id}
                type="button"
                className="card worker-task-card"
                aria-pressed={selectedId === item.id}
                disabled={busy}
                onClick={() => selectTask(item.id)}
              >
                <div className="worker-card-meta">
                  <span className="worker-reference" title={item.public_reference}>{item.public_reference}</span>
                  <TaskStatus status={item.status} />
                </div>
                <strong>{item.headline || t(`issue.${item.category}` as any)}</strong>
                <span className="muted worker-card-location">
                  {t(`issue.${item.category}` as any)}
                  {item.area_name ? ` · ${item.area_name}` : ""}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="card worker-detail" aria-busy={loadingDetail && Boolean(selectedId)}>
          <button
            type="button"
            className="worker-secondary worker-back"
            ref={backButton}
            disabled={busy}
            onClick={() => {
              setMobileDetail(false);
              requestAnimationFrame(() => taskList.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
            }}
          >
            <ArrowLeft size={16} aria-hidden="true" /> {t("worker.backToList")}
          </button>
          {loadingDetail ? (
            <p className="muted" role="status">{t("audit.loading")}</p>
          ) : detailFailed ? (
            <p className="muted" role="alert">{t("worker.detailFailed")}</p>
          ) : !detail || !issue ? (
            <p className="muted">{t("worker.selectTask")}</p>
          ) : (
            <>
              <div className="worker-detail-head">
                <div>
                  <span className="worker-detail-reference">
                    {issue.public_reference} · {t(`issue.${issue.category}` as any)}
                  </span>
                  <h2>{issue.headline || t(`issue.${issue.category}` as any)}</h2>
                </div>
                <TaskStatus status={issue.status} />
              </div>

              {issue.address && (
                <p className="muted worker-location">
                  <MapPin size={16} aria-hidden="true" /> {issue.address}
                </p>
              )}

              <div className="worker-actions">
                <button
                  type="button"
                  className="worker-secondary"
                  onClick={() => openDirections(issue.point.latitude, issue.point.longitude)}
                >
                  <Navigation size={15} aria-hidden="true" /> {t("worker.directions")}
                </button>
              </div>

              {issue.status === "resolution_pending" && (
                <p className="worker-notice worker-pending">{t("worker.pendingReview")}</p>
              )}

              {beforePhotos.length > 0 && (
                <div className="evidence">
                  <h4 style={{ margin: 0 }}>{t("worker.beforePhotos")}</h4>
                  <div className="evidence-photos">
                    {beforePhotos.map((path) => <EvidencePhoto key={path} path={path} />)}
                  </div>
                </div>
              )}

              {canStart && (
                <div className="worker-actions">
                  <button type="button" className="primary" disabled={busy} onClick={handleStartWork}>
                    <Play size={15} /> {t("worker.startWork")}
                  </button>
                </div>
              )}

              {/* Submitted repairs */}
              {detail.repairs.map((repair) => (
                <div key={repair.id} className="evidence">
                  <h4 style={{ margin: 0 }}>{t("work.evidence")}</h4>
                  <p className="muted" style={{ margin: 0 }}>
                    {t("work.submittedBy", {
                      name: repair.operator_name ?? profile?.name ?? "—",
                      when: new Date(repair.repaired_at).toLocaleString(locale),
                    })}
                  </p>
                  <p style={{ margin: 0 }}>{repair.notes}</p>
                  <div className="evidence-photos">
                    {repair.photo_urls.map((p) => (
                      <EvidencePhoto key={p} path={p} />
                    ))}
                  </div>
                  <p className={repair.far_from_issue ? "evidence-far" : "muted"} style={{ margin: 0 }}>
                    {repair.far_from_issue ? <AlertTriangle size={14} /> : <MapPin size={14} />}{" "}
                    {repair.distance_from_issue_m == null
                      ? t("work.noLocation")
                      : t(repair.far_from_issue ? "work.far" : "work.near", {
                          m: Math.round(repair.distance_from_issue_m),
                        })}
                  </p>
                  {repair.verification_state === "verified" && (
                    <p className="muted" style={{ margin: 0 }}>
                      <CheckCheck size={14} /> {t("work.verifiedBy", { name: repair.verifier_name ?? "Admin" })}
                    </p>
                  )}
                </div>
              ))}

              {/* After-fix photo & location proof submission form */}
              {canSubmitProof && (
                <form className="field-work" onSubmit={handleSubmitProof}>
                  <h3 style={{ margin: 0 }}>
                    <Camera size={16} /> {t("worker.submitProofTitle")}
                  </h3>

                  <div className="field-full">
                    <span className="field-label">{t("worker.afterPhotosLabel")}</span>
                    <input
                      ref={proofCameraInput}
                      hidden
                      type="file"
                      accept="image/jpeg,image/png"
                      capture="environment"
                      onChange={(e) => {
                        void addProofFiles(e.currentTarget.files);
                        e.currentTarget.value = "";
                      }}
                    />
                    <input
                      ref={proofGalleryInput}
                      hidden
                      type="file"
                      accept="image/jpeg,image/png"
                      multiple
                      onChange={(e) => {
                        void addProofFiles(e.currentTarget.files);
                        e.currentTarget.value = "";
                      }}
                    />
                    <div className="photo-capture-actions">
                      <button
                        type="button"
                        className="worker-secondary"
                        disabled={busy || files.length >= 3}
                        onClick={() => proofCameraInput.current?.click()}
                      >
                        <Camera size={15} aria-hidden="true" /> {t("phone.takePhoto")}
                      </button>
                      <button
                        type="button"
                        className="worker-secondary"
                        disabled={busy || files.length >= 3}
                        onClick={() => proofGalleryInput.current?.click()}
                      >
                        <ImagePlus size={15} aria-hidden="true" /> {t("phone.chooseGallery")}
                      </button>
                    </div>
                    <p className="muted field-hint" style={{ marginTop: 6 }}>
                      {files.length > 0
                        ? t("worker.photoCount", { count: files.length })
                        : t("worker.afterPhotosHint")}
                    </p>
                    {filePreviews.length > 0 && (
                      <div className="proof-preview-grid">
                        {filePreviews.map((url, idx) => (
                          <div key={url} className="proof-preview-card">
                            <img src={url} alt={files[idx]?.name || ""} />
                            <button
                              type="button"
                              className="proof-remove-btn"
                              aria-label={t("worker.removePhoto")}
                              onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="field-label">{t("worker.mapLocationHint")}</span>
                    <div className="worker-actions worker-location-actions">
                      <button type="button" className="worker-secondary" onClick={handleUseGps} disabled={gpsBusy || busy}>
                        <MapPin size={15} /> {gpsBusy ? t("worker.gpsLoading") : t("worker.gpsButton")}
                      </button>
                      {location && (
                        <span className="assigned-chip">
                          {t("worker.gpsPinned", {
                            lat: location.latitude.toFixed(5),
                            lng: location.longitude.toFixed(5),
                          })}
                        </span>
                      )}
                    </div>
                    {location && (() => {
                      const distanceM = Math.round(distanceMetres(location, issue.point));
                      const isFar = distanceM > FAR_FROM_ISSUE_METRES;
                      return (
                        <p className={`worker-distance-chip${isFar ? " far" : ""}`}>
                          {isFar ? <AlertTriangle size={14} aria-hidden="true" /> : <MapPin size={14} aria-hidden="true" />}
                          {t(isFar ? "worker.distanceFar" : "worker.distanceNear", { m: distanceM })}
                        </p>
                      );
                    })()}
                    {gpsError && (
                      <p className="field-hint" style={{ color: "#9a5200", marginBottom: 6 }}>
                        {gpsError}
                      </p>
                    )}
                    <div style={{ height: 210, borderRadius: 10, overflow: "hidden", border: "1px solid var(--rule)" }}>
                      <PinMap
                        latitude={location?.latitude ?? issue.point.latitude}
                        longitude={location?.longitude ?? issue.point.longitude}
                        onPin={(lng, lat) =>
                          setLocation({
                            latitude: Number(lat.toFixed(6)),
                            longitude: Number(lng.toFixed(6)),
                          })
                        }
                      />
                    </div>
                  </div>

                  {detail.checklist.length > 0 && (
                    <div>
                      <span className="field-label">{t("worker.checklistTitle")}</span>
                      <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
                        {detail.checklist.map((item) => (
                          <label key={item.code} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(checklist[item.code])}
                              onChange={(e) =>
                                setChecklist((prev) => ({ ...prev, [item.code]: e.target.checked }))
                              }
                            />
                            <span>
                              {item.label}
                              {item.required ? " *" : ""}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <label className="field-full">
                    <span className="field-label">{t("worker.notesLabel")}</span>
                    <textarea
                      rows={3}
                      minLength={5}
                      maxLength={1000}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={t("worker.notesPh")}
                      required
                    />
                  </label>

                  <div className="worker-actions">
                    <button className="primary" type="submit" disabled={busy}>
                      <Upload size={15} />{" "}
                      {busy ? t("worker.submittingProof") : t("worker.submitProofBtn")}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
