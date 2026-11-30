import { useEffect, useState } from "react";
import { AlertOctagon, CheckCircle2, Clock, Navigation, Play, Undo2 } from "lucide-react";
import { request, RequestError } from "../../api";
import { formatDistance, relative, useI18n } from "../../i18n";
import { currentPosition, distanceMetres, openDirections, type Position } from "../../native";
import {
  AuthImage,
  ErrorNote,
  PriorityChip,
  Screen,
  Spinner,
  StatusChip,
  useLoad,
} from "../../components/ui";
import { MapView } from "../../components/MapView";
import { CompleteTask } from "./CompleteTask";
import type { TaskDetail as Detail } from "./types";

export function TaskDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, locale } = useI18n();
  const detail = useLoad((signal) => request<Detail>(`/api/v1/work/${id}`, { signal }), [id]);
  const [me, setMe] = useState<Position | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [blockerOpen, setBlockerOpen] = useState(false);
  const [blocker, setBlocker] = useState("");
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    currentPosition().then(setMe).catch(() => setMe(null));
  }, []);

  const data = detail.data;
  const task = data?.issue;

  async function act(action: "start" | "blocked", reason: string) {
    if (!task) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(`/api/v1/work/${task.id}`, {
        method: "POST",
        json: {
          request_id: crypto.randomUUID(),
          expected_version: task.row_version,
          action,
          reason,
        },
      });
      if (action === "blocked") {
        setBlocker("");
        setBlockerOpen(false);
        setNotice(t("task.blockedSent"));
      }
      detail.reload();
    } catch (err) {
      if (err instanceof RequestError && err.status === 409) {
        setNotice(t("task.changed"));
        detail.reload();
      } else {
        setError(err instanceof RequestError && err.code === "offline" ? t("offline") : (err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  if (completing && data)
    return (
      <CompleteTask
        detail={data}
        onBack={() => setCompleting(false)}
        onDone={() => {
          setCompleting(false);
          setNotice(t("complete.done"));
          detail.reload();
        }}
      />
    );

  const sentBack = data?.repairs.filter((r) => r.verification_state === "failed").at(-1);
  const away = task && me ? distanceMetres(me, task.point) : null;
  const canStart = task && ["assigned", "reopened"].includes(task.status);
  const canComplete = task?.status === "in_progress";
  const canBlock = task && ["assigned", "reopened", "in_progress"].includes(task.status);

  return (
    <Screen
      title={task?.public_reference ?? t("loading")}
      onBack={onBack}
      footer={
        task && (canStart || canComplete) ? (
          <>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {canStart && (
              <button
                className="btn btn-primary btn-block"
                disabled={busy}
                onClick={() => act("start", t("task.startedNote"))}
              >
                <Play size={18} /> {t("task.start")}
              </button>
            )}
            {canComplete && (
              <button className="btn btn-primary btn-block" onClick={() => setCompleting(true)}>
                <CheckCircle2 size={18} /> {t("task.complete")}
              </button>
            )}
          </>
        ) : undefined
      }
    >
      {detail.loading && !data ? (
        <Spinner />
      ) : detail.error ? (
        <ErrorNote error={detail.error} onRetry={detail.reload} />
      ) : task && data ? (
        <>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          <div className="card">
            <div className="row-between">
              <h2>{t(`cat.${task.category}`)}</h2>
              <StatusChip status={task.status} />
            </div>
            <div className="chip-row">
              <PriorityChip band={task.priority?.band} />
              {task.assigned_team && <span className="chip chip-muted">{t("task.team", { team: task.assigned_team })}</span>}
              {task.due_at && task.status !== "resolved" && (
                <span className={`chip ${Date.parse(task.due_at) < Date.now() ? "chip-bad" : "chip-muted"}`}>
                  <Clock size={12} />{" "}
                  {Date.parse(task.due_at) < Date.now()
                    ? t("tasks.overdue")
                    : t("tasks.due", { when: relative(task.due_at, locale) })}
                </span>
              )}
            </div>
            {task.status === "resolution_pending" && <p className="notice">{t("task.awaiting")}</p>}
            {task.status === "resolved" && <p className="notice good">{t("task.resolvedNote")}</p>}
            {sentBack && task.status === "in_progress" && (
              <p className="notice warn">
                <Undo2 size={15} />{" "}
                {t("task.sentBack", {
                  reason:
                    data.events.filter((e) => e.action === "reject").at(-1)?.reason || sentBack.notes,
                })}
              </p>
            )}
          </div>

          <div className="card">
            <div className="row-between">
              <h2 className="section-title">{t("task.location")}</h2>
              {away != null && <span className="meta">{t("task.away", { d: formatDistance(away, locale) })}</span>}
            </div>
            <MapView center={task.point} pin={task.point} me={me} height={190} />
            {(task.address || task.area_name) && <p className="meta">{task.address || task.area_name}</p>}
            <button
              className="btn btn-outline btn-block"
              onClick={() => openDirections(task.point.latitude, task.point.longitude)}
            >
              <Navigation size={18} /> {t("task.directions")}
            </button>
          </div>

          <div className="card">
            <h2 className="section-title">{t("task.summary")}</h2>
            {task.headline && <p>{task.headline}</p>}
            <h3 className="sub-title">{t("task.reportsTitle", { n: data.reports.length })}</h3>
            <ul className="report-list">
              {data.reports.map((report) => (
                <li key={report.id}>
                  {report.photo_urls[0] ? (
                    <AuthImage src={report.photo_urls[0]} alt={report.public_reference} className="thumb" />
                  ) : (
                    <div className="thumb photo-missing" aria-label={t("task.noPhotos")} />
                  )}
                  <div>
                    <p className="clamp">{report.description}</p>
                    <p className="meta">
                      {report.public_reference} · {relative(report.received_at, locale)}
                      {report.address_text ? ` · ${report.address_text}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {canBlock && (
            <div className="card">
              {blockerOpen ? (
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (blocker.trim().length >= 5) void act("blocked", blocker.trim());
                  }}
                >
                  <label className="field-label" htmlFor="blocker">
                    {t("task.blockedPrompt")}
                  </label>
                  <textarea
                    id="blocker"
                    rows={3}
                    maxLength={1000}
                    value={blocker}
                    placeholder={t("task.blockedPh")}
                    onChange={(e) => setBlocker(e.target.value)}
                  />
                  <div className="demo-row">
                    <button type="button" className="btn btn-quiet" onClick={() => setBlockerOpen(false)}>
                      {t("cancel")}
                    </button>
                    <button className="btn btn-primary" disabled={busy || blocker.trim().length < 5}>
                      {t("task.blockedSend")}
                    </button>
                  </div>
                </form>
              ) : (
                <button className="btn btn-quiet btn-block" onClick={() => setBlockerOpen(true)}>
                  <AlertOctagon size={18} /> {t("task.blocked")}
                </button>
              )}
            </div>
          )}

          <div className="card">
            <h2 className="section-title">{t("task.history")}</h2>
            <ol className="timeline">
              {data.events.map((event, index) => (
                <li key={index}>
                  <strong>{t(`ev.${event.action}`)}</strong>
                  {event.reason && <span>{event.reason}</span>}
                  <span className="meta">
                    {event.actor_name ? `${event.actor_name} · ` : ""}
                    {relative(event.created_at, locale)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </>
      ) : null}
    </Screen>
  );
}
