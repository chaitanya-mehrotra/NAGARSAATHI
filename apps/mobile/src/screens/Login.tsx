import { useEffect, useState, type FormEvent } from "react";
import { HardHat, Server, User } from "lucide-react";
import {
  normalizePhoneNumber,
  PhoneOtpError,
  sendPhoneOtp,
  verifyPhoneOtp,
} from "@nagarsaathi/shared/phoneAuth";
import { apiBase, RequestError, setApiBase } from "../api";
import { getAuthOptions, loginWithDemo, loginWithPhone, type AuthOptions, type DemoWorkerOption } from "../auth";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "./Profile";

const FALLBACK_DEMO_WORKERS: DemoWorkerOption[] = [
  { key: "pothole_1", account_type: "worker:pothole_1", name: "Pothole Worker 1", team: "Roads & Potholes", categories: ["pothole", "both"] },
  { key: "pothole_2", account_type: "worker:pothole_2", name: "Pothole Worker 2", team: "Roads & Potholes", categories: ["pothole", "both"] },
  { key: "waterlogging_1", account_type: "worker:waterlogging_1", name: "Waterlogging Worker 1", team: "Drainage & Waterlogging", categories: ["waterlogging", "both"] },
  { key: "waterlogging_2", account_type: "worker:waterlogging_2", name: "Waterlogging Worker 2", team: "Drainage & Waterlogging", categories: ["waterlogging", "both"] },
  { key: "electrical", account_type: "worker:electrical", name: "Electrical & Poles Worker", team: "Electrical & Lighting", categories: ["electric_pole_fallen", "streetlight_failure"] },
  { key: "garbage", account_type: "worker:garbage", name: "Sanitation & Garbage Worker", team: "Solid Waste", categories: ["garbage_accumulation"] },
  { key: "civic", account_type: "worker:civic", name: "Sewage & Civic Worker", team: "Drainage & Civic", categories: ["sewage_overflow", "other_civic_issue"] },
];

const OTP_ERRORS: Record<string, string> = {
  invalid_number: "phone.invalid",
  invalid_code: "phone.badCode",
  expired_code: "phone.expired",
  rate_limit: "phone.rateLimit",
  delivery_failed: "phone.failed",
  verify_failed: "phone.badCode",
};

export function Login() {
  const { t } = useI18n();
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [optionsError, setOptionsError] = useState<unknown>(null);
  const [phone, setPhone] = useState("");
  const [e164, setE164] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [server, setServer] = useState(apiBase());
  const [showServer, setShowServer] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setOptionsError(null);
    getAuthOptions()
      .then((o) => active && setOptions(o))
      .catch((e) => active && setOptionsError(e));
    return () => {
      active = false;
    };
  }, [attempt]);

  const phoneConfig =
    options?.supabase_url && options.supabase_publishable_key
      ? { supabaseUrl: options.supabase_url, supabasePublishableKey: options.supabase_publishable_key }
      : null;

  function explain(err: unknown) {
    if (err instanceof PhoneOtpError) return t(OTP_ERRORS[err.code] ?? "phone.failed");
    if (err instanceof RequestError) {
      if (err.code === "offline") return t("offline");
      if (err.status === 403) return t("login.staffOnly");
      return err.message;
    }
    return t("error");
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const normalized = normalizePhoneNumber(phone);
    if (!normalized.ok) {
      setError(t("phone.invalid"));
      return;
    }
    if (!phoneConfig) return;
    setBusy(true);
    setError("");
    try {
      await sendPhoneOtp(phoneConfig, normalized.e164);
      setE164(normalized.e164);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!phoneConfig) return;
    setBusy(true);
    setError("");
    try {
      const supabaseToken = await verifyPhoneOtp(phoneConfig, e164, code.trim());
      await loginWithPhone(supabaseToken);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  async function demo(kind: string) {
    setBusy(true);
    setError("");
    try {
      await loginWithDemo(kind);
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  function saveServer(event: FormEvent) {
    event.preventDefault();
    setApiBase(server);
    setServer(apiBase());
    setShowServer(false);
    setOptions(null);
    setAttempt((n) => n + 1);
  }

  return (
    <main className="login">
      <div className="login-top">
        <LanguageSwitch />
      </div>
      <div className="login-brand">
        <img src="./icon.svg" alt="" width={64} height={64} />
        <h1>{t("app.name")}</h1>
        <p>{t("login.tagline")}</p>
      </div>

      <div className="card login-card">
        {optionsError ? (
          <div className="error-note" role="alert">
            <p>{explain(optionsError)}</p>
            <button className="btn btn-quiet" onClick={() => setAttempt((n) => n + 1)}>
              {t("retry")}
            </button>
          </div>
        ) : !options ? (
          <p className="muted" role="status">
            {t("loading")}
          </p>
        ) : !phoneConfig ? (
          <p className="muted">{t("login.phoneUnavailable")}</p>
        ) : !e164 ? (
          <form onSubmit={send} className="stack">
            <label className="field-label" htmlFor="phone">
              {t("login.phone")}
            </label>
            <div className="phone-input">
              <span>+91</span>
              <input
                id="phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            </div>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? t("login.sending") : t("login.sendCode")}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} className="stack">
            <p className="muted">{t("login.codeSent", { phone: e164 })}</p>
            <label className="field-label" htmlFor="code">
              {t("login.code")}
            </label>
            <input
              id="code"
              className="code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              required
            />
            <button className="btn btn-primary" disabled={busy || code.length < 6}>
              {busy ? t("login.verifying") : t("login.verify")}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                setE164("");
                setCode("");
                setError("");
              }}
            >
              {t("login.changeNumber")}
            </button>
          </form>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="hint">
          <HardHat size={15} /> {t("login.workerNote")}
        </p>
      </div>

      {options?.demo_enabled && (
        <div className="card login-card">
          <h2 className="section-title">{t("login.demo")}</h2>
          <div className="demo-row">
            <button className="btn btn-outline" disabled={busy} onClick={() => demo("citizen")}>
              <User size={18} /> {t("login.demoCitizen")}
            </button>
            <button className="btn btn-outline" disabled={busy} onClick={() => demo("worker")}>
              <HardHat size={18} /> {t("login.demoWorker")}
            </button>
          </div>
          <p className="field-label" style={{ marginTop: 4 }}>{t("login.demoWorkers")}</p>
          <div className="demo-workers-grid">
            {(options.demo_workers && options.demo_workers.length > 0
              ? options.demo_workers
              : FALLBACK_DEMO_WORKERS
            ).map((w) => (
              <button
                key={w.key}
                type="button"
                className="btn btn-outline demo-worker-btn"
                disabled={busy}
                onClick={() => demo(w.account_type)}
              >
                <strong>{w.name}</strong>
                <span className="meta">{w.team}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="server-row">
        {showServer ? (
          <form onSubmit={saveServer} className="card stack">
            <label className="field-label" htmlFor="server">
              {t("login.server")}
            </label>
            <input
              id="server"
              type="url"
              inputMode="url"
              placeholder="https://nagarsaathi-api.onrender.com"
              value={server}
              onChange={(e) => setServer(e.target.value)}
            />
            <p className="hint">{t("login.serverHint")}</p>
            <div className="demo-row">
              <button type="button" className="btn btn-quiet" onClick={() => setShowServer(false)}>
                {t("cancel")}
              </button>
              <button className="btn btn-primary">{t("save")}</button>
            </div>
          </form>
        ) : (
          <button className="link-btn" onClick={() => setShowServer(true)}>
            <Server size={14} /> {t("login.server")}: {apiBase() || t("profile.default")}
          </button>
        )}
      </div>
    </main>
  );
}
