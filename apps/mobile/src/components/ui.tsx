import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ImageOff, LoaderCircle } from "lucide-react";
import { fetchPhoto } from "../api";
import { useI18n } from "../i18n";

/** A photo served by the API. Photos need the bearer token, so they are fetched as blobs. */
export function AuthImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    fetchPhoto(src, controller.signal)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((error) => {
        if (error?.name !== "AbortError") setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);
  if (failed)
    return (
      <div className={`photo photo-missing ${className ?? ""}`} role="img" aria-label={alt}>
        <ImageOff size={22} />
      </div>
    );
  if (!url) return <div className={`photo photo-loading ${className ?? ""}`} aria-busy="true" />;
  return <img className={`photo ${className ?? ""}`} src={url} alt={alt} />;
}

/** A local photo the person just took, before it is uploaded. */
export function BlobImage({ blob, alt, className }: { blob: Blob; alt: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  return url ? <img className={`photo ${className ?? ""}`} src={url} alt={alt} /> : null;
}

const STATUS_TONE: Record<string, string> = {
  awaiting_review: "wait",
  open: "info",
  assigned: "info",
  reopened: "warn",
  in_progress: "progress",
  resolution_pending: "wait",
  resolved: "good",
  out_of_scope: "muted",
  rejected: "bad",
};

export function StatusChip({ status }: { status: string }) {
  const { t } = useI18n();
  return <span className={`chip chip-${STATUS_TONE[status] ?? "muted"}`}>{t(`status.${status}`)}</span>;
}

export function PriorityChip({ band }: { band?: string | null }) {
  if (!band) return null;
  return <span className={`chip chip-band-${band}`}>{band}</span>;
}

/** A full-height screen with a sticky title bar. */
export function Screen({
  title,
  onBack,
  action,
  children,
  footer,
}: {
  title: string;
  onBack?: () => void;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section className="screen">
      <header className="bar">
        {onBack && (
          <button className="icon-btn" onClick={onBack} aria-label={t("back")}>
            <ArrowLeft size={22} />
          </button>
        )}
        <h1>{title}</h1>
        {action}
      </header>
      <div className="screen-body">{children}</div>
      {footer && <footer className="screen-footer">{footer}</footer>}
    </section>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="center-note" role="status">
      <LoaderCircle className="spin" size={22} />
      <span>{label ?? t("loading")}</span>
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const offline = (error as { code?: string })?.code === "offline";
  const message = offline ? t("offline") : (error as Error)?.message || t("error");
  return (
    <div className="error-note" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button className="btn btn-quiet" onClick={onRetry}>
          {t("retry")}
        </button>
      )}
    </div>
  );
}

export function Empty({ icon, text, children }: { icon: ReactNode; text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <p>{text}</p>
      {children}
    </div>
  );
}

/** Small data hook: load on mount and when deps change, with a manual reload. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: undefined }));
    load(controller.signal)
      .then((data) => !controller.signal.aborted && setState({ data, loading: false }))
      .catch((error) => {
        if (!controller.signal.aborted) setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}
