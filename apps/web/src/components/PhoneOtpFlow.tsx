import React, { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, Smartphone } from "lucide-react";
import { useI18n } from "../i18n";
import {
  normalizePhoneNumber,
  PhoneOtpError,
  sendPhoneOtp,
  verifyPhoneOtp,
} from "../phoneAuth";
import { linkPhoneAccount, loginWithPhone, type StoredUser } from "../services";

const RESEND_COOLDOWN_SECONDS = 30;
const COUNTRY_CODES = [
  { code: "+91", label: "IN +91" },
  { code: "+1", label: "US/CA +1" },
  { code: "+44", label: "UK +44" },
  { code: "+65", label: "SG +65" },
  { code: "+971", label: "UAE +971" },
];

export interface PhoneOtpFlowProps {
  mode: "login" | "link";
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  onLoginSuccess?: (res: { access_token: string; user: StoredUser }) => void;
  onLinkSuccess?: (user: StoredUser) => void;
}

export function PhoneOtpFlow({
  mode,
  supabaseUrl,
  supabasePublishableKey,
  onLoginSuccess,
  onLinkSuccess,
}: PhoneOtpFlowProps) {
  const { t } = useI18n();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [countryCode, setCountryCode] = useState("+91");
  const [phoneInput, setPhoneInput] = useState("");
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  if (!supabaseUrl || !supabasePublishableKey) {
    return (
      <div className="error-box" role="alert" style={{ margin: 0 }}>
        {t("phone.notConfigured")}
      </div>
    );
  }

  const config = { supabaseUrl, supabasePublishableKey };

  function mapOtpError(err: unknown): string {
    if (err instanceof PhoneOtpError) {
      if (err.code === "invalid_number") return t("phone.err.invalidNumber");
      if (err.code === "invalid_code") return t("phone.err.invalidCode");
      if (err.code === "expired_code") return t("phone.err.expiredCode");
      if (err.code === "rate_limit") return t("phone.err.rateLimit");
      if (err.code === "delivery_failed") return t("phone.err.deliveryFailed");
      return t("phone.err.verifyFailed");
    }
    if (err instanceof Error && err.message) return err.message;
    return t("phone.err.verifyFailed");
  }

  async function handleSendOtp(e?: React.FormEvent) {
    e?.preventDefault();
    setError("");
    const result = normalizePhoneNumber(phoneInput, countryCode);
    if (!result.ok) {
      setError(t(result.errorKey));
      return;
    }
    setBusy(true);
    try {
      await sendPhoneOtp(config, result.e164);
      setNormalizedPhone(result.e164);
      setOtp("");
      setStep("otp");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(mapOtpError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    if (cooldown > 0 || busy || !normalizedPhone) return;
    setError("");
    setBusy(true);
    try {
      await sendPhoneOtp(config, normalizedPhone);
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(mapOtpError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const digits = otp.replace(/\D/g, "");
    if (digits.length < 6) {
      setError(t("phone.err.invalidCode"));
      return;
    }
    setBusy(true);
    try {
      const supabaseAccessToken = await verifyPhoneOtp(config, normalizedPhone, digits);
      if (mode === "link") {
        const updatedUser = await linkPhoneAccount(supabaseAccessToken);
        onLinkSuccess?.(updatedUser);
      } else {
        const res = await loginWithPhone(supabaseAccessToken);
        onLoginSuccess?.(res);
      }
    } catch (err) {
      setError(mapOtpError(err));
    } finally {
      setBusy(false);
    }
  }

  function handleOtpChange(raw: string) {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setOtp(digits);
    if (error) setError("");
  }

  return (
    <div className="phone-otp-flow">
      {error && (
        <div className="error-box" role="alert" style={{ margin: "0 0 14px 0" }}>
          {error}
        </div>
      )}

      {step === "phone" ? (
        <form onSubmit={handleSendOtp} className="phone-otp-form" noValidate>
          <p className="phone-otp-intro">
            {mode === "link" ? t("phone.linkIntro") : t("phone.intro")}
          </p>
          <label className="field-label" htmlFor={`phone-number-${mode}`}>
            {t("phone.numberLabel")}
          </label>
          <div className="phone-input-row">
            <select
              aria-label={t("phone.countryCode")}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              disabled={busy}
              className="phone-cc-select"
            >
              {COUNTRY_CODES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              id={`phone-number-${mode}`}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder={t("phone.numberPh")}
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value);
                if (error) setError("");
              }}
              disabled={busy}
              className="phone-number-input"
              autoFocus
            />
          </div>
          <button
            type="submit"
            className="primary phone-submit-btn"
            disabled={busy || !phoneInput.trim()}
          >
            {busy ? <LoaderCircle size={17} className="spin" /> : <Smartphone size={17} />}
            <span>{busy ? t("phone.sending") : t("phone.sendCode")}</span>
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="phone-otp-form" noValidate>
          <div className="phone-sent-row">
            <span>{t("phone.codeSentTo", { phone: normalizedPhone })}</span>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setStep("phone");
                setOtp("");
                setError("");
              }}
            >
              <ArrowLeft size={14} /> {t("phone.changeNumber")}
            </button>
          </div>

          <label className="field-label" htmlFor={`phone-otp-${mode}`}>
            {t("phone.codeLabel")}
          </label>
          <input
            id={`phone-otp-${mode}`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            placeholder={t("phone.codePh")}
            value={otp}
            onChange={(e) => handleOtpChange(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              if (pasted) {
                e.preventDefault();
                handleOtpChange(pasted);
              }
            }}
            disabled={busy}
            className="phone-otp-input"
            autoFocus
          />

          <button
            type="submit"
            className="primary phone-submit-btn"
            disabled={busy || otp.length < 6}
          >
            {busy && <LoaderCircle size={17} className="spin" />}
            <span>
              {busy
                ? t("phone.verifying")
                : mode === "link"
                ? t("phone.verifyAndLink")
                : t("phone.verifyAndSignIn")}
            </span>
          </button>

          <div className="phone-resend-row">
            <button
              type="button"
              className="text-button"
              disabled={cooldown > 0 || busy}
              onClick={handleResend}
            >
              {cooldown > 0 ? t("phone.resendWait", { s: cooldown }) : t("phone.resend")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
