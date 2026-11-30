import { Award, LogOut, Phone, Server } from "lucide-react";
import { apiBase, request } from "../api";
import { logout } from "../auth";
import { useI18n } from "../i18n";
import { useSession } from "../session";
import { ErrorNote, Screen, Spinner, useLoad } from "../components/ui";

export function LanguageSwitch() {
  const { lang, setLang } = useI18n();
  return (
    <div className="segmented" role="group" aria-label="Language">
      <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>
        English
      </button>
      <button aria-pressed={lang === "kn"} onClick={() => setLang("kn")}>
        ಕನ್ನಡ
      </button>
    </div>
  );
}

interface Reputation {
  reputation_points: number;
  reputation_tier: "good" | "watch" | "low";
}

/** Citizen profile: who you are, your reputation, language and sign-out. */
export function CitizenProfile() {
  const { t } = useI18n();
  const { user } = useSession();
  const reputation = useLoad((signal) => request<Reputation>("/api/v1/auth/me/reputation", { signal }), []);
  return (
    <Screen title={t("tab.profile")}>
      <div className="card profile-head">
        <div className="avatar">{(user?.name || "?").slice(0, 1).toUpperCase()}</div>
        <div>
          <h2>{user?.name}</h2>
          {user?.phone && (
            <p className="muted">
              <Phone size={14} /> {user.phone}
            </p>
          )}
        </div>
      </div>

      <div className="card">
        <h2 className="section-title">
          <Award size={18} /> {t("profile.reputation")}
        </h2>
        {reputation.loading && !reputation.data ? (
          <Spinner />
        ) : reputation.error ? (
          <ErrorNote error={reputation.error} onRetry={reputation.reload} />
        ) : reputation.data ? (
          <div className="rep">
            <strong>{t("profile.points", { n: reputation.data.reputation_points })}</strong>
            <span className={`chip chip-tier-${reputation.data.reputation_tier}`}>
              {t(`tier.${reputation.data.reputation_tier}`)}
            </span>
          </div>
        ) : null}
      </div>

      <Settings />
    </Screen>
  );
}

/** Language, server and sign-out, shared by the citizen and worker profiles. */
export function Settings() {
  const { t } = useI18n();
  return (
    <>
      <div className="card">
        <h2 className="section-title">{t("profile.language")}</h2>
        <LanguageSwitch />
      </div>
      <p className="hint server-hint">
        <Server size={13} /> {t("profile.server")}: {apiBase() || t("profile.default")}
      </p>
      <button className="btn btn-danger-outline" onClick={() => void logout()}>
        <LogOut size={18} /> {t("profile.signOut")}
      </button>
    </>
  );
}
