import { useEffect, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, MapPin, MessageSquare, Star } from "lucide-react";
import { useI18n } from "../i18n";
import { submitCitizenReview, type CitizenReviewsSummary } from "../services";
import { EvidencePhoto, type WorkInfo } from "./FieldWork";

interface RepairReviewsProps {
  reportId: string;
  work?: WorkInfo | null;
  citizenReviews?: CitizenReviewsSummary | null;
  isStaff: boolean;
  onSubmitted: (updated: CitizenReviewsSummary) => void;
}

/**
 * Displays worker after-fix photo proof (to both citizens and admin) and citizen reviews,
 * plus a citizen feedback form once a repair after-photo has been uploaded.
 */
export function RepairReviews({
  reportId,
  work,
  citizenReviews,
  isStaff,
  onSubmitted,
}: RepairReviewsProps) {
  const { t, locale } = useI18n();
  const repairs = work?.repairs ?? [];
  const summary = citizenReviews ?? null;

  const [rating, setRating] = useState<number>(summary?.my_review?.rating ?? 5);
  const [satisfied, setSatisfied] = useState<boolean>(summary?.my_review?.satisfied ?? true);
  const [comment, setComment] = useState<string>(summary?.my_review?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setRating(summary?.my_review?.rating ?? 5);
    setSatisfied(summary?.my_review?.satisfied ?? true);
    setComment(summary?.my_review?.comment ?? "");
    setStatusMsg("");
    setErrorMsg("");
  }, [reportId, summary?.my_review?.id, summary?.my_review?.updated_at]);

  if (!work && !summary) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const updated = await submitCitizenReview(reportId, {
        rating,
        satisfied,
        comment: comment.trim(),
      });
      setStatusMsg(t("reviews.submittedToast"));
      onSubmitted(updated);
    } catch (err: any) {
      setErrorMsg(err?.message || t("work.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="field-work" aria-label={t("reviews.sectionTitle")}>
      <div className="field-work-head">
        <h3>
          <Camera size={16} /> {t("reviews.sectionTitle")}
        </h3>
        {summary?.average_rating != null && (
          <span className="score-chip routine" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Star size={13} fill="currentColor" />
            {t("reviews.avgRating", {
              avg: summary.average_rating.toFixed(1),
              count: summary.count,
            })}
          </span>
        )}
      </div>

      {/* Citizen view shows worker & after-photos here too (Admin already gets FieldWork panel above) */}
      {!isStaff && work && (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {work.assigned_operator_name
              ? t("work.assignedTo", { name: work.assigned_operator_name })
              : t("work.unassigned")}
            {work.assigned_team ? ` · ${t("work.team")}: ${work.assigned_team}` : ""}
          </p>

          <div className="evidence">
            <h4>{t("reviews.afterPhotosHeading")}</h4>
            {repairs.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                {t("reviews.noAfterPhotos")}
              </p>
            ) : (
              repairs.map((repair) => (
                <div key={repair.id} style={{ display: "grid", gap: 6 }}>
                  <p className="muted" style={{ margin: 0 }}>
                    {t("work.submittedBy", {
                      name: repair.operator_name ?? "—",
                      when: new Date(repair.repaired_at).toLocaleString(locale),
                    })}
                  </p>
                  {repair.notes && <p style={{ margin: 0 }}>{repair.notes}</p>}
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
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* Citizen review form (shown to signed-in citizens when after-photo proof exists) */}
      {summary?.can_review && (
        <form className="evidence" onSubmit={handleSubmit}>
          <h4 style={{ margin: 0 }}>
            <MessageSquare size={14} />{" "}
            {summary.my_review ? t("reviews.updateReviewTitle") : t("reviews.yourReviewTitle")}
          </h4>

          <div>
            <span className="field-label">{t("reviews.ratingLabel")}</span>
            <div className="star-rating" role="radiogroup" aria-label={t("reviews.ratingLabel")}>
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`star-btn${rating >= value ? " active" : ""}`}
                  onClick={() => setRating(value)}
                  aria-label={`${value} / 5`}
                >
                  <Star size={14} fill={rating >= value ? "currentColor" : "none"} />
                  <span>{value}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="field-label">{t("reviews.satisfiedLabel")}</span>
            <div className="drawer-actions">
              <button
                type="button"
                className={satisfied ? "primary" : "ghost"}
                onClick={() => setSatisfied(true)}
              >
                <CheckCircle2 size={14} /> {t("reviews.satisfiedYes")}
              </button>
              <button
                type="button"
                className={!satisfied ? "danger-ghost" : "ghost"}
                onClick={() => setSatisfied(false)}
              >
                {t("reviews.satisfiedNo")}
              </button>
            </div>
          </div>

          <label className="field-full">
            <span>{t("reviews.commentLabel")}</span>
            <textarea
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t("reviews.commentPh")}
            />
          </label>

          <div className="drawer-actions">
            <button className="primary" type="submit" disabled={busy}>
              {t("reviews.submitBtn")}
            </button>
          </div>
          {statusMsg && (
            <p role="status" className="field-hint" style={{ color: "#1f5a3c" }}>
              {statusMsg}
            </p>
          )}
          {errorMsg && (
            <p role="alert" className="field-hint" style={{ color: "var(--critical)" }}>
              {errorMsg}
            </p>
          )}
        </form>
      )}

      {/* Existing citizen reviews list (visible to admin and citizens) */}
      {summary && (
        <div className="evidence">
          <h4 style={{ margin: 0 }}>{t("reviews.citizenHeading")}</h4>
          {summary.items.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {t("reviews.noReviews")}
            </p>
          ) : (
            <div className="review-list">
              {summary.items.map((item) => (
                <article key={item.id} className="review-card">
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>{item.reviewer_name}</strong>
                    <span className="star-rating">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          size={12}
                          fill={item.rating >= s ? "#d99b1e" : "none"}
                          color={item.rating >= s ? "#d99b1e" : "#8b95a5"}
                        />
                      ))}
                      <span
                        className="score-chip routine"
                        style={{
                          marginLeft: 6,
                          background: item.satisfied ? "#eef6f0" : "#fdf2f2",
                          color: item.satisfied ? "#1f5a3c" : "var(--critical)",
                        }}
                      >
                        {item.satisfied ? t("reviews.satisfiedBadge") : t("reviews.unsatisfiedBadge")}
                      </span>
                    </span>
                  </div>
                  {item.comment && <p style={{ margin: 0 }}>{item.comment}</p>}
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    {new Date(item.updated_at).toLocaleString(locale)}
                  </span>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
