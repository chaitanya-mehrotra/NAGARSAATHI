import { useEffect, useState } from "react";
import { AlertTriangle, CheckCheck, HardHat, MapPin, Undo2 } from "lucide-react";
import { getStoredToken, reportPhotoUrl, request } from "../services";
import { useI18n } from "../i18n";

interface Repair {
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
  repairs: Repair[];
}

interface Assignee {
  id: string;
  display_name: string;
}

/** A repair photo; photos need the bearer token, so they are fetched as blobs. */
function EvidencePhoto({ path }: { path: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    let active = true;
    fetch(reportPhotoUrl(path), { headers: { Authorization: `Bearer ${getStoredToken()}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return src ? (
    <a href={src} target="_blank" rel="noreferrer">
      <img className="evidence-photo" src={src} alt="" />
    </a>
  ) : (
    <span className="evidence-photo loading" />
  );
}

/**
 * Admin drawer panel for the repair task behind a complaint: who it is assigned to, and the
 * worker's completion evidence (checklist, photos, location) to verify or send back.
 */
export function FieldWork({ work, onChanged }: { work: WorkInfo; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const [assignees, setAssignees] = useState<Assignee[] | null>(null);
  const [operator, setOperator] = useState(work.assigned_operator_id ?? "");
  const [team, setTeam] = useState(work.assigned_team ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setOperator(work.assigned_operator_id ?? "");
    setTeam(work.assigned_team ?? "");
  }, [work.assigned_operator_id, work.assigned_team]);

  useEffect(() => {
    let active = true;
    request(`/api/v1/issues/${work.issue_id}/assignees`)
      .then((rows) => active && setAssignees(rows))
      .catch(() => active && setAssignees([]));
    return () => {
      active = false;
    };
  }, [work.issue_id]);

  const assignable = ["open", "assigned", "reopened"].includes(work.issue_status);
  const pending = work.repairs.filter((r) => r.verification_state === "pending").at(-1);
  const latest = work.repairs.at(-1);

  async function run(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      await request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: crypto.randomUUID(), expected_version: work.issue_version, ...body }),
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
        <span className="score-chip routine">{t(`work.status.${work.issue_status}`)}</span>
      </div>

      <p className="muted" style={{ margin: 0 }}>
        {work.assigned_operator_name
          ? t("work.assignedTo", { name: work.assigned_operator_name })
          : t("work.unassigned")}
        {work.assigned_team ? ` · ${t("work.team")}: ${work.assigned_team}` : ""}
      </p>

      {assignable && (
        <>
          <div className="field-grid">
            <label>
              {t("work.worker")}
              <select value={operator} onChange={(e) => setOperator(e.target.value)}>
                <option value="">{t("work.chooseWorker")}</option>
                {(assignees ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("work.team")}
              <input value={team} maxLength={100} onChange={(e) => setTeam(e.target.value)} placeholder={t("work.teamPh")} />
            </label>
          </div>
          {assignees && assignees.length === 0 && <p className="muted">{t("work.noWorkers")}</p>}
        </>
      )}

      {pending && (
        <div className="evidence">
          <h4>{t("work.evidence")}</h4>
          <p className="muted" style={{ margin: 0 }}>
            {t("work.submittedBy", {
              name: pending.operator_name ?? "—",
              when: new Date(pending.repaired_at).toLocaleString(locale),
            })}
          </p>
          <p>{pending.notes}</p>
          <div className="evidence-photos">
            {pending.photo_urls.map((p) => (
              <EvidencePhoto key={p} path={p} />
            ))}
          </div>
          <ul className="evidence-checklist">
            {Object.entries(pending.checklist).map(([code, ok]) => (
              <li key={code} className={ok ? "ok" : "no"}>
                {ok ? "✓" : "✗"} {code.replaceAll("_", " ")}
              </li>
            ))}
          </ul>
          <p className={pending.far_from_issue ? "evidence-far" : "muted"} style={{ margin: 0 }}>
            {pending.far_from_issue ? <AlertTriangle size={14} /> : <MapPin size={14} />}{" "}
            {pending.distance_from_issue_m == null
              ? t("work.noLocation")
              : t(pending.far_from_issue ? "work.far" : "work.near", {
                  m: Math.round(pending.distance_from_issue_m),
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

      {(assignable || pending) && (
        <label className="field-full">
          {t("work.note")}
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={t("work.notePh")} />
        </label>
      )}

      <div className="drawer-actions">
        {assignable && (
          <button
            className="primary"
            disabled={busy || !reason || operator === (work.assigned_operator_id ?? "")}
            onClick={() =>
              run(
                `/api/v1/issues/${work.issue_id}/assign`,
                { operator_id: operator || null, team: operator && team.trim() ? team.trim() : null, reason },
                t("work.assignedDone"),
              )
            }
          >
            {operator ? t("work.assign") : t("work.unassign")}
          </button>
        )}
        {pending && (
          <>
            <button
              className="primary"
              disabled={busy || !reason}
              onClick={() => run(`/api/v1/work/${work.issue_id}`, { action: "verify", reason }, t("work.verifiedDone"))}
            >
              <CheckCheck size={15} /> {t("work.verify")}
            </button>
            <button
              className="danger-ghost"
              disabled={busy || !reason}
              onClick={() => run(`/api/v1/work/${work.issue_id}`, { action: "reject", reason }, t("work.sentBackDone"))}
            >
              <Undo2 size={15} /> {t("work.sendBack")}
            </button>
          </>
        )}
      </div>
      {(assignable || pending) && !reason && <p className="muted field-hint">{t("work.noteRequired")}</p>}
      {message && (
        <p role="status" className="field-hint">
          {message}
        </p>
      )}
    </section>
  );
}
