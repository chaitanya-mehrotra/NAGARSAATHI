import { useEffect, useId, useRef } from "react";
import { useI18n } from "../i18n";

export const WALKTHROUGH_STOPS = [
  { key: "welcome", page: null, slot: "top" },
  { key: "nearby", page: "Complaint Map", slot: "nearby" },
  { key: "pins", page: "Complaint Map", slot: "map" },
  { key: "heatmap", page: "Complaint Map", slot: "map" },
  { key: "report", page: "Report Issue", slot: "report" },
  { key: "track", page: "My Reports", slot: "map" },
] as const;

export function walkthroughStorageKey(citizenId: string) {
  return `nagarsaathi.citizen-walkthrough.${citizenId}`;
}

export function CitizenWalkthrough({
  index,
  title,
  description,
  destination,
  onNavigate,
  onStep,
  onDismiss,
}: {
  index: number;
  title: string;
  description: string;
  destination?: string;
  onNavigate: () => void;
  onStep: (index: number) => void;
  onDismiss: () => void;
}) {
  const { t, lang, setLang } = useI18n();
  const labelId = useId();
  const descriptionId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const last = index === WALKTHROUGH_STOPS.length - 1;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest(".citizen-walkthrough")?.scrollIntoView?.({ block: "start" });
  }, [index]);

  return (
    <section
      className="citizen-walkthrough"
      role="dialog"
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onDismiss();
        }
      }}
    >
      <div className="walkthrough-header">
        <p aria-live="polite">
          {t("walkthrough.progress", { current: index + 1, total: WALKTHROUGH_STOPS.length })}
        </p>
        <div className="lang-switch" role="group" aria-label={t("lang.label")}>
          <button type="button" lang="en" aria-label="English" aria-pressed={lang === "en"}
            className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>EN</button>
          <button type="button" lang="kn" aria-pressed={lang === "kn"}
            className={lang === "kn" ? "active" : ""} onClick={() => setLang("kn")}>ಕನ್ನಡ</button>
        </div>
      </div>
      <h2 ref={heading} id={labelId} tabIndex={-1}>{title}</h2>
      <p id={descriptionId} className="walkthrough-description">{description}</p>
      {destination && (
        <button type="button" className="secondary" onClick={onNavigate}>
          {t("walkthrough.open", { page: destination })}
        </button>
      )}
      <div className="walkthrough-actions">
        <button type="button" className="text-button" onClick={onDismiss}>
          {t("walkthrough.skip")}
        </button>
        <div>
          <button type="button" className="secondary" disabled={index === 0}
            onClick={() => onStep(index - 1)}>{t("walkthrough.back")}</button>
          <button type="button" className="primary" onClick={() => last ? onDismiss() : onStep(index + 1)}>
            {t(last ? "walkthrough.done" : "walkthrough.next")}
          </button>
        </div>
      </div>
    </section>
  );
}
