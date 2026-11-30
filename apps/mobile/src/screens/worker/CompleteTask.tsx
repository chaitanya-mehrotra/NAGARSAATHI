import { useEffect, useRef, useState } from "react";
import { Camera, Check, ImagePlus, LoaderCircle, LocateFixed, MapPinOff, X } from "lucide-react";
import { request, RequestError, uploadPhoto } from "../../api";
import { formatDistance, useI18n } from "../../i18n";
import { choosePhoto, currentPosition, distanceMetres, PhotoTypeError, takePhoto, type Position } from "../../native";
import { BlobImage, Screen } from "../../components/ui";
import type { ChecklistItem, TaskDetail } from "./types";

const MAX_PHOTOS = 3;
const FAR_M = 150;

interface Shot {
  key: string;
  blob: Blob;
  takenAt: string;
  mediaId?: string;
  state: "uploading" | "ready" | "error";
  error?: string;
}

/** The checklist item's label in the chosen language, falling back to the server's English. */
function useChecklistLabel() {
  const { t } = useI18n();
  return (item: ChecklistItem) => {
    const key = `check.${item.code}`;
    const text = t(key);
    return text === key ? item.label : text;
  };
}

export function CompleteTask({
  detail,
  onBack,
  onDone,
}: {
  detail: TaskDetail;
  onBack: () => void;
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const label = useChecklistLabel();
  const task = detail.issue;
  const [answers, setAnswers] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(detail.checklist.map((item) => [item.code, false])),
  );
  const [shots, setShots] = useState<Shot[]>([]);
  const [notes, setNotes] = useState("");
  const [position, setPosition] = useState<Position | null>(null);
  const [locState, setLocState] = useState<"locating" | "ok" | "failed">("locating");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const requestId = useRef(crypto.randomUUID());

  async function locate() {
    setLocState("locating");
    try {
      setPosition(await currentPosition());
      setLocState("ok");
    } catch {
      setLocState("failed");
    }
  }

  useEffect(() => {
    void locate();
  }, []);

  async function addShot(source: "camera" | "gallery") {
    setError("");
    let blob: Blob | null;
    try {
      blob = source === "camera" ? await takePhoto() : await choosePhoto();
    } catch (err) {
      setError(err instanceof PhotoTypeError ? t("report.photoType") : (err as Error).message);
      return;
    }
    if (!blob) return;
    const key = crypto.randomUUID();
    const shot: Shot = { key, blob, takenAt: new Date().toISOString(), state: "uploading" };
    setShots((current) => [...current, shot]);
    // A fresh photo is also a good moment to refresh the location fix.
    if (locState !== "ok") void locate();
    try {
      const receipt = await uploadPhoto(blob, "repair");
      setShots((current) => current.map((s) => (s.key === key ? { ...s, state: "ready", mediaId: receipt.id } : s)));
    } catch (err) {
      const message = err instanceof RequestError && err.code === "offline" ? t("offline") : (err as Error).message;
      setShots((current) => current.map((s) => (s.key === key ? { ...s, state: "error", error: message } : s)));
    }
  }

  const required = detail.checklist.filter((item) => item.required);
  const checklistDone = required.every((item) => answers[item.code]);
  const ready = shots.filter((s) => s.state === "ready" && s.mediaId);
  const uploading = shots.some((s) => s.state === "uploading");
  const away = position ? distanceMetres(position, task.point) : null;

  async function submit() {
    setError("");
    if (!checklistDone) return setError(t("complete.needChecklist"));
    if (!ready.length) return setError(t("complete.needPhoto"));
    if (notes.trim().length < 5) return setError(t("complete.needNotes"));
    setSaving(true);
    try {
      await request(`/api/v1/work/${task.id}`, {
        method: "POST",
        json: {
          request_id: requestId.current,
          expected_version: task.row_version,
          action: "submit_repair",
          reason: notes.trim(),
          media_ids: ready.map((s) => s.mediaId),
          checklist: answers,
          location: position
            ? {
                latitude: position.latitude,
                longitude: position.longitude,
                accuracy_m: Math.round(position.accuracy),
              }
            : null,
          captured_at: ready[0].takenAt,
        },
      });
      onDone();
    } catch (err) {
      setError(err instanceof RequestError && err.code === "offline" ? t("offline") : (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen
      title={t("complete.title")}
      onBack={onBack}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary btn-block" onClick={submit} disabled={saving || uploading}>
            {saving ? t("complete.submitting") : t("complete.submit")}
          </button>
        </>
      }
    >
      <p className="meta pad">
        {t(`cat.${task.category}`)} · {task.public_reference}
      </p>

      <section className="card">
        <h2 className="section-title">{t("complete.checklist")}</h2>
        <ul className="checklist">
          {detail.checklist.map((item) => (
            <li key={item.code}>
              <label className={answers[item.code] ? "checked" : ""}>
                <input
                  type="checkbox"
                  checked={answers[item.code] ?? false}
                  onChange={(e) => setAnswers((a) => ({ ...a, [item.code]: e.target.checked }))}
                />
                <span className="box" aria-hidden="true">
                  <Check size={16} />
                </span>
                <span className="check-text">
                  {label(item)}
                  {item.required && <small>{t("complete.required")}</small>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2 className="section-title">{t("complete.photos")}</h2>
        <p className="hint">{t("complete.photoHint")}</p>
        {shots.length > 0 && (
          <div className="shots">
            {shots.map((shot) => (
              <div className={`shot shot-${shot.state}`} key={shot.key}>
                <BlobImage blob={shot.blob} alt={t("complete.photos")} />
                {shot.state === "uploading" && (
                  <span className="shot-badge">
                    <LoaderCircle className="spin" size={14} />
                  </span>
                )}
                {shot.state === "ready" && (
                  <span className="shot-badge good">
                    <Check size={14} />
                  </span>
                )}
                <button
                  className="shot-remove"
                  aria-label={t("remove")}
                  onClick={() => setShots((current) => current.filter((s) => s.key !== shot.key))}
                >
                  <X size={14} />
                </button>
                {shot.error && <p className="form-error">{shot.error}</p>}
              </div>
            ))}
          </div>
        )}
        {shots.length < MAX_PHOTOS && (
          <div className="demo-row">
            <button className="btn btn-outline" onClick={() => addShot("camera")}>
              <Camera size={18} /> {t("report.takePhoto")}
            </button>
            <button className="btn btn-outline" onClick={() => addShot("gallery")}>
              <ImagePlus size={18} /> {t("report.gallery")}
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="section-title">{t("complete.location")}</h2>
        {locState === "locating" && (
          <p className="meta" role="status">
            <LoaderCircle className="spin" size={14} /> {t("complete.locating")}
          </p>
        )}
        {locState === "ok" && position && (
          <>
            <p className="meta good">
              <LocateFixed size={14} /> {t("complete.locationOk", { m: Math.round(position.accuracy) })}
            </p>
            {away != null && away > FAR_M && (
              <p className="notice warn">{t("complete.locationFar", { d: formatDistance(away, locale) })}</p>
            )}
          </>
        )}
        {locState === "failed" && (
          <div className="row-between">
            <p className="meta">
              <MapPinOff size={14} /> {t("complete.locationFail")}
            </p>
            <button className="btn btn-small btn-quiet" onClick={locate}>
              {t("complete.retryLocation")}
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <label className="section-title" htmlFor="notes">
          {t("complete.notes")}
        </label>
        <textarea
          id="notes"
          rows={3}
          maxLength={1000}
          value={notes}
          placeholder={t("complete.notesPh")}
          onChange={(e) => setNotes(e.target.value)}
        />
      </section>
    </Screen>
  );
}
