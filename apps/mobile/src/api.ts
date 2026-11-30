/** HTTP client for the NagarSaathi API, shared by the citizen and worker screens. */

import { getToken, signOut } from "./session";

const BASE_KEY = "nagarsaathi.apiBase";
const env = import.meta.env as Record<string, string | undefined>;

/** The API address: a value saved on the device wins over the build-time default. */
export function apiBase(): string {
  try {
    const saved = localStorage.getItem(BASE_KEY);
    if (saved) return saved;
  } catch {
    // Storage blocked: use the build default.
  }
  return (env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
}

export function setApiBase(value: string): void {
  const clean = value.trim().replace(/\/$/, "");
  try {
    if (clean) localStorage.setItem(BASE_KEY, clean);
    else localStorage.removeItem(BASE_KEY);
  } catch {
    // Not saved; applies for this session only.
  }
}

export function apiUrl(path: string): string {
  if (/^https?:/.test(path)) return path;
  return `${apiBase()}${path.startsWith("/") ? path : `/${path}`}`;
}

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

type Options = RequestInit & { json?: unknown };

export async function request<T = any>(path: string, options: Options = {}): Promise<T> {
  const { json, ...init } = options;
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...init, headers, body });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw new RequestError("offline", 0, "offline");
  }
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) {
    // An expired or revoked session sends the person back to sign-in.
    if (response.status === 401 && token) signOut();
    const message =
      (typeof data === "object" && data && (data.message || data.detail)) ||
      `Request failed (${response.status})`;
    throw new RequestError(String(message), response.status, data?.code);
  }
  return data as T;
}

/** Fetch a protected photo as a blob (photos need the bearer token, so <img src> cannot load them). */
export async function fetchPhoto(path: string, signal?: AbortSignal): Promise<Blob> {
  const token = getToken();
  const response = await fetch(apiUrl(path), {
    signal,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new RequestError("Photo unavailable", response.status);
  return response.blob();
}

export interface UploadReceipt {
  id: string;
  state: string;
  expires_at: string;
}

/** Upload a photo and mark it complete. Report photos also pass the AI-image check. */
export async function uploadPhoto(
  photo: Blob,
  purpose: "report" | "repair",
  signal?: AbortSignal,
): Promise<UploadReceipt> {
  const created = await request<UploadReceipt>(`/api/v1/uploads?purpose=${purpose}`, {
    method: "POST",
    headers: { "Content-Type": photo.type || "image/jpeg" },
    body: photo,
    signal,
  });
  return request<UploadReceipt>(`/api/v1/uploads/${created.id}/complete`, {
    method: "POST",
    signal,
  });
}
