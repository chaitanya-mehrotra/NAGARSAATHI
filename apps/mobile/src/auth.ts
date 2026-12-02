import { request } from "./api";
import { signIn, signOut, updateUser, type User } from "./session";

export interface DemoWorkerOption {
  key: string;
  account_type: string;
  name: string;
  team: string;
  categories: string[];
}

export interface AuthOptions {
  demo_enabled: boolean;
  demo_workers?: DemoWorkerOption[];
  phone_auth_enabled: boolean;
  supabase_url: string | null;
  supabase_publishable_key: string | null;
}

const env = import.meta.env as Record<string, string | undefined>;

export async function getAuthOptions(): Promise<AuthOptions> {
  const fallbackUrl = (env.VITE_SUPABASE_URL || "").replace(/\/$/, "") || null;
  const fallbackKey = env.VITE_SUPABASE_PUBLISHABLE_KEY || null;
  const res = await request<Partial<AuthOptions>>("/api/v1/auth/options");
  const supabase_url = res?.supabase_url || fallbackUrl;
  const supabase_publishable_key = res?.supabase_publishable_key || fallbackKey;
  return {
    demo_enabled: Boolean(res?.demo_enabled),
    demo_workers: Array.isArray(res?.demo_workers) ? res.demo_workers : undefined,
    phone_auth_enabled: Boolean(
      res?.phone_auth_enabled ?? (supabase_url && supabase_publishable_key),
    ),
    supabase_url,
    supabase_publishable_key,
  };
}

interface AuthResponse {
  access_token: string;
  user: User;
}

export async function loginWithDemo(kind: string): Promise<User> {
  const data = await request<AuthResponse>("/api/v1/auth/demo-login", {
    method: "POST",
    json: { account_type: kind },
  });
  signIn(data.access_token, data.user);
  return data.user;
}

/** Exchange a verified Supabase phone session for a NagarSaathi session. */
export async function loginWithPhone(supabaseAccessToken: string): Promise<User> {
  const data = await request<AuthResponse>("/api/v1/auth/phone", {
    method: "POST",
    json: { access_token: supabaseAccessToken },
  });
  signIn(data.access_token, data.user);
  return data.user;
}

export async function refreshMe(): Promise<void> {
  const fresh = await request<User>("/api/v1/auth/me");
  if (fresh?.id) updateUser(fresh);
}

export async function logout(): Promise<void> {
  try {
    await request("/api/v1/auth/logout", { method: "POST" });
  } catch {
    // Signing out locally is what matters.
  }
  signOut();
}
