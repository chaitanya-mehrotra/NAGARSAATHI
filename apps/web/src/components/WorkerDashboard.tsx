import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCheck,
  HardHat,
  MapPin,
  Play,
  Upload,
} from "lucide-react";
import { useI18n } from "../i18n";
import { newUuid, request } from "../services";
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
  headline: string;
  address: string;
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
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // Proof submission form state
  const [files, setFiles] = useState<File[]>([]);
  const [notes, setNotes] = useState("");
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  const [location, setLocation] = useState<{ latitude: number; longitude: number; accuracy_m?: number } | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsError, setGpsError] = useState("");

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setError("");
    try {
      const [listData, meData] = await Promise.all([
        request(`/api/v1/work?scope=${scope}`),
        request("/api/v1/work/me"),
      ]);
      const items = (Array.isArray(listData) ? listData : []) as WorkTask[];
      setTasks(items);
      setProfile(meData as WorkerProfile);
      setSelectedId((prev) => {
        if (prev && items.some((i) => i.id === prev)) return prev;
        return items[0]?.id ?? "";
      });
    } catch (err: any) {
      setError(err?.message || t("work.failed"));
    } finally {
      setLoadingList(false);
    }
  }, [scope, t]);

  const loadDetail = useCallback(async (issueId: string) => {
    if (!issueId) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    setMessage("");
    setError("");
    try {
      const data = (await request(`/api/v1/work/${issueId}`)) as TaskDetail;
      setDetail(data);
      const initialChecklist: Record<string, boolean> = {};
      for (const item of data.checklist ?? []) {
        initialChecklist[item.code] = false;
      }
      setChecklist(initialChecklist);
      setFiles([]);
      setNotes("");
      setLocation(null);
      setGpsError("");
    } catch (err: any) {
      setError(err?.message || t("work.failed"));
    } finally {
      setLoadingDetail(false);
    }
  }, [t]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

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
      await Promise.all([loadList(), loadDetail(detail.issue.id)]);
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
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy_m: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : undefined,
        });
        setGpsBusy(false);
      },
      () => {
        setGpsError(t("worker.gpsError"));
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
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
      await Promise.all([loadList(), loadDetail(detail.issue.id)]);
    } catch (err: any) {
      setError(err?.message || t("work.failed"));
    } finally {
      setBusy(false);
    }
  }

  const issue = detail?.issue ?? null;
  const canStart = issue?.status === "assigned";
  const canSubmitProof = issue && (issue.status === "assigned" || issue.status === "in_progress");

  return (
    <section>
      <div className="page-heading">
        <h1>
          <HardHat size={24} style={{ verticalAlign: "-4px", marginRight: 8 }} />
          {t("worker.tasksTitle")}
        </h1>
        <p>
          {profile ? `${profile.name}${profile.team ? ` · ${profile.team}` : ""} — ` : ""}
          {t("worker.tasksSubtitle")}
        </p>
      </div>

      {profile && (
        <div className="worker-stats-row">
          <div className="card">
            <span className="muted">{t("worker.stats.toStart")}</span>
            <h2 style={{ margin: "4px 0 0" }}>{profile.stats.to_start}</h2>
          </div>
          <div className="card">
            <span className="muted">{t("worker.stats.inProgress")}</span>
            <h2 style={{ margin: "4px 0 0" }}>{profile.stats.in_progress}</h2>
          </div>
          <div className="card">
            <span className="muted">{t("worker.stats.awaitingCheck")}</span>
            <h2 style={{ margin: "4px 0 0" }}>{profile.stats.awaiting_check}</h2>
          </div>
          <div className="card">
            <span className="muted">{t("worker.stats.completed")}</span>
            <h2 style={{ margin: "4px 0 0" }}>{profile.stats.completed}</h2>
          </div>
        </div>
      )}

      <div className="drawer-actions" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className={scope === "active" ? "primary" : "ghost"}
          onClick={() => setScope("active")}
        >
          {t("worker.tab.active")}
        </button>
        <button
          type="button"
          className={scope === "done" ? "primary" : "ghost"}
          onClick={() => setScope("done")}
        >
          {t("worker.tab.done")}
        </button>
      </div>

      {error && (
        <p role="alert" style={{ color: "var(--critical)", fontWeight: 600 }}>
          {error}
        </p>
      )}
      {message && (
        <p role="status" style={{ color: "#1f5a3c", fontWeight: 600 }}>
          {message}
        </p>
      )}

      <div className="worker-grid">
        {/* Task list */}
        <div style={{ display: "grid", gap: 10 }}>
          {loadingList ? (
            <p className="muted">{t("audit.loading")}</p>
          ) : tasks.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                {scope === "active" ? t("worker.noTasks") : t("worker.noDoneTasks")}
              </p>
            </div>
          ) : (
            tasks.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`card worker-task-card${selectedId === item.id ? " selected" : ""}`}
                onClick={() => setSelectedId(item.id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong>{item.public_reference}</strong>
                  <span className="score-chip routine">{t(`work.status.${item.status}` as any)}</span>
                </div>
                <div className="muted" style={{ fontSize: "0.84rem", marginTop: 4 }}>
                  {t(`issue.${item.category}` as any)}
                  {item.area_name ? ` · ${item.area_name}` : ""}
                </div>
                <p style={{ margin: "6px 0 0", fontSize: "0.9rem" }}>{item.headline}</p>
              </button>
            ))
          )}
        </div>

        {/* Selected task detail + after-photo proof uploader */}
        <div className="card" style={{ display: "grid", gap: 14 }}>
          {loadingDetail ? (
            <p className="muted">{t("audit.loading")}</p>
          ) : !detail || !issue ? (
            <p className="muted" style={{ margin: 0 }}>
              {t("worker.selectTask")}
            </p>
          ) : (
            <>
              <div className="field-work-head">
                <div>
                  <span className="muted" style={{ fontSize: "0.84rem" }}>
                    {issue.public_reference} · {t(`issue.${issue.category}` as any)}
                  </span>
                  <h2 style={{ margin: "2px 0 0" }}>{issue.headline}</h2>
                </div>
                <span className="score-chip routine">{t(`work.status.${issue.status}` as any)}</span>
              </div>

              {issue.address && (
                <p className="muted" style={{ margin: 0 }}>
                  <MapPin size={14} /> {issue.address}
                </p>
              )}

              {/* Before photos from citizen reports */}
              {detail.reports.some((r) => r.photo_urls.length > 0) && (
                <div className="evidence">
                  <h4 style={{ margin: 0 }}>{t("worker.beforePhotos")}</h4>
                  <div className="evidence-photos">
                    {detail.reports.flatMap((r) =>
                      r.photo_urls.map((p) => <EvidencePhoto key={p} path={p} />),
                    )}
                  </div>
                </div>
              )}

              {canStart && (
                <div className="drawer-actions">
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

                  <label className="field-full">
                    <span className="field-label">{t("worker.afterPhotosLabel")}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      onChange={(e) => {
                        const chosen = Array.from(e.target.files ?? []).slice(0, 3);
                        setFiles(chosen);
                      }}
                    />
                    <span className="muted field-hint">{t("worker.afterPhotosHint")}</span>
                  </label>

                  <div>
                    <span className="field-label">{t("worker.mapLocationHint")}</span>
                    <div className="drawer-actions" style={{ marginBottom: 8 }}>
                      <button type="button" className="ghost" onClick={handleUseGps} disabled={gpsBusy}>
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

                  <div className="drawer-actions">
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
