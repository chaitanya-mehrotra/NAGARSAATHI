import { useState } from "react";
import { ChevronRight, ClipboardList, LocateFixed, MapPin, ThumbsUp } from "lucide-react";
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
