import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Construction,
  Droplets,
  ImagePlus,
  Lightbulb,
  LoaderCircle,
  LocateFixed,
  MoreHorizontal,
  Trash2,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { request, RequestError, uploadPhoto, type UploadReceipt } from "../../api";
import { useI18n } from "../../i18n";
import { choosePhoto, currentPosition, PhotoTypeError, takePhoto } from "../../native";
import { BlobImage, Screen } from "../../components/ui";
import { MapView, type LatLng } from "../../components/MapView";

export const CATEGORIES: { code: string; icon: LucideIcon }[] = [
  { code: "pothole", icon: Construction },
  { code: "waterlogging", icon: Droplets },
  { code: "garbage_accumulation", icon: Trash2 },
  { code: "streetlight_failure", icon: Lightbulb },
  { code: "sewage_overflow", icon: Waves },
  { code: "electric_pole_fallen", icon: AlertTriangle },
  { code: "both", icon: Construction },
  { code: "other_civic_issue", icon: MoreHorizontal },
];

const BENGALURU: LatLng = { latitude: 12.9716, longitude: 77.5946 };

type PhotoState =
  | { status: "none" }
  | { status: "checking"; blob: Blob }
  | { status: "ready"; blob: Blob; receipt: UploadReceipt }
  | { status: "error"; blob: Blob | null; message: string };

interface Submitted {
  public_reference: string;
}

export function Report({ onViewMine }: { onViewMine: () => void }) {
  const { t, lang } = useI18n();
  const [category, setCategory] = useState("");
  const [photo, setPhoto] = useState<PhotoState>({ status: "none" });
  const [pin, setPin] = useState<LatLng | null>(null);
  const [center, setCenter] = useState<LatLng>(BENGALURU);
  const [locating, setLocating] = useState(false);
  const [landmark, setLandmark] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Submitted | null>(null);
  const upload = useRef<AbortController | null>(null);

  async function locate(quiet = false) {
    setLocating(true);
    try {
      const here = await currentPosition();
      const point = { latitude: here.latitude, longitude: here.longitude };
      setPin(point);
      setCenter(point);
    } catch {
      if (!quiet) setError(t("report.locationDenied"));
    } finally {
      setLocating(false);
    }
  }

  useEffect(() => {
    void locate(true);
    return () => upload.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function addPhoto(source: "camera" | "gallery") {
    setError("");
    let blob: Blob | null;
    try {
      blob = source === "camera" ? await takePhoto() : await choosePhoto();
    } catch (err) {
      setPhoto({
        status: "error",
        blob: null,
        message: err instanceof PhotoTypeError ? t("report.photoType") : (err as Error).message,
      });
      return;
    }
    if (!blob) return;
    upload.current?.abort();
    const controller = new AbortController();
    upload.current = controller;
    setPhoto({ status: "checking", blob });
    try {
      const receipt = await uploadPhoto(blob, "report", controller.signal);
      if (!controller.signal.aborted) setPhoto({ status: "ready", blob, receipt });
    } catch (err) {
      if (controller.signal.aborted) return;
      const message =
        err instanceof RequestError && err.code === "ai_generated_photo"
          ? t("report.aiBlocked")
          : err instanceof RequestError && err.code === "offline"
            ? t("offline")
            : (err as Error).message;
      setPhoto({ status: "error", blob, message });
    }
  }

  async function submit() {
    setError("");
    if (!category) return setError(t("report.needCategory"));
    if (photo.status !== "ready") return setError(t("report.needPhoto"));
    if (!pin) return setError(t("report.needPin"));
    if (description.trim().length < 5) return setError(t("report.needDesc"));
    if (Date.parse(photo.receipt.expires_at) <= Date.now()) {
      setPhoto({ status: "none" });
      return setError(t("report.photoExpired"));
    }
    setSaving(true);
    try {
      const created = await request<Submitted>("/api/v1/reports", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        json: {
          description: description.trim(),
          claimed_category: category,
          media_ids: [photo.receipt.id],
          location: { latitude: pin.latitude, longitude: pin.longitude, confirmed: true },
          location_source: "confirmed_pin",
          address_text: landmark.trim() || undefined,
          language_hint: lang,
        },
      });
      setDone(created);
    } catch (err) {
      if (err instanceof RequestError && err.code === "ai_generated_photo") {
        setPhoto({ status: "error", blob: null, message: t("report.aiBlocked") });
      } else if (err instanceof RequestError && err.status === 410) {
        setPhoto({ status: "none" });
        setError(t("report.photoExpired"));
      } else {
        setError(err instanceof RequestError && err.code === "offline" ? t("offline") : (err as Error).message);
      }
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setDone(null);
    setCategory("");
    setPhoto({ status: "none" });
    setDescription("");
    setLandmark("");
    setError("");
    void locate(true);
  }

  if (done)
    return (
      <Screen title={t("report.title")}>
        <div className="card done-card">
          <CheckCircle2 size={48} className="good" />
          <h2>{t("report.done")}</h2>
          <p className="ref">{t("report.ref", { ref: done.public_reference })}</p>
          <p className="muted">{t("report.doneNote")}</p>
          <button className="btn btn-primary" onClick={onViewMine}>
            {t("report.viewMine")}
          </button>
          <button className="btn btn-quiet" onClick={reset}>
            {t("report.another")}
          </button>
        </div>
      </Screen>
    );

  return (
    <Screen
      title={t("report.title")}
      footer={
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary btn-block" onClick={submit} disabled={saving || photo.status === "checking"}>
            {saving ? t("report.submitting") : t("report.submit")}
          </button>
        </>
      }
    >
      <section className="card">
        <h2 className="section-title">1. {t("report.what")}</h2>
        <div className="category-grid">
          {CATEGORIES.map(({ code, icon: Icon }) => (
            <button
              key={code}
              className={`category ${category === code ? "chosen" : ""} cat-${code}`}
              aria-pressed={category === code}
              onClick={() => setCategory(code)}
            >
              <Icon size={22} />
              <span>{t(`cat.${code}`)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="section-title">2. {t("report.photo")}</h2>
        {photo.status !== "none" && photo.blob && (
          <div className="photo-preview">
            <BlobImage blob={photo.blob} alt={t("report.photo")} />
            <div className={`photo-status photo-${photo.status}`} role="status">
              {photo.status === "checking" && (
                <>
                  <LoaderCircle className="spin" size={16} /> {t("report.checking")}
                </>
              )}
              {photo.status === "ready" && (
                <>
                  <CheckCircle2 size={16} /> {t("report.photoOk")}
                </>
              )}
            </div>
          </div>
        )}
        {photo.status === "error" && (
          <p className="form-error" role="alert">
            {photo.message}
          </p>
        )}
        <div className="demo-row">
          <button className="btn btn-outline" onClick={() => addPhoto("camera")}>
            <Camera size={18} /> {t("report.takePhoto")}
          </button>
          <button className="btn btn-outline" onClick={() => addPhoto("gallery")}>
            <ImagePlus size={18} /> {t("report.gallery")}
          </button>
        </div>
      </section>

      <section className="card">
        <h2 className="section-title">3. {t("report.where")}</h2>
        <MapView center={center} pin={pin} onPick={setPin} />
        <p className="hint">{t("report.dragPin")}</p>
        <button className="btn btn-quiet" onClick={() => locate()} disabled={locating}>
          <LocateFixed size={18} /> {locating ? t("report.locating") : t("report.useGps")}
        </button>
        <label className="field-label" htmlFor="landmark">
          {t("report.landmark")}
        </label>
        <input
          id="landmark"
          value={landmark}
          maxLength={200}
          placeholder={t("report.landmarkPh")}
          onChange={(e) => setLandmark(e.target.value)}
        />
      </section>

      <section className="card">
        <h2 className="section-title">4. {t("report.describe")}</h2>
        <textarea
          aria-label={t("report.describe")}
          rows={4}
          maxLength={2000}
          value={description}
          placeholder={t("report.describePh")}
          onChange={(e) => setDescription(e.target.value)}
        />
      </section>
    </Screen>
  );
}
