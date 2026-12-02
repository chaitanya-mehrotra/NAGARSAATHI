import { HardHat, MapPinned, Phone, Users } from "lucide-react";
import { request } from "../../api";
import { useI18n } from "../../i18n";
import { ErrorNote, Screen, Spinner, useLoad } from "../../components/ui";
import { Settings } from "../Profile";
import type { WorkerProfile as Profile } from "./types";

export function WorkerProfile() {
  const { t, locale } = useI18n();
  const profile = useLoad((signal) => request<Profile>("/api/v1/work/me", { signal }), []);
  const p = profile.data;
  const stats = p?.stats;
  return (
    <Screen title={t("tab.profile")}>
      {profile.loading && !p ? (
        <Spinner />
      ) : profile.error ? (
        <ErrorNote error={profile.error} onRetry={profile.reload} />
      ) : p && stats ? (
        <>
          <div className="card profile-head">
            <div className="avatar worker">
              <HardHat size={26} />
            </div>
            <div>
              <h2>{p.name}</h2>
              <p className="muted">{t("wp.role")}</p>
              {p.phone && (
                <p className="meta">
                  <Phone size={13} /> {p.phone}
                </p>
              )}
            </div>
          </div>

          <div className="card">
            <p className="meta">
              <MapPinned size={14} /> {t("wp.areas")}:{" "}
              {p.areas.length === 0 || p.areas.includes("all") ? t("wp.allAreas") : p.areas.join(", ")}
            </p>
            {p.team && (
              <p className="meta">
                <Users size={14} /> {t("task.team", { team: p.team })}
              </p>
            )}
            <p className="meta">
              {t("wp.joined", { date: new Date(p.joined_at).toLocaleDateString(locale, { dateStyle: "medium" }) })}
            </p>
          </div>

          <div className="card">
            <h2 className="section-title">{t("wp.work")}</h2>
            <div className="stats">
              <Stat value={stats.to_start} label={t("wp.toStart")} />
              <Stat value={stats.in_progress} label={t("wp.inProgress")} />
              <Stat value={stats.awaiting_check} label={t("wp.awaiting")} />
              <Stat value={stats.completed} label={t("wp.completed")} tone="good" />
              <Stat value={stats.completed_30d} label={t("wp.completed30")} />
              <Stat value={stats.sent_back} label={t("wp.sentBack")} tone={stats.sent_back ? "warn" : undefined} />
            </div>
            {stats.avg_turnaround_hours != null && (
              <p className="meta">
                {t("wp.turnaround")}: <strong>{t("wp.hours", { n: stats.avg_turnaround_hours })}</strong>
              </p>
            )}
          </div>
        </>
      ) : null}
      <Settings />
    </Screen>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: "good" | "warn" }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}
