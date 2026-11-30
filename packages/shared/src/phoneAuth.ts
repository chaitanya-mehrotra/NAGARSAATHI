/**
 * Supabase Phone OTP helpers for citizen sign-in and account linking.
 * Uses only the public/publishable Supabase key in the browser; never logs OTPs or tokens.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface PhoneAuthConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
}

export type PhoneNormalizeResult =
  | { ok: true; e164: string }
  | { ok: false; errorKey: "phone.err.invalidNumber" };

export type PhoneOtpErrorCode =
  | "invalid_number"
  | "invalid_code"
  | "expired_code"
  | "rate_limit"
  | "delivery_failed"
  | "verify_failed";

export class PhoneOtpError extends Error {
  code: PhoneOtpErrorCode;
  constructor(code: PhoneOtpErrorCode, message?: string) {
    super(message || code);
    this.name = "PhoneOtpError";
    this.code = code;
  }
}

const E164_RE = /^\+[1-9]\d{7,14}$/;

/**
 * Normalize user-entered phone number to E.164 format.
 * Defaults to +91 for Indian 10-digit mobile numbers (including leading 0 or 91 prefixes).
 */
export function normalizePhoneNumber(rawInput: string, countryCode = "+91"): PhoneNormalizeResult {
  const trimmed = rawInput.trim();
  if (!trimmed) return { ok: false, errorKey: "phone.err.invalidNumber" };

  const cc = countryCode.trim().startsWith("+") ? countryCode.trim() : `+${countryCode.trim()}`;
  const cleaned = trimmed.replace(/[\s\-().]+/g, "");

  let candidate: string;
  if (cleaned.startsWith("+")) {
    candidate = cleaned;
  } else if (cleaned.startsWith("00")) {
    candidate = `+${cleaned.slice(2)}`;
  } else if (cc === "+91") {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length === 10) {
      candidate = `+91${digits}`;
    } else if (digits.length === 11 && digits.startsWith("0")) {
      candidate = `+91${digits.slice(1)}`;
    } else if (digits.length === 12 && digits.startsWith("91")) {
      candidate = `+${digits}`;
    } else {
      return { ok: false, errorKey: "phone.err.invalidNumber" };
    }
  } else {
    const digits = cleaned.replace(/\D/g, "").replace(/^0+/, "");
    candidate = `${cc}${digits}`;
  }

  if (!E164_RE.test(candidate)) {
    return { ok: false, errorKey: "phone.err.invalidNumber" };
  }
  if (candidate.startsWith("+91") && candidate.length !== 13) {
    return { ok: false, errorKey: "phone.err.invalidNumber" };
  }
  return { ok: true, e164: candidate };
}

let cachedKey = "";
let cachedClient: SupabaseClient | null = null;

export function getSupabasePhoneClient(config: PhoneAuthConfig): SupabaseClient {
  const key = `${config.supabaseUrl}::${config.supabasePublishableKey}`;
  if (cachedClient && cachedKey === key) return cachedClient;
  cachedKey = key;
  cachedClient = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

function classifyOtpError(err: { message?: string; status?: number; code?: string }, phase: "send" | "verify"): PhoneOtpErrorCode {
  const msg = (err.message || "").toLowerCase();
  const code = (err.code || "").toLowerCase();
  if (err.status === 429 || code.includes("rate_limit") || msg.includes("rate limit") || msg.includes("too many") || msg.includes("security purposes")) {
    return "rate_limit";
  }
  if (phase === "send") {
    if (msg.includes("invalid") && (msg.includes("phone") || msg.includes("number") || msg.includes("format"))) {
      return "invalid_number";
    }
    return "delivery_failed";
  }
  if (msg.includes("expired") || code.includes("expired")) {
    return "expired_code";
  }
  if (msg.includes("invalid") || msg.includes("token") || msg.includes("otp") || code.includes("otp")) {
    return "invalid_code";
  }
  return "verify_failed";
}

export async function sendPhoneOtp(config: PhoneAuthConfig, phoneE164: string): Promise<void> {
  const client = getSupabasePhoneClient(config);
  const { error } = await client.auth.signInWithOtp({ phone: phoneE164 });
  if (error) {
    throw new PhoneOtpError(classifyOtpError(error, "send"), error.message);
  }
}

export async function verifyPhoneOtp(config: PhoneAuthConfig, phoneE164: string, code: string): Promise<string> {
  const client = getSupabasePhoneClient(config);
  const { data, error } = await client.auth.verifyOtp({
    phone: phoneE164,
    token: code,
    type: "sms",
  });
  if (error) {
    throw new PhoneOtpError(classifyOtpError(error, "verify"), error.message);
  }
  const token = data?.session?.access_token;
  if (!token) {
    throw new PhoneOtpError("verify_failed", "Missing verification session");
  }
  return token;
}
