import { useEffect, useState } from "react";
import { AlertTriangle, CheckCheck, HardHat, ImageOff, MapPin, Undo2 } from "lucide-react";
import { getStoredToken, newUuid, reportPhotoUrl, request } from "../services";
import { useI18n } from "../i18n";

export interface RepairRecord {
  id: string;
  repaired_at: string;
  notes: string;
  verification_state: "pending" | "verified" | "failed";
  checklist: Record<string, boolean>;
  photo_urls: string[];
  operator_name?: string | null;
  verifier_name?: string | null;
  distance_from_issue_m?: number | null;
  far_from_issue?: boolean;
  completion_accuracy_m?: number | null;
  device_captured_at?: string | null;
}

export interface WorkInfo {
  issue_id: string;
  issue_version: number;
  issue_status: string;
  assigned_operator_id: string | null;
  assigned_operator_name: string | null;
  assigned_team: string | null;
  repairs: RepairRecord[];
}

/** Evidence needs the bearer token, so the preview and full-size link use a blob URL. */
export function EvidencePhoto({ path }: { path: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ path: string; src: string | null }>();
  useEffect(() => {
    const controller = new AbortController();
    let url = "";
    fetch(reportPhotoUrl(path), {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Photo request failed");
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setResult({ path, src: url });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ path, src: null });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);

  const src = result?.path === path ? result.src : undefined;
  return src ? (
    <a className="evidence-photo" href={src} target="_blank" rel="noreferrer" aria-label={t("work.photoOpen")}>
      <img src={src} alt="" onError={() => setResult({ path, src: null })} />
    </a>
  ) : (
    <span className="evidence-photo evidence-photo-state">
      {src === null && <ImageOff size={18} aria-hidden="true" />}
      {t(src === null ? "work.photoUnavailable" : "work.photoLoading")}
    </span>
  );
}

/**
 * Admin drawer panel for the repair task behind a complaint: shows the auto-assigned worker,
 * the worker's completion after-photo evidence (checklist, photos, location), and lets admin
 * mark the repair as Done (verified) or send it back once after-photo proof is uploaded.
 */
export function FieldWork({ work, onChanged }: { work: WorkInfo; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const pending = work.repairs.filter((r) => r.verification_state === "pending").at(-1);
  const latest = work.repairs.at(-1);
  const displayRepair = pending ?? latest;

  async function run(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      await request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: newUuid(), expected_version: work.issue_version, ...body }),
      });
      setNote("");
      setMessage(done);
      onChanged();
    } catch (e: any) {
      setMessage(e?.message || t("work.failed"));
    } finally {
      setBusy(false);
    }
  }

  const reason = note.trim().length >= 5 ? note.trim() : "";

  return (
    <section className="drawer-panel field-work">
      <div className="drawer-panel-head">
        <h3>
          <HardHat size={17} /> {t("work.title")}
        </h3>
        <span className="score-chip routine">{t(`work.status.${work.issue_status}` as any)}</span>
      </div>

      <p className="muted" style={{ margin: 0 }}>
        {work.assigned_operator_name
          ? t("work.assignedTo", { name: work.assigned_operator_name })
          : t("work.unassigned")}
        {work.assigned_team ? ` · ${t("work.team")}: ${work.assigned_team}` : ""}
      </p>

      {displayRepair && (
        <div className="evidence">
          <h4>{t("work.evidence")}</h4>
          <p className="muted" style={{ margin: 0 }}>
            {t("work.submittedBy", {
              name: displayRepair.operator_name ?? "—",
              when: new Date(displayRepair.repaired_at).toLocaleString(locale),
            })}
          </p>
          <p>{displayRepair.notes}</p>
          <div className="evidence-photos">
            {displayRepair.photo_urls.map((p) => (
              <EvidencePhoto key={p} path={p} />
            ))}
          </div>
          {Object.keys(displayRepair.checklist).length > 0 && (
            <ul className="evidence-checklist">
              {Object.entries(displayRepair.checklist).map(([code, ok]) => (
                <li key={code} className={ok ? "ok" : "no"}>
                  {ok ? "✓" : "✗"} {code.replaceAll("_", " ")}
                </li>
              ))}
            </ul>
          )}
          <p className={displayRepair.far_from_issue ? "evidence-far" : "muted"} style={{ margin: 0 }}>
            {displayRepair.far_from_issue ? <AlertTriangle size={14} /> : <MapPin size={14} />}{" "}
            {displayRepair.distance_from_issue_m == null
              ? t("work.noLocation")
              : t(displayRepair.far_from_issue ? "work.far" : "work.near", {
                  m: Math.round(displayRepair.distance_from_issue_m),
                })}
          </p>
        </div>
      )}

      {!pending && latest?.verification_state === "verified" && (
        <p className="muted" style={{ margin: 0 }}>
          <CheckCheck size={14} />{" "}
          {t("work.verifiedBy", { name: latest.verifier_name ?? "—" })}
        </p>
      )}

      {pending ? (
        <>
          <label className="field-full">
            {t("work.note")}
            <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={t("work.notePh")} />
          </label>
          <div className="drawer-actions">
            <button
              className="primary"
              disabled={busy || !reason}
              onClick={() => run(`/api/v1/work/${work.issue_id}`, { action: "verify", reason }, t("work.verifiedDone"))}
            >
              <CheckCheck size={15} /> {t("work.markDone")}
            </button>
            <button
              className="danger-ghost"
              disabled={busy || !reason}
              onClick={() => run(`/api/v1/work/${work.issue_id}`, { action: "reject", reason }, t("work.sentBackDone"))}
            >
              <Undo2 size={15} /> {t("work.sendBack")}
            </button>
          </div>
          {!reason && <p className="muted field-hint">{t("work.noteRequired")}</p>}
        </>
      ) : (
        work.issue_status !== "resolved" && (
          <p className="muted field-hint">{t("admin.statusLockedNote")}</p>
        )
      )}

      {message && (
        <p role="status" className="field-hint">
          {message}
        </p>
      )}
    </section>
  );
}
