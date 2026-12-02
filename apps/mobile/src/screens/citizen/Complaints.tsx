import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Camera, CheckCircle2, ChevronRight, ClipboardList, HardHat, LocateFixed, MapPin, MessageSquare, Star, ThumbsUp } from "lucide-react";
import { request } from "../../api";
import { relative, useI18n } from "../../i18n";
import { currentPosition } from "../../native";
import {
  AuthImage,
  Empty,
  ErrorNote,
  PriorityChip,
  Screen,
  Spinner,
  StatusChip,
  useLoad,
} from "../../components/ui";
import { MapView } from "../../components/MapView";

export interface RepairItem {
  id: string;
  repaired_at: string;
  notes: string;
  verification_state: string;
  photo_urls: string[];
  operator_name?: string | null;
  distance_from_issue_m?: number | null;
  far_from_issue?: boolean;
}

export interface WorkSummary {
  issue_id: string;
  issue_status: string;
  assigned_operator_name: string | null;
  assigned_team: string | null;
  repairs: RepairItem[];
}

export interface ReviewItem {
  id: string;
  reviewer_name: string;
  rating: number;
  satisfied: boolean;
  comment: string;
  updated_at: string;
  is_mine: boolean;
}

export interface CitizenReviewsSummary {
  average_rating: number | null;
  count: number;
  can_review: boolean;
  my_review: ReviewItem | null;
  items: ReviewItem[];
}

export interface Complaint {
  id: string;
  public_reference: string;
  description: string;
  issue_type: string;
  status: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  photo_url: string | null;
  area_name?: string | null;
  upvote_count: number;
  upvoted: boolean;
  can_upvote: boolean;
  priority_band?: string | null;
  duplicate_count?: number;
  address_text?: string | null;
  assigned_worker_name?: string | null;
  review_avg?: number | null;
  review_count?: number | null;
  work?: WorkSummary | null;
  citizen_reviews?: CitizenReviewsSummary | null;
}

function ComplaintCard({
  item,
  onOpen,
  onVote,
  voting,
}: {
  item: Complaint;
  onOpen?: () => void;
  onVote?: (upvoted: boolean) => void;
  voting?: boolean;
}) {
  const { t, locale } = useI18n();
  return (
    <article className="card complaint">
      <button className="complaint-main" onClick={onOpen} disabled={!onOpen}>
        {item.photo_url ? (
          <AuthImage src={item.photo_url} alt={t(`cat.${item.issue_type}`)} className="thumb" />
        ) : (
          <div className="thumb photo-missing" />
        )}
        <div className="complaint-text">
          <div className="row-between">
            <strong>{t(`cat.${item.issue_type}`)}</strong>
            <StatusChip status={item.status} />
          </div>
          <p className="clamp">{item.description}</p>
          <p className="meta">
            {item.public_reference} · {relative(item.created_at, locale)}
            {item.area_name ? ` · ${item.area_name}` : ""}
            {item.assigned_worker_name ? ` · ${item.assigned_worker_name}` : ""}
            {item.review_avg != null ? ` · ★ ${Number(item.review_avg).toFixed(1)}` : ""}
          </p>
        </div>
        {onOpen && <ChevronRight size={18} className="muted" />}
      </button>
      {onVote && (
        <div className="complaint-actions">
          <span className="meta">{t("detail.upvotes", { n: item.upvote_count })}</span>
          {item.can_upvote && (
            <button
              className={`btn btn-small ${item.upvoted ? "btn-primary" : "btn-outline"}`}
              aria-pressed={item.upvoted}
              disabled={voting}
              onClick={() => onVote(!item.upvoted)}
            >
              <ThumbsUp size={16} /> {item.upvoted ? t("nearby.upvoted") : t("nearby.upvote")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export function MyComplaints({ onReport }: { onReport: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const list = useLoad(
    (signal) =>
      request<{ items: Complaint[] }>("/api/v1/complaints?mine=true&sort=newest&limit=40", { signal }),
    [],
  );
  if (open) return <ComplaintDetail id={open} onBack={() => (setOpen(null), list.reload())} />;
  const items = list.data?.items ?? [];
  return (
    <Screen title={t("tab.mine")}>
      {list.loading && !list.data ? (
        <Spinner />
      ) : list.error ? (
        <ErrorNote error={list.error} onRetry={list.reload} />
      ) : items.length === 0 ? (
        <Empty icon={<ClipboardList size={32} />} text={t("mine.empty")}>
          <button className="btn btn-primary" onClick={onReport}>
            {t("mine.reportFirst")}
          </button>
        </Empty>
      ) : (
        items.map((item) => <ComplaintCard key={item.id} item={item} onOpen={() => setOpen(item.id)} />)
      )}
    </Screen>
  );
}

interface TimelineEvent {
  occurred_at: string;
  action: string;
  to_state?: string | null;
}

export function ComplaintDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, locale } = useI18n();
  const detail = useLoad((signal) => request<Complaint>(`/api/v1/complaints/${id}`, { signal }), [id]);
  const history = useLoad(
    (signal) => request<{ events: TimelineEvent[] }>(`/api/v1/reports/${id}/history`, { signal }),
    [id],
  );
  const item = detail.data;
  const [reviewsOverride, setReviewsOverride] = useState<CitizenReviewsSummary | null>(null);
  const reviews = reviewsOverride ?? item?.citizen_reviews ?? null;

  const [rating, setRating] = useState<number>(5);
  const [satisfied, setSatisfied] = useState<boolean>(true);
  const [comment, setComment] = useState<string>("");
  const [reviewBusy, setReviewBusy] = useState<boolean>(false);
  const [reviewStatus, setReviewStatus] = useState<string>("");
  const [reviewError, setReviewError] = useState<string>("");

  useEffect(() => {
    setReviewsOverride(null);
    setReviewStatus("");
    setReviewError("");
  }, [id]);

  useEffect(() => {
    if (reviews?.my_review) {
      setRating(reviews.my_review.rating);
      setSatisfied(reviews.my_review.satisfied);
      setComment(reviews.my_review.comment ?? "");
    } else {
      setRating(5);
      setSatisfied(true);
      setComment("");
    }
  }, [reviews?.my_review?.id, reviews?.my_review?.updated_at]);

  async function submitReview(event: FormEvent) {
    event.preventDefault();
    setReviewBusy(true);
    setReviewStatus("");
    setReviewError("");
    try {
      const updated = await request<CitizenReviewsSummary>(`/api/v1/complaints/${id}/citizen-review`, {
        method: "POST",
        json: { rating, satisfied, comment: comment.trim() },
      });
      setReviewsOverride(updated);
      setReviewStatus(t("detail.reviewSaved"));
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : t("error"));
    } finally {
      setReviewBusy(false);
    }
  }

  return (
    <Screen title={item?.public_reference ?? t("loading")} onBack={onBack}>
      {detail.loading && !item ? (
        <Spinner />
      ) : detail.error ? (
        <ErrorNote error={detail.error} onRetry={detail.reload} />
      ) : item ? (
        <>
          {item.photo_url && (
            <AuthImage src={item.photo_url} alt={t(`cat.${item.issue_type}`)} className="hero" />
          )}
          <div className="card">
            <div className="row-between">
              <h2>{t(`cat.${item.issue_type}`)}</h2>
              <StatusChip status={item.status} />
            </div>
            <p>{item.description}</p>
            <p className="meta">
              {t("detail.reported", { when: relative(item.created_at, locale) })}
              {item.address_text ? ` · ${item.address_text}` : ""}
            </p>
            <div className="chip-row">
              <PriorityChip band={item.priority_band} />
              {!!item.duplicate_count && (
                <span className="chip chip-muted">{item.duplicate_count === 1 ? t("detail.othersOne") : t("detail.others", { n: item.duplicate_count })}</span>
              )}
              <span className="chip chip-muted">{t("detail.upvotes", { n: item.upvote_count ?? 0 })}</span>
            </div>
          </div>

          {/* Assigned worker & after-fix photos */}
          {item.work && (
            <div className="card">
              <h2 className="section-title">
                <Camera size={16} /> {t("detail.afterPhotos")}
              </h2>
              {item.work.assigned_operator_name && (
                <p className="meta">
                  <HardHat size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                  {t("detail.assignedTo", { name: item.work.assigned_operator_name })}
                  {item.work.assigned_team ? ` · ${item.work.assigned_team}` : ""}
                </p>
              )}
              {item.work.repairs.length === 0 ? (
                <p className="muted">{t("detail.noAfterPhotos")}</p>
              ) : (
                item.work.repairs.map((repair) => (
                  <div key={repair.id} className="review-item">
                    <p className="meta">
                      {repair.operator_name ?? item.work?.assigned_operator_name ?? "—"} ·{" "}
                      {relative(repair.repaired_at, locale)}
                    </p>
                    {repair.notes && <p>{repair.notes}</p>}
                    <div className="after-photo-grid">
                      {repair.photo_urls.map((p) => (
                        <AuthImage key={p} src={p} alt={t("detail.afterPhotos")} className="after-photo-tile" />
                      ))}
                    </div>
                    {repair.distance_from_issue_m != null && (
                      <p className="meta">
                        {repair.far_from_issue ? (
                          <AlertTriangle size={13} style={{ verticalAlign: "-2px", marginRight: 4, color: "var(--warn)" }} />
                        ) : (
                          <MapPin size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                        )}
                        {t(repair.far_from_issue ? "detail.distanceFar" : "detail.distanceNear", {
                          m: Math.round(repair.distance_from_issue_m),
                        })}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Citizen reviews + rating form once worker proof is uploaded */}
          {reviews && (
            <div className="card">
              <div className="review-head">
                <h2 className="section-title">
                  <MessageSquare size={16} /> {t("detail.reviews")}
                </h2>
                {reviews.average_rating != null && (
                  <span className="chip chip-muted">
                    ★ {t("detail.avgRating", { avg: reviews.average_rating.toFixed(1), count: reviews.count })}
                  </span>
                )}
              </div>

              {reviews.can_review && (
                <form onSubmit={submitReview} className="stack">
                  <strong className="sub-title">
                    {reviews.my_review ? t("detail.updateReview") : t("detail.rateTitle")}
                  </strong>
                  <div className="star-row" role="radiogroup">
                    {[1, 2, 3, 4, 5].map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`star-pill${rating >= value ? " active" : ""}`}
                        onClick={() => setRating(value)}
                        aria-label={`${value} / 5`}
                      >
                        <Star size={14} fill={rating >= value ? "currentColor" : "none"} /> {value}
                      </button>
                    ))}
                  </div>
                  <p className="field-label">{t("detail.satisfied")}</p>
                  <div className="demo-row">
                    <button
                      type="button"
                      className={`btn btn-small ${satisfied ? "btn-primary" : "btn-outline"}`}
                      onClick={() => setSatisfied(true)}
                    >
                      <CheckCircle2 size={14} /> {t("detail.satisfiedYes")}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-small ${!satisfied ? "btn-danger" : "btn-outline"}`}
                      onClick={() => setSatisfied(false)}
                    >
                      {t("detail.satisfiedNo")}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={t("detail.commentPh")}
                  />
                  <button className="btn btn-primary" disabled={reviewBusy}>
                    {t("detail.submitReview")}
                  </button>
                  {reviewStatus && <p className="meta" style={{ color: "var(--resolved)" }}>{reviewStatus}</p>}
                  {reviewError && <p className="form-error" role="alert">{reviewError}</p>}
                </form>
              )}

              {reviews.items.length === 0 ? (
                <p className="muted">{t("detail.noReviews")}</p>
              ) : (
                reviews.items.map((rev) => (
                  <div key={rev.id} className="review-item">
                    <div className="review-head">
                      <strong>{rev.reviewer_name}</strong>
                      <span className="meta">
                        {"★".repeat(rev.rating)} ·{" "}
                        {rev.satisfied ? t("detail.satisfiedBadge") : t("detail.unsatisfiedBadge")}
                      </span>
                    </div>
                    {rev.comment && <p>{rev.comment}</p>}
                    <span className="meta">{relative(rev.updated_at, locale)}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {item.latitude != null && item.longitude != null && (
            <div className="card flush">
              <MapView
                center={{ latitude: item.latitude, longitude: item.longitude }}
                pin={{ latitude: item.latitude, longitude: item.longitude }}
                height={170}
              />
            </div>
          )}
          <div className="card">
            <h2 className="section-title">{t("detail.progress")}</h2>
            {history.loading && !history.data ? (
              <Spinner />
            ) : history.data?.events.length ? (
              <ol className="timeline">
                {history.data.events.map((event, index) => (
                  <li key={index}>
                    <strong>{t(`ev.${event.action}`)}</strong>
                    <span className="meta">{relative(event.occurred_at, locale)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">{t("detail.noTimeline")}</p>
            )}
          </div>
        </>
      ) : null}
    </Screen>
  );
}

export function Nearby() {
  const { t } = useI18n();
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locError, setLocError] = useState("");
  const [locating, setLocating] = useState(false);
  const [voting, setVoting] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [items, setItems] = useState<Complaint[] | null>(null);
  const radius = 2;
  const list = useLoad(
    async (signal) => {
      if (!here) return null;
      const params = new URLSearchParams({
        latitude: String(here.latitude),
        longitude: String(here.longitude),
        radius_km: String(radius),
        sort: "priority",
        limit: "40",
      });
      const data = await request<{ items: Complaint[] }>(`/api/v1/complaints?${params}`, { signal });
      setItems(data.items);
      return data.items;
    },
    [here?.latitude, here?.longitude],
  );

  if (openId) {
    return <ComplaintDetail id={openId} onBack={() => (setOpenId(null), list.reload())} />;
  }

  async function locate() {
    setLocating(true);
    setLocError("");
    try {
      const p = await currentPosition();
      setHere({ latitude: p.latitude, longitude: p.longitude });
    } catch {
      setLocError(t("nearby.denied"));
    } finally {
      setLocating(false);
    }
  }

  async function vote(id: string, upvoted: boolean) {
    setVoting(id);
    try {
      const result = await request<{ upvote_count: number; upvoted: boolean }>(
        `/api/v1/complaints/${id}/upvote`,
        { method: "PUT", json: { upvoted } },
      );
      setItems((current) => current?.map((c) => (c.id === id ? { ...c, ...result } : c)) ?? null);
    } catch {
      // The button stays as it was; a reload shows the true count.
    } finally {
      setVoting(null);
    }
  }

  return (
    <Screen title={t("nearby.title")}>
      {!here ? (
        <Empty icon={<MapPin size={32} />} text={locError || t("nearby.locate")}>
          <button className="btn btn-primary" onClick={locate} disabled={locating}>
            <LocateFixed size={18} /> {locating ? t("report.locating") : t("nearby.locate")}
          </button>
        </Empty>
      ) : (
        <>
          <div className="card flush">
            <MapView center={here} me={here} height={170} zoom={14} />
          </div>
          <p className="meta pad">{t("nearby.radius", { km: radius })}</p>
          {list.loading && !items ? (
            <Spinner />
          ) : list.error ? (
            <ErrorNote error={list.error} onRetry={list.reload} />
          ) : !items?.length ? (
            <Empty icon={<MapPin size={32} />} text={t("nearby.empty")} />
          ) : (
            items.map((item) => (
              <ComplaintCard
                key={item.id}
                item={item}
                onOpen={() => setOpenId(item.id)}
                voting={voting === item.id}
                onVote={(upvoted) => vote(item.id, upvoted)}
              />
            ))
          )}
        </>
      )}
    </Screen>
  );
}
